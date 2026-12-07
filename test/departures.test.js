import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  directionTerms,
  serviceStart,
  indexTripUpdates,
  applyRealtime,
  buildPassages,
  minutesLeft,
  upcomingPassages,
  cancelledPassages,
  routeOf,
} from '../src/departures.js';
import { decodeFeed } from '../src/gtfs-rt.js';
import {
  NOW,
  TRIP_UPDATES,
  encodeFeed,
  paris,
  passage,
  fixturePassages,
  GTFS_ZIP,
} from './helpers/fixtures.js';
import { readGtfs } from '../src/gtfs.js';
import { groupStops } from '../src/network.js';

const MINUTE = 60 * 1000;
const index = (tripUpdates) => indexTripUpdates(decodeFeed(encodeFeed({ tripUpdates })));

test('GTFS times count from noon minus 12 hours, even when the clocks change', () => {
  assert.equal(serviceStart('20261207'), Date.parse('2026-12-06T23:00:00Z'));
  // 25 October 2026: back to winter time at 03:00. Noon minus 12 hours is
  // 01:00 summer time, not midnight.
  assert.equal(serviceStart('20261025'), Date.parse('2026-10-24T23:00:00Z'));
  // The time of the fixture is 20:30:14 of the service day of the 7th.
  assert.equal(paris('20:30:14'), NOW);
  assert.deepEqual(directionTerms('Les Glières | Milétrie'), ['les glieres', 'miletrie']);
  assert.deepEqual(directionTerms(''), []);
});

