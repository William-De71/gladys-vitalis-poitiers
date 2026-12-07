// The traps of the Gladys core that the fake Gladys does not catch
// (community feedback, thread 11005): a device is only polled with
// should_poll AND poll_frequency, every feature needs min / max / read_only /
// has_feedback, a wrong category / type pair shows no icon nor label, and a
// single invalid field rejects the whole discovery batch.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_FEATURE_UNITS,
} from '@gladysassistant/integration-sdk';

import {
  stopKey,
  followedName,
  idsOf,
  parseExternalId,
  buildStopDevice,
  buildStopStates,
  DEVICE_TYPES,
} from '../src/device.js';
import { LANGUAGES } from '../src/i18n.js';
import { fakeGladys, NOW, TZ, passage } from './helpers/fixtures.js';

const NOTRE_DAME_1 = {
  stop: { code: 'notre-dame', name: 'Notre-Dame' },
  line: { id: '114', name: '1', mode: 'bus' },
  direction: 'Les Glières',
};
NOTRE_DAME_1.key = stopKey(NOTRE_DAME_1.stop, NOTRE_DAME_1.line, NOTRE_DAME_1.direction);
NOTRE_DAME_1.name = followedName(NOTRE_DAME_1);
const GARE = {
  stop: { code: 'gare-grand-cerf', name: 'Gare Grand Cerf' },
  line: null,
  direction: '',
};
GARE.key = stopKey(GARE.stop, null, '');
GARE.name = followedName(GARE);
// The line 2A is the route "3": the device uses its name.
const LEPETIT_2A = {
  stop: { code: 'place-lepetit', name: 'Place Lepetit' },
  line: { id: '3', name: '2A', mode: 'bus' },
  direction: '',
};
LEPETIT_2A.key = stopKey(LEPETIT_2A.stop, LEPETIT_2A.line, '');
LEPETIT_2A.name = followedName(LEPETIT_2A);
const PASSAGES = [
  passage({ time: '20:43', delay: 1 }),
  passage({ time: '20:58', delay: 0 }),
  passage({ time: '20:39', line: '2A', destination: 'Lavoisier' }),
];
const forStop = (list) =>
  list.filter((entry) => entry.lineId === '114').sort((a, b) => a.at - b.at);

const devices = (language) => [
  buildStopDevice(fakeGladys, NOTRE_DAME_1, language),
  buildStopDevice(fakeGladys, GARE, language),
  buildStopDevice(fakeGladys, LEPETIT_2A, language),
];

// Pairs with an icon and a label in the Gladys front (front/src/utils/consts.js).
const PAIRS = [
  [DEVICE_FEATURE_CATEGORIES.TEXT, DEVICE_FEATURE_TYPES.TEXT.TEXT, undefined],
  [
    DEVICE_FEATURE_CATEGORIES.DURATION,
    DEVICE_FEATURE_TYPES.DURATION.INTEGER,
    DEVICE_FEATURE_UNITS.MINUTES,
  ],
];
test('devices are never polled by Gladys: the integration has its own timer', () => {
  for (const device of devices('en')) {
    assert.equal(device.should_poll, false, device.external_id);
    assert.equal(device.poll_frequency, undefined);
  }
});

test('every feature carries min, max, read_only and has_feedback, in every language', () => {
  for (const language of LANGUAGES) {
    for (const device of devices(language)) {
      for (const feature of device.features) {
        for (const key of ['min', 'max']) {
          assert.equal(typeof feature[key], 'number', `${feature.external_id}.${key}`);
        }
        assert.ok(feature.min <= feature.max, feature.external_id);
        assert.equal(feature.read_only, true, feature.external_id);
        assert.equal(feature.has_feedback, false, feature.external_id);
        assert.ok(feature.name.length > 0 && feature.name.length <= 255);
      }
      const names = new Set(device.features.map((feature) => feature.name));
      assert.equal(names.size, device.features.length, 'every feature has its own name');
    }
  }
});

test('category / type / unit pairs known to the Gladys front, from the SDK constants', () => {
  for (const feature of devices('en').flatMap((device) => device.features)) {
    assert.ok(
      PAIRS.some(
        ([category, type, unit]) =>
          feature.category === category && feature.type === type && feature.unit === unit,
      ),
      `${feature.external_id}: ${feature.category}/${feature.type}/${feature.unit}`,
    );
  }
});

