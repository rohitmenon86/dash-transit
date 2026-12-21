/** Desktop presentation logic shared by the station list and commute card. */

const Format = imports.ptwFormat;

/** @param {Object} point Geographic coordinates. @returns {boolean} Validity. */
function _valid(point) {
  return !!point && 'latitude' in point && 'longitude' in point && Number.isFinite(point.latitude) && Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) && Math.abs(point.longitude) <= 180;
}

/** @param {Object} a Origin. @param {Object} b Destination. @returns {?number} Great-circle metres. */
function distance(a, b) {
  if (!_valid(a) || !_valid(b))
    return null;

  const rad = Math.PI / 180;
  const h = Math.sin((b.latitude - a.latitude) * rad / 2) ** 2 +
    Math.cos(a.latitude * rad) * Math.cos(b.latitude * rad) *
    Math.sin((b.longitude - a.longitude) * rad / 2) ** 2;
  return 2 * 6371000 * Math.asin(Math.sqrt(Math.min(1, h)));
}

/** @param {Object} state Service snapshot. @returns {?string} Direction, or null if ambiguous. */
function direction(state) {
  for (const pair of state.connections) {
    if (!('endpoints' in pair) || !pair.endpoints)
      continue;
    const from = distance(state.coordinates, pair.endpoints.from);
    const to = distance(state.coordinates, pair.endpoints.to);
    if (from === null || to === null || from === to)
      continue;
    if (from < to)
      return pair.key;
    return pair.key === 'home-work' ? 'work-home' : 'home-work';
  }
  return null;
}

/**
 * Coordinates of the explicitly selected departure endpoint.
 * @param {Object} state Service snapshot.
 * @param {string} key Journey direction.
 * @param {?Gio.Settings} settings Optional configured address coordinates.
 * @returns {?Object} Geographic origin.
 */
function origin(state, key, settings = null) {
  // A blank coordinate setting explicitly selects the configured stop.
  const address = settings ? settings.get_string(key === 'home-work' ? 'home-origin' : 'work-origin').trim() : '';
  if (address) {
    const parts = address.split(',').map(part => part.trim());
    if (parts.length !== 2 || parts.some(part => !part))
      return null;
    const point = { latitude: Number(parts[0]), longitude: Number(parts[1]) };
    return _valid(point) ? point : null;
  }
  const pair = state.connections.find(entry => entry.key === key);
  if (pair && pair.endpoints && _valid(pair.endpoints.from))
    return pair.endpoints.from;
  const reverse = state.connections.find(entry =>
    entry.key === (key === 'home-work' ? 'work-home' : 'home-work'));
  return reverse && reverse.endpoints && _valid(reverse.endpoints.to) ?
    reverse.endpoints.to : null;
}

/**
 * Determine the active journey direction and priority from the actual
 * upcoming itineraries. The earliest-arriving journey establishes whether
 * the central station is relevant, using its traversed stops and hub arrivals.
 * @param {Object} state Service snapshot.
 * @param {string} key Selected origin.
 * @param {Object|null} priority Configured central station and arrivals.
 * @param {number} earliest Minimum boarding time.
 * @returns {Object} Destination label, usable first legs and hub relevance.
 */
function commuteContext(state, key, priority, earliest) {
  const selected = key === 'auto' ? direction(state) : key;
  if (!selected)
    return { label: null, firstLegs: [], useHub: true };
  const label = selected === 'work-home' ? 'Toward Home' : 'Toward Work';
  const pair = state.connections.find(connection => connection.key === selected);
  const available = pair && 'itineraries' in pair ? pair.itineraries : [];
  const candidates = [];
  for (const journey of available) {
    const legs = journey.legs || [];
    if (!legs.length || legs.some(leg => 'cancelled' in leg && leg.cancelled))
      continue;
    const first = legs.find(leg => 'tripId' in leg && leg.tripId);
    if (!first || !Number.isFinite(Date.parse(first.startIso)) || Date.parse(first.startIso) < earliest ||
        !Number.isFinite(Date.parse(first.endIso)) || Date.parse(first.endIso) <= earliest ||
        !Number.isFinite(Date.parse(journey.endIso)) || Date.parse(journey.endIso) <= earliest)
      continue;
    candidates.push({ journey, first });
  }
  candidates.sort((a, b) => Date.parse(a.journey.endIso) - Date.parse(b.journey.endIso));
  const best = candidates.length ? candidates[0].journey : null;

  // A station must be on the actual journey segment. Merely being on the
  // full route of a vehicle, beyond its planned alighting stop, is insufficient.
  let useHub = false;
  if (best && priority && !priority.error) {
    const hub = priority.hub;
    const sameHub = point => point.id === hub.id || point.name === hub.name;
    useHub = best.legs.some(leg => {
      const stops = 'stops' in leg ? leg.stops : [
        { id: 'fromStopId' in leg ? leg.fromStopId : null, name: leg.fromName },
        { id: 'toStopId' in leg ? leg.toStopId : null, name: leg.toName },
      ];
      if (stops.some(sameHub))
        return true;
      if (!('tripId' in leg) || !leg.tripId)
        return false;
      const start = Date.parse(leg.startIso), end = Date.parse(leg.endIso);
      return priority.arrivals.some(arrival => arrival.tripId === leg.tripId &&
        Date.parse(arrival.arrivalIso) >= start && Date.parse(arrival.arrivalIso) <= end);
    });
  }
  return { label, firstLegs: candidates.map(candidate => candidate.first), useHub };
}

