/*
 * Live integration test for PtwService (network access required).
 *
 * Exercises the real service: Gio.Settings -> PtwLocationProvider -> PtwApiClient
 * -> state snapshot -> ptwFormat, without any GNOME Shell UI. Two scenarios are
 * covered:
 *
 *   1. location-mode "fixed" with the Bonn home/work stops: the whole refresh
 *      pipeline must succeed, resolve nearby stops around the example home endpoint and
 *      return departures and connections.
 *   2. location-mode "geoclue" without a location fix: the service must
 *      report an explicit error instead of hanging or silently using fixed
 *      coordinates.
 *
 * Usage (compiled schema directory required, in-memory backend recommended so
 * the user's real settings are not touched):
 *
 *   PTW_SCHEMA_DIR=/tmp/ptw-schemas GSETTINGS_BACKEND=memory \
 *       gjs tests/test_service_live.js
 */

const Gio = imports.gi.Gio;
const GLib = imports.gi.GLib;
const System = imports.system;

imports.searchPath.unshift('lib');

const PtwFormat = imports.ptwFormat;
const PtwService = imports.ptwService;

const SCHEMA_ID = 'org.gnome.shell.extensions.public-transport-widget';
const HOME_STOP = 'Home|Bonn Vilich-Rheindorf Adelheidisstr.|de-DELFI_de:05314:65206:1:11';
const WORK_STOP = 'Work|Bonn Kaufmannstr.|de-DELFI_de:05314:61467:2:21';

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

/**
 * Create a settings object backed by the compiled test schema.
 * @returns {Gio.Settings} Settings object.
 */
function makeSettings() {
  const schemaDir = GLib.getenv('PTW_SCHEMA_DIR');
  if (!schemaDir)
    throw new Error('PTW_SCHEMA_DIR is not set');

  const source = Gio.SettingsSchemaSource.new_from_directory(
    GLib.canonicalize_filename(schemaDir, null),
    Gio.SettingsSchemaSource.get_default(), false);
  const schema = source.lookup(SCHEMA_ID, false);
  if (!schema)
    throw new Error('schema ' + SCHEMA_ID + ' not found in ' + schemaDir);

  return new Gio.Settings({ settings_schema: schema });
}

/**
 * Start the service and block until the first refresh finishes or times out.
 * @param {PtwService.PtwService} service Service instance.
 * @param {number} timeoutSeconds Timeout in seconds.
 * @returns {void}
 */
function runUntilIdle(service, timeoutSeconds, action = () => service.start()) {
  const loop = new GLib.MainLoop(null, false);
  let timeoutId = 0;
  let completed = false;

  const listener = () => {
    const state = service.getState();
    if (!state.loading && state.updatedAt) {
      completed = true;
      if (timeoutId) {
        GLib.source_remove(timeoutId);
        timeoutId = 0;
      }
      loop.quit();
    }
  };

  service.connect(listener);
  timeoutId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, timeoutSeconds, () => {
    timeoutId = 0;
    print('  FAIL  refresh did not finish within ' + timeoutSeconds + ' s');
    failed++;
    loop.quit();
    return false;
  });

  action();
  if (!completed)
    loop.run();
  service.disconnect(listener);
}

const settings = makeSettings();

// --- Scenario 1: fixed coordinates, Bonn stops -------------------------------
print('# scenario 1: fixed coordinates + Bonn home/work stops');
settings.set_string('provider-base-url', 'https://api.transitous.org/api/v1');
settings.set_int('refresh-interval-seconds', 3600);
settings.set_int('request-timeout-seconds', 25);
settings.set_int('departures-per-stop', 3);
settings.set_int('connections-per-pair', 2);
settings.set_int('nearby-stops-count', 2);
settings.set_boolean('show-nearby-departures', true);
settings.set_boolean('show-favourite-departures', true);
settings.set_boolean('show-connections', true);
settings.set_string('location-mode', 'fixed');
settings.set_double('fixed-latitude', 50.747772);
settings.set_double('fixed-longitude', 7.125859);
settings.set_string('home-origin', '50.747772,7.125859');
settings.set_string('work-origin', '50.72832,7.084707');
settings.set_string('home-stop', HOME_STOP);
settings.set_string('work-stop', WORK_STOP);
settings.set_strv('favourite-stops', [HOME_STOP, WORK_STOP]);

