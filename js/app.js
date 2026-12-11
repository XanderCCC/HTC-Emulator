import { indexFolder, loadHtc } from './loader.js';
import { Engine } from './engine.js';
import { resolveEvent } from './config.js';
import { expand, ledPages, AudioPlayer } from './presenter.js';
import { LedSign, DestinationSign } from './led.js';
import { SimDrive, LogReplay } from './sources.js';
import { parseTripLog, mergeLogs } from './triplog.js';
import { distance } from './geo.js';
import { TemplateRenderer } from './tfttemplate.js';

const $ = id => document.getElementById(id);
const fmtTime = d => d.toLocaleTimeString('en-GB', { hour12: false });

const app = {
  htc: null, engine: null, player: null,
  source: null, mode: 'sim', running: false, clockSpeed: 1, acc: 0,
  simNow: new Date(), logRows: null,
  led: { base: null, transient: null, timer: 0 },
  trail: [], picked: null, keyed: '',
};

// Interior TFT: every page is a Template Editor page drawn on a 1280x720
// canvas, like the HTC. The passenger page is this project's own template;
// the boot screens, test pattern and diagnostics page come from the card.
const tftPage = { mode: 'passenger', template: null, renderer: null, timer: 0, passenger: null };
const tftOn = $('tft-on');
tftOn.checked = localStorage.getItem('htc-tft') !== '0';
const showTft = () => {
  $('tft-canvas').classList.toggle('hidden', !tftOn.checked);
  localStorage.setItem('htc-tft', tftOn.checked ? '1' : '0');
};
tftOn.addEventListener('change', showTft); showTft();
// Strapline and logo stay in this browser only; the logo is never uploaded or committed.
const tftStyle = JSON.parse(localStorage.getItem('htc-tft-style') || '{}');
const saveTftStyle = () => {
  try { localStorage.setItem('htc-tft-style', JSON.stringify(tftStyle)); } catch { log('Logo too large to remember; it will be used until you reload', 'warn'); }
  tftRenderer().setLogo(tftStyle.logo);
  refreshTft();
};
$('tft-strap').value = tftStyle.strap || '';
$('tft-strap').addEventListener('input', e => { tftStyle.strap = e.target.value; saveTftStyle(); });
$('tft-logo').addEventListener('change', e => {
  const f = e.target.files[0];
  if (!f) return;
  const r = new FileReader();
  r.onload = () => { tftStyle.logo = r.result; saveTftStyle(); };
  r.readAsDataURL(f);
});
$('tft-logo-clear').addEventListener('click', () => { tftStyle.logo = ''; saveTftStyle(); });
let stopping = false;

function tftRenderer() {
  if (!tftPage.renderer) {
    tftPage.renderer = new TemplateRenderer($('tft-canvas'), { lookup: key => app.htc?.lookup(key) });
    tftPage.renderer.setLogo(tftStyle.logo);
  }
  return tftPage.renderer;
}
const passengerTemplate = fetch('templates/passenger-sc.template', { cache: 'no-cache' }).then(r => r.json());
const announceTemplate = fetch('templates/passenger-sc-announce.template', { cache: 'no-cache' }).then(r => r.json());
const ANNOUNCE_MS = 8000;

// Next stop / Now approaching / This is / This route is take over the
// passenger screen for a few seconds, then it returns to the route view.
async function tftAnnounce(e) {
  const p = e.point, j = e.journey || app.engine?.journey;
  let ann = null;
  if (e.event === 'ApproachingStop' && p) {
    ann = { label: /Approaching/.test(e.args?.StopType || '') ? 'NOW APPROACHING' : 'NEXT STOP', name: p.StopNameLang1 || p.Name, sub: p.NewLocality || '' };
  } else if (e.event === 'AtStop' && p) {
    ann = { label: 'THIS IS', name: p.StopNameLang1 || p.Name, sub: p.NewLocality || '' };
  } else if ((e.event === 'DoorClosed' || e.event === 'EnterNewJourney') && j) {
    ann = { label: 'THIS ROUTE IS', name: `${j.line} to ${j.name}`, sub: '' };
  }
  if (!ann) return;
  tftPage.announce = { ...ann, until: performance.now() + ANNOUNCE_MS / Math.min(app.clockSpeed, 4) };
  if (tftPage.mode === 'passenger') { tftPage.template = await announceTemplate; refreshTft(); }
}

