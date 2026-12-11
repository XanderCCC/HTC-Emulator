// Interior TFT next-stop screen (16:9). Self-contained: give it a container
// element and call update() with the engine state. The look is the
// project's own: a dark-navy theme with restrained light-blue, teal and
// yellow accents, in the spirit of current UK operator screens. No operator
// logos or artwork are used.

import { distance } from './geo.js';

const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const stopName = p => p?.StopNameLang1 || p?.Name || p?.shortname || '';
const MESSAGES = [
  'Please hold on while the bus is moving',
  'Press the bell in good time for your stop',
  'Priority seats are for people who need them most',
  'Wheelchair users have priority in the wheelchair space',
  'Keep your belongings with you',
];

export class TftScreen {
  constructor(el) {
    this.el = el;
    this.el.classList.add('tft');
    this.el.innerHTML = `
      <div class="tft-head">
        <img class="tft-logo" alt="">
        <div class="tft-route"></div>
        <div class="tft-dest"><span class="tft-to">to</span> <span class="tft-dest-name"></span></div>
        <div class="tft-clock"></div>
      </div>
      <div class="tft-body">
        <div class="tft-main">
          <div class="tft-label"></div>
          <div class="tft-stop"></div>
          <div class="tft-locality"></div>
          <div class="tft-banner"></div>
        </div>
        <ol class="tft-line"></ol>
      </div>
      <div class="tft-stripe"><i></i><i></i><i></i></div>
      <div class="tft-foot"><span class="tft-strap"></span><span class="tft-msg"></span></div>`;
    this.q = sel => this.el.querySelector(sel);
    this.msgIndex = 0;
    this.msgTimer = setInterval(() => this.rotateMessage(), 8000);
    this.rotateMessage();
  }

  // theme: 'navy' | 'sc'; logo: data URL picked by the user (kept on their machine); strap: text.
  setStyle({ theme = 'sc', logo = '', strap = '' } = {}) {
    this.el.classList.remove('theme-navy', 'theme-sc');
    this.el.classList.add(`theme-${theme}`);
    const img = this.q('.tft-logo');
    img.src = logo || '';
    img.hidden = !logo;
    this.q('.tft-strap').textContent = strap;
    this.q('.tft-strap').hidden = !strap;
  }

  rotateMessage() {
    const m = this.q('.tft-msg');
    m.classList.remove('show');
    setTimeout(() => {
      m.textContent = MESSAGES[this.msgIndex++ % MESSAGES.length];
      m.classList.add('show');
    }, 250);
  }

  // s: { engine, now: Date, stopping: bool, avgKmh }
  update({ engine, now, stopping = false, avgKmh = 22 }) {
    const j = engine?.journey;
    this.q('.tft-clock').textContent = now.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    this.el.classList.toggle('idle', !j);
    if (!j) {
      this.q('.tft-route').textContent = '';
      this.q('.tft-dest-name').textContent = '';
      this.q('.tft-label').textContent = '';
      this.q('.tft-stop').textContent = 'Welcome aboard';
      this.q('.tft-locality').textContent = now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' });
      this.q('.tft-banner').className = 'tft-banner';
      this.q('.tft-line').innerHTML = '';
      return;
    }
    this.q('.tft-route').textContent = j.line;
    this.q('.tft-dest-name').textContent = j.name;

    const cur = engine.current;
    const here = cur && engine.door && engine.dist(cur) <= cur.radius;
    const next = here ? cur : engine.nextNode;
    const p = next?.point;
    this.q('.tft-label').textContent = here ? 'This is' : next ? 'Next stop' : '';
    this.q('.tft-stop').textContent = stopName(p);
    this.q('.tft-locality').textContent = p?.NewLocality || '';

    const banner = this.q('.tft-banner');
    const terminus = next?.stopType === 'EndTerminus';
    if (here && terminus) { banner.textContent = 'This bus terminates here. Please take all your belongings with you'; banner.className = 'tft-banner show end'; }
    else if (terminus) { banner.textContent = 'This bus terminates at the next stop'; banner.className = 'tft-banner show end'; }
    else if (stopping && !here) { banner.textContent = 'Bus stopping'; banner.className = 'tft-banner show stopping'; }
    else banner.className = 'tft-banner';

    // Line diagram: the next stop and up to four after it, with rough ETAs.
    const nodes = j.nodes;
    const start = next ? nodes.indexOf(next) : nodes.length;
    const pos = engine.pos;
    const mps = avgKmh / 3.6;
    let metres = 0, prev = pos;
    const items = [];
    for (let i = start; i < nodes.length && items.length < 4; i++) {
      const n = nodes[i];
      if (prev) metres += distance(prev.lat, prev.lon, n.point.lat, n.point.lon);
      prev = n.point;
      const mins = Math.round(metres / mps / 60);
      const eta = !pos ? '' : i === start && here ? 'Now' : mins < 1 ? 'Due' : `${mins} min`;
      items.push(`<li class="${i === start ? 'first' : ''} ${n.stopType === 'EndTerminus' ? 'end' : ''}">
        <span class="dot"></span><span class="name">${esc(stopName(n.point))}</span><span class="eta">${eta}</span></li>`);
    }
    const remaining = nodes.length - start - items.length;
    if (remaining > 0) items.push(`<li class="more"><span class="dot"></span><span class="name">+ ${remaining} more stop${remaining > 1 ? 's' : ''} to ${esc(j.name)}</span></li>`);
    this.q('.tft-line').innerHTML = items.join('');
  }
}
