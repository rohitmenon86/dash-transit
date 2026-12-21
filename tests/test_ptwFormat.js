/*
 * Offline unit tests for ptwFormat and the normalisation helpers of ptwApi.
 *
 * Uses the real API responses captured in tests/fixtures (see README.md for
 * how they were recorded) so the tests need no network access.
 *
 * Run from the repository root:
 *   gjs tests/test_ptwFormat.js
 */

const GLib = imports.gi.GLib;
const System = imports.system;

imports.searchPath.unshift('lib');

const PtwApi = imports.ptwApi;
const PtwFormat = imports.ptwFormat;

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
 * Record an equality assertion.
 * @param {string} name Test name.
 * @param {*} actual Actual value.
 * @param {*} expected Expected value.
 * @returns {void}
 */
function checkEqual(name, actual, expected) {
  check(name, actual === expected,
    'expected ' + JSON.stringify(expected) + ', got ' + JSON.stringify(actual));
}

/**
 * Read a file as UTF-8 text.
 * @param {string} path File path relative to the repository root.
 * @returns {string} File contents.
 */
function readText(path) {
  const result = GLib.file_get_contents(path);
  if (!result[0])
    throw new Error('cannot read fixture ' + path);

  return imports.byteArray.toString(result[1]);
}

/**
 * Read and parse a JSON fixture.
 * @param {string} path File path relative to the repository root.
 * @returns {Object} Parsed JSON.
 */
function readJson(path) {
  return JSON.parse(readText(path));
}

/** @param {string} title Section title. */
function section(title) {
  print('\n# ' + title);
}

section('stop spec parsing');
{
  const spec = PtwFormat.parseStopSpec('Work|Bonn Kaufmannstr.|de-DELFI_de:05314:61467:2:21');
  check('parses label', !!spec && spec.label === 'Work', JSON.stringify(spec));
  check('parses name', !!spec && spec.name === 'Bonn Kaufmannstr.');
  check('keeps colons in stop id', !!spec && spec.id === 'de-DELFI_de:05314:61467:2:21');

  checkEqual('empty string is invalid', PtwFormat.parseStopSpec(''), null);
  checkEqual('missing third field is invalid', PtwFormat.parseStopSpec('a|b'), null);
  checkEqual('missing stop id is invalid', PtwFormat.parseStopSpec('a|b|'), null);
  checkEqual('empty label falls back to name',
    PtwFormat.parseStopSpec('|Bonn Hbf|id:1').label, 'Bonn Hbf');

  checkEqual('formatStopSpec', PtwFormat.formatStopSpec('Home', 'Bonn Hbf', 'id:1'),
    'Home|Bonn Hbf|id:1');

  let threw = false;
  try {
    PtwFormat.formatStopSpec('Home', 'Bonn Hbf', '');
  } catch (error) {
    threw = true;
  }
  check('formatStopSpec rejects empty stop id', threw);
}

section('mode labels');
{
  checkEqual('BUS', PtwFormat.modeLabel('BUS'), 'Bus');
  checkEqual('SUBURBAN', PtwFormat.modeLabel('SUBURBAN'), 'S-Bahn');
  checkEqual('SUBWAY', PtwFormat.modeLabel('SUBWAY'), 'U-Bahn');
  checkEqual('TRAM', PtwFormat.modeLabel('TRAM'), 'Tram');
  checkEqual('unknown mode is uppercased', PtwFormat.modeLabel('teleport'), 'TELEPORT');
  checkEqual('missing mode falls back to Transit', PtwFormat.modeLabel(''), 'Transit');
}

section('countdown formatting');
{
  const iso = '2026-12-21T13:05:00Z';
  const departure = new Date(iso).getTime();

  checkEqual('4 minutes before departure', PtwFormat.formatCountdown(iso, departure - 4 * 60000), '4 min');
  checkEqual('floor keeps 3 min at 3.5 min', PtwFormat.formatCountdown(iso, departure - 3.5 * 60000), '3 min');
  checkEqual('30 seconds before departure', PtwFormat.formatCountdown(iso, departure - 30000), 'now');
  checkEqual('after departure', PtwFormat.formatCountdown(iso, departure + 60000), 'now');
  checkEqual('far future shows clock time',
    PtwFormat.formatCountdown(iso, departure - 100 * 60000), PtwFormat.formatClock(iso));
  checkEqual('unusable timestamp', PtwFormat.formatCountdown(null, departure), '--');
  checkEqual('minutesUntil exact', PtwFormat.minutesUntil(iso, departure), 0);

  const clock = PtwFormat.formatClock(iso);
  check('clock is zero padded HH:MM', /^\d{2}:\d{2}$/.test(clock), clock);
  checkEqual('invalid clock', PtwFormat.formatClock('not-a-date'), '--:--');
}