const refreshTft = async () => {
  if (tftPage.mode === 'passenger') {
    const on = tftPage.announce && performance.now() < tftPage.announce.until;
    tftPage.template = await (on ? announceTemplate : passengerTemplate);
  }
  if (!tftOn.checked || !tftPage.template) return;
  tftRenderer().render(tftPage.template, templateEnv());
};

// Footer notices, shown in turn with the journey's "Calling at" line.
const NOTICES = [
  'Press the bell once, in good time before your stop',
  'Contactless accepted: tap your card or phone',
  'Please keep the wheelchair space clear',
  'CCTV is in operation on this bus',
];
const ROUTE_ROWS = 6;

// "Calling at Broadford, Sconser and Portree": the towns still to come.
function callingAt(j, from) {
  const towns = [];
  for (const n of j.nodes.slice(from)) {
    const t = n.point.NewLocality;
    if (t && !towns.includes(t)) towns.push(t);
  }
  if (towns.length < 2) return '';
  return `Calling at ${towns.slice(0, -1).join(', ')} and ${towns.at(-1)}`;
}

// Display-ready values for the passenger page (EMU_* symbols).
function passengerSymbols(eng) {
  const j = eng?.journey, now = app.simNow;
  const name = p => p?.StopNameLang1 || p?.Name || '';
  const ann = tftPage.announce || {};
  const out = { EMU_ANN_LABEL: ann.label || '', EMU_ANN_NAME: ann.name || '', EMU_ANN_SUB: ann.sub || '', EMU_HAS_JOURNEY: j ? '1' : '0', EMU_TO: j ? 'to' : '', EMU_DEST: j?.name ?? '', EMU_BANNER: '0', EMU_STOP_NAME_HIGH: '', EMU_STOP_NAME_LOW: '',
    EMU_STRAP: tftStyle.strap || '', EMU_MORE: '', EMU_MORE_ON: '0' };
  const notice = list => { const m = list.filter(Boolean); out.EMU_MESSAGE = m[Math.floor(Date.now() / 10000) % m.length]; out.EMU_MESSAGE_ON = '1'; };
  for (let i = 1; i <= ROUTE_ROWS; i++) Object.assign(out, { [`EMU_STOP${i}`]: '', [`EMU_ROW${i}`]: '0' });
  if (!j) {
    notice(NOTICES);
    return { ...out, EMU_STOP_NAME_HIGH: '', EMU_STOP_NAME_LOW: 'Welcome aboard', EMU_LABEL: '', EMU_STOP_NAME: 'Welcome aboard',
      EMU_LOCALITY: now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) };
  }
  const cur = eng.current;
  const here = cur && eng.door && eng.dist(cur) <= cur.radius;
  const next = here ? cur : eng.nextNode;
  const terminus = next?.stopType === 'EndTerminus';
  Object.assign(out, {
    EMU_LABEL: here ? 'THIS IS' : next ? 'NEXT STOP' : '',
    EMU_STOP_NAME: name(next?.point), EMU_LOCALITY: next?.point.NewLocality || '',
    EMU_BANNER: here && terminus ? '3' : terminus ? '2' : stopping && !here ? '1' : '0',
  });
  // Upcoming stops on the route line.
  const nodes = j.nodes, start = next ? nodes.indexOf(next) : nodes.length;
  notice([callingAt(j, start + 1), ...NOTICES]);
  for (let k = 0; k < ROUTE_ROWS && start + k < nodes.length; k++) {
    out[`EMU_STOP${k + 1}`] = name(nodes[start + k].point);
    out[`EMU_ROW${k + 1}`] = '1';
  }
  const more = nodes.length - start - ROUTE_ROWS;
  if (more > 0) Object.assign(out, { EMU_MORE: `+ ${more} more stop${more > 1 ? 's' : ''}`, EMU_MORE_ON: '1' });
  out[out.EMU_LOCALITY ? 'EMU_STOP_NAME_LOW' : 'EMU_STOP_NAME_HIGH'] = out.EMU_STOP_NAME;
  return out;
}

