/** Evening commute eligibility, door-to-door request and notification selection. */
const Board = imports.ptwBoard;
const Format = imports.ptwFormat;

/**
 * Check whether the user is in the work-to-home context.
 * @param {Gio.Settings} settings Widget preferences.
 * @param {Object} state Service snapshot.
 * @returns {boolean} Whether evening routing is enabled at work.
 */
function workSelected(settings, state) {
  if (!settings.get_boolean('show-connections'))
    return false;
  const origin = settings.get_string('station-origin');
  return origin === 'work-home' || (origin === 'auto' && Board.direction(state) === 'work-home');
}

/** @returns {boolean} Whether regular evening notifications are enabled at work. */
function atWork(settings, state) {
  return settings.get_boolean('alert-enabled') && workSelected(settings, state);
}

/**
 * Time until the next eligible check, including the evening start time.
 * @param {Gio.Settings} settings Widget preferences.
 * @param {Object} state Service snapshot.
 * @param {number} nowMs Current time.
 * @returns {?number} Seconds to next check, or null outside work context.
 */
function secondsUntilCheck(settings, state, nowMs) {
  if (!atWork(settings, state))
    return null;
  const evening = new Date(nowMs);
  evening.setHours(settings.get_int('alert-start-hour'), 0, 0, 0);
  const last = settings.get_double('alert-last-check');
  const next = last + settings.get_int('alert-interval-minutes') * 60000;
  return Math.max(0, Math.ceil((Math.max(evening.getTime(), next) - nowMs) / 1000));
}

/**
 * Validate the authorized address planner request.
 * @param {Gio.Settings} settings Widget preferences.
 * @param {number} nowMs Current time.
 * @returns {Object} Planner parameters, including preparation time.
 */
function request(settings, nowMs) {
  const provider = settings.get_string('provider-base-url');
  if (settings.get_string('alert-consented-provider') !== provider)
    throw new Error('Enable evening alerts again to authorize the current provider in Preferences.');

  // Both addresses must be explicitly configured. The journey must include
  // walking from the work address and walking to the home address.
  function address(key) {
    const parts = settings.get_string(key).split(',').map(part => part.trim());
    const lat = Number(parts[0]);
    const lon = Number(parts[1]);
    if (parts.length !== 2 || parts.some(part => !part) ||
        !Number.isFinite(lat) || Math.abs(lat) > 90 ||
        !Number.isFinite(lon) || Math.abs(lon) > 180)
      throw new Error('Configure valid Home and Work origin coordinates in Preferences.');
    return lat + ',' + lon;
  }
  return {
    from: address('work-origin'),
    to: address('home-origin'),
    options: {
      time: new Date(nowMs + settings.get_int('alert-ready-minutes') * 60000).toISOString(),
      numItineraries: settings.get_int('alert-search-count'),
    },
  };
}

/**
 * Select the earliest arriving eligible journey in the next check window.
 * @param {Array<Object>} journeys Normalised door-to-door itineraries.
 * @param {Gio.Settings} settings Widget preferences.
 * @param {number} nowMs Current time at response.
 * @param {Object} [options] Optional rain arrival deadline and boarding deduplication override.
 * @returns {?Object} A suitable journey with walking and boarding details.
 */
function select(journeys, settings, nowMs, options = {}) {
  const earliest = nowMs + settings.get_int('alert-ready-minutes') * 60000;
  const latest = earliest + settings.get_int('alert-interval-minutes') * 60000;
  const maxDuration = settings.get_int('alert-max-duration-minutes') * 60000;
  const maxTransfers = settings.get_int('alert-max-transfers');
  const lastTrip = settings.get_string('alert-last-trip');
  const deadline = 'deadline' in options ? options.deadline : Infinity;
  const ignoreLastTrip = 'ignoreLastTrip' in options && options.ignoreLastTrip;
  const candidates = [];

  // Evaluate the planned departure from the street address, not the bus
  // departure. Duration includes walking, transfers and waiting.
  for (const journey of journeys) {
    const start = Date.parse(journey.startIso);
    const end = Date.parse(journey.endIso);
    if (!Number.isFinite(start) || !Number.isFinite(end) ||
        end > deadline ||
        start < earliest || start > latest || end <= start || end - start > maxDuration)
      continue;

    const legs = journey.legs;
    if (!legs.length || legs.some(leg => leg.cancelled))
      continue;
    const transit = legs.filter(leg => leg.tripId || (leg.mode !== 'WALK' && leg.line));
    const transfers = Math.max(transit.length - 1, journey.transfers || 0);
    if (!transit.length || transfers > maxTransfers)
      continue;

    const first = transit[0];
    const boarding = Date.parse(first.startIso);
    if (!Number.isFinite(boarding) || boarding < start)
      continue;
    const trip = [first.tripId || first.line, first.fromStopId || first.fromName,
      first.scheduledStartIso || first.startIso].join('|');
    if (!ignoreLastTrip && trip === lastTrip)
      continue;

    // Sum actual routed walking legs using their timestamps.
    const walking = legs.filter(leg => leg.mode === 'WALK');
    const walkSeconds = leg => (Date.parse(leg.endIso) - Date.parse(leg.startIso)) / 1000;
    if (walking.some(leg => !Number.isFinite(walkSeconds(leg)) || walkSeconds(leg) < 0))
      continue;
    const initialWalk = legs.slice(0, legs.indexOf(first))
      .filter(leg => leg.mode === 'WALK').reduce((sum, leg) => sum + walkSeconds(leg), 0);
    candidates.push({
      trip, start, end, transfers, first, transit,
      initialWalkMinutes: Math.ceil(initialWalk / 60),
      totalWalkMinutes: Math.ceil(walking.reduce((sum, leg) => sum + walkSeconds(leg), 0) / 60),
      durationMinutes: Math.ceil((end - start) / 60000),
    });
  }

  candidates.sort((a, b) => a.end - b.end || a.durationMinutes - b.durationMinutes);
  return candidates.length ? candidates[0] : null;
}

/**
 * Compose a notification with time to leave, walk, board and arrive.
 * @param {Object} candidate Selected journey.
 * @returns {string} Notification body.
 */
function message(candidate, settings = null) {
  const leave = Format.formatClock(new Date(candidate.start).toISOString());
  const board = Format.formatClock(candidate.first.startIso);
  const arrival = Format.formatClock(new Date(candidate.end).toISOString());
  const lines = candidate.transit.map(leg => Format.lineLabel(leg, settings)).join(' → ');
  return 'Leave work at ' + leave + '. Walk ' + candidate.initialWalkMinutes + ' min to ' +
    candidate.first.fromName + ', board ' + Format.lineLabel(candidate.first, settings) + ' at ' + board +
    '.\n' + lines + ' · Home at ' + arrival + ' · ' + candidate.durationMinutes +
    ' min · ' + Format.transferLabel(candidate.transfers) + ' · ' +
    candidate.totalWalkMinutes + ' min walking';
}
