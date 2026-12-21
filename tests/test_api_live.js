/*
 * Opt-in live test of the extension's own API client.
 *
 * Requires network access and therefore is NOT part of the offline suite.
 * Assertions use the Bonn stops and address coordinates from the preset.
 *
 * Run from the repository root:
 *   gjs tests/test_api_live.js
 */

const GLib = imports.gi.GLib;
const System = imports.system;

imports.searchPath.unshift('lib');

const PtwApi = imports.ptwApi;

const BASE_URL = 'https://api.transitous.org/api/v1';
const HOME_STOP = 'de-DELFI_de:05314:65206:1:11';
const WORK_STOP = 'de-DELFI_de:05314:61467:2:21';
const HOME_COORDS = { latitude: 50.747772, longitude: 7.125859 };
const WORK_COORDS = { latitude: 50.728320, longitude: 7.084707 };
const SUITE_TIMEOUT_SECONDS = 120;

let passed = 0;
let failed = 0;

/**
 * Record one assertion.
 * @param {string} name Test name.
 * @param {boolean} condition Assertion result.
 * @param {string} [detail] Extra information printed on failure.
 * @returns {void}
 */
function check(name, condition, detail) {
  if (condition) {
    passed++;
    print('  ok    ' + name);
    return;
  }

  failed++;
  print('  FAIL  ' + name + (detail ? '  -> ' + detail : ''));
}

const loop = new GLib.MainLoop(null, false);
const api = new PtwApi.PtwApiClient(BASE_URL, 20);

const steps = [
  /** Reverse geocode around the example work endpoint. */
  next => {
    api.reverseGeocode(WORK_COORDS.latitude, WORK_COORDS.longitude, 3, (error, stops) => {
      if (error) {
        check('reverseGeocode around example work endpoint', false, error.message);
        next();
        return;
      }

      check('reverseGeocode returns stops', stops.length > 0, 'count=' + stops.length);
      check('nearest stop to the example work endpoint is Kaufmannstr.',
        !!stops[0] && stops[0].name.indexOf('Kaufmannstr') >= 0,
        stops[0] ? stops[0].name : 'none');
      next();
    });
  },

  /** Reverse geocode around the example home endpoint. */
  next => {
    api.reverseGeocode(HOME_COORDS.latitude, HOME_COORDS.longitude, 3, (error, stops) => {
      if (error) {
        check('reverseGeocode around example home endpoint', false, error.message);
        next();
        return;
      }

      check('nearest stop to the example home endpoint is Adelheidisstr.',
        !!stops[0] && stops[0].name.indexOf('Adelheidisstr') >= 0,
        stops[0] ? stops[0].name : 'none');
      next();
    });
  },

  /** Departures of the work stop. */
  next => {
    api.stopTimes(WORK_STOP, 5, (error, departures) => {
      if (error) {
        check('stopTimes for Kaufmannstr.', false, error.message);
        next();
        return;
      }

      check('stopTimes returns departures', departures.length > 0, 'count=' + departures.length);
      check('departures carry line/mode and ISO time',
        departures.every(entry => entry.departureIso && (entry.line !== '' || entry.mode !== '')));
      next();
    });
  },

  /** Connections from the work stop to the home stop. */
  next => {
    api.plan(WORK_STOP, HOME_STOP, { numItineraries: 2 }, (error, itineraries) => {
      if (error) {
        check('plan work -> home', false, error.message);
        next();
        return;
      }

      check('plan returns itineraries', itineraries.length > 0, 'count=' + itineraries.length);
      check('first itinerary has legs and duration',
        itineraries[0].legs.length > 0 && itineraries[0].durationSeconds > 0);
      next();
    });
  },

  /** Text search with coordinate bias. */
  next => {
    api.geocode('Adelheidisstr', 3, HOME_COORDS, (error, results) => {
      if (error) {
        check('geocode with bias', false, error.message);
        next();
        return;
      }

      check('biased geocode finds Adelheidisstr.',
        results.length > 0 && results[0].name.indexOf('Adelheidisstr') >= 0,
        results[0] ? results[0].name : 'none');
      next();
    });
  },

  /** A failing request must produce an explicit error. */
  next => {
    const broken = new PtwApi.PtwApiClient('https://example.invalid/api/v1', 5);
    broken.geocode('anything', 1, null, error => {
      check('unresolvable host yields PtwApiError',
        error instanceof PtwApi.PtwApiError,
        error ? error.message : 'no error reported');
      broken.destroy();
      next();
    });
  },
];

let index = 0;

/**
 * Run the next test step.
 * @returns {void}
 */
function runNext() {
  if (index >= steps.length) {
    loop.quit();
    return;
  }

  const step = steps[index++];
  step(runNext);
}

GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, SUITE_TIMEOUT_SECONDS, () => {
  check('live suite finished within ' + SUITE_TIMEOUT_SECONDS + ' s', false, 'timed out');
  loop.quit();
  return false;
});

runNext();
loop.run();
api.destroy();

print('\npassed: ' + passed + ', failed: ' + failed);
if (failed > 0)
  System.exit(1);
