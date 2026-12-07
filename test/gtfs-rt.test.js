import { test } from 'node:test';
import assert from 'node:assert/strict';

import { decodeFeed, readVarint } from '../src/gtfs-rt.js';
import { TRIP_UPDATES, NOW, encodeFeed, varint } from './helpers/fixtures.js';

test('varints, negative ones on 64 bits', () => {
  assert.deepEqual(readVarint(varint(300), 0), [300n, 2]);
  assert.equal(BigInt.asIntN(64, readVarint(varint(-44), 0)[0]), -44n);
  assert.throws(() => readVarint(Buffer.from([0x80]), 0), { kind: 'invalid' });
});

test('the real trip updates of Vitalis', () => {
  const feed = decodeFeed(TRIP_UPDATES);
  // The trip updates and the time of the fixture are one reading.
  assert.equal(feed.timestamp, NOW / 1000);
  assert.equal(feed.tripUpdates.length, 41);
  assert.deepEqual(feed.alerts, []);
  const [first] = feed.tripUpdates;
  // The trip, its route (the route id "114" of the line 1), its direction
  // and its service day.
  assert.deepEqual(
    [first.tripId, first.routeId, first.directionId, first.startDate],
    ['574822', '114', 0, '20261207'],
  );
  // A time and a delay on every event; no trip cancelled.
  const events = feed.tripUpdates.flatMap((update) =>
    update.stops.flatMap((stop) => [stop.arrival, stop.departure].filter(Boolean)),
  );
  assert.equal(events.length, 2406);
  assert.ok(events.every((event) => Number.isFinite(event.time) && event.delay !== null));
  assert.ok(feed.tripUpdates.every((update) => !update.cancelled));
  // Every run from its first platform; skipped platforms without a time: the
  // last two of a run of the line 11 (cut short), every one of another run.
  assert.ok(feed.tripUpdates.every((update) => update.stops[0].sequence === 1));
  const skipped = feed.tripUpdates.flatMap((update) => update.stops.filter((stop) => stop.skipped));
  assert.equal(skipped.length, 31);
  assert.ok(skipped.every((stop) => stop.arrival === null && stop.departure === null));
  assert.deepEqual(
    feed.tripUpdates
      .find((update) => update.tripId === '571288')
      .stops.slice(-2)
      .map((stop) => [stop.stopId, stop.skipped]),
    [
      ['20960', true],
      ['20760', true],
    ],
  );
  assert.deepEqual(first.stops.slice(0, 2), [
    {
      sequence: 1,
      stopId: '21012',
      arrival: null,
      departure: { delay: 7, time: 1796672407 },
      skipped: false,
      noData: false,
    },
    {
      sequence: 2,
      stopId: '21657',
      arrival: { delay: 10, time: 1796672464 },
      departure: { delay: 10, time: 1796672464 },
      skipped: false,
      noData: false,
    },
  ]);
});

test('cancelled trips, skipped stops, effects; garbage refused', () => {
  const feed = decodeFeed(
    encodeFeed({
      tripUpdates: [
        { tripId: '1', routeId: 'T1', cancelled: true },
        {
          tripId: '2',
          routeId: 'C4',
          directionId: 1,
          startDate: '20261206',
          stops: [
            { stopId: '596', time: 1796557000, delay: -30 },
            { stopId: '597', skipped: true },
          ],
        },
      ],
      alerts: [
        {
          id: 'a',
          routeIds: ['C'],
          stopIds: ['596'],
          effect: 1,
          url: 'https://x.fr',
        },
      ],
    }),
  );
  assert.equal(feed.tripUpdates[0].cancelled, true);
  const [arrival, skipped] = feed.tripUpdates[1].stops;
  assert.deepEqual(arrival.departure, { delay: -30, time: 1796557000 });
  assert.equal(feed.tripUpdates[1].startDate, '20261206');
  assert.equal(skipped.skipped, true);
  assert.equal(feed.tripUpdates[1].directionId, 1);
  assert.deepEqual(
    [feed.alerts[0].effect, feed.alerts[0].stopIds, feed.alerts[0].url],
    [1, ['596'], 'https://x.fr'],
  );
  assert.throws(() => decodeFeed(Buffer.from('<html>Bad Gateway</html>')), { kind: 'invalid' });
  assert.throws(() => decodeFeed(Buffer.alloc(0)), { kind: 'invalid' });
});