{
  const service = new PtwService.PtwService(settings);
  runUntilIdle(service, 60);
  const state = service.getState();

  check('state has errors array', Array.isArray(state.errors));
  check('no state errors', state.errors.length === 0, JSON.stringify(state.errors));
  check('state is not loading', state.loading === false);
  check('state has an update timestamp', !!state.updatedAt);

  check('nearby section present', !!state.nearby);
  if (state.nearby) {
    check('nearby resolved 2 stops',
      state.nearby.stops.length === 2, 'count=' + state.nearby.stops.length);
    check('nearby used the fixed location source',
      !!state.nearby.coordinates && state.nearby.coordinates.source === 'fixed');
    check('nearby errors absent', !state.nearby.error, String(state.nearby.error));

    const firstStop = state.nearby.stops[0];
    if (firstStop) {
      check('nearest stop to the example home endpoint is Adelheidisstr.',
        firstStop.stop.name.indexOf('Adelheidisstr') >= 0, firstStop.stop.name);
      check('nearest stop has departures',
        firstStop.departures.length > 0, 'count=' + firstStop.departures.length);

      const departure = firstStop.departures[0];
      if (departure) {
        const row = PtwFormat.departureRow(departure, Date.now());
        check('departure formats to a row', row.text.length > 0 &&
          row.text.indexOf('min') >= 0 || row.text.indexOf('now') >= 0, row.text);
      }
    }
  }

  check('two favourites configured', state.favourites.length === 2);
  check('favourites have departures',
    state.favourites.every(entry => !entry.error && entry.departures.length > 0),
    JSON.stringify(state.favourites.map(entry => entry.error)));

  check('home coordinates select home to work', imports.ptwBoard.direction(state) === 'home-work');
  check('two connection directions present', state.connections.length === 2);
  if (state.connections.length === 2) {
    check('work -> home label', state.connections[0].label.indexOf('Work') === 0 &&
      state.connections[0].label.indexOf('Home') > 0, state.connections[0].label);
    check('home -> work label', state.connections[1].label.indexOf('Home') === 0 &&
      state.connections[1].label.indexOf('Work') > 0, state.connections[1].label);
  }
  check('connections returned itineraries',
    state.connections.every(entry => !entry.error && entry.itineraries.length > 0),
    JSON.stringify(state.connections.map(entry => entry.error)));

  const connection = state.connections[0];
  if (connection && connection.itineraries.length) {
    const row = PtwFormat.itineraryRow(connection.itineraries[0]);
    check('itinerary formats to a row', row.text.indexOf('\u2192') >= 0, row.text);
  }

  runUntilIdle(service, 60, () => settings.set_string('station-origin', 'work-home'));
  const workState = service.getState();
  check('manual work fetches nearby work stops', workState.nearby && workState.nearby.originKey === 'work-home');
  check('manual work starts with Kaufmannstr.', imports.ptwBoard.stations(workState, 'work-home')[0].name.includes('Kaufmannstr.'));
  check('manual work queries example work endpoint', workState.nearby.coordinates.latitude === 50.72832);
  check('manual work avoids location service', workState.coordinates === null);
  runUntilIdle(service, 60, () => settings.set_string('station-origin', 'home-work'));
  const homeState = service.getState();
  check('manual home fetches nearby home stops', homeState.nearby && homeState.nearby.originKey === 'home-work');
  check('manual home starts with Adelheidisstr.', imports.ptwBoard.stations(homeState, 'home-work')[0].name.includes('Adelheidisstr.'));
  service.stop();
  service.destroy();
}

// --- Scenario 2: GeoClue without a location fix --------------------
print('\n# scenario 2: GeoClue without a location fix (explicit error)');
settings.set_string('station-origin', 'auto');
settings.set_string('location-mode', 'geoclue');
settings.set_int('request-timeout-seconds', 3);
settings.set_boolean('show-favourite-departures', false);
settings.set_boolean('show-connections', false);