function templateEnv() {
  const eng = app.engine, s = app.lastSample || {};
  const cur = eng?.current, next = eng?.nextNode, j = eng?.journey;
  const symbols = {
    GPSOK: eng?.pos ? '1' : '0', FIXTYPE: eng?.pos ? '3' : '1', SAT_COUNT: eng?.pos ? '9' : '0', HDOP: eng?.pos ? '0.9' : '',
    LATITUDE: eng?.pos?.lat?.toFixed(6) ?? '', LONGITUDE: eng?.pos?.lon?.toFixed(6) ?? '', SPEED: s.speed ?? '',
    DOORSTATE: eng?.door ? '1' : '0', INPUT1: eng?.door ? '1' : '0', INPUT2: '0', INPUT3: stopping ? '1' : '0',
    INPUT4: '0', INPUT5: '0', INPUT6: '0', INPUT7: '0', INPUT8: '0', PTT: '0',
    ERICCODE: eng?.code ?? '', ERIC_STATUS: '0', INTERNET_STATUS: '0',
    LINE: j?.line ?? '', JOURNEY: j?.id ?? 'NONE', JOURNEY_ID: j?.label ?? '',
    STOP: cur?.point.id ?? 'NONE', CURRENT_POINT_NAME: cur?.point.Name ?? '', CURRENT_NODE: cur?.point.PointIdentifier ?? 'NONE',
    NEXT_STOP: next?.point.id ?? 'NONE', NEXT_NODE: next?.id ?? 'NONE', STOP_SEQ: cur ? String(cur.seq) : '',
    TERMINUS_STOP: j?.nodes.at(-1)?.point.id ?? 'NONE',
    ...passengerSymbols(eng),
  };
  const attrs = app.htc?.model.attrs;
  const attr = (id, sym) => {
    if (id === 'DISTRIBUTION') return app.htc?.meta[sym] ?? '';
    return attrs?.get(id === 'STOP' ? symbols.STOP : id === 'NEXT_STOP' ? symbols.NEXT_STOP : id === 'JOURNEY' ? symbols.JOURNEY : id)?.[sym] ?? '';
  };
  return { symbols, attr, now: app.simNow };
}

async function setTftMode(mode) {
  clearTimeout(tftPage.timer);
  tftPage.mode = mode;
  $('tft-mode').value = mode;
  tftPage.template = null;
  if (mode === 'passenger') { tftPage.template = await passengerTemplate; return refreshTft(); }
  if (!app.htc) { log('Pick the HTC folder first', 'warn'); return setTftMode('passenger'); }
  const r = tftRenderer();
  const slideshow = async (files, ms, then) => {
    for (let i = 0; i < files.length; i++) {
      await new Promise(res => (tftPage.timer = setTimeout(res, i ? ms : 0)));
      if (tftPage.mode !== mode) return;
      await r.showImage(files[i]);
    }
    tftPage.timer = setTimeout(() => tftPage.mode === mode && then && then(), ms);
  };
  if (mode === 'boot') slideshow(['_bootscreen1.jpg', '_bootscreen2.jpg'], 20000, () => setTftMode('passenger'));
  else if (mode === 'test') slideshow(['_calib.png', '_white.png', '_black.png'], 10000, () => setTftMode('test'));
  else if (mode === 'diag') {
    const f = app.htc.lookup('media/_system_diagnostics.template');
    if (!f) { log('No media/_system_diagnostics.template in the folder', 'warn'); return; }
    tftPage.template = JSON.parse(await f.text());
    refreshTft();
  } else if (mode === 'file') $('tft-template-file').click();
}
setTftMode('passenger');

$('tft-mode').addEventListener('change', e => setTftMode(e.target.value));
$('tft-template-file').addEventListener('change', async e => {
  const f = e.target.files[0];
  if (!f) return setTftMode('passenger');
  try { tftPage.template = JSON.parse(await f.text()); refreshTft(); log(`TFT template: ${f.name}`); }
  catch (err) { log(`Could not read ${f.name}: ${err.message}`, 'warn'); }
});
setInterval(refreshTft, 1000);

const intSign = new LedSign($('int-sign'), { cols: 160, rows: 16, pitch: 6 });
// Front sign: Hanover G4 standard-resolution 160x19 amber, LED pitch
// 10.2 mm across by 13.3 mm down (G4.155A / G4.037A data sheets).
const destSign = new DestinationSign($('dest-sign'), { pitch: 5, aspect: 13.3 / 10.2 });
intSign.clear(); destSign.set('', '');

