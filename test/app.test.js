// The whole integration against the fake Gladys of the SDK
// (`@gladysassistant/integration-sdk/testing`), which checks the discovered
// devices, the states and the scene events like the host API does, and a
// fake Vitalis serving real (reduced) open data.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';

import { createApp, SCENE_ACTIONS, ACTIONS, IDLE_INTERVAL_MS } from '../src/app.js';
import { WIDGETS } from '../src/widgets.js';
import { TRIGGERS } from '../src/events.js';
import { formatTime } from '../src/time.js';
import {
  fakeVitalis,
  storePath,
  silent,
  encodeFeed,
  NOW,
  TZ,
  GTFS_URL,
  TRIP_UPDATES_URL,
  GTFS_LAST_MODIFIED,
} from './helpers/fixtures.js';

const CONFIG = {
  stop_1: 'Notre-Dame',
  stop_1_line: 'ligne 1',
  stop_1_direction: 'Les Glières',
  stop_2: 'grand cerf',
  stop_3: 'Nulle part',
  // A field of an older form: Vitalis has no traffic, it is ignored.
  lines: '1, 2A',
  interval: '60',
  language: 'fr',
};
const URLS = { gtfsUrl: GTFS_URL, tripUpdatesUrl: TRIP_UPDATES_URL };
const PREFIX = 'ext:test-integration';
const GARES_T1 = `${PREFIX}:stop:notre-dame_1_les-glieres`;
const REPUBLIQUE = `${PREFIX}:stop:gare-grand-cerf`;
const MINUTE = 60 * 1000;
const TRIP_UPDATES = 'trip_updates';

/**
 * @description The integration, connected to a fake Gladys and a fake Vitalis.
 * @param {object} [options] - `{ config, path, logger, tripUpdates }`:
 * `tripUpdates` the feed of the first reading (the real one by default).
 * @returns {Promise<object>} `{ gladys, app, api, clock, path }`.
 */
async function startApp({
  config = CONFIG,
  path = storePath(),
  logger = silent,
  tripUpdates = null,
} = {}) {
  const clock = { now: NOW };
  const api = fakeVitalis();
  if (tripUpdates) {
    api.state.tripUpdates = tripUpdates;
  }
  const gladys = createFakeGladys({ config });
  const app = createApp(gladys, {
    fetch: api,
    ...URLS,
    storePath: path,
    now: () => clock.now,
    timeZone: TZ,
    timers: false,
    logger,
  });
  await gladys.connect();
  await app.whenReady();
  return { gladys, app, api, clock, path };
}

/**
 * @description A trip update written like Vitalis writes it: the time and
 * the delay of its platform, the service day of the run.
 * @param {object} passage - The passage it updates.
 * @param {object} [fields] - `{ delay }` in minutes, or `{ cancelled }`.
 * @returns {object} For encodeFeed().
 */
const updateOf = (passage, { delay = 0, cancelled = false } = {}) => ({
  tripId: passage.trip.split('@')[0],
  startDate: passage.trip.split('@')[1],
  routeId: passage.lineId,
  cancelled,
  stops: cancelled
    ? []
    : [
        {
          stopId: passage.platform,
          time: (passage.scheduled + delay * MINUTE) / 1000,
          delay: delay * 60,
        },
      ],
});

const created = async (gladys, externalId) => {
  const device = gladys.fake.discoveredDevices.find((d) => d.external_id === externalId);
  assert.ok(device, `${externalId} is offered`);
  await gladys.fake.deviceCreated(device);
  return device;
};
const eventsOf = (gladys, key) => gladys.fake.sceneEvents.filter((event) => event.key === key);
const realtimeReads = (app) => app.api.requests.byEndpoint[TRIP_UPDATES] ?? 0;