test('real time: the estimate of the platform closest to the timetable', () => {
  const scheduled = paris('20:34');
  const at = (minutes) => (scheduled + minutes * MINUTE) / 1000;
  const NOTRE_DAME = '20187';
  const LEPETIT = '20188';
  const GARE = '20001';
  const updates = index([
    {
      // A loop calls twice at one platform.
      tripId: '1',
      startDate: '20261207',
      stops: [
        { stopId: NOTRE_DAME, time: at(-40), delay: 0 },
        { stopId: LEPETIT, time: at(-5), delay: 0 },
        { stopId: NOTRE_DAME, time: at(3), delay: 180 },
        { stopId: NOTRE_DAME, time: at(2), delay: 120 },
      ],
    },
    { tripId: '2', startDate: '20261207', cancelled: true },
    // A skipped platform (no time: a diversion).
    { tripId: '3', startDate: '20261207', stops: [{ stopId: NOTRE_DAME, skipped: true }] },
    // A platform left out in the middle of a run: the platform before gives
    // its delay.
    {
      tripId: '4',
      startDate: '20261207',
      stops: [{ stopId: LEPETIT, time: at(-5) + 30, delay: 30 }],
    },
  ]);
  assert.equal(updates.get('1').startDate, '20261207');
  assert.deepEqual(applyRealtime(updates.get('1'), NOTRE_DAME, scheduled, NOW), {
    at: scheduled + 2 * MINUTE,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  assert.equal(applyRealtime(updates.get('2'), NOTRE_DAME, scheduled, NOW).cancelled, true);
  // A cancelled trip of today says nothing of tomorrow.
  assert.equal(
    applyRealtime(updates.get('2'), NOTRE_DAME, scheduled + 24 * 60 * MINUTE, NOW).cancelled,
    false,
  );
  assert.equal(
    applyRealtime(updates.get('3'), NOTRE_DAME, scheduled + MINUTE, NOW).cancelled,
    true,
  );
  // No update, or one of another day: the timetable only.
  assert.deepEqual(applyRealtime(undefined, NOTRE_DAME, scheduled, NOW), {
    at: scheduled,
    realtime: false,
    cancelled: false,
    passed: false,
  });
  assert.equal(
    applyRealtime(updates.get('1'), NOTRE_DAME, scheduled + 24 * 60 * MINUTE, NOW).realtime,
    false,
  );
  assert.deepEqual(applyRealtime(updates.get('4'), GARE, scheduled, NOW), {
    at: scheduled + 30000,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  // A platform missing from the update of a run under way with no delay
  // before it, due within half an hour, is passed (Vitalis sends every
  // platform of a run under way: never seen).
  const missing = index([{ tripId: '5', stops: [{ stopId: LEPETIT, time: at(-5) }] }]);
  assert.deepEqual(applyRealtime(missing.get('5'), GARE, scheduled, NOW), {
    at: scheduled,
    realtime: false,
    cancelled: false,
    passed: true,
  });
  // Due later, it keeps its timetable.
  assert.deepEqual(applyRealtime(missing.get('5'), GARE, scheduled + 35 * MINUTE, NOW), {
    at: scheduled + 35 * MINUTE,
    realtime: false,
    cancelled: false,
    passed: false,
  });
  // The run of another day (21 hours later) says nothing of it.
  assert.equal(
    applyRealtime(missing.get('5'), GARE, scheduled + 21 * 60 * MINUTE, NOW).passed,
    false,
  );
  // A time without a delay (Vitalis always sends both): the time is the
  // estimate, the delay is the estimate minus the timetable.
  const timeOnly = index([{ tripId: '7', stops: [{ stopId: LEPETIT, time: at(2) }] }]);
  assert.deepEqual(timeOnly.get('7').stops, [
    { stopId: LEPETIT, at: scheduled + 2 * MINUTE, delay: null, skipped: false },
  ]);
  assert.deepEqual(applyRealtime(timeOnly.get('7'), LEPETIT, scheduled, NOW), {
    at: scheduled + 2 * MINUTE,
    realtime: true,
    cancelled: false,
    passed: false,
  });
  // A start_date that is no date is ignored.
  assert.equal(index([{ tripId: '6', startDate: 'soon' }]).get('6').startDate, '');
});

test('the start_date of an update: another service day is not corrected', () => {
  const NOTRE_DAME = '20187';
  const timetable = {
    services: { W: ['20261207'] },
    trips: { t1: ['T1', 'W', 'Université', 0] },
    rows: [['t1', NOTRE_DAME, (20 * 60 + 34) * 60]],
  };
  const update = (startDate) =>
    index([
      {
        tripId: 't1',
        startDate,
        stops: [{ stopId: NOTRE_DAME, time: (paris('20:34') + 3 * MINUTE) / 1000, delay: 180 }],
      },
    ]);
  const today = buildPassages({
    timetable,
    stop: { ids: [NOTRE_DAME] },
    realtime: update('20261207'),
    now: NOW,
  });
  assert.deepEqual(
    today.map((p) => [p.trip, p.realtime, p.delay]),
    [['t1@20261207', true, 3]],
  );
  // The update of the run of the 5th: today keeps its timetable.
  const other = buildPassages({
    timetable,
    stop: { ids: [NOTRE_DAME] },
    realtime: update('20261206'),
    now: NOW,
  });
  assert.deepEqual(
    other.map((p) => [p.trip, p.realtime]),
    [['t1@20261207', false]],
  );
});

test('the real feed: a time and a delay per platform, from the first', async () => {
  const updates = indexTripUpdates(decodeFeed(TRIP_UPDATES));
  assert.equal(updates.size, 41);
  // The 1 towards Les Glières due at 20:38 at Notre-Dame (21367): 131 s
  // late.
  const bus = updates.get('574820');
  assert.equal(bus.startDate, '20261207');
  assert.deepEqual(
    bus.stops.find((stop) => stop.stopId === '21367'),
    { stopId: '21367', at: 1796672411000, delay: 131, skipped: false },
  );
  // Every platform from the first (those already left included).
  assert.equal(bus.stops.length, 18);
  assert.deepEqual(bus.stops[0], { stopId: '21012', at: 1796671200000, delay: 0, skipped: false });
  // A run skipping every platform (29), and a run of the line 11 cut short.
  assert.equal(updates.get('570553').stops.length, 29);
  assert.ok(updates.get('570553').stops.every((stop) => stop.skipped && stop.at === null));
  const notreDame = await fixturePassages('Notre-Dame');
  const timetable = await fixturePassages('Notre-Dame', { realtime: false });
  assert.equal(notreDame.length, timetable.length);
  assert.ok(timetable.every((p) => !p.realtime && p.delay === 0));
  assert.ok(notreDame.slice(0, 10).every((p) => p.realtime));
});

test('the passages of a real stop: timetable, real time, filters', async () => {
  const notreDame = await fixturePassages('Notre-Dame');
  assert.equal(notreDame.length, 21);
  assert.equal(notreDame.filter((p) => p.realtime).length, 15);
  assert.ok(notreDame.every((p, i) => i === 0 || notreDame[i - 1].at <= p.at));
  // The delay is the estimate minus the timetable.
  assert.deepEqual(
    notreDame
      .slice(0, 5)
      .map((p) => [p.line, p.destination, p.realtime, p.delay, minutesLeft(p, NOW)]),
    [
      ['3', 'Poitiers Sud', true, 0, 1],
      ['O', 'Gare Grand Cerf', true, -1, 3],
      ['16', 'Edith Augustin', true, 1, 4],
      ['11', 'Milétrie Laborit', true, 3, 6],
      ['15', 'Campus', true, 5, 7],
    ],
  );
  assert.deepEqual(
    new Set(notreDame.map((p) => p.line)),
    new Set(['1', '3', '11', '15', '16', '17', '33', 'O']),
  );
  assert.ok(notreDame.every((p) => p.at > NOW - 30000 && p.at <= NOW + 24 * 60 * MINUTE));
  const routes = Map.groupBy(notreDame, routeOf);
  assert.ok([...routes.values()].every((list) => list.length <= 8));
  // Filters: the 1 (route id "114") towards Les Glières; the 3 both ways.
  const one = await fixturePassages('Notre-Dame', { lineId: '114', direction: 'glieres' });
  assert.deepEqual(
    one.map((p) => [p.trip, p.realtime, p.delay, minutesLeft(p, NOW)]),
    [
      ['574820@20261207', true, 2, 9],
      ['574822@20261207', true, -1, 26],
    ],
  );
  const three = await fixturePassages('Notre-Dame', { lineId: '162' });
  assert.deepEqual(
    three.map((p) => [p.destination, p.platform]),
    [
      ['Poitiers Sud', '21367'],
      ['Buxerolles Mairie', '20187'],
      ['Poitiers Sud', '21367'],
      ['Buxerolles Mairie', '20187'],
      ['Poitiers Sud', '21367'],
    ],
  );
  assert.deepEqual(buildPassages({ timetable: null, stop: { ids: [] }, now: NOW }), []);
});

test('a line silent for three hours: its first departure of the next 24 hours', async () => {
  const reference = await readGtfs(GTFS_ZIP);
  const stop = groupStops(reference.stops, reference.linesByStop).find(
    (s) => s.name === 'Notre-Dame',
  );
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(stop.ids),
    from: '20261206',
    to: '20261213',
  });
  // Monday 22:30 (the fixture holds no later evening): the first buses of
  // Tuesday.
  const list = buildPassages({ timetable, stop, now: paris('22:30') });
  assert.deepEqual(
    list.slice(0, 3).map((p) => [p.line, p.destination, p.trip, p.realtime, p.at]),
    [
      ['162', 'Poitiers Sud', '571429@20261208', false, paris('29:28')],
      ['1', 'Rue des Artisans', '570584@20261208', false, paris('29:50')],
      ['114', 'Milétrie Patis', '578874@20261208', false, paris('30:02')],
    ],
  );
});

test('a cancelled trip or a skipped platform: a cancelled passage', async () => {
  // No trip at Notre-Dame is cancelled in the reading of the fixtures: the 3
  // towards Poitiers Sud of 20:50 turned into a cancelled trip by hand, the
  // one of 21:17 skipping the platform (a diversion).
  const reference = await readGtfs(GTFS_ZIP);
  const stop = groupStops(reference.stops, reference.linesByStop).find(
    (s) => s.name === 'Notre-Dame',
  );
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(stop.ids),
    from: '20261206',
    to: '20261213',
  });
  const realtime = index([
    { tripId: '574359', startDate: '20261207', cancelled: true },
    { tripId: '574440', startDate: '20261207', stops: [{ stopId: '21367', skipped: true }] },
  ]);
  const passages = buildPassages({ timetable, stop, realtime, now: NOW, lineId: '162' });
  assert.deepEqual(
    cancelledPassages(passages, NOW).map((p) => [p.trip.split('@')[0], p.destination, p.realtime]),
    [
      ['574359', 'Poitiers Sud', false],
      ['574440', 'Poitiers Sud', false],
    ],
  );
  assert.equal(upcomingPassages(passages, NOW).length, passages.length - 2);
});