/**
 * Merge nearby and favourite stops and sort by distance from the active origin.
 * @param {Object} state Service snapshot.
 * @param {string} [key] Explicit direction or "auto".
 * @param {?Gio.Settings} settings Optional configured address coordinates and departure limit.
 * @param {number} nowMs Current time for departure lead filtering.
 * @returns {Array<Object>} Rows ordered by distance, unknown distances last.
 */
function stations(state, key = 'auto', settings = null, nowMs = Date.now()) {
  const manual = key !== 'auto';
  const position = manual ? origin(state, key, settings) : state.coordinates;
  const favourites = new Set(state.favourites.filter(f => f.spec).map(f => f.spec.id));
  const result = new Map();
  const earliest = settings ? nowMs + settings.get_int('minimum-departure-minutes') * 60000 : null;

  // Match a trip only if it arrives at the hub after the displayed boarding
  // time. Trips departing the hub in the opposite direction do not qualify.
  const hubTimes = new Map();
  const priority = 'priority' in state ? state.priority : null;
  const commute = commuteContext(state, key, priority, earliest === null ? nowMs : earliest);
  if (priority && !priority.error) {
    for (const arrival of priority.arrivals) {
      const time = Date.parse(arrival.arrivalIso);
      if (Number.isFinite(time))
        hubTimes.set(arrival.tripId, Math.max(time, hubTimes.get(arrival.tripId) || 0));
    }
  }
  function isPriority(entry) {
    return 'tripId' in entry && hubTimes.has(entry.tripId) &&
      hubTimes.get(entry.tripId) > Date.parse(entry.departureIso);
  }
  function grouping(entries, stop) {
    const matching = entries.filter(entry => 'tripId' in entry && entry.tripId &&
      commute.firstLegs.some(leg => leg.tripId === entry.tripId &&
        Date.parse(entry.departureIso) < Date.parse(leg.endIso) &&
        !(stop && 'toStopId' in leg && stop.id === leg.toStopId)));
    const remaining = entries.filter(entry => !matching.includes(entry));
    // When the chosen journey stays on one side of the centre, do not rank
    // unrelated hub-bound departures ahead of routes toward the destination.
    const atHub = priority && stop && (stop.id === priority.hub.id || stop.name === priority.hub.name);
    const preferred = commute.useHub && !atHub ? remaining.filter(isPriority) : [];
    return {
      matching, preferred,
      ordered: matching.concat(preferred, remaining.filter(entry => !preferred.includes(entry))),
    };
  }

  // Nearby geocodes provide station coordinates. Favourite-only rows use
  // coordinates of the departure platform returned by the same provider.
  function add(entry, stop) {
    const id = stop ? stop.id : entry.raw;
    const existing = result.get(id);
    const active = entry.departures.filter(d => !d.cancelled);
    const eligible = earliest === null ? active : active.filter(entry =>
      Date.parse(entry.departureIso) >= earliest);
    const { matching, preferred, ordered: departures } = grouping(eligible, stop);
    const platform = entry.departures.find(d => 'position' in d && _valid(d.position));
    const endpoint = state.connections.flatMap(pair =>
      'endpoints' in pair && pair.endpoints ? [pair.endpoints.from, pair.endpoints.to] : [])
      .find(point => _valid(point) && point.id === id);
    const point = _valid(stop) ? stop : endpoint || (platform && platform.position);
    const metres = distance(position, point);
    if (existing) {
      if (!existing.departures.length && departures.length) {
        existing.departures = departures;
        existing.priorityDepartures = preferred;
        existing.commuteDepartures = matching;
        existing.error = null;
        existing.cancelled = false;
      }
      return;
    }
    result.set(id, {
      id,
      name: stop ? stop.name : entry.raw,
      starred: !!stop && favourites.has(stop.id),
      metres,
      range: metres === null ? '' : metres < 1000 ? Math.round(metres) + ' m' :
        (metres / 1000).toFixed(1) + ' km',
      error: entry.error,
      departures,
      commuteDepartures: matching,
      commuteName: commute.label,
      priorityDepartures: preferred,
      priorityName: priority && !priority.error ? priority.hub.name : null,
      cancelled: entry.departures.length > 0 && active.length === 0,
    });
  }

  // Never mix nearby stops from the previous origin into the new view.
  const nearbyKey = state.nearby && 'originKey' in state.nearby ? state.nearby.originKey : 'auto';
  if (state.nearby && nearbyKey === key)
    state.nearby.stops.forEach(s => add(s, s.stop));
  state.favourites.forEach(f => add(f, f.spec));
  return Array.from(result.values()).sort((a, b) =>
    (a.metres === null ? Infinity : a.metres) - (b.metres === null ? Infinity : b.metres));
}