section('duration and transfers');
{
  checkEqual('1260 s', PtwFormat.formatDuration(1260), '21 min');
  checkEqual('3900 s', PtwFormat.formatDuration(3900), '1 h 05');
  checkEqual('0 s', PtwFormat.formatDuration(0), '0 min');
  checkEqual('missing duration', PtwFormat.formatDuration(null), '--');

  checkEqual('0 transfers', PtwFormat.transferLabel(0), 'direct');
  checkEqual('1 transfer', PtwFormat.transferLabel(1), '1 change');
  checkEqual('2 transfers', PtwFormat.transferLabel(2), '2 changes');
}

section('departures from fixture stoptimes_kaufmannstr.json');
{
  const raw = readJson('tests/fixtures/stoptimes_kaufmannstr.json');
  const departures = PtwApi.normalizeStopTimes(raw.stopTimes);

  check('fixture yields departures', departures.length > 0, 'count=' + departures.length);
  check('all departures have a valid ISO timestamp',
    departures.every(entry => !isNaN(new Date(entry.departureIso).getTime())));
  check('all departures have line or mode',
    departures.every(entry => entry.line !== '' || entry.mode !== ''));
  check('departures are sorted ascending',
    departures.every((entry, index) => index === 0 ||
      new Date(departures[index - 1].departureIso).getTime() <= new Date(entry.departureIso).getTime()));

  const first = departures[0];
  const nowMs = new Date(first.departureIso).getTime() - 4 * 60000;
  const row = PtwFormat.departureRow(first, nowMs);

  checkEqual('countdown is 4 min', row.countdown, '4 min');
  check('text starts with the line', row.text.indexOf(row.title) === 0, row.text);
  check('text contains the countdown', row.text.indexOf('4 min') > 0, row.text);

  const scheduled = PtwFormat.departureRow({
    line: 'X',
    mode: 'BUS',
    headsign: 'Somewhere',
    departureIso: first.departureIso,
    realtime: false,
    cancelled: true,
  }, nowMs);
  check('scheduled flag is reported', scheduled.notes.indexOf('scheduled') >= 0,
    JSON.stringify(scheduled.notes));
  check('cancelled flag is reported', scheduled.notes.indexOf('cancelled') >= 0,
    JSON.stringify(scheduled.notes));
}

section('connections from fixture plan_kaufmannstr_to_adelheidisstr.json');
{
  const raw = readJson('tests/fixtures/plan_kaufmannstr_to_adelheidisstr.json');
  const itineraries = PtwApi.normalizeItineraries(raw.itineraries);

  check('fixture yields itineraries', itineraries.length > 0, 'count=' + itineraries.length);
  check('itineraries are sorted ascending',
    itineraries.every((entry, index) => index === 0 ||
      new Date(itineraries[index - 1].startIso).getTime() <= new Date(entry.startIso).getTime()));

  const first = itineraries[0];
  check('itinerary has legs', first.legs.length > 0, 'legs=' + first.legs.length);
  check('itinerary has duration', first.durationSeconds > 0, String(first.durationSeconds));
  check('itinerary timestamps are valid',
    !isNaN(new Date(first.startIso).getTime()) && !isNaN(new Date(first.endIso).getTime()));

  const row = PtwFormat.itineraryRow(first);
  check('text contains arrow', row.text.indexOf('\u2192') >= 0, row.text);
  check('text contains duration', row.text.indexOf('min') >= 0 || row.text.indexOf(' h ') >= 0, row.text);
  check('transfer label is sensible',
    row.transferText === 'direct' || row.transferText.indexOf('change') >= 0, row.transferText);

  const walkOnly = PtwFormat.itineraryRow({
    startIso: '2026-12-21T13:00:00Z',
    endIso: '2026-12-21T13:10:00Z',
    durationSeconds: 600,
    transfers: 0,
    legs: [{ mode: 'WALK', line: '', headsign: '', fromName: 'A', toName: 'B' }],
  });
  check('walk-only itinerary is labelled', walkOnly.text.indexOf('walk only') > 0, walkOnly.text);
}

