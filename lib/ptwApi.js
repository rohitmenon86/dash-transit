/*
 * HTTP client for a MOTIS / Transitous compatible public transport API.
 *
 * Verified against https://api.transitous.org/api/v1 on Ubuntu 20.04
 * (libsoup 2.70, GJS 1.64):
 *
 *   GET /geocode?text=&type=STOP&limit=&lat=&lon=   -> [{id,name,lat,lon}]
 *   GET /reverse-geocode?place=lat,lon&type=STOP    -> [{id,name,lat,lon}] (nearest first)
 *   GET /stoptimes?stopId=&n=                       -> {stopTimes:[...]}
 *   GET /plan?fromPlace=&toPlace=&numItineraries=   -> {itineraries:[...]}
 *
 * `fromPlace` / `toPlace` accept either "lat,lon" or a stop id.
 *
 * All failures are reported through the callback as PtwApiError; the client
 * never substitutes an empty result for a failed request.
 */

const Soup = imports.gi.Soup;

/** Default request timeout in seconds, used when the caller passes none. */
var DEFAULT_TIMEOUT_SECONDS = 15;

/**
 * Error raised for transport, HTTP or payload problems.
 */
var PtwApiError = class PtwApiError extends Error {
  /**
   * @param {string} message Human readable error message.
   * @param {string} [detail] Optional low level detail.
   */
  constructor(message, detail) {
    super(message);
    this.name = 'PtwApiError';
    this.detail = detail || null;
  }
};

/**
 * Serialise an object to a query string, skipping empty values.
 * @param {Object} params Query parameters.
 * @returns {string} Encoded query string without leading "?".
 */
function encodeParams(params) {
  const parts = [];
  for (const key in params) {
    if (!Object.prototype.hasOwnProperty.call(params, key))
      continue;

    const value = params[key];
    if (value === null || value === undefined || value === '')
      continue;

    parts.push(encodeURIComponent(key) + '=' + encodeURIComponent(String(value)));
  }
  return parts.join('&');
}

/**
 * Normalise a geocode / reverse-geocode entry.
 * @param {Object} raw Raw entry from the API.
 * @returns {{id: string, name: string, latitude: number, longitude: number}} Stop.
 */
function normalizeLocation(raw) {
  return {
    id: raw.id || raw.stopId,
    name: raw.name || raw.id || raw.stopId,
    latitude: raw.lat,
    longitude: raw.lon,
  };
}

/**
 * Normalise a single stopTime entry.
 * @param {Object} raw Raw stopTime from /stoptimes.
 * @returns {Object} Normalised departure.
 */
function normalizeStopTime(raw) {
  const place = raw.place || {};
  return {
    line: raw.routeShortName || raw.displayName || '',
    routeId: 'routeId' in raw ? raw.routeId : null,
    tripId: 'tripId' in raw ? raw.tripId : null,
    colour: /^[a-f0-9]{6}$/i.test(raw.routeColor || '') ? raw.routeColor : null,
    mode: raw.mode || '',
    headsign: raw.headsign || (raw.tripTo ? raw.tripTo.name : '') || '',
    departureIso: place.departure || place.scheduledDeparture || null,
    scheduledIso: place.scheduledDeparture || null,
    realtime: raw.realTime === true,
    cancelled: ('cancelled' in place && place.cancelled === true) ||
      ('cancelled' in raw && raw.cancelled === true) || ('tripCancelled' in raw && raw.tripCancelled === true),
    agency: raw.agencyName || '',
    stopName: place.name || '',
    position: typeof place.lat === 'number' && typeof place.lon === 'number' ?
      { latitude: place.lat, longitude: place.lon } : null,
  };
}

/**
 * Normalise and sort a list of stopTimes by departure time.
 * @param {Array<Object>} rawList Raw stopTimes.
 * @returns {Array<Object>} Normalised departures sorted ascending.
 */
function normalizeStopTimes(rawList) {
  const list = (rawList || []).map(normalizeStopTime)
    .filter(entry => entry.departureIso !== null);

  list.sort((a, b) => new Date(a.departureIso).getTime() - new Date(b.departureIso).getTime());
  return list;
}

