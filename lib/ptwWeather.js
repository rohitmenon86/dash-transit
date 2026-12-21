/** Open-Meteo rain forecasts and pre-rain commute notification policy. */
const Soup = imports.gi.Soup;
const Alerts = imports.ptwAlerts;
const Api = imports.ptwApi;
const Format = imports.ptwFormat;

// Open-Meteo's minutely_15 values are backward-looking 15-minute sums.
const STEP_MINUTES = 15;
const STEP_MS = STEP_MINUTES * 60000;

/** @returns {boolean} Rain notifications are enabled in the user's Work context. */
function atWork(settings, state) {
  return settings.get_boolean('weather-enabled') && Alerts.workSelected(settings, state);
}

/**
 * Determine when the next forecast check is due.
 * @param {Object} settings Widget preferences.
 * @param {Object} state Service snapshot.
 * @param {number} now Current epoch milliseconds.
 * @returns {?number} Seconds until check, or null outside Work.
 */
function secondsUntilCheck(settings, state, now) {
  if (!atWork(settings, state))
    return null;
  const start = new Date(now);
  start.setHours(settings.get_int('weather-start-hour'), 0, 0, 0);
  const next = settings.get_double('weather-last-check') +
    settings.get_int('weather-check-interval-minutes') * 60000;
  return Math.max(0, Math.ceil((Math.max(start.getTime(), next) - now) / 1000));
}

/**
 * Construct an explicitly consented forecast request with coarse coordinates.
 * @param {Object} settings Widget preferences.
 * @returns {Object} Provider URL, query parameters and expected location count.
 */
function request(settings) {
  const baseUrl = settings.get_string('weather-provider-url');
  if (baseUrl !== settings.get_string('weather-consented-provider'))
    throw new Error('Enable rain alerts again to authorize the forecast provider.');

  const places = ['work-origin', 'home-origin'].map(key => {
    const parts = settings.get_string(key).split(',').map(p => p.trim());
    const lat = Number(parts[0]);
    const lon = Number(parts[1]);
    if (parts.length !== 2 || parts.some(p => !p) ||
        !Number.isFinite(lat) || Math.abs(lat) > 90 ||
        !Number.isFinite(lon) || Math.abs(lon) > 180)
      throw new Error('Configure both Home and Work origin coordinates for rain alerts.');
    // Exact residential or work coordinates never leave this function.
    return lat.toFixed(1) + ',' + lon.toFixed(1);
  });
  const distinct = Array.from(new Set(places)).map(place => place.split(','));
  const lookahead = settings.get_int('weather-lookahead-minutes');
  return {
    baseUrl,
    count: distinct.length,
    params: {
      latitude: distinct.map(p => p[0]).join(','),
      longitude: distinct.map(p => p[1]).join(','),
      minutely_15: 'rain,showers',
      timeformat: 'unixtime',
      precipitation_unit: 'mm',
      forecast_minutely_15: Math.ceil(lookahead / STEP_MINUTES) + 2,
      past_minutely_15: 1,
    },
  };
}

/**
 * Validate the API response and combine location forecasts by the strongest
 * predicted liquid-rain rate for each interval.
 * @param {Object|Array<Object>} raw Open-Meteo response.
 * @param {number} expectedCount Requested locations.
 * @returns {Array<Object>} Time-ordered intervals with hourly-equivalent rates.
 */
function normalizeForecast(raw, expectedCount) {
  const locations = Array.isArray(raw) ? raw : [raw];
  if (locations.length !== expectedCount)
    throw new Error('Forecast provider returned an unexpected number of locations.');
  const intervals = new Map();
  let referenceTimes = null;
  for (const location of locations) {
    const data = location && location.minutely_15;
    const units = location && location.minutely_15_units;
    if (!data || !units || units.rain !== 'mm' || units.showers !== 'mm' ||
        !Array.isArray(data.time) || !data.time.length || !Array.isArray(data.rain) ||
        !Array.isArray(data.showers) || data.rain.length !== data.time.length ||
        data.showers.length !== data.time.length)
      throw new Error('Forecast is missing fifteen-minute rain or shower data.');
    if (referenceTimes && (referenceTimes.length !== data.time.length ||
        referenceTimes.some((time, index) => time !== data.time[index])))
      throw new Error('Forecast locations returned different time windows.');
    referenceTimes = data.time;
    data.time.forEach((time, index) => {
      if (index && time - data.time[index - 1] !== STEP_MS / 1000)
        throw new Error('Forecast contains gaps in the fifteen-minute time series.');
      const rain = data.rain[index], showers = data.showers[index];
      if (!Number.isFinite(time) || !Number.isFinite(rain) || rain < 0 ||
          !Number.isFinite(showers) || showers < 0)
        throw new Error('Forecast contains missing or invalid rain values.');
      const end = time * 1000;
      const rate = (rain + showers) * 60 / STEP_MINUTES;
      const previous = intervals.get(end);
      intervals.set(end, { start: end - STEP_MS, end,
        rate: previous ? Math.max(previous.rate, rate) : rate });
    });
  }
  return Array.from(intervals.values()).sort((a, b) => a.start - b.start);
}