section('reverse-geocode fixture reverse_geocode_kaufmannstr.json');
{
  const raw = readJson('tests/fixtures/reverse_geocode_kaufmannstr.json');
  check('nearest stop to work coordinates is Bonn Kaufmannstr.',
    raw[0].name === 'Bonn Kaufmannstr.', raw[0].name);
  check('nearest stop has an id', !!raw[0].id);
  check('nearest stop has coordinates',
    typeof raw[0].lat === 'number' && typeof raw[0].lon === 'number');
}

section('geocode fixture geocode_adelheidisstr.json');
{
  const raw = readJson('tests/fixtures/geocode_adelheidisstr.json');
  check('biased geocode finds Adelheidisstr.',
    raw[0].name === 'Bonn Vilich-Rheindorf Adelheidisstr.', raw[0].name);
  check('geocode returns the expected stop id',
    raw[0].id === 'de-DELFI_de:05314:65206:1:11', raw[0].id);
}

section('desktop direction and station rows');
{
  const board = imports.ptwBoard;
  const raw = readJson('tests/fixtures/plan_adelheidisstr_to_kaufmannstr.json');
  const home = PtwApi.normalizeLocation(raw.from);
  const work = PtwApi.normalizeLocation(raw.to);
  const endpoints = { from: home, to: work };
  const state = { connections: [{ key: 'home-work', endpoints }], coordinates: home };
  checkEqual('home starts at home', board.direction(state), 'home-work');
  state.coordinates = work;
  checkEqual('work starts at work', board.direction(state), 'work-home');
  // Public stop coordinates from the recorded Bonn responses.
  state.coordinates = { latitude: 50.747772, longitude: 7.125859 };
  checkEqual('Example Adelheidisstr. position selects home', board.direction(state), 'home-work');
  state.coordinates = { latitude: 50.728320, longitude: 7.084707 };
  checkEqual('Example Kaufmannstr. position selects work', board.direction(state), 'work-home');
  state.coordinates = null;
  checkEqual('no fix requires manual choice', board.direction(state), null);
  state.coordinates = home;
  checkEqual('missing provider position', board.direction({ coordinates: home,
    connections: [{ endpoints: { from: work, to: null } }] }), null);
  checkEqual('zero distance', board.distance(home, home), 0);
  const journey = PtwApi.normalizeItineraries(raw.itineraries)[0];
  checkEqual('one segment per leg', board.journeyRow(journey).legs.length, journey.legs.length);

  const dep = PtwApi.normalizeStopTime({ routeColor: '123abc', realTime: true,
    place: { cancelled: false, departure: '2026-12-21T12:03:00Z', scheduledDeparture: '2026-12-21T12:00:00Z' } });
  checkEqual('live delay', board.delay(dep), '(+3)');
  checkEqual('route colour', dep.colour, '123abc');
  checkEqual('reject CSS injection', PtwApi.normalizeStopTime({ realTime: false, routeColor: ';', place: { cancelled: false } }).colour, null);
  const cancelled = PtwApi.normalizeStopTime({ realTime: false, place: { cancelled: true } });
  state.nearby = { stops: [{ stop: home, departures: [cancelled, dep] }] };
  state.favourites = [{ spec: home, departures: [] }, { spec: work, departures: [cancelled] }];
  const rows = board.stations(state);
  checkEqual('shared stop listed once', rows.length, 2);
  check('shared stop has star and distance', rows[0].starred && rows[0].range === '0 m');
  checkEqual('skip cancellation', rows[0].departures[0], dep);
  check('all cancelled', rows[1].cancelled);

  const hub = { id: 'hub', name: 'Bonn Hbf', latitude: 50.731956, longitude: 7.0973644 };
  const makeDeparture = point => Object.assign({}, dep, { position: point });
  state.favourites = [
    { spec: { id: home.id, name: home.name }, departures: [makeDeparture(home)] },
    { spec: { id: hub.id, name: hub.name }, departures: [makeDeparture(hub)] },
    { spec: { id: work.id, name: work.name }, departures: [makeDeparture(work)] },
  ];
  state.nearby.originKey = 'home-work';
  checkEqual('manual work sorts favourites by work distance',
    board.stations(state, 'work-home').map(row => row.id).join(','),
    [work.id, hub.id, home.id].join(','));
  checkEqual('manual home sorts favourites by home distance',
    board.stations(state, 'home-work')[0].id, home.id);
  check('manual work uses departure coordinates for favourites',
    board.stations(state, 'work-home')[1].metres > 0);
  const addressSettings = { get_int: () => 0, get_string: key => key === 'work-origin' ?
    '50.728100,7.084700' : '50.747900,7.125900' };
  const addressRows = board.stations(state, 'work-home', addressSettings, Date.parse(dep.departureIso));
  check('work distance uses configured address coordinates',
    addressRows[0].id === work.id && addressRows[0].metres > 0);
  checkEqual('invalid address does not silently select stop origin',
    board.origin(state, 'work-home', { get_string: () => 'bad' }), null);
  checkEqual('manual work does not retain previous nearby-only stops',
    board.stations(Object.assign({}, state, { favourites: [] }), 'work-home').length, 0);
}