{
  const service = new PtwService.PtwService(settings);
  runUntilIdle(service, 30);
  const state = service.getState();

  const hasLocationError = state.errors.some(message => message.indexOf('Location:') === 0);
  check('GeoClue failure is reported explicitly', hasLocationError,
    JSON.stringify(state.errors));
  check('nearby section carries the error',
    !!state.nearby && !!state.nearby.error, JSON.stringify(state.nearby));
  check('state finished loading', state.loading === false);

  service.stop();
  service.destroy();
}

// --- Scenario 3: notification orchestration with a deterministic planner ---
print('\n# scenario 3: evening check cadence (stubbed address planner)');
settings.set_boolean('show-connections', true);
settings.set_string('station-origin', 'work-home');
settings.set_boolean('alert-enabled', true);
settings.set_int('alert-start-hour', 0);
settings.set_double('alert-last-check', 0);
settings.set_string('alert-last-trip', '');
settings.set_string('alert-consented-provider', settings.get_string('provider-base-url'));
{
  const service = new PtwService.PtwService(settings);
  const state = { errors: [], connections: [], alert: null };
  let requests = 0;
  let completed = 0;
  const now = Date.now();
  const iso = minute => new Date(now + minute * 60000).toISOString();
  const api = {
    plan(from, to, options, callback) {
      requests++;
      check('address planner gets work and home coordinates',
        from === settings.get_string('work-origin') && to === settings.get_string('home-origin'));
      check('planner starts at least ten minutes after check', Date.parse(options.time) >= now + 10 * 60000);
      callback(null, [{ startIso: iso(15), endIso: iso(40), transfers: 0,
        legs: [
          { mode: 'WALK', line: '', tripId: null, cancelled: false, startIso: iso(15), endIso: iso(20) },
          { mode: 'BUS', line: '607', tripId: 'trip', fromName: 'Kaufmannstr.', fromStopId: 'stop', scheduledStartIso: iso(20), cancelled: false,
            startIso: iso(20), endIso: iso(35) },
          { mode: 'WALK', line: '', tripId: null, cancelled: false, startIso: iso(35), endIso: iso(40) },
        ] }]);
    },
  };
  service._completeRefresh = () => { completed++; };
  service._finishWithAlert(api, state, service._generation);
  check('qualifying journey published for notification', state.alert && state.alert.durationMinutes === 25);
  check('alert attempt timestamp persisted', settings.get_double('alert-last-check') >= now);
  service._finishWithAlert(api, state, service._generation);
  check('regular refresh does not repeat the thirty-minute check', requests === 1 && completed === 2);
  service.destroy();
}