test('ids from the code of the stop, the line name and the direction; read back', () => {
  const [republique, gare, port] = devices('fr');
  assert.equal(republique.external_id, 'ext:vitalis-poitiers:stop:notre-dame_1_les-glieres');
  assert.equal(republique.name, 'Vitalis Notre-Dame (1 → Les Glières)');
  assert.equal(republique.model, 'Vitalis');
  assert.equal(gare.external_id, 'ext:vitalis-poitiers:stop:gare-grand-cerf');
  assert.equal(gare.name, 'Vitalis Gare Grand Cerf');
  // The line name ("2A"), never the route id ("3").
  assert.deepEqual(
    [port.external_id, port.name],
    ['ext:vitalis-poitiers:stop:place-lepetit_2a', 'Vitalis Place Lepetit (2A)'],
  );
  assert.deepEqual(parseExternalId('ext:vitalis-poitiers:stop:gare-grand-cerf:wait'), {
    type: 'stop',
    key: 'gare-grand-cerf',
  });
  assert.deepEqual(parseExternalId('ext:vitalis-poitiers:stop:place-lepetit_2a'), {
    type: 'stop',
    key: 'place-lepetit_2a',
  });
  // No line device: a line id is not ours.
  assert.equal(parseExternalId('ext:vitalis-poitiers:line:t1'), null);
  assert.equal(parseExternalId('something'), null);
  // Other accents or case in the direction: the same device.
  assert.equal(stopKey(NOTRE_DAME_1.stop, NOTRE_DAME_1.line, 'LES GLIERES'), NOTRE_DAME_1.key);
  assert.deepEqual(
    republique.params.map((param) => [param.name, param.value]),
    [
      ['VITALIS_STOP', 'Notre-Dame'],
      ['VITALIS_LINE', '1'],
      ['VITALIS_DIRECTION', 'Les Glières'],
    ],
  );
  assert.deepEqual(
    gare.params.map((param) => param.name),
    ['VITALIS_STOP'],
  );
});

test('stop states: the next passage, the two waits and the delay', () => {
  const states = buildStopStates(fakeGladys, NOTRE_DAME_1, forStop(PASSAGES), {
    language: 'fr',
    now: NOW,
    timeZone: TZ,
  });
  const byKey = Object.fromEntries(
    states.map((s) => [s.device_feature_external_id.split(':').pop(), s.state ?? s.text]),
  );
  // 20:30:14: the bus of 20:43, 1 min late (20:44), then the one of 20:58.
  assert.equal(byKey.wait, 13);
  assert.equal(byKey.following, 27);
  assert.equal(byKey.delay, 1);
  assert.equal(byKey.next, '1 → Les Glières · 13 min (+1 min de retard)');
  // An early one counts 0.
  const early = buildStopStates(
    fakeGladys,
    NOTRE_DAME_1,
    [passage({ time: '20:53', delay: -10 })],
    {
      language: 'fr',
      now: NOW,
      timeZone: TZ,
    },
  );
  assert.equal(early.find((s) => s.device_feature_external_id.endsWith(':delay')).state, 0);
  // The timetable only: no delay published, the text says it.
  const scheduled = buildStopStates(
    fakeGladys,
    NOTRE_DAME_1,
    [passage({ time: '20:36', realtime: false })],
    { language: 'en', now: NOW, timeZone: TZ },
  );
  assert.deepEqual(
    scheduled.map((s) => s.device_feature_external_id.split(':').pop()),
    ['next', 'wait'],
  );
  assert.equal(scheduled[0].text, '1 → Les Glières · 5 min (timetable)');
  // At 20:30, the first trip of the next service day (05:59 on the 8th) is
  // tomorrow on the clock.
  const morning = buildStopStates(
    fakeGladys,
    NOTRE_DAME_1,
    [passage({ time: '29:59', realtime: false })],
    { language: 'fr', now: NOW, timeZone: TZ },
  );
  assert.equal(morning[0].text, '1 → Les Glières · demain 05:59 (théorique)');
  // Nothing announced: the waits are left untouched.
  const empty = buildStopStates(fakeGladys, GARE, [], { language: 'es', now: NOW });
  assert.deepEqual(
    empty.map((s) => s.text),
    ['Ningún paso anunciado'],
  );
});

test('the discovery batch and the states pass the checks of the fake host API', async (t) => {
  const gladys = createFakeGladys({});
  t.after(() => gladys.fake.shutdown());
  await gladys.connect();
  for (const language of LANGUAGES) {
    await gladys.publishDiscoveredDevices([
      buildStopDevice(gladys, NOTRE_DAME_1, language),
      buildStopDevice(gladys, LEPETIT_2A, language),
    ]);
  }
  const [stop, other] = gladys.fake.discoveredDevices;
  await gladys.fake.deviceCreated(stop);
  await gladys.fake.deviceCreated(other);
  await gladys.publishStates(
    buildStopStates(gladys, NOTRE_DAME_1, forStop(PASSAGES), { language: 'en', now: NOW }),
  );
  assert.equal(idsOf(gladys, DEVICE_TYPES.STOP, NOTRE_DAME_1.key).device, stop.external_id);
  assert.equal(idsOf(gladys, DEVICE_TYPES.STOP, LEPETIT_2A.key).device, other.external_id);
  assert.equal(gladys.fake.lastState(`${stop.external_id}:wait`), 13);
});
