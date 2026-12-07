// Builds the widget contents of the illustrations with the integration's own
// code: node gen.mjs <repo> <out.json> (run by render.sh)
//
// The departures widget at Notre-Dame, on a real Monday evening in Poitiers:
// the open data of Vitalis read on 2026-12-07 at 20:30 (Paris) and kept in
// test/fixtures (the GTFS of the trips of that evening, the trip updates of
// that minute) go through the real code (src/gtfs.js, src/departures.js)
// and the real widget builder (src/widgets.js), in real time. Nothing is
// added, nothing removed.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const [repo, out] = process.argv.slice(2);
const load = (path) => import(pathToFileURL(`${repo}/${path}`).href);
const { buildDeparturesWidget } = await load('src/widgets.js');
const { LANGUAGES } = await load('src/i18n.js');
const { NOW, TZ, fixturePassages } = await load('test/helpers/fixtures.js');
const manifest = JSON.parse(readFileSync(`${repo}/gladys-assistant-integration.json`, 'utf8'));

// The vehicles at the platform at that very minute are left out, so the
// picture shows waits rather than "approaching".
const passages = (await fixturePassages('Notre-Dame')).filter((p) => p.at >= NOW + 90 * 1000);

const contents = {};
for (const language of LANGUAGES) {
  contents[language] = {
    departures: buildDeparturesWidget({
      title: 'Notre-Dame',
      passages,
      readAt: NOW,
      count: 6,
      language,
      now: NOW,
      timeZone: TZ,
    }),
  };
}
const widgets = Object.fromEntries(
  manifest.widgets.map((w) => [w.key, { icon: w.icon, label: w.label }]),
);
writeFileSync(out, JSON.stringify({ now: NOW, widgets, contents }));