// Matrix sizes: the sign, not the HTC, decides these, so they are settings.
const DIMS = { int: [intSign, 160, 16], dest: [destSign, 160, 19] };
for (const [k, [sign, c0, r0]] of Object.entries(DIMS)) {
  const saved = JSON.parse(localStorage.getItem(`htc-dims2-${k}`) || 'null') || [c0, r0];
  const [ci, ri] = [$(`${k}-cols`), $(`${k}-rows`)];
  ci.value = saved[0]; ri.value = saved[1];
  sign.resize(saved[0], saved[1]);
  const apply = () => {
    const c = Math.min(400, Math.max(40, +ci.value || c0)), r = Math.min(32, Math.max(7, +ri.value || r0));
    sign.resize(c, r);
    localStorage.setItem(`htc-dims2-${k}`, JSON.stringify([c, r]));
  };
  ci.addEventListener('change', apply); ri.addEventListener('change', apply);
}

// ---------- logging ----------
function log(msg, cls = '') {
  const li = document.createElement('li');
  li.innerHTML = `<span class="t">${fmtTime(app.simNow)}</span>`;
  const s = document.createElement('span');
  s.textContent = msg; if (cls) s.className = cls;
  li.append(s);
  const ol = $('event-log');
  ol.prepend(li);
  while (ol.children.length > 300) ol.lastChild.remove();
}

// ---------- loading ----------
$('pick-htc').addEventListener('change', async e => {
  if (!e.target.files.length) return;
  try {
    const index = indexFolder(e.target.files);
    app.htc = await loadHtc(index, msg => ($('status').textContent = msg));
    const { model, meta, mediaCount, cues, presentation } = app.htc;
    app.engine = new Engine(model, cues);
    app.player?.stop();
    app.player = new AudioPlayer(app.htc.lookup, (item, file) => {
      $('now-playing').textContent = file ? file.name.replace(/\.mp3$/i, '') : '–';
    });
    app.player.muted = $('mute').checked;
    app.player.onBlocked = () => {
      if (app.blockedNoted) return;
      app.blockedNoted = true;
      log('The browser blocked sound. Click anywhere on the page to turn announcements on.', 'warn');
    };
    $('status').textContent = `Loaded ${model.journeys.length} journeys, ${mediaCount} announcements, ${presentation.events.length} events` +
      (meta.HC_VERSION ? ` · content ${meta.HC_VERSION}` : '') + (meta.CREATED ? ` · ${meta.CREATED}` : '');
    const dl = $('journey-options');
    dl.innerHTML = '';
    for (const j of model.journeys) {
      const o = document.createElement('option');
      o.value = journeyLabel(j);
      dl.append(o);
    }
    $('journey-search').disabled = false;
    $('replay-start').disabled = !app.logRows;
    log(`Loaded HTC folder: ${Object.keys(cues.cues).length} cues, ${Object.keys(presentation.scripts).length} scripts`);
    resetRun();
    tickEngine({ lat: NaN, lon: NaN, door: false, code: '' }); // idle screen
    setTftMode(app.htc.lookup('media/_bootscreen1.jpg') ? 'boot' : 'passenger'); // like the HTC's TftBoot
  } catch (err) {
    console.error(err);
    $('status').textContent = err.message;
  }
});

const journeyLabel = j => `${j.line} to ${j.name} · ${j.label} [${j.codes.join(',') || 'no code'}]`;

// ---------- controller ----------
function showController() {
  const j = app.engine?.journey || app.picked;
  $('ctl-code').textContent = app.keyed || app.engine?.code || '––––––';
  $('ctl-journey').textContent = j ? `${j.line} ${j.name}` : 'No journey';
}

$('keypad').addEventListener('click', e => {
  const b = e.target.closest('button');
  if (!b || !app.htc) return;
  const k = b.dataset.k;
  if (k === 'clr') app.keyed = '';
  else if (k === 'ent') { enterCode(app.keyed); app.keyed = ''; }
  else if (app.keyed.length < 8) app.keyed += b.textContent;
  showController();
});

function enterCode(code) {
  if (!code) return;
  const j = app.htc.model.journeyForCode(code);
  if (!j) { log(`Code ${code}: no journey`, 'warn'); }
  app.picked = j;
  if (app.mode === 'sim') {
    handleEvents(app.engine.setCode(code));
    prepareSim();
  }
  showController();
}

$('journey-search').addEventListener('change', e => {
  const j = app.htc?.model.journeys.find(x => journeyLabel(x) === e.target.value);
  if (!j) return;
  if (j.codes[0]) enterCode(j.codes[0]);
  else { app.picked = j; prepareSim(); showController(); }
});

