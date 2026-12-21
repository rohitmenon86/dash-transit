/*
 * Pure parsing and formatting helpers for the Public Transport Widget.
 *
 * This module imports nothing from GNOME Shell so that it can be loaded and
 * tested headlessly (see tests/test_ptwFormat.js).
 *
 * Note: GJS legacy modules only export top-level `var` and `function`
 * declarations, therefore classes and constants that must be importable are
 * declared with `var`.
 */

/** Human readable labels for MOTIS / GTFS mode values. */
var MODE_LABELS = {
  BUS: 'Bus',
  TRAM: 'Tram',
  SUBWAY: 'U-Bahn',
  SUBURBAN: 'S-Bahn',
  METRO: 'S-Bahn',
  RAIL: 'Train',
  REGIONAL_RAIL: 'Regional train',
  REGIONAL_FAST_RAIL: 'Regional express',
  HIGHSPEED_RAIL: 'High-speed train',
  LONG_DISTANCE: 'Long-distance train',
  NIGHT_RAIL: 'Night train',
  FERRY: 'Ferry',
  CABLE_CAR: 'Cable car',
  FUNICULAR: 'Funicular',
  GONDOLA: 'Gondola',
  AERIAL_LIFT: 'Aerial lift',
  TROLLEYBUS: 'Trolleybus',
  MONORAIL: 'Monorail',
  COACH: 'Coach',
  AIRPLANE: 'Plane',
  WALK: 'Walk',
  BIKE: 'Bike',
  CAR: 'Car',
  ODM: 'On-demand',
  TRANSIT: 'Transit',
};

/**
 * Small transit pictogram for a provider mode.
 * @param {string} mode MOTIS transport mode.
 * @returns {string} Icon glyph.
 */
function modeIcon(mode) {
  switch (mode) {
    case 'BUS': case 'TROLLEYBUS': case 'COACH': case 'ODM': return '🚌';
    case 'TRAM': return '🚋';
    case 'SUBWAY': return '🚇';
    case 'METRO': case 'SUBURBAN': case 'RAIL': case 'REGIONAL_RAIL':
    case 'REGIONAL_FAST_RAIL': case 'HIGHSPEED_RAIL':
    case 'LONG_DISTANCE': case 'NIGHT_RAIL': return '🚆';
    case 'WALK': return '🚶';
    case 'BIKE': return '🚲';
    case 'FERRY': return '⛴';
    default: return '•';
  }
}

/** @returns {string|null} Bundled asset name for a normalized mode. */
function modeAsset(mode) {
  switch (mode) {
    case 'BUS': case 'TROLLEYBUS': case 'COACH': case 'ODM': return 'bus.png';
    case 'TRAM': return 'tram.png';
    case 'SUBWAY': return 'subway.png';
    case 'METRO': case 'SUBURBAN': return 'suburban.png';
    case 'RAIL': case 'REGIONAL_RAIL': case 'REGIONAL_FAST_RAIL':
    case 'HIGHSPEED_RAIL': case 'LONG_DISTANCE': case 'NIGHT_RAIL': return 'train.png';
    default: return null;
  }
}

/**
 * Apply an explicitly configured visual correction to a provider route ID.
 * Keep raw service modes intact for journey evaluation and cancellation handling.
 * @param {Object} entry Normalized departure or leg.
 * @param {?Gio.Settings} settings Optional widget settings.
 * @returns {string} Display mode.
 */
function displayMode(entry, settings = null) {
  if (!settings || !('routeId' in entry) || !entry.routeId)
    return entry.mode;
  const provider = settings.get_string('provider-base-url');
  for (const rule of settings.get_strv('route-mode-overrides')) {
    const [url, id, mode] = rule.split('|');
    if (url === provider && id === entry.routeId &&
        Object.prototype.hasOwnProperty.call(MODE_LABELS, mode))
      return mode;
  }
  return entry.mode;
}

/**
 * Pad a number to two digits.
 * @param {number} value Number to pad.
 * @returns {string} Zero padded string.
 */
function _pad2(value) {
  return (value < 10 ? '0' : '') + value;
}

/**
 * Translate a MOTIS mode value to a display label.
 * @param {string} mode Mode value, e.g. "BUS", "SUBURBAN".
 * @returns {string} Display label; unknown modes are returned uppercased.
 */
function modeLabel(mode) {
  if (!mode)
    return MODE_LABELS.TRANSIT;

  const key = String(mode).toUpperCase();
  if (Object.prototype.hasOwnProperty.call(MODE_LABELS, key))
    return MODE_LABELS[key];

  return key;
}

/**
 * Parse an ISO-8601 timestamp into a Date.
 * @param {string|null} iso ISO-8601 timestamp.
 * @returns {Date|null} Parsed date or null when missing/invalid.
 */
function parseDate(iso) {
  if (!iso)
    return null;

  const date = new Date(iso);
  if (isNaN(date.getTime()))
    return null;

  return date;
}

/**
 * Format an ISO timestamp as local wall clock time (HH:MM).
 * @param {string|null} iso ISO-8601 timestamp.
 * @returns {string} Local time or "--:--" when the timestamp is unusable.
 */
function formatClock(iso) {
  const date = parseDate(iso);
  if (!date)
    return '--:--';

  return _pad2(date.getHours()) + ':' + _pad2(date.getMinutes());
}