test('two stops become two devices; unknown names are reported', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  assert.deepEqual(
    gladys.fake.discoveredDevices.map((device) => [device.external_id, device.name]),
    [
      [GARES_T1, 'Vitalis Notre-Dame (1 → Les Glières)'],
      [REPUBLIQUE, 'Vitalis Gare Grand Cerf'],
    ],
  );
  const status = gladys.fake.connectionStatus;
  assert.equal(status.connected, true);
  assert.equal(
    status.message.fr,
    'Connecté au réseau Vitalis : 2 arrêt(s), temps réel lu toutes les 60 s. Inconnu ou ambigu : Nulle part.',
  );
  // The timetable once, the real time of both stops in one request; no alert.
  assert.deepEqual(
    api.calls.map((call) => call.path),
    [GTFS_URL, TRIP_UPDATES_URL],
  );
  // The first readings are a baseline: nothing fires.
  assert.deepEqual(gladys.fake.sceneEvents, []);
});

test('created devices get their states, sent again after the creation', async (t) => {
  const { gladys, app, api, clock } = await startApp();
  t.after(() => gladys.fake.shutdown());
  await created(gladys, GARES_T1);
  await created(gladys, REPUBLIQUE);
  const [next] = app.getSnapshot('notre-dame_1_les-glieres').passages;
  assert.deepEqual(
    [next.trip, next.destination, next.realtime],
    ['574820@20261207', 'Les Glières', true],
  );
  assert.equal(gladys.fake.lastState(`${GARES_T1}:wait`), Math.floor((next.at - NOW) / MINUTE));
  assert.equal(
    gladys.fake.lastState(`${GARES_T1}:next`),
    '1 → Les Glières · 9 min (+2 min de retard)',
  );
  assert.equal(gladys.fake.lastState(`${GARES_T1}:delay`), 2);
  assert.equal(gladys.fake.lastState(`${GARES_T1}:following`), 26);
  // Gare Grand Cerf: the O and the 13 at their platforms.
  assert.equal(gladys.fake.lastState(`${REPUBLIQUE}:next`), 'O → Gare Grand Cerf · À l’approche');
  assert.equal(gladys.fake.lastState(`${REPUBLIQUE}:following`), 0);
  // The bus gets four minutes late.
  api.state.tripUpdates = encodeFeed({
    timestamp: (NOW + MINUTE) / 1000,
    tripUpdates: [updateOf(next, { delay: 4 })],
  });
  clock.now += MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.lastState(`${GARES_T1}:delay`), 4);
  assert.match(gladys.fake.lastState(`${GARES_T1}:next`), /\(\+4 min de retard\)$/);
});

test('departure soon: fired close to its mark, once, between two readings too', async (t) => {
  // The 1 towards Les Glières of 20:38, announced 25 minutes ahead at the
  // first reading (a baseline: nothing fires).
  const { gladys, app, api, clock } = await startApp({
    config: {
      stop_1: 'Notre-Dame',
      stop_1_line: '1',
      stop_1_direction: 'Les Glières',
      language: 'en',
    },
    tripUpdates: encodeFeed({
      tripUpdates: [
        {
          tripId: '574820',
          startDate: '20261207',
          routeId: '114',
          stops: [{ stopId: '21367', time: (NOW + 25 * MINUTE) / 1000, delay: 1100 }],
        },
      ],
    }),
  });
  t.after(() => gladys.fake.shutdown());
  const [passage] = app.getSnapshot('notre-dame_1_les-glieres').passages;
  assert.equal(passage.trip, '574820@20261207');
  clock.now += MINUTE;
  const at = clock.now + 12 * MINUTE;
  api.state.tripUpdates = encodeFeed({
    timestamp: clock.now / 1000,
    tripUpdates: [updateOf(passage, { delay: (at - passage.scheduled) / MINUTE })],
  });
  await app.readStops({ force: true });
  const ours = () =>
    eventsOf(gladys, TRIGGERS.DEPARTURE_SOON).filter(
      (event) => event.data.time === formatTime(at, TZ),
    );
  assert.deepEqual(ours(), []);
  // Seven minutes later, without a reading: the 5-minute mark (between readings).
  clock.now += 7 * MINUTE + 10000;
  await app.checkReminders();
  assert.deepEqual(
    ours().map((event) => [event.data.minutes, event.data.line, event.data.destination]),
    [['5', '1', 'Les Glières']],
  );
  assert.equal(ours()[0].data.stop, `${PREFIX}:stop:notre-dame_1_les-glieres`);
  assert.match(
    ours()[0].data.summary,
    new RegExp(`^1 towards Les Glières leaves Notre-Dame in 5 min \\(${formatTime(at, TZ)}`),
  );
  await app.checkReminders();
  await app.readStops({ force: true });
  assert.equal(ours().length, 1);
});