/** @returns {boolean} Whether an overlapping rain episode was already announced. */
function alreadyAlerted(settings, event) {
  const start = settings.get_double('weather-last-alert-start');
  const end = settings.get_double('weather-last-alert-end');
  return end > 0 && event.start <= end + STEP_MS && event.end >= start - STEP_MS;
}

/**
 * Find the first upcoming heavy-rain episode within the configured horizon.
 * @param {Array<Object>} intervals Validated forecast.
 * @param {Object} settings Widget preferences.
 * @param {number} now Current epoch milliseconds.
 * @returns {?Object} A new heavy-rain episode.
 */
function selectEpisode(intervals, settings, now) {
  const threshold = settings.get_double('weather-heavy-rain-rate');
  const latest = now + settings.get_int('weather-lookahead-minutes') * 60000;
  const episodes = [];
  for (const interval of intervals) {
    if (interval.rate < threshold)
      continue;
    const last = episodes.length ? episodes[episodes.length - 1] : null;
    if (last && last.end === interval.start) {
      last.end = interval.end;
      last.rate = Math.max(last.rate, interval.rate);
    } else {
      episodes.push(Object.assign({}, interval));
    }
  }
  // An episode that is already underway cannot receive a pre-rain alert.
  return episodes.find(event => event.start >= now && event.start <= latest &&
    !alreadyAlerted(settings, event)) || null;
}

/**
 * Compose a forecast notification. Only describe a planned commute when it
 * satisfies the preparation and forecast-arrival constraints.
 * @param {Object} alert Forecast event, optional itinerary and error detail.
 * @returns {string} Notification body.
 */
function message(alert, now = Date.now(), settings = null) {
  const event = alert.event;
  const start = Format.formatClock(new Date(event.start).toISOString());
  const rate = event.rate.toFixed(1);
  let body = 'Heavy rain forecast around ' + start + ' (' + rate +
    ' mm/h equivalent). ' + (event.start > now ?
      'Consider heading home before the forecast window.' : 'The forecast window may already have started.');
  if (alert.candidate)
    body += '\n' + Alerts.message(alert.candidate, settings);
  else
    body += '\n' + (alert.reason || 'No qualifying journey arriving before the forecast window was found.');
  return body + '\nApproximate forecast from https://open-meteo.com/ (CC BY 4.0).';
}

/** Cancellable Soup client for the Open-Meteo JSON API. */
var ForecastClient = class ForecastClient {
  /** @param {number} timeout HTTP timeout in seconds. */
  constructor(timeout) {
    this._session = new Soup.Session();
    this._session.timeout = timeout;
    this._session.user_agent = 'DASH/0.1.0 (https://github.com/rohitmenon86/dash)';
  }

  /** Abort pending forecast requests when DASH is disabled. */
  destroy() {
    this._session.abort();
  }

  /**
   * Fetch a bounded forecast response.
   * @param {Object} requestData Consented, rounded request.
   * @param {function(*,Array): void} callback Error or validated intervals.
   */
  fetch(requestData, callback) {
    const url = requestData.baseUrl.replace(/\/+$/, '') + '/forecast?' +
      Api.encodeParams(requestData.params);
    let message;
    try {
      message = Soup.Message.new('GET', url);
      if (!message)
        throw new Error('Invalid forecast provider URL.');
    } catch (error) {
      callback(error, null);
      return;
    }
    this._session.queue_message(message, (session, response) => {
      if (response.status_code !== 200) {
        callback(new Error('Forecast provider returned HTTP ' + response.status_code), null);
        return;
      }
      let intervals;
      try {
        intervals = normalizeForecast(JSON.parse(response.response_body.data), requestData.count);
      } catch (error) {
        callback(error, null);
        return;
      }
      callback(null, intervals);
    });
  }
};
