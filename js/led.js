// Dot-matrix LED sign drawn on a canvas. Text is rasterised at high
// resolution, averaged down to one cell per LED and thresholded, which gives
// a believable matrix look without shipping a bitmap font.

const COLOURS = {
  amber: ['#ffb31a', '#2a1c05'],
  orange: ['#ff7a1a', '#2a1405'],
  white: ['#f4f1e8', '#262626'],
  green: ['#6dff5a', '#0e2a0b'],
};

const OVERSAMPLE = 6;

export class LedSign {
  constructor(canvas, { cols = 160, rows = 16, pitch = 5, colour = 'amber', font = 'Arial, Helvetica, sans-serif' } = {}) {
    this.canvas = canvas;
    this.cols = cols; this.rows = rows; this.pitch = pitch;
    this.font = font;
    this.setColour(colour);
    this.canvas.width = cols * pitch;
    this.canvas.height = rows * pitch;
    this.ctx = canvas.getContext('2d');
    this.scratch = document.createElement('canvas');
    this.cache = new Map();
    this.pages = [];
    this.pageIndex = 0;
    this.pageStart = 0;
    this.pageHold = 4000;
    this.raf = null;
  }

  setColour(name) { [this.on, this.off] = COLOURS[name] || COLOURS.amber; this.dirty = true; }

