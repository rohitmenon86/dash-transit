/** In-memory request cache with independent expiry and in-flight coalescing. */
const GLib = imports.gi.GLib;

/** Cache asynchronous API results, including explicit errors, for a bounded interval. */
var TimedCache = class TimedCache {
  /**
   * @param {function(): number} [clock] Monotonic milliseconds, injectable for tests.
   * @param {function(): number} [wallClock] Wall-clock milliseconds for display.
   */
  constructor(clock = () => GLib.get_monotonic_time() / 1000, wallClock = Date.now) {
    this._clock = clock;
    this._wallClock = wallClock;
    this._records = new Map();
  }

  /** Discard cached responses when the provider changes or the service stops. */
  clear() {
    this._records.clear();
  }

  /**
   * Reuse a response until the configured expiry. Simultaneous matching
   * requests share a single HTTP call. Failed requests retain their explicit
   * error until expiry to avoid retry storms.
   * @param {string} key Request identity.
   * @param {number} seconds Minimum interval between requests.
   * @param {function(function(...*): void): void} fetch Provider request.
   * @param {function(Array, number): void} callback Result arguments and check time.
   * @param {*} [context] Optional spatial search context.
   * @param {function(*,*): boolean} [matches] Whether contexts can share a result.
   */
  request(key, seconds, fetch, callback, context = null, matches = (a, b) => a === b) {
    const now = this._clock();
    const wallNow = this._wallClock();
    const fresh = (record, ttl) => now - record.completedAt < ttl * 1000 &&
      wallNow - record.checkedAt < ttl * 1000;
    const previous = this._records.get(key);
    if (previous && matches(previous.context, context)) {
      if (previous.pending) {
        previous.waiters.push(callback);
        return;
      }
      if (fresh(previous, seconds)) {
        callback(previous.args, previous.checkedAt);
        return;
      }
    }

    // Drop expired entries when new searches arrive, keeping the cache bounded
    // even when a user changes regions or moves to different stations.
    for (const [id, record] of this._records) {
      if (!record.pending && !fresh(record, record.seconds))
        this._records.delete(id);
    }
    const record = { context, seconds, pending: true, waiters: [callback] };
    this._records.set(key, record);
    const complete = (...args) => {
      if (!record.pending)
        return;
      record.pending = false;
      record.completedAt = this._clock();
      record.checkedAt = this._wallClock();
      record.args = args;
      const waiters = record.waiters;
      record.waiters = [];
      waiters.forEach(waiter => {
        try {
          waiter(args, record.checkedAt);
        } catch (error) {
          logError(error, 'Transit request callback failed');
        }
      });
    };
    try {
      fetch(complete);
    } catch (error) {
      complete(error, null);
    }
  }
};
