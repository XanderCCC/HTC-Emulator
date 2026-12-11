// Loads the HTC folder the user picks. Everything stays in the browser:
// files are read with the File API and the database is opened with sql.js.

import { buildModel } from './model.js';
import { parseCues, parsePresentation } from './config.js';

// files: FileList from <input webkitdirectory>. Finds the folder that holds
// database/HTC.db (the user may pick htc/ or any folder above it).
export function indexFolder(files) {
  const list = [...files];
  const db = list.find(f => /(^|\/)database\/htc\.db$/i.test(f.webkitRelativePath || f.name));
  if (!db) throw new Error('No database/HTC.db found in that folder. Pick the "htc" folder from the card.');
  const root = db.webkitRelativePath.slice(0, db.webkitRelativePath.length - 'database/HTC.db'.length);
  const index = new Map();
  for (const f of list) {
    const p = f.webkitRelativePath || f.name;
    if (p.startsWith(root)) index.set(p.slice(root.length).toLowerCase(), f);
  }
  return index;
}

let sqlPromise;
function sqlJs() {
  sqlPromise ??= window.initSqlJs({ locateFile: f => `vendor/sqljs/${f}` });
  return sqlPromise;
}

export async function loadHtc(index, progress = () => {}) {
  const need = name => {
    const f = index.get(name);
    if (!f) throw new Error(`Missing ${name} in the picked folder.`);
    return f;
  };
  progress('Opening database…');
  const SQL = await sqlJs();
  const db = new SQL.Database(new Uint8Array(await need('database/htc.db').arrayBuffer()));
  const query = sql => db.exec(sql)[0]?.values || [];
  progress('Reading journeys and stops…');
  const model = buildModel(query);
  const meta = {};
  for (const [sym, val] of query("SELECT SYMBOL, VALUE FROM attributes WHERE SYMBOL IN ('HC_VERSION','CREATED','SYSTEM_NAME','SYSTEM_TYPE_NAME','RELEASE_TYPE')")) meta[sym] = val;
  db.close();

  progress('Reading presentation logic…');
  const text = async name => (index.has(name) ? await index.get(name).text() : '');
  const cues = parseCues(await text('database/cue_interpreter.lua'));
  const presentation = parsePresentation(await text('database/presentation.lua'), await text('database/presentation_manager.lua'));
  if (!Object.keys(cues.cues).length) throw new Error('Could not read any cues from database/cue_interpreter.lua.');
  if (!presentation.events.length) throw new Error('Could not read the Events table from database/presentation_manager.lua.');

  const media = [...index.keys()].filter(k => k.startsWith('media/') && k.endsWith('.mp3'));
  return { model, cues, presentation, meta, mediaCount: media.length, lookup: key => index.get(key) };
}
