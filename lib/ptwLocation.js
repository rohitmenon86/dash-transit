/*
 * Current-location resolution for the Public Transport Widget.
 *
 * Three explicit modes (see the "location-mode" GSettings key):
 *   "geoclue"  ask GeoClue2 for the current position (non-blocking, times out),
 *   "fixed"    use fixed-latitude / fixed-longitude from the settings,
 *   "off"      location is disabled.
 *
 * Measured behaviour on Ubuntu 20.04 (geoclue-2.0 2.5.6):
 *   - Geoclue.AccuracyLevel is NOT sequential: CITY=4, NEIGHBORHOOD=5,
 *     STREET=6, EXACT=8, which is why the setting stores the level name.
 *   - Geoclue.Simple.new_sync() blocks forever when
 *     org.gnome.system.location is disabled, and the async constructor never
 *     calls back. Both paths are therefore guarded by an explicit timeout and
 *     reported as errors; no mode ever silently falls back to another one.
 */

const { Gio, GLib } = imports.gi;

let Geoclue = null;
let geoclueImportError = null;
try {
  Geoclue = imports.gi.Geoclue;
} catch (error) {
  // Reported to the caller as an explicit error; location remains unusable.
  geoclueImportError = error;
}

/** Accuracy level names accepted in the "geoclue-accuracy" setting. */
var ACCURACY_NAMES = ['country', 'city', 'neighborhood', 'street', 'exact'];

/**
 * Error raised for every location failure.
 */
var PtwLocationError = class PtwLocationError extends Error {
  /**
   * @param {string} message Human readable error message.
   * @param {string} [detail] Optional low level detail.
   */
  constructor(message, detail) {
    super(message);
    this.name = 'PtwLocationError';
    this.detail = detail || null;
  }
};

/**
 * Provides the current coordinates according to the configured location mode.
 */
var PtwLocationProvider = class PtwLocationProvider {
  /**
   * @param {Gio.Settings} settings Extension settings.
   */
  constructor(settings) {
    this._settings = settings;
    this._simple = null;
    this._simpleKey = null;
  }

  /**
   * Drop the cached GeoClue client (used when location settings change).
   * @returns {void}
   */
  reset() {
    this._simple = null;
    this._simpleKey = null;
  }

  /**
   * Release all cached resources.
   * @returns {void}
   */
  destroy() {
    this.reset();
    this._settings = null;
  }

  /**
   * Resolve the current coordinates.
   * @param {function(PtwLocationError|null, {latitude: number, longitude: number,
   *        source: string}|null): void} callback Result callback.
   * @returns {void}
   */
  getCoordinates(callback) {
    const mode = this._settings.get_string('location-mode');

    if (mode === 'off') {
      callback(new PtwLocationError('location is disabled (location-mode is "off")'), null);
      return;
    }
    if (mode === 'fixed') {
      this._getFixedCoordinates(callback);
      return;
    }
    if (mode === 'geoclue') {
      this._getGeoclueCoordinates(callback);
      return;
    }

    callback(new PtwLocationError('unknown location-mode "' + mode + '"'), null);
  }

  /**
   * Read the configured fixed coordinates.
   * @param {function(PtwLocationError|null, Object|null): void} callback Result callback.
   * @returns {void}
   */
  _getFixedCoordinates(callback) {
    const latitude = this._settings.get_double('fixed-latitude');
    const longitude = this._settings.get_double('fixed-longitude');

    if (isNaN(latitude) || isNaN(longitude) || (latitude === 0 && longitude === 0)) {
      callback(new PtwLocationError(
        'fixed coordinates are not configured (fixed-latitude/fixed-longitude are 0,0)'), null);
      return;
    }

    callback(null, { latitude: latitude, longitude: longitude, source: 'fixed' });
  }

  /**
   * Ask GeoClue2 for the current position, guarded by a timeout.
   * @param {function(PtwLocationError|null, Object|null): void} callback Result callback.
   * @returns {void}
   */
  _getGeoclueCoordinates(callback) {
    if (!Geoclue) {
      callback(new PtwLocationError(
        'GeoClue typelib is not available (install gir1.2-geoclue-2.0): ' +
        (geoclueImportError ? String(geoclueImportError) : 'unknown error')), null);
      return;
    }

    const accuracyName = String(this._settings.get_string('geoclue-accuracy')).toLowerCase();
    const accuracy = Geoclue.AccuracyLevel[accuracyName.toUpperCase()];
    if (accuracy === undefined) {
      callback(new PtwLocationError(
        'unsupported geoclue-accuracy "' + accuracyName + '"; allowed: ' +
        ACCURACY_NAMES.join(', ')), null);
      return;
    }

    const desktopId = this._settings.get_string('geoclue-desktop-id');
    const timeoutSeconds = this._settings.get_int('request-timeout-seconds');
    const cacheKey = desktopId + '|' + accuracyName;

    const cancellable = new Gio.Cancellable();
    let finished = false;
    let timeoutId = 0;
    let signalId = 0;
    let simple = null;

    // Guard: guarantees the callback runs exactly once.
    const finish = (error, coordinates) => {
      if (finished)
        return;
      finished = true;
      if (error)
        cancellable.cancel();

      if (timeoutId) {
        GLib.source_remove(timeoutId);
        timeoutId = 0;
      }
      if (simple && signalId) {
        simple.disconnect(signalId);
        signalId = 0;
      }
      callback(error, coordinates);
    };

    timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeoutSeconds, () => {
      timeoutId = 0;
      finish(new PtwLocationError(
        'GeoClue did not answer within ' + timeoutSeconds + ' s. Check Location Services and the GeoClue provider.'), null);
      return false;
    });

    const readLocation = () => {
      if (!simple)
        return false;

      const location = simple.get_location();
      if (!location)
        return false;

      const latitude = location.latitude;
      const longitude = location.longitude;
      if (typeof latitude !== 'number' || typeof longitude !== 'number' ||
        isNaN(latitude) || isNaN(longitude)) {
        finish(new PtwLocationError('GeoClue returned an invalid location'), null);
        return true;
      }

      finish(null, { latitude: latitude, longitude: longitude, source: 'geoclue' });
      return true;
    };

    const useSimple = instance => {
      if (finished)
        return;

      simple = instance;
      if (readLocation())
        return;

      // The client is active but has no fix yet: wait for the next update.
      signalId = simple.connect('notify::location', () => {
        readLocation();
      });
    };

    if (this._simple && this._simpleKey === cacheKey) {
      useSimple(this._simple);
      return;
    }

    try {
      Geoclue.Simple.new(desktopId, accuracy, cancellable, (source, result) => {
        if (finished)
          return;

        let instance;
        try {
          instance = Geoclue.Simple.new_finish(result);
        } catch (error) {
          finish(new PtwLocationError(
            'GeoClue error: ' + (error.message || error), String(error)), null);
          return;
        }

        if (finished)
          return;

        this._simple = instance;
        this._simpleKey = cacheKey;
        useSimple(instance);
      });
    } catch (error) {
      finish(new PtwLocationError(
        'GeoClue request failed: ' + (error.message || error), String(error)), null);
    }
  }
};