section('minimum departure lead');
{
  const board = imports.ptwBoard;
  const now = Date.parse('2026-12-21T17:00:00Z');
  const stop = { id: 'test', name: 'Test station' };
  const makeDeparture = minutes => PtwApi.normalizeStopTime({
    realTime: true, mode: 'BUS', routeShortName: '1',
    place: { departure: new Date(now + minutes * 60000).toISOString(), cancelled: false },
  });
  const state = { connections: [], coordinates: null, nearby: null, favourites: [
    { spec: stop, departures: [0, 4, 5, 6, 8, 10].map(makeDeparture) },
  ] };
  const rows = board.stations(state, 'auto', { get_int: () => 5 }, now);
  checkEqual('only departures at least five minutes away are listed',
    rows[0].departures.length, 4);
  checkEqual('exactly five minutes is eligible',
    rows[0].departures[0].departureIso, new Date(now + 5 * 60000).toISOString());
  checkEqual('minimum lead rechecked after display refresh',
    board.stations(state, 'auto', { get_int: () => 5 }, now + 60000)[0].departures.length, 3);
}

section('evening commute alerts');
{
  const Alerts = imports.ptwAlerts;
  const now = new Date(2026, 11, 21, 18, 0).getTime();
  const values = {
    'alert-enabled': true, 'show-connections': true, 'station-origin': 'work-home',
    'alert-start-hour': 18, 'alert-interval-minutes': 30, 'alert-ready-minutes': 10,
    'alert-max-duration-minutes': 35, 'alert-max-transfers': 1, 'alert-search-count': 6,
    'alert-last-check': 0, 'alert-last-trip': '',
    'provider-base-url': 'https://example.invalid/api/v1',
    'alert-consented-provider': 'https://example.invalid/api/v1',
    'work-origin': '50.7,7.08', 'home-origin': '50.74,7.12',
  };
  const settings = { get_boolean: k => values[k], get_string: k => values[k],
    get_int: k => values[k], get_double: k => values[k] };
  const state = { connections: [] };
  const iso = minute => new Date(now + minute * 60000).toISOString();
  const makeLeg = (mode, line, from, to, start, end, extra = {}) => Object.assign({
    mode, routeShortName: line, from: { name: from }, to: { name: to },
    startTime: iso(start), endTime: iso(end), scheduledStartTime: iso(start),
  }, extra);
  const journey = PtwApi.normalizeItinerary({ startTime: iso(13), endTime: iso(39),
    transfers: 1, legs: [
      makeLeg('WALK', '', 'START', 'Kaufmannstr.', 13, 18),
      makeLeg('BUS', '607', 'Kaufmannstr.', 'Colmantstr./Hbf', 18, 21, { tripId: 'trip1' }),
      makeLeg('WALK', '', 'Colmantstr./Hbf', 'Bonn Hbf', 21, 27),
      makeLeg('BUS', '66', 'Bonn Hbf', 'Adelheidisstr.', 27, 36, { tripId: 'trip2' }),
      makeLeg('WALK', '', 'Adelheidisstr.', 'END', 36, 39),
    ] });
  checkEqual('before 18:00 no check', Alerts.secondsUntilCheck(settings, state, now - 60000), 60);
  checkEqual('18:00 Work check is due', Alerts.secondsUntilCheck(settings, state, now), 0);
  values['alert-last-check'] = now;
  checkEqual('next check thirty minutes later', Alerts.secondsUntilCheck(settings, state, now + 5 * 60000), 25 * 60);
  values['station-origin'] = 'home-work';
  checkEqual('Home selection disables checks', Alerts.secondsUntilCheck(settings, state, now), null);
  values['station-origin'] = 'work-home';
  checkEqual('preparation included in query time', Alerts.request(settings, now).options.time, iso(10));
  const result = Alerts.select([journey], settings, now);
  checkEqual('26-minute walk-inclusive journey qualifies', result.durationMinutes, 26);
  checkEqual('walk to first boarding is five minutes', result.initialWalkMinutes, 5);
  checkEqual('walking total includes transfer and destination', result.totalWalkMinutes, 14);
  check('notification has leave and arrival times', Alerts.message(result).includes('Leave work at 18:13') && Alerts.message(result).includes('Home at 18:39'));
  checkEqual('insufficient preparation time rejected', Alerts.select([journey], settings, now + 4 * 60000), null);
  checkEqual('journeys over 35 minutes rejected', Alerts.select([Object.assign({}, journey, { endIso: iso(50) })], settings, now), null);
  checkEqual('two transfers rejected', Alerts.select([Object.assign({}, journey, { transfers: 2 })], settings, now), null);
  const cancelledLegs = journey.legs.map((leg, index) => Object.assign({}, leg, { cancelled: index === 1 }));
  checkEqual('cancelled journey rejected', Alerts.select([Object.assign({}, journey, { legs: cancelledLegs })], settings, now), null);
  values['alert-last-trip'] = result.trip;
  checkEqual('same boarding not notified again', Alerts.select([journey], settings, now), null);
  values['alert-consented-provider'] = '';
  let denied = false;
  try { Alerts.request(settings, now); } catch (error) { denied = true; }
  check('changed provider requires consent', denied);
}