test('departure cancelled: fired once per trip of the next hour, kept across a restart', async (t) => {
  const path = storePath();
  const config = { stop_1: 'Notre-Dame', stop_1_line: '3', language: 'fr' };
  const { gladys, app, api, clock } = await startApp({ config, path });
  t.after(() => gladys.fake.shutdown());
  const passage = app
    .getSnapshot('notre-dame_3')
    .passages.filter((entry) => entry.destination === 'Poitiers Sud')[0];
  assert.equal(formatTime(passage.scheduled, TZ), '20:32');
  api.state.tripUpdates = encodeFeed({ tripUpdates: [updateOf(passage, { cancelled: true })] });
  await app.readStops({ force: true });
  await app.readStops({ force: true });
  const cancelled = eventsOf(gladys, TRIGGERS.DEPARTURE_CANCELLED);
  assert.deepEqual(
    cancelled.map((event) => [event.data.line, event.data.time, event.data.stop]),
    [['3', '20:32', `${PREFIX}:stop:notre-dame_3`]],
  );
  assert.equal(
    cancelled[0].data.summary,
    'Le 3 de 20:32 vers Poitiers Sud à Notre-Dame est supprimé.',
  );
  // Shown in the widget, left out of the waits.
  const widget = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language: 'fr' });
  assert.deepEqual(
    widget.data.content.components[2].items
      .filter((item) => item.label === '3 → Poitiers Sud')
      .map((item) => [item.value, item.color]),
    [['supprimé 20:32 · 19 min', 'warning']],
  );
  // A restart on the same /data: nothing replayed, nothing downloaded again.
  const second = createFakeGladys({ config });
  t.after(() => second.fake.shutdown());
  const calls = api.calls.length;
  clock.now += MINUTE;
  const restarted = createApp(second, {
    fetch: api,
    ...URLS,
    storePath: path,
    now: () => clock.now,
    timeZone: TZ,
    timers: false,
    logger: silent,
  });
  await second.connect();
  await restarted.whenReady();
  await restarted.readStops({ force: true });
  assert.deepEqual(eventsOf(second, TRIGGERS.DEPARTURE_CANCELLED), []);
  assert.deepEqual(
    api.calls.slice(calls).map((call) => call.path),
    [TRIP_UPDATES_URL, TRIP_UPDATES_URL],
  );
});

test('a platform skipped at the first reading: a cancelled passage, a baseline', async (t) => {
  // No platform of these stops is skipped in the reading of the fixtures:
  // the 3 towards Poitiers Sud of 20:50 skipping Notre-Dame (a diversion),
  // by hand, written like Vitalis writes it (no time, the service day). The
  // feed holds no other update: the others keep their timetable.
  const { gladys, app } = await startApp({
    config: {
      stop_1: 'Notre-Dame',
      stop_1_line: '3',
      stop_1_direction: 'Poitiers Sud',
      language: 'fr',
    },
    tripUpdates: encodeFeed({
      tripUpdates: [
        {
          tripId: '574359',
          startDate: '20261207',
          routeId: '162',
          stops: [{ stopId: '21367', skipped: true }],
        },
      ],
    }),
  });
  t.after(() => gladys.fake.shutdown());
  const stop = `${PREFIX}:stop:notre-dame_3_poitiers-sud`;
  await created(gladys, stop);
  assert.deepEqual(
    app
      .getSnapshot('notre-dame_3_poitiers-sud')
      .passages.map((p) => [p.destination, formatTime(p.scheduled, TZ), p.cancelled]),
    [
      ['Poitiers Sud', '20:32', false],
      ['Poitiers Sud', '20:50', true],
      ['Poitiers Sud', '21:17', false],
    ],
  );
  // Left out of the waits: the next bus is the one of 20:32, by the timetable.
  assert.equal(gladys.fake.lastState(`${stop}:next`), '3 → Poitiers Sud · 1 min (théorique)');
  // Already cancelled at the first reading: no event.
  await app.readStops({ force: true });
  assert.deepEqual(eventsOf(gladys, TRIGGERS.DEPARTURE_CANCELLED), []);
  const widget = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language: 'fr' });
  assert.deepEqual(
    widget.data.content.components[2].items.map((item) => [item.label, item.value]),
    [['3 → Poitiers Sud', '1 min · supprimé 20:50']],
  );
});

