import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

import {
  fold,
  slug,
  lineOf,
  byLine,
  groupStops,
  findLine,
  findStop,
  shortId,
  searchStops,
  gtfsDate,
  createNetwork,
  MODES,
} from '../src/network.js';
import { readGtfs } from '../src/gtfs.js';
import { createVitalisClient } from '../src/vitalis-api.js';
import { createStore } from '../src/store.js';
import { newDaySince } from '../src/time.js';
import {
  GTFS_ZIP,
  NOW,
  TZ,
  fakeVitalis,
  makeZip,
  gtfsFiles,
  GTFS_URL,
  TRIP_UPDATES_URL,
  storePath,
  silent,
  GTFS_LAST_MODIFIED,
} from './helpers/fixtures.js';
import { fingerprint } from '../src/vitalis-api.js';

const reference = await readGtfs(GTFS_ZIP);
const lines = reference.routes.map(lineOf).sort(byLine);
const stops = groupStops(reference.stops, reference.linesByStop);

test('names folded for comparisons, slugs for the ids', () => {
  assert.equal(fold('Gare Grand Cerf'), 'gare grand cerf');
  assert.equal(fold('Milétrie Laborit'), 'miletrie laborit');
  assert.equal(slug("Celle L'Evescault"), 'celle-l-evescault');
  assert.equal(slug('Notre-Dame'), 'notre-dame');
  assert.equal(gtfsDate(NOW, TZ), '20261207');
  // The short form of a GTFS id: Vitalis sends plain ids.
  assert.equal(shortId('20187'), '20187');
  assert.equal(shortId('Vitalis:StopPoint:20187'), '20187');
  assert.equal(shortId(''), '');
});

test('lines: route id, public name, mode and colour, in the order of the network', () => {
  assert.deepEqual(
    lines.find((line) => line.name === '1'),
    {
      id: '114',
      name: '1',
      longName: lines.find((line) => line.name === '1').longName,
      mode: 'bus',
      color: '#00A3DB',
      order: null,
    },
  );
  // No route_sort_order: the numbered lines (2A and 2B among them), then the
  // others by name; every line is a bus.
  assert.deepEqual(
    lines.map((line) => [line.name, line.id]),
    [
      ['1', '114'],
      ['2A', '3'],
      ['2B', '4'],
      ['3', '162'],
      ['11', '1'],
      ['13', '156'],
      ['15', '155'],
      ['16', '161'],
      ['17', '160'],
      ['33', '232'],
      ['N2B', '41'],
      ['O', '225'],
    ],
  );
  assert.ok(lines.every((line) => line.mode === MODES.BUS));
  const all = [
    { id: '20', shortName: 'S1', type: 3 },
    { id: '50', shortName: 'A', type: 3 },
    { id: '42', shortName: 'N2A', type: 3 },
    { id: '2', shortName: '80', type: 3 },
    { id: '118', shortName: '1E', type: 3 },
    { id: '114', shortName: '1', type: 3 },
    { id: 'X', shortName: 'X', type: 715 },
  ]
    .map(lineOf)
    .sort(byLine);
  assert.deepEqual(
    all.map((line) => line.name),
    ['1', '1E', '80', 'A', 'N2A', 'S1', 'X'],
  );
  assert.equal(all.at(-1).mode, MODES.BUS);
  // A network that sends its order keeps it.
  const ordered = [
    { id: '2', shortName: '2', type: 3, sortOrder: 1 },
    { id: 'T', shortName: 'T', type: 0, sortOrder: 2 },
  ]
    .map(lineOf)
    .sort(byLine);
  assert.deepEqual(
    ordered.map((line) => line.id),
    ['2', 'T'],
  );
});