test('an early vehicle gone from the platform is not announced', () => {
  const NOTRE_DAME = '20187';
  const timetable = {
    services: { W: ['20261207'] },
    trips: {
      t1: ['T1', 'W', 'Université', 0],
      t2: ['T1', 'W', 'Université', 0],
    },
    rows: [
      ['t1', NOTRE_DAME, (20 * 60 + 31) * 60],
      ['t2', NOTRE_DAME, (20 * 60 + 46) * 60],
    ],
  };
  const realtime = index([
    // t1 is ahead of its time: Point Central is already left (its estimate in the
    // past).
    { tripId: 't1', stops: [{ stopId: NOTRE_DAME, time: NOW / 1000 - 60, delay: -137 }] },
    {
      tripId: 't2',
      stops: [{ stopId: NOTRE_DAME, time: (NOW + 15 * MINUTE) / 1000 + 46, delay: 0 }],
    },
  ]);
  const list = buildPassages({ timetable, stop: { ids: [NOTRE_DAME] }, realtime, now: NOW });
  assert.deepEqual(
    list.map((p) => [p.trip, p.realtime, p.delay]),
    [['t2@20261207', true, 0]],
  );
  // Without real time, the timetable.
  assert.equal(buildPassages({ timetable, stop: { ids: [NOTRE_DAME] }, now: NOW }).length, 2);
});