/**
 * Normalise one leg of an itinerary.
 * @param {Object} raw Raw leg.
 * @returns {Object} Normalised leg.
 */
function normalizeLeg(raw) {
  // The actual boarded segment includes only its endpoints and intermediate
  // stops; a vehicle's final destination may lie well beyond the journey.
  const intermediate = 'intermediateStops' in raw && Array.isArray(raw.intermediateStops) ?
    raw.intermediateStops : [];
  const stops = [raw.from].concat(intermediate, [raw.to]).filter(Boolean)
    .map(stop => ({
      id: 'stopId' in stop ? stop.stopId : null,
      name: stop.name || '',
    }));
  return {
    mode: raw.mode || '',
    line: raw.routeShortName || raw.displayName || '',
    headsign: raw.headsign || '',
    fromName: raw.from ? raw.from.name : '',
    toName: raw.to ? raw.to.name : '',
    fromStopId: raw.from ? raw.from.stopId || null : null,
    toStopId: raw.to && 'stopId' in raw.to ? raw.to.stopId : null,
    stops,
    routeId: 'routeId' in raw ? raw.routeId : null,
    tripId: 'tripId' in raw ? raw.tripId : null,
    scheduledStartIso: 'scheduledStartTime' in raw ? raw.scheduledStartTime : null,
    cancelled: ('cancelled' in raw && raw.cancelled === true) ||
      ('tripCancelled' in raw && raw.tripCancelled === true),
    startIso: raw.startTime || null,
    endIso: raw.endTime || null,
    durationSeconds: raw.duration || 0,
  };
}

/**
 * Normalise one itinerary.
 * @param {Object} raw Raw itinerary.
 * @returns {Object} Normalised itinerary.
 */
function normalizeItinerary(raw) {
  const legs = (raw.legs || []).map(normalizeLeg);
  return {
    startIso: raw.startTime || (legs.length ? legs[0].startIso : null),
    endIso: raw.endTime || (legs.length ? legs[legs.length - 1].endIso : null),
    durationSeconds: raw.duration || 0,
    transfers: typeof raw.transfers === 'number' ? raw.transfers : null,
    legs: legs,
  };
}

/**
 * Normalise and sort itineraries by departure time.
 * @param {Array<Object>} rawList Raw itineraries.
 * @returns {Array<Object>} Normalised itineraries sorted ascending.
 */
function normalizeItineraries(rawList) {
  const list = (rawList || []).map(normalizeItinerary)
    .filter(itinerary => itinerary.startIso !== null);

  list.sort((a, b) => new Date(a.startIso).getTime() - new Date(b.startIso).getTime());
  return list;
}

/**
 * Client for a MOTIS compatible API.
 */