/**
 * Choose the closest stop with a departure that can accommodate the walking
 * estimate and minimum lead. Search first for a confirmed boarding from
 * the planned journey, then fall back to nearby relevant departures.
 * @param {Array<Object>} rows Station rows with distance and departures.
 * @param {Gio.Settings} settings Walking speed, detour factor and time margin.
 * @param {number} nowMs Current epoch milliseconds.
 * @returns {?Object} Selected departure, station and estimated walking minutes.
 */
function trayDeparture(rows, settings, nowMs = Date.now()) {
  const speed = settings.get_double('tray-walking-speed');
  const factor = settings.get_double('tray-walking-distance-factor');
  const margin = settings.get_int('tray-walking-buffer-minutes') * 60000;
  const minimum = settings.get_int('minimum-departure-minutes') * 60000;
  const known = rows.filter(row => Number.isFinite(row.metres) && row.metres >= 0)
    .sort((a, b) => a.metres - b.metres);

  // The straight-line distance is available even when no walking router
  // is queried. The factor and margin make this an estimate, not a guarantee.
  let fallback = null;
  for (const row of known) {
    const walkMs = row.metres * factor / speed * 1000;
    const earliest = nowMs + Math.max(minimum, walkMs + margin);
    const reachable = entry => !entry.cancelled && Date.parse(entry.departureIso) >= earliest;
    const soonest = entries => {
      const eligible = entries.filter(reachable)
        .sort((a, b) => Date.parse(a.departureIso) - Date.parse(b.departureIso));
      return eligible.length ? eligible[0] : null;
    };
    const planned = soonest('commuteDepartures' in row ? row.commuteDepartures : []);
    if (planned) {
      // Rows are sorted by distance, so this is the nearest reachable stop
      // actually serving an upcoming journey to the selected destination.
      return { departure: planned, station: row, walkingMinutes: Math.ceil(walkMs / 60000), journeyMatch: true };
    }
    const departure = soonest(row.priorityDepartures) || soonest(row.departures);
    if (!fallback && departure)
      fallback = { departure, station: row, walkingMinutes: Math.ceil(walkMs / 60000), journeyMatch: false };
  }

  return fallback;
}

/** @param {Object} entry Departure. @returns {string} Signed live difference in minutes. */
function delay(entry) {
  if (!entry.realtime || !entry.scheduledIso)
    return '';
  const minutes = Math.round((Date.parse(entry.departureIso) - Date.parse(entry.scheduledIso)) / 60000);
  return minutes ? '(' + (minutes > 0 ? '+' : '') + minutes + ')' : '';
}

/** @param {Object} journey Normalised journey. @returns {Object} Journey display fields. */
function journeyRow(journey) {
  return {
    start: Format.formatClock(journey.startIso),
    end: Format.formatClock(journey.endIso),
    duration: Format.formatDuration(journey.durationSeconds),
    legs: journey.legs.map(leg => Format.lineLabel(leg)),
  };
}
