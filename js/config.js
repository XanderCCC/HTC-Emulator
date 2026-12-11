// Reads the HTC's own presentation config (cue_interpreter.lua and
// presentation.lua) from the user's folder at runtime. Nothing from those
// files is stored in this repo: we only recognise the shapes of the code.

const unescapeLua = s => s.replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t' }[c] ?? c));

function functionBlocks(src) {
  const out = [];
  const re = /^function\s+([\w.]+)\s*\(([^)]*)\)\s*$([\s\S]*?)^end\s*$/gm;
  let m;
  while ((m = re.exec(src))) out.push({ name: m[1], params: m[2], body: m[3] });
  return out;
}

function parseArgs(s) {
  // "StopType#X?Range#750" -> { StopType: 'X', Range: '750' }
  const o = {};
  for (const part of (s || '').split('?')) {
    const i = part.indexOf('#');
    if (i > 0) o[part.slice(0, i)] = part.slice(i + 1);
  }
  return o;
}

// Each cue function becomes { kind, radius, stopTypes, doorLatch, repeated, event, args }.
export function parseCues(src) {
  const cues = {};
  for (const { name, params, body } of functionBlocks(src)) {
    if (params.trim()) continue;
    const pres = body.match(/do_presentation\("(\w+)","PRESENTATION","","([^"]*)"/);
    if (!pres) continue;
    const radius = Number((body.match(/GetRadiusOverride\([^)]*\)\s*or\s*(\d+)/) || [])[1]) || 0;
    let kind = 'unknown', repeated = false;
    if (/AtStop\(radius,\s*(true|false)\)/.test(body)) {
      kind = 'atStop';
      repeated = RegExp.$1 === 'true';
    } else if (/exit_radius\(radius\)/.test(body)) kind = 'afterStop';
    else if (/IsInRange\(radius\)/.test(body)) kind = 'approaching';
    else if (/journey_door_closing\(\)/.test(body)) kind = 'doorClosed';
    else if (/journey_door_opening\(\)/.test(body)) kind = 'doorOpened';
    else if (/is_system_idle\(\)/.test(body)) kind = 'idle';
    else if (/g_is_explicit_journey_select/.test(body)) kind = 'journeySelected';
    else if (/CustomDigin(\w)\(\)/.test(body)) kind = 'digin' + RegExp.$1;
    const stopTypes = [...body.matchAll(/stopType\s*==\s*"(\w+)"/g)].map(m => m[1]);
    cues[name] = {
      name, kind, radius, repeated, stopTypes,
      doorLatch: /stopLatchStore\["door"\]\s*~=\s*true/.test(body),
      event: pres[1], args: parseArgs(pres[2]),
    };
  }
  const dependencies = {};
  for (const m of src.matchAll(/dependencies\["(\w+)"\]\s*=\s*\{([^}]*)\}/g)) {
    dependencies[m[1]] = [...m[2].matchAll(/"(\w+)"/g)].map(x => x[1]);
  }
  const exitRadius = Number((src.match(/^ExitRadius\s*=\s*(\d+)/m) || [])[1]) || 30;
  return { cues, dependencies, exitRadius };
}

// Presentation scripts (presentation.lua): audio playlists and LED pages.
// Events table (presentation_manager.lua): maps an event (type, stop type,
// range) to the scripts it runs. Pass both files' text, in any order.
export function parsePresentation(...sources) {
  const src = sources.join('\n');
  const scripts = {};
  for (const { name, body } of functionBlocks(src)) {
    const priority = (body.match(/PRIORITY\.(\w+)/) || [])[1] || 'NORMAL';
    if (/AudioItem:Init/.test(body)) {
      const list = body.match(/\{\s*0\s*,\s*\{(.*?)\}\s*\}\s*\}\s*,\s*\d/);
      const files = list ? [...list[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map(m => unescapeLua(m[1])) : [];
      scripts[name] = { output: 'audio', files, priority };
    } else if (/LedItem:Init/.test(body)) {
      const m = body.match(/LedItem:Init\("((?:[^"\\]|\\.)*)"\s*,\s*(\d+)/);
      if (m) scripts[name] = { output: 'led', text: unescapeLua(m[1]), duration: Number(m[2]), priority };
    }
  }
  const events = [];
  for (const m of src.matchAll(/table\.insert\(Events,\{Type="(\w+)",Range=(\d+),StopType="(\w+)",Action=\{(.*)\}\}\)\s*$/gm)) {
    const actions = [...m[4].matchAll(/Output="(\w+)",\s*Script="(\w+)"/g)].map(a => ({ output: a[1], script: a[2] }));
    events.push({ type: m[1], range: Number(m[2]), stopType: m[3], actions });
  }
  return { scripts, events };
}

// Mirrors the HTC event processor: pick the events of this type (and stop
// type, when given), and for ranged events keep the last one whose range matches.
// do_presentation() names that the event processor maps to another event type.
const EVENT_ALIASES = { EnterNewJourney: 'JourneySelected' };

export function resolveEvent(presentation, type, args = {}) {
  type = EVENT_ALIASES[type] || type;
  let evs = presentation.events.filter(e => e.type === type && (!args.StopType || e.stopType === args.StopType));
  if (args.Range !== undefined) {
    const r = Number(args.Range);
    const hit = evs.filter(e => e.range === r);
    evs = hit.length ? [hit[hit.length - 1]] : [];
  }
  return evs.flatMap(e => e.actions.map(a => presentation.scripts[a.script]).filter(Boolean));
}
