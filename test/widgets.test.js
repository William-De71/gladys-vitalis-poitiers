// The widget contents pass the validator of the SDK (what the core would
// drop or truncate), in every language.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';

import {
  buildDeparturesWidget,
  messageContent,
  readCount,
  routeValue,
  BOARD_COUNT,
  WIDGETS,
} from '../src/widgets.js';
import { LANGUAGES } from '../src/i18n.js';
import { NOW, TZ, passage, fixturePassages } from './helpers/fixtures.js';

const NOTRE_DAME = await fixturePassages('Notre-Dame');
const GARE = await fixturePassages('Gare Grand Cerf');

/**
 * @description Assert that the core would keep the content whole.
 * @param {object} content - The content.
 * @param {string} label - For the message.
 */
function assertValid(content, label) {
  assert.deepEqual(validateWidgetContent(content), [], label);
}

test('one widget only: the departures (Vitalis publishes no traffic)', () => {
  assert.deepEqual(WIDGETS, { DEPARTURES: 'departures' });
});

test('departures widget: one compact row per route, soonest first, in every language', () => {
  for (const language of LANGUAGES) {
    const content = buildDeparturesWidget({
      title: 'Notre-Dame',
      passages: NOTRE_DAME,
      readAt: NOW,
      count: 6,
      language,
      now: NOW,
      timeZone: TZ,
    });
    assertValid(content, language);
    const [heading, caption, status] = content.components;
    assert.equal(heading.text, 'Notre-Dame');
    assert.match(caption.text, /^Vitalis · .*20:30/);
    assert.equal(status.items.length, 6);
  }
  // Notre-Dame: a delay of 5 minutes turns the row orange (the 15).
  const notreDame = buildDeparturesWidget({
    title: 'Notre-Dame',
    passages: NOTRE_DAME,
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assert.deepEqual(
    notreDame.components[2].items.map((item) => [item.label, item.value, item.color]),
    [
      ['3 → Poitiers Sud', '1 min · 17 min', 'success'],
      ['O → Gare Grand Cerf', '3 min', 'success'],
      ['16 → Edith Augustin', '4 min', 'success'],
      ['11 → Milétrie Laborit', '6 min', 'success'],
      ['15 → Campus', '7 min', 'warning'],
      ['1 → Les Glières', '9 min · 26 min', 'success'],
    ],
  );
  // Gare Grand Cerf: the buses at their platform now, the Pictaviennes.
  const gare = buildDeparturesWidget({
    title: 'Gare Grand Cerf',
    passages: GARE,
    readAt: NOW,
    count: 4,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assert.deepEqual(
    gare.components[2].items.map((item) => [item.label, item.value, item.color]),
    [
      ['O → Gare Grand Cerf', 'À l’approche', 'success'],
      ['13 → Buxerolles Bourg', 'À l’approche · 33 min', 'success'],
      ['2A → Lavoisier', '1 min · 20 min', 'success'],
      ['2B → Lavoisier', '9 min · 29 min', 'success'],
    ],
  );
});

test('departures widget: a cancelled trip and a late one colour their row', () => {
  const passages = [
    passage({ time: '20:35', cancelled: true, trip: 'C1' }),
    passage({ time: '20:43', trip: 'C2' }),
    passage({ time: '20:33', line: '3', destination: 'Poitiers Sud', delay: 6 }),
    passage({ time: '20:37', line: '13', destination: 'Buxerolles Bourg' }),
  ].sort((a, b) => a.at - b.at);
  const content = buildDeparturesWidget({
    title: 'Notre-Dame',
    passages,
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(content, 'troubled');
  assert.deepEqual(
    content.components[2].items.map((item) => [item.label, item.value, item.color]),
    [
      ['13 → Buxerolles Bourg', '6 min', 'success'],
      ['3 → Poitiers Sud', '8 min', 'warning'],
      ['1 → Les Glières', 'supprimé 20:35 · 12 min', 'warning'],
    ],
  );
});

test('departures widget: the two next trips, the cancellations of the hour, the colour of what is shown', () => {
  const rows = (passages) =>
    buildDeparturesWidget({
      title: 'Notre-Dame',
      passages: passages.sort((a, b) => a.at - b.at),
      readAt: NOW,
      count: 6,
      language: 'fr',
      now: NOW,
      timeZone: TZ,
    }).components[2].items.map((item) => [item.label, item.value, item.color]);
  // A short destination: room for two trips and a cancellation.
  const short = (fields) => passage({ line: '2A', destination: 'Lavoisier', ...fields });
  // A cancellation after the two next trips is shown: it explains the orange.
  assert.deepEqual(
    rows([
      short({ time: '20:37' }),
      short({ time: '20:47' }),
      short({ time: '20:57', cancelled: true }),
    ]),
    [['2A → Lavoisier', '6 min · 16 min · supprimé 20:57', 'warning']],
  );
  // A cancellation between two trips does not hide the second one.
  assert.deepEqual(
    rows([
      short({ time: '20:37' }),
      short({ time: '20:47', cancelled: true }),
      short({ time: '20:57' }),
    ]),
    [['2A → Lavoisier', '6 min · supprimé 20:47 · 26 min', 'warning']],
  );
  // Beyond the hour, the same service day: still two trips.
  assert.deepEqual(rows([short({ time: '21:50' }), short({ time: '21:59' })]), [
    ['2A → Lavoisier', '21:50 · 21:59', 'success'],
  ]);
  // Too long for one line: the trip after the next goes first, then the
  // latest cancellations; the next trip that runs always stays.
  const far = (fields) => passage({ line: '2A', destination: 'Futuroscope LPI', ...fields });
  assert.deepEqual(
    rows([
      far({ time: '20:34', cancelled: true }),
      far({ time: '20:35', cancelled: true }),
      far({ time: '20:38' }),
      far({ time: '20:52' }),
    ]),
    [['2A → Futuroscope LPI', 'supprimé 20:34 · 7 min', 'warning']],
  );
  // A row cut down to its next trip is no longer orange for what it hides.
  const longest = (fields) =>
    passage({
      line: '2A',
      destination: 'Buxerolles Mairie / Milétrie Laborit / Futuroscope LPI',
      ...fields,
    });
  assert.deepEqual(
    rows([longest({ time: '20:35', cancelled: true }), longest({ time: '20:38' })]).map(
      ([, value, color]) => [value, color],
    ),
    [['7 min', 'success']],
  );
});

test('departures widget: times beyond an hour, the next days, nothing announced', () => {
  const options = { language: 'en', now: NOW, timeZone: TZ };
  const late = [passage({ time: '20:37' }), passage({ time: '21:03', realtime: false })];
  assert.equal(routeValue(late, options), '6 min · 32 min');
  // Later today on the clock stays a plain time.
  assert.equal(routeValue([passage({ time: '21:59' })], options), '21:59');
  const timetable = (time) => passage({ time, realtime: false });
  assert.equal(routeValue([timetable('23:50')], options), '23:50');
  const sunday = buildDeparturesWidget({
    title: 'Les Glières',
    passages: [timetable('29:55'), timetable('30:16')],
    readAt: NOW,
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(sunday, 'tomorrow');
  assert.equal(sunday.components[2].items[0].value, 'demain 05:55');
  assert.equal(routeValue([timetable('53:10')], options), 'Wed 05:10');
  const empty = buildDeparturesWidget({
    title: 'Les Glières',
    passages: [],
    readAt: NOW,
    count: 6,
    language: 'de',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(empty, 'empty');
  assert.equal(
    empty.components[1].text,
    'Keine Abfahrt angekündigt. Vitalis · aktualisiert um 20:30.',
  );
  assert.equal(empty.ttl_seconds, 300);
});

test('departures widget: several stops in one list, a row per stop then its routes', () => {
  const content = buildDeparturesWidget({
    boards: [
      {
        title: 'Notre-Dame',
        label: 'Notre-Dame',
        passages: NOTRE_DAME.filter((p) => p.lineId === '114'),
        readAt: NOW,
      },
      { title: 'Gare Grand Cerf', label: 'Gare Grand Cerf', passages: GARE, readAt: NOW - 60000 },
      { title: 'Les Glières', label: 'Les Glières', passages: [], readAt: NOW },
    ],
    count: 6,
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  assertValid(content, 'several');
  const [heading, caption, status] = content.components;
  // Cut to the length the core keeps.
  assert.equal(heading.text, 'Notre-Dame · Gare Grand Cerf · Les Gliè…');
  assert.equal(caption.text, 'Vitalis');
  assert.equal(status.items[0].icon, 'map-pin');
  assert.equal(status.items[0].value, 'lu à 20:30');
  // Ten rows at most: each stop keeps its row, its routes share the rest.
  assert.deepEqual(
    status.items.map((item) => [item.label, item.value]),
    [
      ['Notre-Dame', 'lu à 20:30'],
      ['1 → Les Glières', '9 min · 26 min'],
      ['1 → Milétrie Patis', '11 min'],
      ['Gare Grand Cerf', 'lu à 20:29'],
      ['O → Gare Grand Cerf', 'À l’approche'],
      ['13 → Buxerolles Bourg', 'À l’approche · 33 min'],
      ['Les Glières', 'Aucun passage annoncé'],
    ],
  );
  assert.ok(status.items.length <= 10);
});

test('messages and settings', () => {
  assertValid(messageContent('Hello'), 'message');
  assert.equal(readCount(undefined, BOARD_COUNT), BOARD_COUNT.default);
  assert.equal(readCount('99', BOARD_COUNT), BOARD_COUNT.max);
  assert.equal(readCount(0, BOARD_COUNT), BOARD_COUNT.min);
});
