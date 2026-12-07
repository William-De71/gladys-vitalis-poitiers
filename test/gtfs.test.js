import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  zipEntries,
  readEntry,
  splitCsvLine,
  eachRow,
  gtfsSeconds,
  serviceDates,
  readGtfs,
  cleanName,
} from '../src/gtfs.js';
import { GTFS_ZIP, makeZip, gtfsFiles } from './helpers/fixtures.js';

test('a zip, deflated or stored, read through its central directory', async () => {
  for (const store of [false, true]) {
    const zip = makeZip({ 'a.txt': 'héllo', 'dir/b.txt': 'b' }, { store });
    const entries = zipEntries(zip);
    assert.deepEqual([...entries.keys()], ['a.txt', 'b.txt']);
    assert.equal((await readEntry(zip, entries, 'a.txt')).toString('utf8'), 'héllo');
    assert.equal(await readEntry(zip, entries, 'none.txt'), null);
  }
  assert.throws(() => zipEntries(Buffer.from('not a zip at all, not at all')), {
    kind: 'invalid',
  });
});

test('CSV: quotes, CRLF, a byte order mark', () => {
  assert.deepEqual(splitCsvLine('a,"b, c",d'), ['a', 'b, c', 'd']);
  assert.deepEqual(splitCsvLine('"say ""hi""",x'), ['say "hi"', 'x']);
  const rows = [];
  eachRow(Buffer.from('﻿id,name\r\n1,"Gare, Poitiers"\r\n\r\n2,GARE\r\n'), (row, column) =>
    rows.push([row[column('id')], row[column('name')]]),
  );
  assert.deepEqual(rows, [
    ['1', 'Gare, Poitiers'],
    ['2', 'GARE'],
  ]);
  eachRow(null, () => assert.fail('no row'));
});

test('GTFS times beyond midnight; the dates of the services', () => {
  assert.equal(gtfsSeconds('06:43:00'), 6 * 3600 + 43 * 60);
  assert.equal(gtfsSeconds('25:10:30'), 25 * 3600 + 10 * 60 + 30);
  assert.equal(gtfsSeconds('soon'), null);
  const calendar = Buffer.from(
    'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
      'WEEK,1,1,1,1,1,0,0,20261001,20261231\n',
  );
  const dates = Buffer.from(
    'service_id,date,exception_type\nWEEK,20261028,2\nSUN,20261101,1\nOLD,20250101,1\n',
  );
  assert.deepEqual(Object.fromEntries(serviceDates(calendar, dates, '20261026', '20261102')), {
    WEEK: ['20261026', '20261027', '20261029', '20261030', '20261102'],
    SUN: ['20261101'],
  });
});

test('names as written, spaces tidied', () => {
  assert.equal(cleanName('  Gare  Grand Cerf '), 'Gare Grand Cerf');
  assert.equal(cleanName('Notre-Dame'), 'Notre-Dame');
  assert.equal(cleanName(undefined), '');
});

test('the GTFS of Vitalis: reference data, then the departures of some platforms', async () => {
  const reference = await readGtfs(GTFS_ZIP);
  // The routes that run (all route_type 3), no sort order; the route ids are
  // numbers that differ from the names ("1" is the line 11, "114" the line
  // 1).
  assert.deepEqual(
    reference.routes.map((route) => [route.id, route.shortName, route.type, route.sortOrder]),
    [
      ['1', '11', 3, null],
      ['3', '2A', 3, null],
      ['4', '2B', 3, null],
      ['41', 'N2B', 3, null],
      ['114', '1', 3, null],
      ['155', '15', 3, null],
      ['156', '13', 3, null],
      ['160', '17', 3, null],
      ['161', '16', 3, null],
      ['162', '3', 3, null],
      ['225', 'O', 3, null],
      ['232', '33', 3, null],
    ],
  );
  // The platforms only: the stations (location_type 1, "10011") are skipped.
  assert.equal(reference.stops.length, 427);
  assert.equal(reference.timetable, null);
  assert.ok(!reference.stops.some((stop) => stop.id === '10011'));
  assert.deepEqual(
    reference.stops.filter((stop) => stop.name === 'Notre-Dame').map((stop) => stop.id),
    ['20187', '21367'],
  );
  // The names as Vitalis writes them, accents included.
  assert.ok(reference.stops.some((stop) => stop.name === 'Gare Grand Cerf'));
  assert.ok(reference.stops.some((stop) => stop.name === 'Milétrie Laborit'));
  // Gare Grand Cerf: the Pictavienne 2A at one platform, 2B at the other.
  const lines = (id) => [...reference.linesByStop[id]].sort();
  assert.deepEqual(lines('20001'), ['156', '225', '3']);
  assert.deepEqual(lines('20002'), ['156', '225', '4', '41']);
  const ids = ['20187', '21367'];
  const { timetable } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set(ids),
    from: '20261207',
    to: '20261208',
  });
  assert.equal(timetable.rows.length, 33);
  assert.deepEqual(
    ids.map((id) => timetable.rows.filter((row) => row[1] === id).length),
    [16, 17],
  );
  // calendar.txt and calendar_dates.txt: the weekdays, Monday and Tuesday.
  assert.deepEqual(timetable.services, { 5: ['20261207', '20261208'] });
  // The destination: the name of the last stop.
  assert.deepEqual(timetable.trips['571262'], ['1', '5', 'Milétrie Laborit', 0]);
  for (const [tripId, stopId, seconds] of timetable.rows) {
    assert.ok(ids.includes(stopId));
    assert.ok(seconds >= 5 * 3600 && seconds <= 22 * 3600, `${tripId} ${seconds}`);
    const trip = timetable.trips[tripId];
    assert.ok(timetable.services[trip[1]].length > 0, tripId);
  }
  // A terminus is an arrival, never a departure: the last stop of a trip
  // (its highest stop_sequence).
  const files = gtfsFiles();
  const rows = files['stop_times.txt']
    .trim()
    .split('\n')
    .slice(1)
    .map((line) => line.split(','));
  const tripId = rows.at(-1)[0];
  const last = rows
    .filter((row) => row[0] === tripId)
    .sort((a, b) => Number(b[4]) - Number(a[4]))[0];
  const { timetable: end } = await readGtfs(GTFS_ZIP, {
    stopIds: new Set([last[3]]),
    from: '20261206',
    to: '20261213',
  });
  assert.ok(!end.rows.some(([id]) => id === last[0]));
});