test('without an estimate: the timetable, said so, no delay published', async (t) => {
  const { gladys, app, api } = await startApp({
    config: {
      stop_1: 'Notre-Dame',
      stop_1_line: '1',
      stop_1_direction: 'Les Glières',
      language: 'fr',
    },
  });
  t.after(() => gladys.fake.shutdown());
  const stop = `${PREFIX}:stop:notre-dame_1_les-glieres`;
  await created(gladys, stop);
  const delays = () =>
    gladys.fake.states.filter((state) => state.device_feature_external_id === `${stop}:delay`)
      .length;
  const published = delays();
  assert.equal(published, 1);
  api.state.tripUpdates = encodeFeed({ tripUpdates: [] });
  await app.readStops({ force: true });
  assert.equal(gladys.fake.lastState(`${stop}:next`), '1 → Les Glières · 7 min (théorique)');
  assert.equal(delays(), published);
});

test('one request for every stop; quiet stops every 10 minutes', async (t) => {
  const { gladys, app, clock } = await startApp({
    config: {
      stop_1: 'Notre-Dame',
      stop_2: 'Gare Grand Cerf',
      stop_2_line: '2A',
      interval: '30',
      added_stops: [
        { stop: 'place-lepetit', line: '', direction: '' },
        { stop: 'notre-dame', line: '1', direction: '' },
      ],
    },
  });
  t.after(() => gladys.fake.shutdown());
  assert.equal(app.getStops().length, 4);
  // The stored route id "1" is the line 11 (not the line 1).
  assert.equal(app.getStops()[3].name, 'Notre-Dame (11)');
  const before = realtimeReads(app);
  clock.now += 31 * 1000;
  await app.readStops();
  assert.equal(realtimeReads(app), before + 1, 'four devices, one request');
  // The Noctambus N2B leaves Gare Grand Cerf tomorrow only: read every 10
  // minutes.
  const quietStop = await startApp({
    config: { stop_1: 'Gare Grand Cerf', stop_1_line: 'N2B' },
  });
  t.after(() => quietStop.gladys.fake.shutdown());
  const quiet = realtimeReads(quietStop.app);
  quietStop.clock.now += MINUTE;
  await quietStop.app.readStops();
  assert.equal(realtimeReads(quietStop.app), quiet);
  quietStop.clock.now += IDLE_INTERVAL_MS;
  await quietStop.app.readStops();
  assert.equal(realtimeReads(quietStop.app), quiet + 1);
});

test('the open data down: a clear status; without real time, the timetable', async (t) => {
  const { gladys, app, api, clock } = await startApp();
  t.after(() => gladys.fake.shutdown());
  await created(gladys, GARES_T1);
  api.state.fail = 503;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.connectionStatus.message.en, /do not answer \(trip_updates: HTTP 503\)/);
  // The timetable kept in /data still gives the departures.
  assert.match(gladys.fake.lastState(`${GARES_T1}:next`), /\(théorique\)$/);
  api.state.fail = null;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, true);
  assert.doesNotMatch(gladys.fake.lastState(`${GARES_T1}:next`), /théorique/);
  // The real time alone failing (the timetable is kept): the status says it,
  // the timetable meanwhile.
  api.state.failRealtime = 502;
  clock.now += 2 * MINUTE;
  await app.readStops();
  assert.equal(gladys.fake.connectionStatus.connected, false);
  assert.match(gladys.fake.lastState(`${GARES_T1}:next`), /\(théorique\)$/);
});