test('a trip leaving from two platforms of one stop is listed once', () => {
  const timetable = {
    services: { W: ['20261207'] },
    trips: { t1: ['7', 'W', 'Laxou Plateau de Haye', 0] },
    rows: [
      ['t1', '20187', (20 * 60 + 34) * 60],
      ['t1', '21367', (20 * 60 + 36) * 60],
    ],
  };
  const list = buildPassages({
    timetable,
    stop: { ids: ['20187', '21367'] },
    now: NOW,
    lineName: (id) => id,
  });
  assert.deepEqual(
    list.map((p) => [p.line, p.platform]),
    [['7', '21367']],
  );
});

test('waits, the passages to come, the cancelled ones', () => {
  const list = [
    passage({ time: '20:29' }),
    passage({ time: '20:39', cancelled: true }),
    passage({ time: '20:42' }),
  ];
  assert.equal(minutesLeft(list[2], NOW), 11);
  assert.equal(minutesLeft(list[0], NOW), 0);
  assert.deepEqual(
    upcomingPassages(list, NOW).map((p) => p.trip),
    ['1-20:42'],
  );
  assert.deepEqual(
    cancelledPassages(list, NOW).map((p) => p.trip),
    ['1-20:39'],
  );
  assert.equal(routeOf(list[0]), '114|les glieres');
  assert.equal(passage({ line: '11' }).lineId, '1');
  assert.equal(passage({ line: '2A' }).lineId, '3');
});