var PtwApiClient = class PtwApiClient {
  /**
   * @param {string} baseUrl Base URL, e.g. "https://api.transitous.org/api/v1".
   * @param {number} [timeoutSeconds] Per-request timeout in seconds.
   * @throws {PtwApiError} When the base URL is empty.
   */
  constructor(baseUrl, timeoutSeconds) {
    if (!baseUrl)
      throw new PtwApiError('provider base URL is empty');

    this._baseUrl = String(baseUrl).replace(/\/+$/, '');
    this._destroyed = false;
    this._session = new Soup.Session();
    this._session.user_agent = 'DASH/0.1.0 (https://github.com/rohitmenon86/dash)';
    this._session.timeout = (timeoutSeconds && timeoutSeconds > 0)
      ? timeoutSeconds
      : DEFAULT_TIMEOUT_SECONDS;
  }

  /**
   * Abort all pending requests. The client must not be used afterwards.
   * @returns {void}
   */
  destroy() {
    this._destroyed = true;
    this._session.abort();
  }

  /**
   * Perform a GET request and parse the JSON response.
   * @param {string} path Endpoint path, e.g. "/stoptimes".
   * @param {Object} params Query parameters.
   * @param {function(PtwApiError|null, Object|Array|null): void} callback Result callback.
   * @returns {void}
   */
  _get(path, params, callback) {
    if (this._destroyed) {
      callback(new PtwApiError('HTTP client already destroyed'), null);
      return;
    }

    const query = encodeParams(params || {});
    const url = this._baseUrl + path + (query ? '?' + query : '');

    let message;
    try {
      message = Soup.Message.new('GET', url);
    } catch (error) {
      callback(new PtwApiError('cannot build request for ' + url, String(error)), null);
      return;
    }
    if (!message) {
      callback(new PtwApiError('invalid provider URL: ' + url), null);
      return;
    }

    this._session.queue_message(message, (session, response) => {
      if (this._destroyed) {
        callback(new PtwApiError('HTTP client already destroyed'), null);
        return;
      }

      const status = response.status_code;
      const body = response.response_body ? (response.response_body.data || '') : '';

      if (status !== 200) {
        const detail = String(body).trim().slice(0, 200);
        callback(new PtwApiError(
          'provider returned HTTP ' + status + ' for ' + path + (detail ? ': ' + detail : ''),
          detail), null);
        return;
      }

      let json;
      try {
        json = JSON.parse(body);
      } catch (error) {
        callback(new PtwApiError('provider returned invalid JSON for ' + path, String(error)), null);
        return;
      }

      callback(null, json);
    });
  }

  /**
   * Search stops by text, optionally biased towards a coordinate.
   * @param {string} text Search text.
   * @param {number} limit Maximum number of results.
   * @param {{latitude: number, longitude: number}|null} bias Optional coordinate bias.
   * @param {function(PtwApiError|null, Array|null): void} callback Result callback.
   * @returns {void}
   */
  geocode(text, limit, bias, callback) {
    const params = { text: text, type: 'STOP', limit: limit || 5 };
    if (bias) {
      params.lat = bias.latitude;
      params.lon = bias.longitude;
    }

    this._get('/geocode', params, (error, json) => {
      if (error) {
        callback(error, null);
        return;
      }
      if (!Array.isArray(json)) {
        callback(new PtwApiError('unexpected /geocode payload'), null);
        return;
      }

      callback(null, json.filter(entry => entry && entry.id).map(normalizeLocation));
    });
  }

  /**
   * Resolve manually typed street addresses; result IDs may be empty.
   * @param {string} text Street address.
   * @param {number} count Maximum displayed candidates.
   * @param {function(*,Array): void} callback Address results.
   */
  geocodeAddress(text, count, callback) {
    this._get('/geocode', { text, type: 'ADDRESS', limit: count }, (error, json) => {
      if (error || !Array.isArray(json)) {
        callback(error || new PtwApiError('unexpected address search payload'), null);
        return;
      }
      callback(null, json.filter(entry => entry.type === 'ADDRESS' &&
        Number.isFinite(entry.lat) && Number.isFinite(entry.lon)).slice(0, count).map(entry => {
        const areas = entry.areas || [];
        const city = areas.filter(area => [6, 8, 9].includes(area.adminLevel))
          .map(area => area.name).join(', ');
        return {
          name: [entry.name, [entry.zip, city].filter(Boolean).join(' '), entry.country].filter(Boolean).join(', '),
          latitude: entry.lat,
          longitude: entry.lon,
        };
      }));
    });
  }

  /**
   * Resolve the nearest stops around a coordinate (API returns them nearest first).
   * @param {number} latitude Latitude in degrees.
   * @param {number} longitude Longitude in degrees.
   * @param {number} limit Maximum number of stops.
   * @param {function(PtwApiError|null, Array|null): void} callback Result callback.
   * @returns {void}
   */
  reverseGeocode(latitude, longitude, limit, callback) {
    if (typeof latitude !== 'number' || typeof longitude !== 'number' ||
      isNaN(latitude) || isNaN(longitude)) {
      callback(new PtwApiError('reverseGeocode requires numeric latitude/longitude'), null);
      return;
    }

    this._get('/reverse-geocode', {
      place: latitude + ',' + longitude,
      type: 'STOP',
    }, (error, json) => {
      if (error) {
        callback(error, null);
        return;
      }
      if (!Array.isArray(json)) {
        callback(new PtwApiError('unexpected /reverse-geocode payload'), null);
        return;
      }

      const stops = json.filter(entry => entry && entry.id)
        .map(normalizeLocation)
        .slice(0, limit || 3);
      callback(null, stops);
    });
  }

  /**
   * Fetch the next departures of one stop.
   * @param {string} stopId Provider stop id.
   * @param {number} count Number of departures.
   * @param {?string} earliest Optional ISO timestamp for earliest departure.
   * @param {function(PtwApiError|null, Array|null): void} callback Result callback.
   * @returns {void}
   */
  stopTimes(stopId, count, callback, earliest = null) {
    const params = { stopId: stopId, n: count || 5 };
    if (earliest)
      params.time = earliest;
    this._get('/stoptimes', params, (error, json) => {
      if (error) {
        callback(error, null);
        return;
      }
      if (!json || !Array.isArray(json.stopTimes)) {
        callback(new PtwApiError('unexpected /stoptimes payload'), null);
        return;
      }

      const departures = normalizeStopTimes(json.stopTimes);
      const eligible = earliest ? departures.filter(entry =>
        Date.parse(entry.departureIso) >= Date.parse(earliest)) : departures;
      callback(null, eligible.slice(0, count || 5));
    });
  }

  /**
   * Query upcoming arrivals at a central station in one bounded time window.
   * @param {string} stopId Central station ID.
   * @param {string} time Start of arrival window.
   * @param {number} windowSeconds Window duration in seconds.
   * @param {function(*,Array): void} callback Trip IDs and actual arrival times.
   */
  hubArrivals(stopId, time, windowSeconds, callback) {
    this._get('/stoptimes', {
      stopId, time, n: 1, arriveBy: 'true', direction: 'LATER', window: windowSeconds,
    }, (error, json) => {
      if (error || !json || !Array.isArray(json.stopTimes)) {
        callback(error || new PtwApiError('unexpected central arrivals payload'), null);
        return;
      }
      const arrivals = json.stopTimes.map(raw => {
        const place = raw.place || {};
        return {
          routeId: 'routeId' in raw ? raw.routeId : null,
    tripId: 'tripId' in raw ? raw.tripId : null,
          arrivalIso: ('arrival' in place && place.arrival) ||
            ('scheduledArrival' in place && place.scheduledArrival) || null,
          cancelled: ('cancelled' in place && place.cancelled === true) ||
            ('cancelled' in raw && raw.cancelled === true) ||
            ('tripCancelled' in raw && raw.tripCancelled === true),
        };
      }).filter(entry => entry.tripId && entry.arrivalIso && !entry.cancelled);
      callback(null, arrivals);
    });
  }

  /**
   * Request connections between two places.
   * @param {string} fromPlace Stop id or "lat,lon".
   * @param {string} toPlace Stop id or "lat,lon".
   * @param {{numItineraries: number, time: (string|undefined), arriveBy: (boolean|undefined)}} options Options.
   * @param {function(PtwApiError|null, Array|null, Object=): void} callback Result callback.
   * @returns {void}
   */
  plan(fromPlace, toPlace, options, callback) {
    const opts = options || {};
    const params = {
      fromPlace: fromPlace,
      toPlace: toPlace,
      numItineraries: opts.numItineraries || 2,
    };
    if (opts.time)
      params.time = opts.time;
    if (opts.arriveBy)
      params.arriveBy = 'true';

    this._get('/plan', params, (error, json) => {
      if (error) {
        callback(error, null);
        return;
      }
      if (!json || !Array.isArray(json.itineraries)) {
        callback(new PtwApiError('unexpected /plan payload'), null);
        return;
      }

      callback(null, normalizeItineraries(json.itineraries), {
        from: json.from && normalizeLocation(json.from),
        to: json.to && normalizeLocation(json.to),
      });
    });
  }
};
