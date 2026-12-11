// Turns presentation scripts into what the passenger sees and hears:
// template expansion (\{JOURNEY.Line}, \{STOP.StopNameLang1}, \{TIME:%H:%M}),
// LED page parsing, and an audio playlist that chains MP3s from the user's folder.

const pad = n => String(n).padStart(2, '0');
function strftime(fmt, d = new Date()) {
  return fmt.replace(/%([HMSdmyY])/g, (_, c) => ({
    H: pad(d.getHours()), M: pad(d.getMinutes()), S: pad(d.getSeconds()),
    d: pad(d.getDate()), m: pad(d.getMonth() + 1), y: pad(d.getFullYear() % 100), Y: d.getFullYear(),
  }[c]));
}

// ctx: { JOURNEY: {...attrs}, STOP: {...point}, NEXT_STOP: {...point}, now: Date }
export function expand(text, ctx) {
  return text.replace(/\\\{([^}]*)\}/g, (_, tok) => {
    const [sym, arg] = tok.split(/:(.*)/s);
    if (sym === 'TIME') return strftime(arg || '%H:%M', ctx.now);
    const [obj, field] = sym.split('.');
    const o = ctx[obj];
    return o && field ? (o[field] ?? '') : '';
  });
}

// BasicX-style LED text -> pages of lines.
// \= two-line mode, \- one-line mode, \0 \1 select line, \; end of page.
// Other single-letter codes (font, alignment, effects) are ignored for now.
export function ledPages(text) {
  const pages = [];
  let page = { twoLine: false, lines: [''] }, line = 0, used = false;
  const flush = () => {
    if (used) pages.push({ ...page, lines: page.lines.map(l => l.replace(/\s+/g, ' ').trim()) });
    page = { twoLine: page.twoLine, lines: [''] };
    line = 0; used = false;
  };
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== '\\') { page.lines[line] = (page.lines[line] || '') + ch; used = true; continue; }
    const c = text[++i];
    if (c === '=') page.twoLine = true;
    else if (c === '-') page.twoLine = false;
    else if (c === '0' || c === '1') { line = +c; page.lines[line] ??= ''; }
    else if (c === ';') {
      // in two-line mode a page ends after the last line
      if (!page.twoLine || line === 1) flush();
    } else if (c === '\\') { page.lines[line] += '\\'; used = true; }
  }
  flush();
  return pages;
}

// Media paths in scripts look like /htc/media/<name>.mp3; files are matched
// case-insensitively against the folder the user picked.
export function mediaKey(path) {
  return path.replace(/^\/?htc\//i, '').toLowerCase();
}

export class AudioPlayer {
  constructor(lookup, onChange = () => {}) {
    this.lookup = lookup;     // key -> File | undefined
    this.onChange = onChange;
    this.queue = [];
    this.el = new Audio();
    this.el.addEventListener('ended', () => this.next());
    this.el.addEventListener('error', () => this.next());
    this.urls = new Map();
    this.current = null;
    this.volume = 1;
    this.muted = false;
    this.unlocked = false;
    this.onBlocked = () => {};
  }

  // Safari (and other browsers' autoplay rules) only let an audio element
  // play from a timer once it has played inside a click or key press.
  // Call this from any user gesture; it plays a moment of silence once.
  unlock() {
    if (this.unlocked || this.current) return;
    const rate = 8000, n = 400, buf = new ArrayBuffer(44 + n), v = new DataView(buf);
    const str = (o, t) => [...t].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate, true);
    v.setUint16(32, 1, true); v.setUint16(34, 8, true); str(36, 'data'); v.setUint32(40, n, true);
    for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
    this.el.src = URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
    this.el.play().then(() => { this.unlocked = true; }).catch(() => {});
  }

  url(file) {
    if (!this.urls.has(file)) this.urls.set(file, URL.createObjectURL(file));
    return this.urls.get(file);
  }

  // paths: expanded media paths. Returns { files, missing } for logging.
  announce(paths, priority = 'NORMAL', label = '') {
    const files = [], missing = [];
    for (const p of paths) {
      if (/\/\.mp3$/i.test(p)) continue; // empty token, e.g. a stop with no locality
      const f = this.lookup(mediaKey(p));
      f ? files.push(f) : missing.push(p.split('/').pop());
    }
    if (files.length) {
      const item = { files, label, i: 0 };
      if (priority === 'HIGH') { this.queue = [item]; this.stop(false); this.next(); }
      else {
        this.queue.push(item);
        if (this.queue.length > 4) this.queue.splice(0, this.queue.length - 4);
        if (!this.current) this.next();
      }
    }
    return { files, missing };
  }

  next() {
    if (this.current && this.current.i < this.current.files.length) {
      const f = this.current.files[this.current.i++];
      this.el.src = this.url(f);
      this.el.volume = this.muted ? 0 : this.volume;
      this.el.play().then(() => { this.unlocked = true; }).catch(err => {
        if (err && err.name === 'NotAllowedError') this.onBlocked();
        this.next();
      });
      this.onChange(this.current, f);
      return;
    }
    this.current = this.queue.shift() || null;
    if (this.current) this.next();
    else this.onChange(null, null);
  }

  stop(clear = true) {
    if (clear) this.queue = [];
    this.current = null;
    this.el.pause();
    this.onChange(null, null);
  }
}