test('widgets: followed stops, a typed stop; valid in every language', async (t) => {
  const { gladys } = await startApp();
  t.after(() => gladys.fake.shutdown());
  for (const language of ['en', 'fr', 'de', 'es']) {
    const answers = [
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, { settings: {}, language }),
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
        settings: { stops: [GARES_T1, REPUBLIQUE] },
        language,
      }),
      await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
        settings: { stop_name: 'Gare Grand Cerf', line: '2A' },
        language,
      }),
    ];
    for (const answer of answers) {
      assert.equal(answer.success, true);
      assert.deepEqual(validateWidgetContent(answer.data.content), [], language);
    }
  }
  const typed = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
    settings: { stop_name: 'Gare Grand Cerf', line: '2A' },
    language: 'fr',
  });
  const [heading, , status] = typed.data.content.components;
  assert.equal(heading.text, 'Gare Grand Cerf (2A)');
  assert.deepEqual(
    status.items.map((item) => [item.label, item.value]),
    [['2A → Lavoisier', '1 min · 20 min']],
  );
  const unknown = await gladys.fake.widgetGet(WIDGETS.DEPARTURES, {
    settings: { stop_name: 'Gare Grand Cerf', line: 'Z9' },
    language: 'en',
  });
  assert.equal(unknown.data.content.components[0].text, 'Unknown or ambiguous: Z9.');
});

test('scene action: the next departures of a stop', async (t) => {
  const { gladys } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const next = await gladys.fake.sceneAction(SCENE_ACTIONS.GET_NEXT_DEPARTURES, {
    stop: REPUBLIQUE,
  });
  assert.equal(next.success, true);
  const { outputs } = next.data;
  assert.deepEqual(
    [outputs.found, outputs.line, outputs.destination, outputs.minutes, outputs.realtime],
    [true, 'O', 'Gare Grand Cerf', 0, true],
  );
  assert.equal(outputs.delay_minutes, 0);
  // The 13 towards Buxerolles Bourg, at its platform too, follows.
  assert.equal(
    outputs.summary,
    'Prochain passage à Gare Grand Cerf : O vers Gare Grand Cerf à l’approche. Le suivant à l’approche.',
  );
  // No device given: the first stop.
  const first = await gladys.fake.sceneAction(SCENE_ACTIONS.GET_NEXT_DEPARTURES, {});
  assert.equal(first.data.outputs.stop_name, 'Notre-Dame (1 → Les Glières)');
  assert.deepEqual(Object.values(SCENE_ACTIONS), ['get_next_departures']);
});

test('configuration actions: test, find a stop, diagnostic', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const tested = await gladys.fake.action(ACTIONS.TEST_CONNECTION);
  assert.equal(tested.success, true);
  const fr = tested.data.message.fr;
  assert.match(fr, /^Open data Vitalis joint : 12 lignes, 241 arrêts/);
  assert.match(fr, /Notre-Dame \(1 → Les Glières\) : \d+ passage\(s\), prochain 1 dans 9 min/);
  assert.match(fr, /Gare Grand Cerf : 11 passage\(s\), prochain O à l’approche/);
  assert.match(fr, /inconnu ou ambigu : Nulle part$/);
  // The timetable asked again with If-Modified-Since: a 304.
  const gtfs = api.calls.filter((call) => call.path === GTFS_URL);
  assert.equal(gtfs.length, 2);
  assert.equal(gtfs[1].headers['if-modified-since'], GTFS_LAST_MODIFIED);
  const found = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'grand cerf' });
  const text = found.data.message.fr;
  assert.match(text, /^Saisissez le nom/);
  // The short ids of the platforms, the lines in the order of the network.
  assert.match(text, /\n• Gare Grand Cerf \[20001, 20002\] → 2A, 2B, 13, N2B, O$/);
  const short = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'r' });
  assert.match(short.data.message.en, /at least two letters/);
  const none = await gladys.fake.action(ACTIONS.SEARCH_STOP, { query: 'zzz' });
  assert.equal(none.data.message.en, 'No stop matches "zzz".');
  const diagnostic = await gladys.fake.action(ACTIONS.DIAGNOSTIC);
  assert.match(diagnostic.data.message.en, /Vitalis diagnostic/);
});