section('timed API cache');
{
  const { TimedCache } = imports.ptwCache;
  let now = 0;
  const cache = new TimedCache(() => now, () => 1000000 + now);
  let calls = 0;
  let complete;
  let received = [];
  const fetch = cb => { calls++; complete = cb; };
  const receive = (args, checkedAt) => received.push([args, checkedAt]);
  cache.request('stop', 120, fetch, receive);
  cache.request('stop', 120, fetch, receive);
  checkEqual('duplicate in-flight stop request coalesced', calls, 1);
  complete(null, ['departures']);
  checkEqual('both callers receive result', received.length, 2);
  now = 119999;
  cache.request('stop', 120, fetch, receive);
  checkEqual('cached request within expiry does not fetch', calls, 1);
  checkEqual('cached check time is original', received[2][1], 1000000);
  now = 120000;
  cache.request('stop', 120, fetch, receive);
  checkEqual('expiry triggers fresh provider request', calls, 2);
  complete(new Error('provider failed'), null);
  now += 1000;
  cache.request('stop', 120, fetch, receive);
  checkEqual('provider errors throttle retry', calls, 2);
  checkEqual('error remains explicit on cache hit', received[4][0][0].message, 'provider failed');
  cache.clear();
  cache.request('stop', 120, fetch, receive);
  checkEqual('provider change invalidates cache', calls, 3);
  complete(null, []);
}

section('transport icons and actual central-station direction');
{
  const board = imports.ptwBoard;
  const now = Date.parse('2026-12-21T17:00:00Z');
  const stop = { id: 'test', name: 'Test station' };
  const makeDeparture = (tripId, minute, destination) => PtwApi.normalizeStopTime({
    tripId, realTime: true, mode: 'BUS', routeShortName: '607', headsign: destination,
    place: { departure: new Date(now + minute * 60000).toISOString(), cancelled: false },
  });
  const a = makeDeparture('away', 6, 'Other suburb');
  const b = makeDeparture('via-hbf', 9, 'Further destination');
  const c = makeDeparture('past-hbf', 8, 'Terminus');
  const state = {
    connections: [], coordinates: null, nearby: null,
    priority: { hub: { id: 'hbf', name: 'Bonn Hbf' }, error: null, arrivals: [
      { tripId: 'via-hbf', arrivalIso: new Date(now + 12 * 60000).toISOString() },
      { tripId: 'past-hbf', arrivalIso: new Date(now + 4 * 60000).toISOString() },
    ] },
    favourites: [{ spec: stop, departures: [a, c, b] }],
  };
  const row = board.stations(state, 'auto', { get_int: () => 5 }, now)[0];
  checkEqual('trips passing Hbf prioritized even with different headsign', row.departures[0].tripId, 'via-hbf');
  checkEqual('arrival before boarding does not match inbound direction', row.priorityDepartures.length, 1);
  checkEqual('other departures retain chronological order', row.departures[1].tripId, 'away');
  state.favourites[0].spec = state.priority.hub;
  checkEqual('departures at the hub itself are not inbound priority',
    board.stations(state, 'auto', { get_int: () => 5 }, now)[0].priorityDepartures.length, 0);
  check('all four transport icons differ', new Set(['BUS', 'TRAM', 'SUBWAY', 'REGIONAL_RAIL']
    .map(PtwFormat.modeIcon)).size === 4);
}