test('a line is typed the way riders read it', () => {
  const id = (typed) => findLine(lines, typed)?.id ?? null;
  // The names first: the route ids are other numbers ("1" is the line 11).
  assert.equal(id('1'), '114');
  assert.equal(id('ligne 1'), '114');
  assert.equal(id('11'), '1');
  assert.equal(id('bus 3'), '162');
  assert.equal(id('2A'), '3');
  assert.equal(id('2a'), '3');
  assert.equal(id('ligne 2B'), '4');
  assert.equal(id('N2B'), '41');
  assert.equal(id('O'), '225');
  // The route id last (the added stops store it): "114" is the line 1.
  assert.equal(id('114'), '114');
  assert.equal(id('162'), '162');
  // No tram at Vitalis: "tram" names none.
  assert.equal(id('Tramway'), null);
  // One tram only (another network): that one.
  const single = [lineOf({ id: 'T', shortName: 'T', type: 0 })];
  assert.equal(findLine(single, 'tram')?.id, 'T');
  // Not in the fixture, or not a line: unknown.
  assert.equal(id('N2A'), null);
  assert.equal(id('Z'), null);
  assert.equal(id(''), null);
});

test('stops: the platforms of one name in one place, their codes and lines', () => {
  assert.equal(stops.length, 241);
  // Notre-Dame: both directions.
  assert.deepEqual(
    stops.find((stop) => stop.name === 'Notre-Dame'),
    {
      code: 'notre-dame',
      name: 'Notre-Dame',
      ids: ['20187', '21367'],
      platforms: ['20187', '21367'],
      lines: ['1', '162', '225', '232', '114', '155', '161', '160'],
      lat: 46.58403,
      lon: 0.34446,
    },
  );
  const station = stops.find((stop) => stop.name === 'Gare Grand Cerf');
  assert.equal(station.code, 'gare-grand-cerf');
  assert.deepEqual(station.platforms, ['20001', '20002']);
  assert.deepEqual(station.lines, ['225', '3', '156', '4', '41']);
  // Every code is unique.
  assert.equal(new Set(stops.map((stop) => stop.code)).size, stops.length);
  // A name in two places makes two stops, "-2" for the place of the
  // greater smallest platform id.
  const homonyms = groupStops(
    [
      { id: '20', code: '', name: 'Mairie', lat: 46.58, lon: 0.34 },
      { id: '21', code: '', name: 'Mairie', lat: 46.5805, lon: 0.3405 },
      { id: '10', code: '', name: 'Mairie', lat: 46.65, lon: 0.4 },
      { id: '31', code: '', name: 'Notre-Dame', lat: 0, lon: 0 },
      { id: '32', code: '', name: 'Notre Dame', lat: 0, lon: 0 },
    ],
    {},
  );
  assert.deepEqual(
    homonyms.map((stop) => [stop.code, stop.ids]),
    [
      ['mairie', ['10']],
      ['mairie-2', ['20', '21']],
      ['notre-dame', ['31', '32']],
    ],
  );
});

test('a stop is typed by its name, a few of its words or a platform id', () => {
  const name = (typed) => findStop(stops, typed)?.name ?? null;
  assert.equal(name('Notre-Dame'), 'Notre-Dame');
  assert.equal(name('NOTRE DAME'), 'Notre-Dame');
  assert.equal(name('notre-dame'), 'Notre-Dame');
  assert.equal(name('lepetit'), 'Place Lepetit');
  assert.equal(name('grand cerf'), 'Gare Grand Cerf');
  // A platform id.
  assert.equal(name('20187'), 'Notre-Dame');
  assert.equal(name('20002'), 'Gare Grand Cerf');
  // Several stops hold the words: the user says which.
  assert.equal(name('gare'), null);
  assert.equal(name('Nulle part'), null);
  assert.equal(name(''), null);
  assert.deepEqual(
    searchStops(stops, 'gare').map((stop) => stop.name),
    [
      'Gare Grand Cerf',
      'Gare Passerelle',
      'Gare Pont Achard',
      'Gare Routière',
      'Gare Viaduc',
      'Jardres Rue de la Gare',
      'La Garenne',
    ],
  );
  assert.deepEqual(searchStops(stops, '  '), []);
});

/**
 * @description A network on the fake Vitalis, with its store.
 * @param {object} [options] - `{ path, clock }`.
 * @returns {Promise<object>} `{ network, api, fetch, store, clock, path }`.
 */
