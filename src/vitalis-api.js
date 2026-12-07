// -----------------------------------------------------------------------------
// HTTP client of the open data of Vitalis, the buses of Grand Poitiers:
// https://transport.data.gouv.fr/datasets/offre-de-transport-du-reseau-vitalis
// No key, Licence Ouverte 2.0 (Etalab). Two sources, both stable links of
// data.gouv.fr that redirect to the open data portal of Grand Poitiers
// (data.grandpoitiers.fr):
//   GTFS_URL          the timetable (2.5 MB zip, stop_times.txt 5.2 MB once
//                     inflated, shapes.txt 6 MB never read), published again
//                     every night: asked at most daily with
//                     If-Modified-Since, 304 when unchanged;
//   TRIP_UPDATES_URL  GTFS-RT trip updates of the whole network (about
//                     100 KB: the trips of the next two hours), ONE request
//                     for every followed stop.
// Vitalis publishes no service alerts in its open data.
// -----------------------------------------------------------------------------

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { decodeFeed } from './gtfs-rt.js';

const GTFS_URL =
  process.env.VITALIS_GTFS_URL ||
  'https://www.data.gouv.fr/api/1/datasets/r/82146378-f019-4048-aa16-7328081b0369';
const TRIP_UPDATES_URL =
  process.env.VITALIS_TRIP_UPDATES_URL ||
  'https://www.data.gouv.fr/api/1/datasets/r/bc0b47d2-38fa-461c-8916-18e05779370a';
const TIMEOUT_MS = 20000;
const GTFS_TIMEOUT_MS = 120000;
// The zip is about 2.5 MB: anything far bigger is not the timetable.
const GTFS_MAX_BYTES = 64 * 1024 * 1024;
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const USER_AGENT = `gladys-vitalis-poitiers/${version} (+https://github.com/William-De71/gladys-vitalis-poitiers)`;

const ENDPOINTS = {
  GTFS: 'gtfs',
  TRIP_UPDATES: 'trip_updates',
};

class VitalisError extends Error {
  /**
   * @param {string} kind - `busy`, `unreachable` or `invalid`.
   * @param {string} message - The detail.
   * @param {object} [extra] - `{ status }`.
   */
  constructor(kind, message, { status = null } = {}) {
    super(message);
    this.name = 'VitalisError';
    this.kind = kind;
    this.status = status;
  }
}

/**
 * @description The fingerprint of a zip.
 * @param {Buffer} bytes - The archive.
 * @returns {string} Its SHA-1, in hex.
 */
const fingerprint = (bytes) => createHash('sha1').update(bytes).digest('hex');

/**
 * @description A client of the open data of Vitalis.
 * @param {object} [options] - Options.
 * @param {Function} [options.fetch] - The fetch function (tests).
 * @param {Function} [options.now] - `() => number` in ms.
 * @param {string} [options.gtfsUrl] - The timetable (tests, end-to-end runs).
 * @param {string} [options.tripUpdatesUrl] - The trip updates (same).
 * @returns {object} The methods, and `requests` for the diagnostic.
 */
function createVitalisClient({
  fetch: fetchFn = globalThis.fetch,
  now = () => Date.now(),
  gtfsUrl = GTFS_URL,
  tripUpdatesUrl = TRIP_UPDATES_URL,
} = {}) {
  // Requests made, per endpoint, for the diagnostic.
  const requests = { total: 0, byEndpoint: {}, failed: 0, notModified: 0, last: null };

  /**
   * @description Get a file of the open data.
   * @param {string} endpoint - ENDPOINTS, for the counters.
   * @param {string} url - The URL.
   * @param {object} [options] - `{ timeout, headers }`.
   * @returns {Promise<Response>} The answer (200, or 304 to a conditional
   * request).
   */
  async function call(endpoint, url, { timeout = TIMEOUT_MS, headers = {} } = {}) {
    requests.total += 1;
    requests.byEndpoint[endpoint] = (requests.byEndpoint[endpoint] ?? 0) + 1;
    requests.last = now();
    let response;
    try {
      response = await fetchFn(url, {
        headers: { 'user-agent': USER_AGENT, ...headers },
        signal: AbortSignal.timeout(timeout),
      });
    } catch (err) {
      requests.failed += 1;
      throw new VitalisError('unreachable', err.cause?.code ?? err.message);
    }
    if (response.status === 304) {
      requests.notModified += 1;
      return response;
    }
    if (!response.ok) {
      requests.failed += 1;
      let kind = 'unreachable';
      if (response.status === 429 || response.status === 503) {
        kind = 'busy';
      } else if (response.status >= 400 && response.status < 500) {
        kind = 'invalid';
      }
      throw new VitalisError(kind, `${endpoint}: HTTP ${response.status}`, {
        status: response.status,
      });
    }
    return response;
  }

  /**
   * @description The bytes of an answer.
   * @param {string} endpoint - ENDPOINTS.
   * @param {Response} response - The answer.
   * @param {number} [max] - The largest accepted size.
   * @returns {Promise<Buffer>} The bytes.
   */
  async function bytesOf(endpoint, response, max = GTFS_MAX_BYTES) {
    let body;
    try {
      body = Buffer.from(await response.arrayBuffer());
    } catch (err) {
      requests.failed += 1;
      throw new VitalisError('unreachable', `${endpoint}: ${err.message}`);
    }
    if (body.length > max) {
      requests.failed += 1;
      throw new VitalisError('invalid', `${endpoint}: ${body.length} bytes`);
    }
    return body;
  }

  return {
    requests,
    /**
     * @description The timetable, when it changed.
     * @param {string} [known] - The version of the copy kept: its
     * Last-Modified (or, from a server without it, its SHA-1).
     * @returns {Promise<{ zip: Buffer, version: string }|null>} The archive
     * and its version, null when it is the copy kept.
     */
    gtfs: async (known = '') => {
      const conditional = known && !/^[0-9a-f]{40}$/.test(known);
      const response = await call(ENDPOINTS.GTFS, gtfsUrl, {
        timeout: GTFS_TIMEOUT_MS,
        headers: conditional ? { 'if-modified-since': known } : {},
      });
      if (response.status === 304) {
        return null;
      }
      const zip = await bytesOf(ENDPOINTS.GTFS, response);
      const version = response.headers.get('last-modified') || fingerprint(zip);
      if (known && version === known) {
        requests.notModified += 1;
        return null;
      }
      return { zip, version };
    },
    /**
     * @description The trip updates of the whole network.
     * @returns {Promise<object>} `{ timestamp, tripUpdates }`.
     */
    tripUpdates: async () => {
      const response = await call(ENDPOINTS.TRIP_UPDATES, tripUpdatesUrl);
      const body = await bytesOf(ENDPOINTS.TRIP_UPDATES, response, 8 * 1024 * 1024);
      try {
        return decodeFeed(body);
      } catch (err) {
        requests.failed += 1;
        throw new VitalisError('invalid', `${ENDPOINTS.TRIP_UPDATES}: ${err.message}`);
      }
    },
  };
}

export {
  GTFS_URL,
  TRIP_UPDATES_URL,
  USER_AGENT,
  ENDPOINTS,
  VitalisError,
  fingerprint,
  createVitalisClient,
};