section('pre-rain weather forecast');
{
  const Weather = imports.ptwWeather;
  const Alerts = imports.ptwAlerts;
  const now = new Date(2026, 11, 21, 16, 0).getTime();
  const values = {
    'weather-enabled': true, 'show-connections': true, 'station-origin': 'work-home',
    'weather-start-hour': 16, 'weather-check-interval-minutes': 15,
    'weather-lookahead-minutes': 60, 'weather-heavy-rain-rate': 7.5,
    'weather-last-check': 0, 'weather-last-alert-start': 0, 'weather-last-alert-end': 0,
    'weather-provider-url': 'https://api.open-meteo.com/v1',
    'weather-consented-provider': 'https://api.open-meteo.com/v1',
    'work-origin': '50.731956,7.0973644', 'home-origin': '50.738205,7.1278625',
    'alert-ready-minutes': 10, 'alert-interval-minutes': 30,
    'alert-max-duration-minutes': 35, 'alert-max-transfers': 1, 'alert-last-trip': '',
  };
  const settings = { get_boolean: k => values[k], get_string: k => values[k],
    get_int: k => values[k], get_double: k => values[k] };
  const state = { connections: [] };
  checkEqual('weather check starts at 16:00 local time', Weather.secondsUntilCheck(settings, state, now - 60000), 60);
  checkEqual('first forecast check is due at 16:00', Weather.secondsUntilCheck(settings, state, now), 0);
  values['weather-last-check'] = now;
  checkEqual('next forecast check is 15 minutes later', Weather.secondsUntilCheck(settings, state, now), 900);
  values['station-origin'] = 'home-work';
  checkEqual('Home selection disables weather checks', Weather.secondsUntilCheck(settings, state, now), null);
  values['station-origin'] = 'work-home';

  const request = Weather.request(settings);
  check('forecast receives only rounded coordinates, deduplicated to one cell',
    request.params.latitude === '50.7' && request.params.longitude === '7.1' && request.count === 1);
  values['weather-consented-provider'] = '';
  let denied = false;
  try { Weather.request(settings); } catch (error) { denied = true; }
  check('weather provider consent is required', denied);

  // The timestamps denote the END of each 15-minute accumulation interval.
  const raw = {
    minutely_15_units: { rain: 'mm', showers: 'mm' },
    minutely_15: {
      time: [0, 15, 30, 45, 60, 75, 90].map(minutes => (now + minutes * 60000) / 1000),
      rain: [0, 0, 0, 1, 2, 0, 0],
      showers: [0, 0, 0, 0.875, 0, 0, 0],
    },
  };
  const intervals = Weather.normalizeForecast(raw, 1);
  const event = Weather.selectEpisode(intervals, settings, now);
  checkEqual('exact 7.5 mm/h threshold is eligible; onset is interval start', event.start, now + 30 * 60000);
  checkEqual('adjacent heavy intervals combine as one event', event.end, now + 60 * 60000);
  checkEqual('peak rain rate uses fifteen-minute rain plus showers', event.rate, 8);
  checkEqual('already ongoing rain is not a pre-rain alert', Weather.selectEpisode(intervals, settings, now + 35 * 60000), null);
  values['weather-last-alert-start'] = event.start;
  values['weather-last-alert-end'] = event.end;
  checkEqual('notified rain event is suppressed', Weather.selectEpisode(intervals, settings, now), null);
  const shifted = Object.assign({}, event, { start: event.start + 15 * 60000, end: event.end + 15 * 60000 });
  check('overlapping forecast update also suppressed', Weather.alreadyAlerted(settings, shifted));
  let invalid = false;
  try {
    Weather.normalizeForecast(Object.assign({}, raw, { minutely_15: Object.assign({}, raw.minutely_15, { rain: [null] }) }), 1);
  } catch (error) { invalid = true; }
  check('missing rain data is an explicit failure', invalid);
  check('weather notification identifies forecast source', Weather.message({ event, candidate: null }, now).includes('open-meteo.com'));

  const iso = minute => new Date(now + minute * 60000).toISOString();
  const journey = {
    startIso: iso(12), endIso: iso(32), transfers: 0,
    legs: [
      { mode: 'WALK', line: '', tripId: null, cancelled: false, startIso: iso(12), endIso: iso(17) },
      { mode: 'BUS', line: '607', tripId: 'trip-rain', cancelled: false, fromStopId: 'stop',
        fromName: 'Kaufmannstr.', scheduledStartIso: iso(17), startIso: iso(17), endIso: iso(30) },
      { mode: 'WALK', line: '', tripId: null, cancelled: false, startIso: iso(30), endIso: iso(32) },
    ],
  };
  checkEqual('rain deadline excludes journey arriving after the required margin',
    Alerts.select([journey], settings, now, { deadline: now + 25 * 60000 }), null);
  check('journey before forecast deadline is accepted',
    !!Alerts.select([journey], settings, now, { deadline: now + 40 * 60000 }));
}