// ---------- presentation ----------
function context(e) {
  const eng = app.engine;
  return {
    JOURNEY: (e?.journey || eng.journey)?.attrs || {},
    STOP: e?.point || eng.current?.point || {},
    NEXT_STOP: eng.nextNode?.point || {},
    now: app.simNow,
  };
}

function showLed() {
  const l = app.led.transient || app.led.base;
  intSign.show(l ? ledPages(expand(l.text, { ...l.ctx, now: app.simNow })) : []);
}

function handleEvents(events) {
  for (const e of events) {
    if (e.event === 'EnterNewStop') {
      const p = e.point;
      log(`Current stop → ${[p.NewLocality, p.StopNameLang1 || p.Name].filter(Boolean).join(' ')} (${p.PointIdentifier || p.id})`, 'stop');
      renderStops();
      continue;
    }
    if (e.event === 'ClearDown') {
      app.led.base = app.led.transient = null;
      showLed();
      destSign.set('', '');
      renderStops();
      continue;
    }
    tftAnnounce(e);
    const scripts = resolveEvent(app.htc.presentation, e.event, e.args);
    const ctx = context(e);
    const said = [];
    for (const s of scripts) {
      if (s.output === 'audio') {
        const paths = s.files.map(f => expand(f, ctx));
        const { files, missing } = app.player.announce(paths, s.priority, e.event);
        said.push(files.map(f => f.name.replace(/\.mp3$/i, '')).join(' + '));
        if (missing.length) log(`Missing audio: ${missing.join(', ')}`, 'warn');
      } else if (s.output === 'led') {
        const entry = { text: s.text, ctx };
        if (s.duration > 0) {
          app.led.transient = entry;
          clearTimeout(app.led.timer);
          app.led.timer = setTimeout(() => { app.led.transient = null; showLed(); }, s.duration);
        } else {
          app.led.base = entry; app.led.transient = null;
        }
        showLed();
      }
    }
    const label = e.cue && e.args?.Range ? `${e.event} ${e.args.Range} m` : e.event;
    log(`${label}${said.filter(Boolean).length ? ' · 🔊 ' + said.filter(Boolean).join(' | ') : ''}`);
    if ((e.event === 'EnterNewJourney' || e.event === 'JourneySelected') && tftPage.mode === 'boot') setTftMode('passenger');
    if (e.event === 'EnterNewJourney' || e.event === 'JourneySelected') {
      destSign.set(e.journey.line, e.journey.name);
      $('journey-title').textContent = `${e.journey.line} to ${e.journey.name}`;
      renderStops();
    }
  }
  showController();
  refreshTft();
}