// --- Scenario 4: deterministic per-endpoint polling cadence ---
print('\n# scenario 4: shared polling caches (stubbed API and clock)');
settings.set_boolean('alert-enabled', false);
settings.set_int('refresh-interval-seconds', 120);
settings.set_int('journey-refresh-interval-seconds', 600);
settings.set_int('nearby-refresh-interval-seconds', 600);
settings.set_int('nearby-movement-metres', 100);
{
  const { TimedCache } = imports.ptwCache;
  const service = new PtwService.PtwService(settings);
  let clock = 0;
  const now = 1766314800000;
  service._departuresCache = new TimedCache(() => clock, () => now + clock);
  service._journeyCache = new TimedCache(() => clock, () => now + clock);
  service._nearbyCache = new TimedCache(() => clock, () => now + clock);
  service._priorityCache = new TimedCache(() => clock, () => now + clock);
  settings.set_string('priority-stop', 'Centre|Bonn Hbf|test-hbf');
  const home = imports.ptwFormat.parseStopSpec(HOME_STOP);
  const work = imports.ptwFormat.parseStopSpec(WORK_STOP);
  const calls = { plans: 0, geocodes: 0, departures: 0, priority: 0 };
  const api = {
    plan(from, to, options, callback) {
      calls.plans++;
      callback(null, [], { from: { id: from }, to: { id: to } });
    },
    reverseGeocode(lat, lon, count, callback) {
      calls.geocodes++;
      callback(null, [{ id: work.id, name: work.name, latitude: lat, longitude: lon }]);
    },
    hubArrivals(id, time, window, callback) {
      calls.priority++;
      callback(null, []);
    },
    stopTimes(id, count, callback) {
      calls.departures++;
      callback(null, []);
    },
  };
  const position = { latitude: 50.72832, longitude: 7.084707, source: 'geoclue' };
  const refresh = (point = position) => {
    const state = { errors: [], connections: [], favourites: [], nearby: null };
    service._fetchConnections(api, state, () => {});
    service._fetchFavourites(api, state, () => {});
    service._fetchNearby(api, state, point, 'auto', () => {});
    service._fetchPriorityArrivals(api, state, () => {});
    return state;
  };
  const initial = refresh();
  check('initial queries use two plans and one nearby lookup', calls.plans === 2 && calls.geocodes === 1);
  check('one hub arrival query covers all displayed stops', calls.priority === 1);
  check('favourite and nearby sharing stop ID use one stop-time query', calls.departures === 2);
  clock += 30000;
  const early = refresh();
  check('early refresh performs no requests', calls.plans === 2 && calls.geocodes === 1 && calls.departures === 2);
  check('cache retains actual journey check timestamp', early.connections[0].checkedAt === initial.connections[0].checkedAt);
  check('cache retains actual stop check timestamp', early.favourites[0].checkedAt === initial.favourites[0].checkedAt);
  clock = 120000;
  refresh();
  check('two-minute refresh requests only stop times', calls.departures === 4 && calls.plans === 2 && calls.geocodes === 1 && calls.priority === 1);
  clock = 240000;
  refresh(Object.assign({}, position, { latitude: position.latitude + 0.0001 }));
  check('small position movement does not requery nearby stations', calls.geocodes === 1);
  clock = 360000;
  refresh(Object.assign({}, position, { latitude: position.latitude + 0.002 }));
  check('significant movement re-resolves nearby stations', calls.geocodes === 2);
  clock = 600000;
  refresh();
  check('ten-minute refresh makes two new journey queries', calls.plans === 4);
  check('central arrival index refreshes once after ten minutes', calls.priority === 2);
  service.destroy();
}

// --- Scenario 5: rain notification stays available even if no route fits ---
print('\n# scenario 5: rain journey deadline and fallback warning');
settings.set_boolean('weather-enabled', true);
settings.set_string('station-origin', 'work-home');
settings.set_boolean('show-connections', true);
settings.set_string('alert-consented-provider', settings.get_string('provider-base-url'));
{
  const service = new PtwService.PtwService(settings);
  const now = Date.now();
  const iso = minute => new Date(now + minute * 60000).toISOString();
  const event = { start: now + 50 * 60000, end: now + 65 * 60000, rate: 10 };
  const makeJourney = arrival => ({
    startIso: iso(15), endIso: iso(arrival), transfers: 0,
    legs: [
      { mode: 'WALK', line: '', tripId: null, cancelled: false, startIso: iso(15), endIso: iso(20) },
      { mode: 'BUS', line: '607', tripId: 'rain-trip', cancelled: false, fromStopId: 'sample',
        fromName: 'Sample stop', scheduledStartIso: iso(20), startIso: iso(20), endIso: iso(arrival - 5) },
      { mode: 'WALK', line: '', tripId: null, cancelled: false, startIso: iso(arrival - 5), endIso: iso(arrival) },
    ],
  });
  const state = { rainAlert: null, errors: [], connections: [] };
  let completed = 0;
  const api = { plan(from, to, options, callback) { callback(null, [makeJourney(40)]); } };
  service._planBeforeRain(api, state, service._generation, event, () => { completed++; });
  check('rain recommendation arrives before the five-minute buffer', state.rainAlert.candidate &&
    state.rainAlert.candidate.end <= event.start - 5 * 60000);
  const lateApi = { plan(from, to, options, callback) { callback(null, [makeJourney(47)]); } };
  service._planBeforeRain(lateApi, state, service._generation, event, () => { completed++; });
  check('rain warning retained if route arrives too late', !!state.rainAlert && state.rainAlert.candidate === null);
  check('both route checks completed', completed === 2);
  service.destroy();
}

print('\npassed: ' + passed + ', failed: ' + failed);
if (failed > 0)
  System.exit(1);