section('bundled vehicle icons');
{
  const icons = {
    BUS: 'bus.png', TRAM: 'tram.png', SUBWAY: 'subway.png',
    METRO: 'suburban.png', SUBURBAN: 'suburban.png', REGIONAL_RAIL: 'train.png',
  };
  Object.keys(icons).forEach(mode => checkEqual('mode asset ' + mode, PtwFormat.modeAsset(mode), icons[mode]));
  for (const asset of new Set(Object.values(icons))) {
    check('bundled icon exists: ' + asset, GLib.file_test('icons/' + asset, GLib.FileTest.IS_REGULAR));
  }
}

section('provider-specific vehicle display correction');
{
  const provider = 'https://api.transitous.org/api/v1';
  const routeId = 'de-DELFI_de:vrs:66:103_3';
  const settings = { get_string: () => provider,
    get_strv: () => [provider + '|' + routeId + '|SUBWAY'] };
  const entry = PtwApi.normalizeStopTime({ routeId, routeShortName: '66', mode: 'BUS',
    realTime: true, place: { departure: '2026-12-21T17:10:00Z' } });
  checkEqual('provider source mode is preserved', entry.mode, 'BUS');
  checkEqual('confirmed regular Stadtbahn 66 shows blue U', PtwFormat.displayMode(entry, settings), 'SUBWAY');
  const replacement = Object.assign({}, entry, { routeId: 'de-DELFI_de:vrs:BE66:103_3', line: 'BE66' });
  checkEqual('replacement bus keeps bus icon', PtwFormat.displayMode(replacement, settings), 'BUS');
  checkEqual('same numbered route from another provider remains unchanged',
    PtwFormat.displayMode(entry, { get_string: () => 'https://other.invalid', get_strv: settings.get_strv }), 'BUS');
  checkEqual('journey text uses the explicit display correction', PtwFormat.lineLabel(entry, settings), 'U-Bahn 66');
}

section('distance-aware tray selection');
{
  const board = imports.ptwBoard;
  const now = Date.parse('2026-12-21T17:00:00Z');
  const config = {
    'tray-walking-speed': 1.2, 'tray-walking-distance-factor': 1.3,
    'tray-walking-buffer-minutes': 1, 'minimum-departure-minutes': 5,
  };
  const settings = { get_int: key => config[key], get_double: key => config[key] };
  const entry = (line, minutes) => ({
    line, departureIso: new Date(now + minutes * 60000).toISOString(), cancelled: false,
  });
  const station = (id, metres, departures, priorityDepartures = []) => ({
    id, name: id, metres, departures, priorityDepartures,
  });
  const nearOther = entry('605', 6);
  const nearCentre = entry('66', 12);
  const farCentre = entry('608', 7);
  const near = station('near', 120, [nearCentre, nearOther], [nearCentre]);
  const far = station('far', 900, [farCentre], [farCentre]);
  let selected = board.trayDeparture([far, near], settings, now);
  checkEqual('closest reachable station beats earlier farther departure', selected.station.id, 'near');
  checkEqual('centre service preferred at selected station', selected.departure.line, '66');
  checkEqual('walking estimate incorporates distance factor and speed', selected.walkingMinutes, 3);
  const tooSoon = entry('66', 5);
  const later = entry('605', 14);
  selected = board.trayDeparture([station('walk', 600, [tooSoon, later], [tooSoon])], settings, now);
  checkEqual('unreachable centre departure excluded in favour of feasible local departure', selected.departure.line, '605');
  selected = board.trayDeparture([station('near', 120, [entry('1', 4)]), station('far', 350, [entry('2', 10)])], settings, now);
  checkEqual('next closest station used when first station has no eligible departure', selected.station.id, 'far');
  checkEqual('unknown distance is not silently treated as reachable',
    board.trayDeparture([station('unknown', null, [entry('3', 10)])], settings, now), null);
  checkEqual('five-minute minimum applies even at the stop',
    board.trayDeparture([station('here', 0, [entry('4', 4)])], settings, now), null);
  const cancelled = Object.assign(entry('66', 15), { cancelled: true });
  checkEqual('cancelled service is excluded', board.trayDeparture([station('near', 100, [cancelled])], settings, now), null);
}

