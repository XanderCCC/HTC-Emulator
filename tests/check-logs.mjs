// Replays trip logs through the engine and compares the stop it tracks with
// the CURRENT_NODE the real HTC logged. Usage:
//   node tests/check-logs.mjs <htc/database dir> <log.csv>...
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildModel } from '../js/model.js';
import { parseCues, parsePresentation, resolveEvent } from '../js/config.js';
import { Engine } from '../js/engine.js';
import { parseTripLog, mergeLogs } from '../js/triplog.js';

const [dbDir, ...logs] = process.argv.slice(2);
const db = new DatabaseSync(join(dbDir, 'HTC.db'), { readOnly: true });
const query = sql => db.prepare(sql).all().map(r => Object.values(r));
const model = buildModel(query);
const cues = parseCues(readFileSync(join(dbDir, 'cue_interpreter.lua'), 'utf8'));
const pres = parsePresentation(...['presentation.lua', 'presentation_manager.lua'].map(f => readFileSync(join(dbDir, f), 'utf8')));
console.log('journeys', model.journeys.length, 'cues', Object.keys(cues.cues).length, 'scripts', Object.keys(pres.scripts).length, 'events', pres.events.length);

const rows = mergeLogs(logs.map(f => parseTripLog(readFileSync(f, 'utf8'))));
const eng = new Engine(model, cues);
let lastLogged = '', lastOurs = '', agree = 0, total = 0;
for (const r of rows) {
  const evs = eng.tick({ ...r, door: !!r.door });
  for (const e of evs) {
    if (e.event === 'EnterNewStop') continue;
    const scripts = resolveEvent(pres, e.event, e.args);
    console.log(new Date(r.t).toISOString().slice(11, 19), '  EVENT', e.event, JSON.stringify(e.args), '->', scripts.map(s => s.output === 'audio' ? s.files.join(' + ') : JSON.stringify(s.text)).join(' | '));
  }
  const ours = eng.current?.point.PointIdentifier || 'NONE';
  const logged = r.loggedNode || 'NONE';
  if (logged !== lastLogged || ours !== lastOurs) {
    console.log(new Date(r.t).toISOString().slice(11, 19), 'code', r.code, 'logged', logged.padEnd(12), 'ours', ours, ours === logged ? '' : '  <-- differs');
    lastLogged = logged; lastOurs = ours;
  }
  if (r.loggedNode) { total++; if (ours === logged) agree++; }
}
console.log(`agreement ${agree}/${total} rows (${(100 * agree / total).toFixed(1)}%)`);
