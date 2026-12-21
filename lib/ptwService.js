/*
 * Refresh orchestration for the Public Transport Widget.
 *
 * The service owns the poll timer, builds three independent sections
 * (nearby departures, favourite departures, connections) and publishes an
 * immutable state snapshot to its listeners.
 *
 * Errors are never swallowed: every failed sub-request ends up in
 * state.errors and in the error field of its section, and the UI shows it.
 */

const GLib = imports.gi.GLib;

const PtwApi = imports.ptwApi;
const { TimedCache } = imports.ptwCache;
const Board = imports.ptwBoard;
const Alerts = imports.ptwAlerts;
const Weather = imports.ptwWeather;
const PtwFormat = imports.ptwFormat;
const PtwLocation = imports.ptwLocation;

/**
 * Create an empty state snapshot.
 * @returns {Object} State snapshot.
 */
function _emptyState() {
  return {
    loading: false,
    updatedAt: null,
    errors: [],
    coordinates: null,
    nearby: null,
    favourites: [],
    connections: [],
    alert: null,
    rainAlert: null,
    priority: null,
  };
}

/**
 * Polls the provider and keeps the current state snapshot.
 */
var PtwService = class PtwService {
  /**
   * @param {Gio.Settings} settings Extension settings.
   */
  constructor(settings) {
    this._settings = settings;
    this._listeners = [];
    this._api = null;
    this._apiKey = null;
    this._departuresCache = new TimedCache();
    this._journeyCache = new TimedCache();
    this._nearbyCache = new TimedCache();
    this._priorityCache = new TimedCache();
    this._weatherClient = null;
    this._location = new PtwLocation.PtwLocationProvider(settings);
    this._state = _emptyState();
    this._settingsId = 0;
    this._refreshId = 0;
    this._started = false;
    this._refreshing = false;
    this._pendingRefresh = false;
    this._generation = 0;
  }

  /**
   * Register a state listener.
   * @param {function(): void} callback Listener.
   * @returns {void}
   */
  connect(callback) {
    if (this._listeners.indexOf(callback) < 0)
      this._listeners.push(callback);
  }

  /**
   * Remove a state listener.
   * @param {function(): void} callback Listener.
   * @returns {void}
   */
  disconnect(callback) {
    const index = this._listeners.indexOf(callback);
    if (index >= 0)
      this._listeners.splice(index, 1);
  }

  /**
   * Current state snapshot.
   * @returns {Object} State snapshot.
   */
  getState() {
    return this._state;
  }

  /**
   * Start polling. Performs an immediate refresh.
   * @returns {void}
   */
  start() {
    if (this._started)
      return;

    this._started = true;
    this._settingsId = this._settings.connect('changed', (settings, key) => {
      this._onSettingChanged(key);
    });
    this.refresh();
  }

  /**
   * Stop polling and cancel pending timers.
   * @returns {void}
   */
  stop() {
    if (!this._started)
      return;

    this._started = false;
    this._clearTimer();
    if (this._settingsId) {
      this._settings.disconnect(this._settingsId);
      this._settingsId = 0;
    }

    // Invalidate in-flight refreshes so their results are dropped.
    this._generation++;
    this._refreshing = false;
    this._pendingRefresh = false;
  }

  /**
   * Release all resources.
   * @returns {void}
   */
  destroy() {
    this.stop();
    if (this._api) {
      this._api.destroy();
      this._api = null;
      this._apiKey = null;
    }
    this._departuresCache.clear();
    this._journeyCache.clear();
    this._nearbyCache.clear();
    this._priorityCache.clear();
    if (this._weatherClient) {
      this._weatherClient.destroy();
      this._weatherClient = null;
    }
    this._location.destroy();
    this._listeners = [];
    this._state = _emptyState();
  }

  /**
   * React to a settings change: rebuild clients as needed and refresh.
   * @param {string} key Changed GSettings key.
   * @returns {void}
   */
  _onSettingChanged(key) {
    // Internal notification history must not trigger service refreshes.
    if (['tray-walking-speed', 'tray-walking-distance-factor', 'tray-walking-buffer-minutes'].includes(key)) {
      this._emit();
      return;
    }
    if (['alert-last-check', 'alert-last-trip', 'display-refresh-interval-seconds',
      'home-address', 'work-address', 'fixed-address', 'weather-last-check',
      'weather-last-alert-start', 'weather-last-alert-end'].includes(key))
      return;
    if (key === 'provider-base-url' || key === 'request-timeout-seconds')
      this._apiKey = null;

    if (key === 'location-mode' || key === 'fixed-latitude' || key === 'fixed-longitude' ||
      key === 'geoclue-accuracy' || key === 'geoclue-desktop-id')
      this._location.reset();

    if (key === 'station-origin' && this._refreshing)
      this._emit();
    this.refresh();
  }

  /**
   * Create or reuse the API client for the current settings.
   * @returns {PtwApi.PtwApiClient} API client.
   */
  _ensureApi() {
    const baseUrl = this._settings.get_string('provider-base-url');
    const timeout = this._settings.get_int('request-timeout-seconds');
    const key = baseUrl + '|' + timeout;

    if (this._api && this._apiKey === key)
      return this._api;

    if (this._api)
      this._api.destroy();

    this._departuresCache.clear();
    this._journeyCache.clear();
    this._nearbyCache.clear();
    this._priorityCache.clear();
    this._api = new PtwApi.PtwApiClient(baseUrl, timeout);
    this._apiKey = key;
    return this._api;
  }

  /**
   * Remove the pending refresh timer.
   * @returns {void}
   */
  _clearTimer() {
    if (this._refreshId) {
      GLib.source_remove(this._refreshId);
      this._refreshId = 0;
    }
  }

  /**
   * Schedule the next automatic refresh.
   * @returns {void}
   */
  _scheduleNext() {
    this._clearTimer();
    const now = Date.now();
    const state = this._state;
    let seconds = this._settings.get_int('refresh-interval-seconds');
    // Schedule relative to the actual query times, so opening the popup or
    // performing a cached refresh cannot postpone the next real update.
    const include = (checkedAt, interval) => {
      if (checkedAt)
        seconds = Math.min(seconds, Math.max(1, Math.ceil((checkedAt + interval * 1000 - now) / 1000)));
      else
        seconds = Math.min(seconds, interval);
    };
    const stationInterval = this._settings.get_int('refresh-interval-seconds');
    state.favourites.forEach(entry => include(entry.checkedAt, stationInterval));
    if (state.nearby) {
      include(state.nearby.checkedAt, this._settings.get_int('nearby-refresh-interval-seconds'));
      state.nearby.stops.forEach(entry => include(entry.checkedAt, stationInterval));
    }
    if (state.priority)
      include(state.priority.checkedAt, this._settings.get_int('priority-arrival-refresh-seconds'));
    if (this._settings.get_boolean('show-connections')) {
      const journeyInterval = this._settings.get_int('journey-refresh-interval-seconds');
      state.connections.forEach(entry => include(entry.checkedAt, journeyInterval));
    }
    const due = Alerts.secondsUntilCheck(this._settings, this._state, Date.now());
    if (due !== null && due > 0)
      seconds = Math.min(seconds, due);
    const rainDue = Weather.secondsUntilCheck(this._settings, state, now);
    if (rainDue !== null && rainDue > 0)
      seconds = Math.min(seconds, rainDue);
    this._refreshId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, seconds, () => {
      this._refreshId = 0;
      this.refresh();
      return false;
    });
  }

  /**
   * Notify all listeners about the current state.
   * @returns {void}
   */
  _emit() {
    this._listeners.slice().forEach(listener => {
      try {
        listener();
      } catch (error) {
        logError(error, 'PtwService listener failed');
      }
    });
  }

  /**
   * Refresh all enabled sections. Requests arriving while a refresh is
   * running are coalesced into one follow-up refresh.
   * @returns {void}
   */
  refresh() {
    if (!this._started)
      return;

    if (this._refreshing) {
      this._pendingRefresh = true;
      return;
    }

    this._clearTimer();
    this._refreshing = true;
    this._generation++;
    const generation = this._generation;

    // Keep the previous sections visible while the new data is loading.
    const previous = this._state;
    const state = {
      loading: true,
      updatedAt: previous.updatedAt,
      errors: [],
      coordinates: previous.coordinates,
      nearby: previous.nearby,
      favourites: previous.favourites,
      connections: previous.connections,
      alert: null,
      rainAlert: null,
      priority: previous.priority,
    };
    this._state = state;
    this._emit();

    // Build the next snapshot separately so disabled sections and failed
    // requests cannot retain old departures or a previous position.
    const next = _emptyState();

    let api;
    try {
      api = this._ensureApi();
    } catch (error) {
      next.errors.push('API client: ' + (error.message || error));
      this._completeRefresh(next, generation);
      return;
    }

    const tasks = [];
    const nearby = this._settings.get_boolean('show-nearby-departures');
    const connections = this._settings.get_boolean('show-connections');
    const originKey = connections ? this._settings.get_string('station-origin') : 'auto';
    if (originKey !== 'auto') {
      // Resolve the selected endpoint before requesting its nearby stops.
      // Manual mode works independently of the system location service.
      tasks.push(done => this._fetchConnections(api, next, () => {
        if (!nearby) {
          done();
          return;
        }
        const position = Board.origin(next, originKey, this._settings);
        if (!position) {
          next.errors.push('Selected origin: coordinates unavailable or invalid. Check preferences.');
          done();
          return;
        }
        this._fetchNearby(api, next, position, originKey, done);
      }));
    } else {
      if (this._settings.get_string('location-mode') !== 'off' && (nearby || connections))
        tasks.push(done => this._fetchLocation(api, next, nearby, done));
      if (connections)
        tasks.push(done => this._fetchConnections(api, next, done));
    }
    const favourites = this._settings.get_boolean('show-favourite-departures');
    if (favourites)
      tasks.push(done => this._fetchFavourites(api, next, done));
    if ((nearby || favourites) && this._settings.get_string('priority-stop'))
      tasks.push(done => this._fetchPriorityArrivals(api, next, done));

    if (!tasks.length) {
      this._finishWithAlert(api, next, generation);
      return;
    }

    let pending = tasks.length;
    tasks.forEach(task => {
      let called = false;
      const done = () => {
        if (called)
          return;
        called = true;
        pending--;
        if (pending === 0)
          this._finishWithAlert(api, next, generation);
      };

      try {
        task(done);
      } catch (error) {
        next.errors.push('refresh task failed: ' + (error.message || error));
        done();
      }
    });
  }

  /**
   * Fetch a bounded central-station arrival index, shared across every
   * displayed station. Trip IDs provide direction evidence without trip lookups.
   * @param {Object} api Provider client.
   * @param {Object} state Next snapshot.
   * @param {function(): void} done Completion callback.
   */
  _fetchPriorityArrivals(api, state, done) {
    const hub = PtwFormat.parseStopSpec(this._settings.get_string('priority-stop'));
    if (!hub) {
      state.errors.push('Central station: invalid stop configuration');
      done();
      return;
    }
    const minutes = this._settings.get_int('priority-arrival-window-minutes');
    const key = JSON.stringify([hub.id, minutes]);
    this._priorityCache.request(key, this._settings.get_int('priority-arrival-refresh-seconds'),
      callback => api.hubArrivals(hub.id, new Date().toISOString(), minutes * 60, callback),
      ([error, arrivals], checkedAt) => {
        state.priority = { hub, arrivals: arrivals || [], checkedAt, error: error ? error.message : null };
        if (error)
          state.errors.push('Central station arrivals: ' + error.message);
        done();
      });
  }

  /**
   * Check for an evening door-to-door journey after resolving the active origin.
   * @param {Object} api Provider client.
   * @param {Object} state Next snapshot.
   * @param {number} generation Refresh generation.
   */
  _finishWithAlert(api, state, generation) {
    if (generation !== this._generation)
      return;
    this._checkRain(api, state, generation, () => {
      if (state.rainAlert) {
        // A pre-rain recommendation supersedes a simultaneous routine check.
        if (Alerts.secondsUntilCheck(this._settings, state, Date.now()) === 0)
          this._settings.set_double('alert-last-check', Date.now());
        this._completeRefresh(state, generation);
      } else {
        this._finishEveningAlert(api, state, generation);
      }
    });
  }

  /**
   * Check the approximate forecast and request at most one qualifying
   * door-to-door plan for a new rain episode.
   * @param {Object} api Transit API client.
   * @param {Object} state Next snapshot.
   * @param {number} generation Refresh generation.
   * @param {function(): void} done Complete the rain check.
   */
  _checkRain(api, state, generation, done) {
    const now = Date.now();
    if (Weather.secondsUntilCheck(this._settings, state, now) !== 0) {
      done();
      return;
    }
    this._settings.set_double('weather-last-check', now);
    let requestData;
    try {
      requestData = Weather.request(this._settings);
    } catch (error) {
      state.errors.push('Rain forecast: ' + error.message);
      done();
      return;
    }
    let client;
    try {
      client = new Weather.ForecastClient(this._settings.get_int('request-timeout-seconds'));
    } catch (error) {
      state.errors.push('Rain forecast: ' + error.message);
      done();
      return;
    }
    this._weatherClient = client;
    client.fetch(requestData, (error, intervals) => {
      if (this._weatherClient === client)
        this._weatherClient = null;
      if (generation !== this._generation)
        return;
      client.destroy();
      if (error) {
        state.errors.push('Rain forecast: ' + error.message);
        done();
        return;
      }
      if (!Weather.atWork(this._settings, state)) {
        done();
        return;
      }
      const event = Weather.selectEpisode(intervals, this._settings, Date.now());
      if (!event) {
        done();
        return;
      }
      this._planBeforeRain(api, state, generation, event, done);
    });
  }

  /**
   * Find an authorized door-to-door journey that arrives before the rain.
   * The weather warning itself remains available if routing fails.
   * @param {Object} api Transit API client.
   * @param {Object} state Next snapshot.
   * @param {number} generation Refresh generation.
   * @param {Object} event Forecast episode.
   * @param {function(): void} done Completion callback.
   */
  _planBeforeRain(api, state, generation, event, done) {
    const alert = { event, candidate: null, reason: null };
    state.rainAlert = alert;
    const now = Date.now();
    const deadline = event.start - this._settings.get_int('weather-arrival-buffer-minutes') * 60000;
    let request;
    try {
      request = Alerts.request(this._settings, now);
    } catch (error) {
      alert.reason = 'Journey recommendation unavailable: ' + error.message;
      done();
      return;
    }
    if (deadline <= now + this._settings.get_int('alert-ready-minutes') * 60000) {
      alert.reason = 'The forecast is too close to leave with the configured preparation time.';
      done();
      return;
    }
    api.plan(request.from, request.to, request.options, (error, journeys) => {
      if (generation !== this._generation)
        return;
      if (!Weather.atWork(this._settings, state)) {
        state.rainAlert = null;
      } else if (error) {
        alert.reason = 'Journey recommendation unavailable: ' + error.message;
      } else {
        alert.candidate = Alerts.select(journeys, this._settings, Date.now(),
          { deadline, ignoreLastTrip: true });
      }
      done();
    });
  }

  /**
   * Run the existing evening commute check independently of weather.
   * @param {Object} api Provider client.
   * @param {Object} state Next snapshot.
   * @param {number} generation Refresh generation.
   */
  _finishEveningAlert(api, state, generation) {
    if (generation !== this._generation)
      return;
    const now = Date.now();
    if (Alerts.secondsUntilCheck(this._settings, state, now) !== 0) {
      this._completeRefresh(state, generation);
      return;
    }

    // Persist the attempt, even if the request fails, so a failed provider
    // does not cause a retry on each station poll or after a Shell restart.
    this._settings.set_double('alert-last-check', now);
    let request;
    try {
      request = Alerts.request(this._settings, now);
    } catch (error) {
      state.errors.push('Evening alert: ' + error.message);
      this._completeRefresh(state, generation);
      return;
    }

    api.plan(request.from, request.to, request.options, (error, journeys) => {
      if (generation !== this._generation)
        return;
      if (error)
        state.errors.push('Evening alert: ' + error.message);
      else if (Alerts.atWork(this._settings, state))
        state.alert = Alerts.select(journeys, this._settings, Date.now());
      this._completeRefresh(state, generation);
    });
  }

  /**
   * Publish a finished refresh and schedule the next one.
   * @param {Object} state State snapshot being completed.
   * @param {number} generation Generation the refresh belongs to.
   * @returns {void}
   */
  _completeRefresh(state, generation) {
    if (generation !== this._generation)
      return;

    state.loading = false;
    state.updatedAt = Date.now();
    this._state = state;
    this._refreshing = false;
    this._emit();

    if (this._pendingRefresh) {
      this._pendingRefresh = false;
      this.refresh();
      return;
    }

    this._scheduleNext();
  }

  /**
   * Resolve the current location and the departures around it.
   * @param {PtwApi.PtwApiClient} api API client.
   * @param {Object} state State snapshot being filled.
   * @param {boolean} nearby Whether to request departures.
   * @param {function(): void} done Completion callback.
   * @returns {void}
   */
  _fetchLocation(api, state, nearby, done) {
    this._location.getCoordinates((locationError, coordinates) => {
      if (locationError) {
        state.errors.push('Location: ' + locationError.message);
        if (nearby)
          state.nearby = { coordinates: null, originKey: 'auto', checkedAt: null, stops: [], error: locationError.message };
        done();
        return;
      }

      state.coordinates = coordinates;
      if (!nearby) {
        done();
        return;
      }

      this._fetchNearby(api, state, coordinates, 'auto', done);
    });
  }

  /**
   * Resolve stops near the selected position and fetch their departures.
   * @param {Object} api Provider client.
   * @param {Object} state Next snapshot.
   * @param {Object} coordinates Search position.
   * @param {string} originKey Origin associated with this result.
   * @param {function(): void} done Completion callback.
   */
  _fetchNearby(api, state, coordinates, originKey, done) {
    const stopCount = this._settings.get_int('nearby-stops-count');
    const cacheKey = JSON.stringify([originKey, stopCount]);
    const interval = this._settings.get_int('nearby-refresh-interval-seconds');
    const tolerance = originKey === 'auto' && coordinates.source === 'geoclue' ?
      this._settings.get_int('nearby-movement-metres') : 0;
    const matches = (previous, current) => {
      const distance = Board.distance(previous, current);
      return distance !== null && distance <= tolerance &&
        (originKey !== 'auto' || previous.source === current.source);
    };
    this._nearbyCache.request(cacheKey, interval,
      callback => api.reverseGeocode(coordinates.latitude, coordinates.longitude, stopCount, callback),
      ([geoError, stops], checkedAt) => {
        const section = { coordinates, originKey, checkedAt, stops: [], error: null };
        state.nearby = section;
        if (geoError || !stops.length) {
          section.error = geoError ? geoError.message : 'No stops found near selected position';
          state.errors.push('Nearby stops: ' + section.error);
          done();
          return;
        }

        // Expanded station rows need at least three departures.
        const perStop = Math.max(3, this._settings.get_int('departures-per-stop'));
        let pending = stops.length;
        stops.forEach(stop => {
          const entry = { stop, checkedAt: null, departures: [], error: null };
          section.stops.push(entry);
          this._cachedDepartures(api, stop.id, perStop, (error, departures, checkedAt) => {
            entry.checkedAt = checkedAt;
            if (error)
              entry.error = error.message;
            else
              entry.departures = departures;
            if (--pending === 0)
              done();
          });
        });
      }, coordinates, matches);
  }

  /**
   * Share stop queries by provider stop ID, lead and departure count.
   * @param {Object} api Provider client.
   * @param {string} id Stop identifier.
   * @param {number} count Requested departures.
   * @param {function(*,Array,number): void} callback Departures and check timestamp.
   */
  _cachedDepartures(api, id, count, callback) {
    const key = JSON.stringify([id, count, this._settings.get_int('minimum-departure-minutes')]);
    this._departuresCache.request(key, this._settings.get_int('refresh-interval-seconds'),
      complete => api.stopTimes(id, count, complete, this._departureSearchTime()),
      ([error, departures], checkedAt) => callback(error, departures, checkedAt));
  }

  /**
   * API queries use a future time rounded up to the next minute, since
   * Transitous resolves stop-time searches at minute precision.
   * @returns {string} Earliest requested departure in ISO format.
   */
  _departureSearchTime() {
    const earliest = Date.now() + this._settings.get_int('minimum-departure-minutes') * 60000;
    return new Date(Math.ceil(earliest / 60000) * 60000).toISOString();
  }

  /**
   * Fetch the departures of all configured favourite stops.
   * @param {PtwApi.PtwApiClient} api API client.
   * @param {Object} state State snapshot being filled.
   * @param {function(): void} done Completion callback.
   * @returns {void}
   */
  _fetchFavourites(api, state, done) {
    const specs = this._settings.get_strv('favourite-stops');
    if (!specs.length) {
      state.favourites = [];
      done();
      return;
    }

    const entries = [];
    state.favourites = entries;

    const perStop = Math.max(3, this._settings.get_int('departures-per-stop'));
    let pending = specs.length;

    specs.forEach(spec => {
      const parsed = PtwFormat.parseStopSpec(spec);
      const entry = { spec: parsed, raw: spec, checkedAt: null, departures: [], error: null };
      entries.push(entry);

      if (!parsed) {
        entry.error = 'invalid entry, expected "label|stop name|stop id"';
        pending--;
        if (pending === 0)
          done();
        return;
      }

      this._cachedDepartures(api, parsed.id, perStop, (error, departures, checkedAt) => {
        entry.checkedAt = checkedAt;
        if (error)
          entry.error = error.message;
        else
          entry.departures = departures;

        pending--;
        if (pending === 0)
          done();
      });
    });
  }

  /**
   * Fetch the connections between the home and work stops in both directions.
   * @param {PtwApi.PtwApiClient} api API client.
   * @param {Object} state State snapshot being filled.
   * @param {function(): void} done Completion callback.
   * @returns {void}
   */
  _fetchConnections(api, state, done) {
    const home = PtwFormat.parseStopSpec(this._settings.get_string('home-stop'));
    const work = PtwFormat.parseStopSpec(this._settings.get_string('work-stop'));

    if (!home || !work) {
      const message = 'configure both a home stop and a work stop in the preferences';
      state.errors.push('Connections: ' + message);
      state.connections = [{ key: 'config', label: 'Connections', checkedAt: null, itineraries: [], error: message }];
      done();
      return;
    }

    const pairs = [
      {
        key: 'work-home',
        label: (work.label || 'Work') + ' \u2192 ' + (home.label || 'Home'),
        from: work,
        to: home,
      },
      {
        key: 'home-work',
        label: (home.label || 'Home') + ' \u2192 ' + (work.label || 'Work'),
        from: home,
        to: work,
      },
    ];

    const count = this._settings.get_int('connections-per-pair');
    const entries = [];
    state.connections = entries;

    let pending = pairs.length;
    pairs.forEach(pair => {
      const entry = { key: pair.key, label: pair.label, from: pair.from, to: pair.to, checkedAt: null, itineraries: [], error: null };
      entries.push(entry);

      const key = JSON.stringify([pair.from.id, pair.to.id, count,
        this._settings.get_int('minimum-departure-minutes')]);
      this._journeyCache.request(key, this._settings.get_int('journey-refresh-interval-seconds'),
        callback => api.plan(pair.from.id, pair.to.id,
          { numItineraries: count, time: this._departureSearchTime() }, callback),
        ([error, itineraries, endpoints], checkedAt) => {
          entry.checkedAt = checkedAt;
          entry.endpoints = endpoints || null;
          if (error)
            entry.error = error.message;
          else
            entry.itineraries = itineraries.slice(0, count);

          if (--pending === 0)
            done();
        });
    });
  }
};