section('journey-aware grouping on the same side of the centre');
{
  const board = imports.ptwBoard;
  const now = Date.parse('2026-12-21T17:00:00Z');
  const iso = minute => new Date(now + minute * 60000).toISOString();
  const values = {
    'minimum-departure-minutes': 5, 'tray-walking-speed': 1.2,
    'tray-walking-distance-factor': 1.3, 'tray-walking-buffer-minutes': 1,
  };
  const settings = { get_int: k => values[k], get_double: k => values[k],
    get_string: () => '' };
  const makeDeparture = (tripId, minute, line) => PtwApi.normalizeStopTime({
    tripId, realTime: true, mode: 'BUS', routeShortName: line,
    place: { departure: iso(minute), cancelled: false },
  });
  const a = { id: 'near', name: 'Nearby public stop', latitude: 50.731, longitude: 7.09 };
  const b = { id: 'farther', name: 'Farther public stop', latitude: 50.732, longitude: 7.09 };
  const hub = { id: 'hbf', name: 'Central station' };
  const endpoints = { from: a, to: { id: 'destination', name: 'Other public stop', latitude: 50.733, longitude: 7.09 } };
  const trip = (tripId, viaHub, endMinute, boarding = b) => PtwApi.normalizeItinerary({
    startTime: iso(12), endTime: iso(endMinute), legs: [{
      mode: 'BUS', routeShortName: '1', tripId,
      startTime: iso(12), endTime: iso(endMinute),
      from: { stopId: boarding.id, name: boarding.name },
      to: { stopId: endpoints.to.id, name: endpoints.to.name },
      intermediateStops: viaHub ? [{ stopId: hub.id, name: hub.name }] : [],
    }],
  });
  const inbound = makeDeparture('hub-bound', 6, '9');
  const local = makeDeparture('local', 12, '1');
  const state = {
    coordinates: a, nearby: null,
    connections: [{ key: 'work-home', from: a, to: endpoints.to, endpoints,
      itineraries: [trip('local', false, 24), trip('slowViaHub', true, 39)] }],
    priority: { hub, error: null, arrivals: [
      { tripId: 'hub-bound', arrivalIso: iso(18) },
      { tripId: 'local', arrivalIso: iso(35) },
    ] },
    favourites: [{ spec: a, departures: [inbound] }, { spec: b, departures: [local] }],
  };

  let rows = board.stations(state, 'work-home', settings, now);
  checkEqual('same-side journey does not prioritize unrelated hub-bound service', rows[0].priorityDepartures.length, 0);
  checkEqual('service continuing to the hub after planned alighting matches actual journey', rows[1].commuteDepartures[0].tripId, 'local');
  checkEqual('fastest homeward journey avoids hub despite slower hub alternative', rows[1].priorityDepartures.length, 0);
  let selected = board.trayDeparture(rows, settings, now);
  checkEqual('tray chooses slightly farther reachable stop serving home journey', selected.station.id, b.id);
  checkEqual('tray chooses confirmed journey service', selected.departure.tripId, 'local');
  state.connections[0].itineraries = [trip('local', true, 24)];
  rows = board.stations(state, 'work-home', settings, now);
  checkEqual('hub-bound grouping remains when actual journey traverses the hub', rows[0].priorityDepartures[0].tripId, 'hub-bound');
  checkEqual('intermediate hub stop retained by itinerary normalization',
    state.connections[0].itineraries[0].legs[0].stops[1].id, 'hbf');
  state.connections[0].itineraries[0].legs[0].startIso = iso(4);
  rows = board.stations(state, 'work-home', settings, now);
  checkEqual('journey departing before the minimum lead does not establish hub relevance', rows[0].priorityDepartures.length, 0);
  checkEqual('expired journey cannot establish a commute match', rows[1].commuteDepartures.length, 0);
  state.connections[0].itineraries = [];
  rows = board.stations(state, 'work-home', settings, now);
  checkEqual('no verified commute plan does not assume the hub is relevant', rows[0].priorityDepartures.length, 0);
  selected = board.trayDeparture(rows, settings, now);
  checkEqual('general nearby fallback is identified as such', selected.journeyMatch, false);
}

print('\npassed: ' + passed + ', failed: ' + failed);
if (failed > 0)
  System.exit(1);