test('on demand (pickup_type 2): never a departure', async () => {
  // The line 11 runs on demand in the evening: its trip of 20:23 from
  // Notre-Dame (platform 20187) has pickup_type 2 everywhere.
  const trip = '569841';
  const files = gtfsFiles();
  const booked = `${trip},20:23:00,20:23:00,20187,1,2,2,0,`;
  assert.ok(files['stop_times.txt'].includes(booked));
  const range = { stopIds: new Set(['20187']), from: '20261207', to: '20261207' };
  const { timetable } = await readGtfs(GTFS_ZIP, range);
  assert.ok(!timetable.rows.some(([tripId]) => tripId === trip));
  assert.ok(timetable.rows.some(([tripId]) => tripId === '571262'));
  // The same call turned regular by hand: a departure.
  const regular = files['stop_times.txt'].replace(
    booked,
    `${trip},20:23:00,20:23:00,20187,1,0,0,0,`,
  );
  const { timetable: fixed } = await readGtfs(
    makeZip({ ...files, 'stop_times.txt': regular }),
    range,
  );
  assert.ok(fixed.rows.some(([tripId]) => tripId === trip));
});

test('a line dropping riders on demand ("FLEX…") is left out with its own platforms', async () => {
  // None at Vitalis today (its Flex'e-bus lines F… are on demand only, so no
  // lines): a made-up line through a made-up platform.
  const files = gtfsFiles();
  const zip = makeZip({
    ...files,
    'routes.txt': `${files['routes.txt'].trimEnd()}\nFLEX,1,FLEX,Flex,,3,000000,FFFFFF\n`,
    'trips.txt': `${files['trips.txt'].trimEnd()}\nFLEX,5,FLEX-1,Flex,0,,,0,0\n`,
    'stops.txt': `${files['stops.txt'].trimEnd()}\nFX0,FX0,Flex zone,,46.58,0.34,0,,0\n`,
    'stop_times.txt': `${files['stop_times.txt'].trimEnd()}\nFLEX-1,21:00:00,21:00:00,20187,1,0,0,0,\nFLEX-1,21:10:00,21:10:00,FX0,2,0,0,0,\n`,
  });
  const reference = await readGtfs(zip);
  assert.ok(!reference.routes.some((route) => route.id === 'FLEX'));
  assert.ok(!reference.stops.some((stop) => stop.id === 'FX0'));
  assert.ok(reference.stops.some((stop) => stop.id === '20187'));
});

test('destinations: the last stop of the trip, whatever the headsign', async () => {
  const files = {
    'routes.txt': 'route_id,route_short_name,route_type\nR,9,3\n',
    'stops.txt':
      'stop_id,stop_name,stop_lat,stop_lon\nS1,Un,48.00,0.19\nS2,Deux Sèvres,48.01,0.19\n',
    'trips.txt':
      'route_id,service_id,trip_id,trip_headsign\nR,W,t1,DEUX SEVRES\nR,W,t2,Aller\nR,W,t3,\n',
    'calendar.txt':
      'service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\n' +
      'W,1,1,1,1,1,1,1,20261201,20261231\n',
    'stop_times.txt':
      'trip_id,arrival_time,departure_time,stop_id,stop_sequence,pickup_type\n' +
      't1,08:00:00,08:00:00,S1,1,0\nt1,08:05:00,08:05:00,S2,2,0\n' +
      't2,09:00:00,09:00:00,S1,1,\nt2,09:05:00,09:05:00,S2,2,\n' +
      't3,10:00:00,10:00:00,S1,1,2\nt3,10:05:00,10:05:00,S2,2,2\n',
  };
  const zip = makeZip(files);
  const reference = await readGtfs(zip);
  assert.deepEqual(reference.linesByStop, { S1: ['R'], S2: ['R'] });
  const { timetable } = await readGtfs(zip, {
    stopIds: new Set(['S1']),
    from: '20261203',
    to: '20261203',
  });
  assert.deepEqual(
    timetable.rows.map(([tripId]) => [tripId, timetable.trips[tripId][2]]),
    [
      ['t1', 'Deux Sèvres'],
      ['t2', 'Deux Sèvres'],
    ],
  );
  // A line on demand everywhere is no line.
  const onDemand = await readGtfs(
    makeZip({
      ...files,
      'stop_times.txt': files['stop_times.txt'].replace(/,0\n/g, ',2\n').replace(/,\n/g, ',2\n'),
    }),
  );
  assert.deepEqual(onDemand.routes, []);
});

test('a GTFS without its files is refused', async () => {
  await assert.rejects(readGtfs(makeZip({ 'agency.txt': 'agency_id\n1\n' })), {
    kind: 'invalid',
  });
});