async function network({ path = storePath(), clock = { now: NOW } } = {}) {
  const fetch = fakeVitalis();
  const api = createVitalisClient({
    fetch,
    now: () => clock.now,
    gtfsUrl: GTFS_URL,
    tripUpdatesUrl: TRIP_UPDATES_URL,
  });
  const store = createStore({ path });
  await store.load();
  return {
    network: createNetwork({
      api,
      store,
      zipPath: join(dirname(path), 'vitalis-poitiers-gtfs.zip'),
      now: () => clock.now,
      isNewDay: (since) => newDaySince(since, clock.now, TZ),
      timeZone: TZ,
      logger: silent,
    }),
    api,
    fetch,
    store,
    clock,
    path,
  };
}

test('the timetable is read once, kept with the zip, asked again with If-Modified-Since', async () => {
  const first = await network();
  assert.equal((await first.network.lines()).length, 12);
  assert.equal((await first.network.stops()).length, 241);
  await first.network.resolveStop('lepetit');
  assert.equal(first.fetch.calls.length, 1);
  assert.equal(first.store.data.network.version, GTFS_LAST_MODIFIED);
  assert.ok(existsSync(join(dirname(first.path), 'vitalis-poitiers-gtfs.zip')));
  // A restart: the store and the zip, nothing downloaded.
  const restart = await network({ path: first.path });
  assert.equal((await restart.network.resolveLine('ligne 2A')).id, '3');
  assert.equal(restart.fetch.calls.length, 0);
  // The next day (after 04:00): asked again, a 304, nothing read.
  restart.clock.now = NOW + 24 * 3600 * 1000;
  await restart.network.lines();
  assert.deepEqual(
    restart.fetch.calls.map((call) => [call.path, call.headers['if-modified-since']]),
    [[GTFS_URL, GTFS_LAST_MODIFIED]],
  );
  assert.equal(restart.api.requests.notModified, 1);
  // A new timetable is read: a line less.
  const files = gtfsFiles();
  restart.fetch.state.zip = makeZip({
    ...files,
    'routes.txt': files['routes.txt']
      .split('\n')
      .filter((line) => !line.startsWith('232,'))
      .join('\n'),
  });
  restart.fetch.state.lastModified = 'Sat, 05 Dec 2026 18:30:00 GMT';
  assert.equal((await restart.network.lines(true)).length, 11);
  assert.equal(restart.store.data.network.version, 'Sat, 05 Dec 2026 18:30:00 GMT');
  // A failure keeps what is known.
  restart.fetch.state.fail = 503;
  assert.equal((await restart.network.lines(true)).length, 11);
});

test('a server without Last-Modified: the zip compared by its SHA-1', async () => {
  const { network: net, fetch, store } = await network();
  fetch.state.lastModified = '';
  await net.lines();
  assert.equal(store.data.network.version, fingerprint(GTFS_ZIP));
});

test('without anything kept, a failure is an error', async () => {
  const { network: net, fetch } = await network();
  fetch.state.fail = 'network';
  await assert.rejects(net.lines(), { kind: 'unreachable' });
});

test('the timetable of the stops: built from the zip, kept while it holds them', async () => {
  const { network: net } = await network();
  const central = await net.resolveStop('Notre-Dame');
  const station = await net.resolveStop('gare grand cerf');
  const first = await net.timetable([central]);
  assert.deepEqual(first.codes, ['notre-dame']);
  // From yesterday (by the calendar) to six days ahead.
  assert.equal(first.from, '20261206');
  assert.equal(first.to, '20261213');
  assert.ok(first.rows.length > 10);
  assert.ok(first.rows.every(([, stopId]) => central.ids.includes(stopId)));
  // Kept as is for the same stop.
  assert.equal(await net.timetable([central]), first);
  // Another stop: both.
  const both = await net.timetable([station]);
  assert.deepEqual(both.codes, ['notre-dame', 'gare-grand-cerf']);
  assert.equal(net.describeTimetable().stops.length, 2);
  // The lines of the stop of a platform.
  assert.deepEqual(net.linesOfPlatform('20002'), ['225', '3', '156', '4', '41']);
  assert.equal(net.peekLine('114').name, '1');
  assert.equal(net.peekLine('1').name, '11');
  assert.equal(net.peekLine('3').mode, 'bus');
});