  // Rasterise a line of text into a bitmap `height` LED rows tall (room for
  // descenders included). Returns { w, h, bits: Uint8Array }.
  bitmap(text, height, { bold = true, squeeze = 0.9 } = {}) {
    const key = `${height}|${bold}|${squeeze}|${text}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const s = OVERSAMPLE, c = this.scratch, g = c.getContext('2d', { willReadFrequently: true });
    const px = Math.round(height * 1.05 * s);
    const font = `${bold ? 'bold ' : ''}${px}px ${this.font}`;
    g.font = font;
    const w = Math.max(1, Math.ceil(g.measureText(text).width * squeeze / s) + 1);
    c.width = w * s; c.height = height * s;
    g.font = font;
    g.fillStyle = '#000'; g.fillRect(0, 0, c.width, c.height);
    g.fillStyle = '#fff'; g.textBaseline = 'alphabetic';
    g.setTransform(squeeze, 0, 0, 1, 0, 0);
    g.fillText(text, 0, Math.round(height * s * 0.8));
    g.setTransform(1, 0, 0, 1, 0, 0);
    const data = g.getImageData(0, 0, c.width, c.height).data;
    const bits = new Uint8Array(w * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let yy = 0; yy < s; yy++) for (let xx = 0; xx < s; xx++) sum += data[((y * s + yy) * c.width + x * s + xx) * 4];
      bits[y * w + x] = sum / (s * s) > 100 ? 1 : 0;
    }
    const out = { w, h: height, bits };
    if (this.cache.size > 400) this.cache.clear();
    this.cache.set(key, out);
    return out;
  }

  // pages: [{ twoLine, lines: [..] }]; optional `hold` ms per page.
  show(pages) {
    this.pages = pages && pages.length ? pages : [];
    this.pageIndex = 0;
    this.pageStart = performance.now();
    this.start();
  }

  clear() { this.show([]); }

  start() {
    if (this.raf) return;
    const loop = t => { this.draw(t); this.raf = requestAnimationFrame(loop); };
    this.raf = requestAnimationFrame(loop);
  }

  // Lay out one line into the frame buffer, scrolling it if it is too wide.
  blit(frame, text, top, height, elapsed) {
    if (!text) return 0;
    const bm = this.bitmap(text, height);
    let x0;
    let scrollTime = 0;
    if (bm.w <= this.cols) x0 = Math.floor((this.cols - bm.w) / 2);
    else {
      const speed = 0.028; // columns per ms
      const travel = bm.w + this.cols;
      const pos = Math.floor((elapsed * speed) % travel);
      x0 = this.cols - pos;
      scrollTime = travel / speed;
    }
    for (let y = 0; y < bm.h; y++) for (let x = 0; x < bm.w; x++) {
      const fx = x + x0, fy = y + top;
      if (fx >= 0 && fx < this.cols && fy >= 0 && fy < this.rows && bm.bits[y * bm.w + x]) frame[fy * this.cols + fx] = 1;
    }
    return scrollTime;
  }

  draw(t) {
    const frame = new Uint8Array(this.cols * this.rows);
    let page = this.pages[this.pageIndex];
    let elapsed = t - this.pageStart;
    if (page) {
      let scroll = 0;
      if (page.twoLine) {
        const h = Math.floor(this.rows / 2);
        scroll = Math.max(this.blit(frame, page.lines[0], 0, h, elapsed), this.blit(frame, page.lines[1], h, h, elapsed));
      } else {
        scroll = this.blit(frame, page.lines.filter(Boolean).join(' '), 0, this.rows, elapsed);
      }
      const hold = Math.max(this.pageHold, scroll);
      if (this.pages.length > 1 && elapsed > hold) {
        this.pageIndex = (this.pageIndex + 1) % this.pages.length;
        this.pageStart = t;
      }
    }
    this.paint(frame);
  }

  paint(frame) {
    const { ctx, pitch, cols, rows } = this;
    ctx.fillStyle = '#080706';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const r = pitch * 0.38;
    for (const on of [0, 1]) {
      ctx.fillStyle = on ? this.on : this.off;
      ctx.beginPath();
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        if (frame[y * cols + x] !== on) continue;
        const cx = x * pitch + pitch / 2, cy = y * pitch + pitch / 2;
        ctx.moveTo(cx + r, cy);
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }
}

// Front destination sign: route number block on the left, destination on
// the right in one line, or two smaller lines when it will not fit.
export class DestinationSign extends LedSign {
  constructor(canvas, opts = {}) {
    super(canvas, { cols: 168, rows: 19, ...opts });
    this.route = '';
    this.dest = '';
  }

  set(route, dest) { this.route = route || ''; this.dest = dest || ''; this.pageStart = performance.now(); this.start(); }

  put(frame, bm, x0, y0, xmin = 0) {
    for (let y = 0; y < bm.h; y++) for (let x = 0; x < bm.w; x++) {
      const fx = x + x0, fy = y + y0;
      if (fx >= xmin && fx < this.cols && fy >= 0 && fy < this.rows && bm.bits[y * bm.w + x]) frame[fy * this.cols + fx] = 1;
    }
  }

  draw(t) {
    const frame = new Uint8Array(this.cols * this.rows);
    let left = 0;
    if (this.route) {
      const bm = this.bitmap(this.route, this.rows, { squeeze: 0.8 });
      this.put(frame, bm, 1, 1);
      left = bm.w + 4;
    }
    if (this.dest) {
      const avail = this.cols - left;
      const one = this.bitmap(this.dest, this.rows - 2);
      if (one.w <= avail) this.put(frame, one, left + Math.floor((avail - one.w) / 2), 2);
      else {
        const words = this.dest.split(' ');
        let best = null;
        for (let i = 1; i < words.length; i++) {
          const a = this.bitmap(words.slice(0, i).join(' '), 10), b = this.bitmap(words.slice(i).join(' '), 10);
          const wmax = Math.max(a.w, b.w);
          if (!best || wmax < best.wmax) best = { a, b, wmax };
        }
        if (best && best.wmax <= avail) {
          this.put(frame, best.a, left + Math.floor((avail - best.a.w) / 2), 0);
          this.put(frame, best.b, left + Math.floor((avail - best.b.w) / 2), 9);
        } else {
          const travel = one.w + avail;
          this.put(frame, one, left + avail - Math.floor(((t - this.pageStart) * 0.028) % travel), 2, left);
        }
      }
    }
    this.paint(frame);
  }
}