// Clock tokens on the LED (idle screen) need refreshing.
setInterval(() => {
  const l = app.led.transient || app.led.base;
  if (l && /\\\{TIME/.test(l.text)) showLed();
}, 1000);

function tickEngine(sample) {
  app.lastSample = sample;
  if (sample.door) stopping = false;
  const evs = app.engine.tick(sample);
  handleEvents(evs);
}

// ---------- journey panel and route ----------
// What this stop announces before arrival, from its cue list.
function announceStyle(node) {
  const cues = app.htc?.cues.cues || {};
  const c = node.cues.map(n => cues[n]).find(c => c?.kind === 'approaching');
  if (!c) return 'no approach announcement';
  const t = c.args.StopType || '';
  const style = /Boats/i.test(t) ? 'Boats' : /Approaching/.test(t) ? 'Now approaching' : 'Next stop';
  return `${style} at ${c.radius} m`;
}

function renderStops() {
  const eng = app.engine;
  const j = eng?.journey || app.picked;
  const ol = $('stop-list');
  ol.innerHTML = '';
  if (!j) { $('journey-title').textContent = ''; drawRoute(); return; }
  $('journey-title').textContent = `${j.line} to ${j.name}`;
  const next = eng.journey === j ? eng.nextNode : null;
  j.nodes.forEach((n, i) => {
    const li = document.createElement('li');
    const p = n.point;
    li.innerHTML = `<span class="seq">${i + 1}</span><span></span><span class="type"></span>`;
    li.children[1].textContent = [p.NewLocality, p.StopNameLang1 || p.Name].filter(Boolean).join(', ');
    li.children[2].textContent = [n.stopType === 'Stop' ? '' : n.stopType, announceStyle(n)].filter(Boolean).join(' · ');
    if (eng.journey === j) {
      if (i < eng.index) li.className = 'done';
      if (i === eng.index) li.className = 'current';
      if (n === next && i !== eng.index) li.className = 'next';
    }
    ol.append(li);
  });
  ol.querySelector('.current')?.scrollIntoView({ block: 'nearest' });
  drawRoute();
}

function drawRoute() {
  const svg = $('route');
  const j = app.engine?.journey || app.picked;
  const pts = [...(j ? j.nodes.map(n => n.point) : []), ...app.trail];
  const pos = app.engine?.pos;
  if (pos) pts.push(pos);
  if (!pts.length) { svg.innerHTML = ''; return; }
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (const p of pts) {
    minLat = Math.min(minLat, p.lat); maxLat = Math.max(maxLat, p.lat);
    minLon = Math.min(minLon, p.lon); maxLon = Math.max(maxLon, p.lon);
  }
  const k = Math.cos((minLat + maxLat) / 2 * Math.PI / 180);
  const w = Math.max((maxLon - minLon) * k, 0.002), h = Math.max(maxLat - minLat, 0.002);
  const scale = Math.min(380 / w, 240 / h);
  const X = p => 200 + ((p.lon - (minLon + maxLon) / 2) * k) * scale;
  const Y = p => 130 - (p.lat - (minLat + maxLat) / 2) * scale;
  const mPerUnit = 111320 / scale;
  let s = '';
  if (app.trail.length > 1) s += `<polyline points="${app.trail.map(p => `${X(p).toFixed(1)},${Y(p).toFixed(1)}`).join(' ')}" fill="none" stroke="#4b6fa8" stroke-width="1.5"/>`;
  if (j) {
    s += `<polyline points="${j.nodes.map(n => `${X(n.point).toFixed(1)},${Y(n.point).toFixed(1)}`).join(' ')}" fill="none" stroke="#555" stroke-dasharray="3 3"/>`;
    const eng = app.engine;
    j.nodes.forEach((n, i) => {
      const cur = eng?.journey === j && i === eng.index;
      const rr = n.radius / mPerUnit;
      if (rr > 2) s += `<circle cx="${X(n.point)}" cy="${Y(n.point)}" r="${rr}" fill="none" stroke="${cur ? '#ffb31a' : '#333'}" stroke-width="0.8"/>`;
      s += `<circle cx="${X(n.point)}" cy="${Y(n.point)}" r="${cur ? 4 : 2.5}" fill="${cur ? '#ffb31a' : i < (eng?.index ?? -1) && eng?.journey === j ? '#666' : '#ddd'}"><title>${(n.point.StopNameLang1 || '').replace(/</g, '')}</title></circle>`;
    });
  }
  if (pos) s += `<circle cx="${X(pos)}" cy="${Y(pos)}" r="5" fill="#6dd36d" stroke="#000"/>`;
  svg.innerHTML = s;
  const eng = app.engine;
  const nn = eng?.nextNode;
  $('route-info').textContent = nn && pos
    ? `Next: ${nn.point.StopNameLang1 || nn.point.Name} · ${Math.round(distance(pos.lat, pos.lon, nn.point.lat, nn.point.lon))} m · doors ${eng.door ? 'open' : 'closed'}`
    : pos ? `Doors ${eng?.door ? 'open' : 'closed'}` : '–';
}

// ---------- running ----------
function resetRun() {
  app.running = false;
  app.source = null;
  app.trail = [];
  app.acc = 0;
  $('play-pause').disabled = true;
  $('play-pause').textContent = 'Pause';
  $('door-btn').disabled = true;
}

function prepareSim() {
  $('sim-start').disabled = !(app.picked && app.picked.nodes.length > 1);
  renderStops();
}

$('sim-start').addEventListener('click', () => {
  const j = app.picked;
  if (!j) return;
  app.player.stop();
  if (app.engine.journey === j) app.engine.rewind(); else app.engine.reset();
  resetRun();
  app.source = new SimDrive(j, {
    speedKmh: +$('sim-speed').value || 40,
    dwell: +$('sim-dwell').value || 0,
    stopChance: (+$('sim-stopchance').value) / 100,
  });
  if (!j.codes[0]) app.engine.selectJourney(j, []);
  app.simNow = new Date();
  start();
  log(`Simulated drive: ${j.line} to ${j.name}`);
});

$('door-btn').addEventListener('click', () => {
  const s = app.source;
  if (!(s instanceof SimDrive)) return;
  s.doorOverride = s.doorOverride === null ? !s.door : s.doorOverride ? false : null;
  $('door-btn').textContent = `Doors: ${s.doorOverride === null ? 'auto' : s.doorOverride ? 'held open' : 'held shut'}`;
});

$('bell-btn').addEventListener('click', () => { stopping = true; log('Bell pressed'); refreshTft(); });

$('pick-logs').addEventListener('change', async e => {
  const files = [...e.target.files];
  if (!files.length) return;
  const lists = await Promise.all(files.map(async f => parseTripLog(await f.text())));
  app.logRows = mergeLogs(lists);
  const r = app.logRows;
  $('log-info').textContent = r.length
    ? `${files.length} file(s), ${r.length} rows, ${new Date(r[0].t).toLocaleString('en-GB')} → ${fmtTime(new Date(r[r.length - 1].t))}`
    : 'No rows found in those files.';
  $('replay-start').disabled = !app.htc || !r.length;
});

$('replay-start').addEventListener('click', () => {
  app.player.stop();
  app.engine.reset();
  resetRun();
  app.picked = null;
  app.source = new LogReplay(app.logRows);
  app.simNow = new Date(app.source.start);
  $('log-seek').disabled = false;
  start();
  log('Replaying trip log');
});

$('log-seek').addEventListener('input', e => {
  const s = app.source;
  if (!(s instanceof LogReplay)) return;
  // Seeking restarts the engine from the chosen point.
  const t = s.start + (s.end - s.start) * (+e.target.value / 1000);
  app.engine.reset();
  app.player.stop();
  app.trail = [];
  s.i = 0; s.t = s.start;
  s.step((t - s.start) / 1000); // fast-forward without presenting
  s.last.code && app.engine.setCode(s.last.code);
});

function start() {
  app.running = true;
  $('play-pause').disabled = false;
  $('play-pause').textContent = 'Pause';
  $('door-btn').disabled = !(app.source instanceof SimDrive);
  $('bell-btn').disabled = !(app.source instanceof SimDrive);
}

$('play-pause').addEventListener('click', () => {
  app.running = !app.running;
  $('play-pause').textContent = app.running ? 'Pause' : 'Resume';
});

$('clock-speed').addEventListener('change', e => (app.clockSpeed = +e.target.value));
$('led-colour').addEventListener('change', e => { intSign.setColour(e.target.value); destSign.setColour(e.target.value); });
$('mute').addEventListener('change', e => { if (app.player) { app.player.muted = e.target.checked; app.player.el.volume = e.target.checked ? 0 : 1; } });

document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
  app.mode = t.dataset.tab;
  $('tab-sim').classList.toggle('hidden', app.mode !== 'sim');
  $('tab-replay').classList.toggle('hidden', app.mode !== 'replay');
}));

