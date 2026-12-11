// Dot-matrix LED signs drawn on a canvas, using the project's own bitmap
// font (js/font.js). The HTC only sends text to the sign; the sign draws it,
// so matrix size is a property of the sign and is set in the UI.

import { textBitmap, textBitmap2x, GLYPH_ROWS } from './font.js';

const COLOURS = {
  amber: ['#ffb31a', '#2a1c05'],
  orange: ['#ff7a1a', '#2a1405'],
  white: ['#f4f1e8', '#262626'],
  green: ['#6dff5a', '#0e2a0b'],
};

export class LedSign {
  constructor(canvas, { cols = 160, rows = 16, pitch = 5, aspect = 1, colour = 'amber' } = {}) {
    this.canvas = canvas;
    this.cols = cols; this.rows = rows; this.pitch = pitch;
    this.pitchY = pitch * aspect; // vertical LED spacing (some signs are not square)
    this.setColour(colour);
    this.canvas.width = cols * pitch;
    this.canvas.height = Math.round(rows * this.pitchY);
    this.ctx = canvas.getContext('2d');
    this.cache = new Map();
    this.pages = [];
    this.pageIndex = 0;
    this.pageStart = 0;
    this.pageHold = 4000;
    this.raf = null;
  }

  setColour(name) { [this.on, this.off] = COLOURS[name] || COLOURS.amber; this.dirty = true; }

  // Bitmap for a line of text. sy=2 gives the tall one-line font.
  bitmap(text, sy = 1, sx = 1) {
    const key = `${sx}|${sy}|${text}`;
    if (!this.cache.has(key)) {
      if (this.cache.size > 400) this.cache.clear();
      this.cache.set(key, sx === 2 && sy === 2 ? textBitmap2x(text) : textBitmap(text, sx, sy));
    }
    return this.cache.get(key);
  }

  resize(cols, rows) {
    this.cols = cols; this.rows = rows;
    this.canvas.width = cols * this.pitch;
    this.canvas.height = Math.round(rows * this.pitchY);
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
  blit(frame, text, top, sy, elapsed) {
    if (!text) return 0;
    const bm = this.bitmap(text, sy, sy);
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
        const top = Math.max(0, h - GLYPH_ROWS);
        scroll = Math.max(this.blit(frame, page.lines[0], top, 1, elapsed), this.blit(frame, page.lines[1], h + top, 1, elapsed));
      } else {
        const sy = this.rows >= GLYPH_ROWS * 2 ? 2 : 1;
        const top = Math.floor((this.rows - GLYPH_ROWS * sy) / 2);
        scroll = this.blit(frame, page.lines.filter(Boolean).join(' '), top, sy, elapsed);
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
    const { ctx, pitch, pitchY, cols, rows } = this;
    ctx.fillStyle = '#080706';
    ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const rx = pitch * 0.38, ry = pitchY * 0.38;
    for (const on of [0, 1]) {
      ctx.fillStyle = on ? this.on : this.off;
      ctx.beginPath();
      for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
        if (frame[y * cols + x] !== on) continue;
        const cx = x * pitch + pitch / 2, cy = y * pitchY + pitchY / 2;
        ctx.moveTo(cx + rx, cy);
        ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      }
      ctx.fill();
    }
  }
}

// Front destination sign: route number block on the left, destination on
// the right in one line, or two smaller lines when it will not fit.
export class DestinationSign extends LedSign {
  constructor(canvas, opts = {}) {
    super(canvas, { cols: 160, rows: 19, ...opts });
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
    const tall = this.rows >= GLYPH_ROWS * 2 ? 2 : 1;
    let left = 0;
    if (this.route) {
      const bm = this.bitmap(this.route, tall, 2);
      this.put(frame, bm, 1, Math.floor((this.rows - bm.h) / 2));
      left = bm.w + 4;
    }
    if (this.dest) {
      const avail = this.cols - left;
      const one = this.bitmap(this.dest, tall, tall);
      const mid = bm => Math.floor((this.rows - bm.h) / 2);
      if (one.w <= avail) this.put(frame, one, left + Math.floor((avail - one.w) / 2), mid(one));
      else {
        const words = this.dest.split(' ');
        let best = null;
        for (let i = 1; i < words.length; i++) {
          const a = this.bitmap(words.slice(0, i).join(' ')), b = this.bitmap(words.slice(i).join(' '));
          const wmax = Math.max(a.w, b.w);
          if (!best || wmax < best.wmax) best = { a, b, wmax };
        }
        const half = Math.floor(this.rows / 2);
        if (best && best.wmax <= avail && this.rows >= GLYPH_ROWS * 2) {
          this.put(frame, best.a, left + Math.floor((avail - best.a.w) / 2), Math.max(0, half - GLYPH_ROWS));
          this.put(frame, best.b, left + Math.floor((avail - best.b.w) / 2), half);
        } else {
          const travel = one.w + avail;
          this.put(frame, one, left + avail - Math.floor(((t - this.pageStart) * 0.028) % travel), mid(one), left);
        }
      }
    }
    this.paint(frame);
  }
}