test('test the connection: the open data unreachable', async (t) => {
  const { gladys, api } = await startApp();
  t.after(() => gladys.fake.shutdown());
  api.state.fail = 'network';
  const tested = await gladys.fake.action(ACTIONS.TEST_CONNECTION);
  // The timetable kept answers for the lines and stops; the real time says
  // the failure.
  assert.match(tested.data.message.fr, /^Open data Vitalis joint : 12 lignes, 241 arrêts · /);
  assert.match(
    tested.data.message.fr,
    / · Open data Vitalis : l’open data du réseau Vitalis ne répond pas · /,
  );
  assert.match(tested.data.message.en, /Vitalis open data: the open data of Vitalis do not answer/);
});

test('add, list and remove stops with the buttons, beyond the three of the form', async (t) => {
  const { gladys, app } = await startApp();
  t.after(() => gladys.fake.shutdown());
  const added = await gladys.fake.action(ACTIONS.ADD_STOP, {
    stop: 'grand cerf',
    line: 'ligne 2B',
  });
  assert.match(added.data.message.en, /^Stop added: Gare Grand Cerf \(2B\)\. 3 stop\(s\)/);
  // Stored as resolved: the stop code and the route id of the 2B.
  assert.deepEqual(gladys.fake.config.added_stops, [
    { stop: 'gare-grand-cerf', line: '4', direction: '' },
  ]);
  assert.ok(
    gladys.fake.discoveredDevices.some(
      (device) => device.external_id === `${PREFIX}:stop:gare-grand-cerf_2b`,
    ),
  );
  const snapshot = app.getSnapshot('gare-grand-cerf_2b');
  assert.ok(snapshot.passages.length > 0);
  assert.ok(snapshot.passages.every((p) => p.lineId === '4' && p.line === '2B'));
  const again = await gladys.fake.action(ACTIONS.ADD_STOP, { stop: 'Gare Grand Cerf', line: '2B' });
  assert.match(again.data.message.en, /already followed/);
  const unknown = await gladys.fake.action(ACTIONS.ADD_STOP, { stop: 'Nowhere' });
  assert.equal(unknown.data.message.en, 'Unknown or ambiguous: Nowhere.');
  const list = await gladys.fake.action(ACTIONS.LIST_STOPS);
  assert.equal(
    list.data.message.fr,
    '4 arrêt(s) suivi(s) :\n' +
      '1. Notre-Dame (1 → Les Glières) (formulaire, arrêt 1)\n' +
      '2. Gare Grand Cerf (formulaire, arrêt 2)\n' +
      '3. Nulle part (formulaire, arrêt 3, inconnu ou ambigu)\n' +
      '4. Gare Grand Cerf (2B)',
  );
  const inForm = await gladys.fake.action(ACTIONS.REMOVE_STOP, { stop: '2' });
  assert.match(inForm.data.message.en, /is stop 2 of the form/);
  const removed = await gladys.fake.action(ACTIONS.REMOVE_STOP, { stop: '4' });
  assert.match(removed.data.message.en, /^Stop removed: Gare Grand Cerf \(2B\)/);
  assert.deepEqual(gladys.fake.config.added_stops, []);
  assert.equal(app.getStops().length, 2);
});