let lastDraw = 0;
setInterval(() => {
  if (!app.running || !app.source || !app.engine) return;
  app.acc += 0.1 * app.clockSpeed;
  while (app.acc >= 1) {
    app.acc -= 1;
    const s = app.source;
    if (s instanceof SimDrive) {
      app.simNow = new Date(app.simNow.getTime() + 1000);
      tickEngine(s.step(1));
      if (s.finished) { app.running = false; log('Drive finished'); $('play-pause').disabled = true; break; }
    } else {
      for (const sample of s.step(1)) {
        app.simNow = new Date(sample.t);
        tickEngine(sample);
        $('log-node').textContent = sample.loggedNode || '–';
      }
      app.simNow = new Date(s.t);
      if (s.finished) { app.running = false; log('Replay finished'); break; }
      $('log-seek').value = Math.round(1000 * (s.t - s.start) / Math.max(1, s.end - s.start));
      $('log-time').textContent = new Date(s.t).toLocaleString('en-GB');
    }
    const p = app.engine.pos;
    if (p && (!app.trail.length || app.trail[app.trail.length - 1].lat !== p.lat || app.trail[app.trail.length - 1].lon !== p.lon)) {
      app.trail.push({ ...p });
      if (app.trail.length > 4000) app.trail.shift();
    }
  }
  $('sim-clock').textContent = fmtTime(app.simNow);
  const now = performance.now();
  if (now - lastDraw > 250) { lastDraw = now; drawRoute(); refreshTft(); }
}, 100);

// Any click or key press lets the browser play announcements later (Safari).
for (const ev of ['pointerdown', 'keydown']) {
  document.addEventListener(ev, () => app.player?.unlock(), { capture: true });
}