/**
 * Whole minutes between now and an ISO timestamp (floored).
 * @param {string|null} iso ISO-8601 timestamp.
 * @param {number} nowMs Current time in milliseconds since the epoch.
 * @returns {number|null} Minutes until the timestamp, or null when invalid.
 */
function minutesUntil(iso, nowMs) {
  const date = parseDate(iso);
  if (!date)
    return null;

  return Math.floor((date.getTime() - nowMs) / 60000);
}

/**
 * Format a countdown such as "3 min", "now" or the wall clock time.
 * @param {string|null} iso ISO-8601 timestamp.
 * @param {number} nowMs Current time in milliseconds since the epoch.
 * @returns {string} Countdown label.
 */
function formatCountdown(iso, nowMs) {
  const minutes = minutesUntil(iso, nowMs);
  if (minutes === null)
    return '--';

  if (minutes <= 0)
    return 'now';

  if (minutes > 90)
    return formatClock(iso);

  return minutes + ' min';
}

/**
 * Format a duration given in seconds.
 * @param {number|null} seconds Duration in seconds.
 * @returns {string} Duration such as "21 min" or "1 h 05".
 */
function formatDuration(seconds) {
  if (seconds === null || seconds === undefined || isNaN(seconds))
    return '--';

  const totalMinutes = Math.round(seconds / 60);
  if (totalMinutes < 60)
    return totalMinutes + ' min';

  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return hours + ' h ' + _pad2(minutes);
}

/**
 * Format the number of transfers.
 * @param {number} count Number of transfers.
 * @returns {string} Label such as "direct", "1 change", "2 changes".
 */
function transferLabel(count) {
  if (!count || count <= 0)
    return 'direct';

  return count === 1 ? '1 change' : count + ' changes';
}

/**
 * Parse a "label|stop name|stop id" specification.
 * @param {string|null} spec Stop specification.
 * @returns {{label: string, name: string, id: string}|null} Parsed spec or null.
 */
function parseStopSpec(spec) {
  if (!spec)
    return null;

  const parts = String(spec).split('|');
  if (parts.length !== 3)
    return null;

  const label = parts[0].trim();
  const name = parts[1].trim();
  const id = parts[2].trim();
  if (!id)
    return null;

  return {
    label: label || name || id,
    name: name || id,
    id: id,
  };
}

/**
 * Build a "label|stop name|stop id" specification.
 * @param {string} label User visible label.
 * @param {string} name Stop name.
 * @param {string} stopId Provider specific stop id.
 * @returns {string} Serialised specification.
 * @throws {Error} When the stop id is missing.
 */
function formatStopSpec(label, name, stopId) {
  if (!stopId)
    throw new Error('formatStopSpec: stop id is required');

  return [label || '', name || '', stopId].join('|');
}

/**
 * Format a leg as "Bus 66" (mode plus line) or just the mode label.
 * @param {{mode: string, line: string}} leg Normalised leg.
 * @returns {string} Display label.
 */
function lineLabel(leg, settings = null) {
  const mode = leg && leg.mode ? modeLabel(displayMode(leg, settings)) : MODE_LABELS.TRANSIT;
  if (leg && leg.line)
    return mode + ' ' + leg.line;

  return mode;
}

/**
 * Build the display fields for one departure.
 * @param {{line: string, mode: string, headsign: string, departureIso: string,
 *          realtime: boolean, cancelled: boolean}} entry Normalised departure.
 * @param {number} nowMs Current time in milliseconds since the epoch.
 * @returns {{title: string, subtitle: string, countdown: string, notes: string[],
 *            text: string}} Display fields.
 */
function departureRow(entry, nowMs) {
  const line = entry.line || modeLabel(entry.mode);
  const destination = entry.headsign || '';
  const countdown = formatCountdown(entry.departureIso, nowMs);

  const notes = [];
  if (entry.cancelled)
    notes.push('cancelled');
  if (!entry.realtime)
    notes.push('scheduled');

  const text = line + (destination ? ' \u2192 ' + destination : '') +
    ' \u2013 ' + countdown +
    (notes.length ? ' (' + notes.join(', ') + ')' : '');

  return {
    title: line,
    subtitle: destination,
    countdown: countdown,
    notes: notes,
    text: text,
  };
}

/**
 * Build the display fields for one connection (itinerary).
 * @param {{startIso: string, endIso: string, durationSeconds: number,
 *          transfers: (number|null), legs: Array}} itinerary Normalised itinerary.
 * @returns {{timeRange: string, duration: string, transferText: string,
 *            lines: string[], text: string}} Display fields.
 */
function itineraryRow(itinerary) {
  const legs = itinerary.legs || [];
  const transitLegs = legs.filter(leg => leg.mode !== 'WALK' && leg.mode !== 'BIKE');
  const lines = transitLegs.map(leg => lineLabel(leg));

  const departure = formatClock(itinerary.startIso);
  const arrival = formatClock(itinerary.endIso);
  const duration = formatDuration(itinerary.durationSeconds);
  const transfers = typeof itinerary.transfers === 'number'
    ? itinerary.transfers
    : Math.max(0, transitLegs.length - 1);

  let text = departure + ' \u2192 ' + arrival + ' \u00b7 ' + duration +
    ' \u00b7 ' + transferLabel(transfers);
  if (lines.length)
    text += ' \u00b7 ' + lines.join(' \u2192 ');
  else
    text += ' \u00b7 walk only';

  return {
    timeRange: departure + ' \u2192 ' + arrival,
    duration: duration,
    transferText: transferLabel(transfers),
    lines: lines,
    text: text,
  };
}
