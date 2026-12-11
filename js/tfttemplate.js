// Renders HTC TFT page templates: the JSON files Hanover's Template Editor
// produces (e.g. media/_system_diagnostics.template). Read from the user's
// folder at runtime, like everything else from the card.
//
// Format, as found on the card:
//   { Meta: {...}, Page: { Contents: [ { Context: {...}, Contents: [element...] } ] } }
//   element: { Bounds: [x, y, w, h, 0, 0], Display: [fill, borderWidth, borderColour],
//              RenderType, Contents, HAlign (0 left, 1 centre, 2 right), VAlign }
//   RenderType 1   text   Contents: [text, fontFile, sizePx]
//   RenderType 16  shape  Contents: [0 rectangle | 5 ellipse]
//   RenderType 256 image  Contents: [mediaFile]
// Emulator additions: fonts named "NunitoSans@<weight>" load from
// vendor/fonts; the image "operator-logo" is the logo picked in the page;
// text never clips: it wraps, then shrinks, to fit its box (fitText).
//   Text and colours may hold $(SYMBOL.X), $(ATTRIBUTE.ID.SYMBOL),
//   $(SYSTEM.TIME.LOCAL:fmt), $(SYSTEM.TIME.UTC:fmt), $(CONTEXT.X) and
//   $(CONTEXT.LIST[CONTEXT.INDEX]).

const pad = n => String(n).padStart(2, '0');
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

// Emulator addition: text never clips. It keeps its size if it fits, else
// shrinks up to 20% to stay on one line, else wraps onto more lines (when the box is tall enough), else shrinks, down to
// 55%; past that the last line ends in an ellipsis.
const LINE_GAP = 1.12;
export function fitText(g, text, fontSpec, base, w, h) {
  const words = text.split(/\s+/);
  const greedy = width => {
    const lines = [];
    for (const word of words) {
      const last = lines.length ? `${lines.at(-1)} ${word}` : word;
      if (lines.length && g.measureText(last).width <= width) lines[lines.length - 1] = last;
      else lines.push(word);
    }
    return lines;
  };
  // Balanced lines: the narrowest width that still needs no more lines,
  // so a long name doesn't leave one word on its own.
  const wrap = () => {
    let best = greedy(w);
    for (let width = w * 0.95; best.length > 1 && width > w * 0.4; width -= w * 0.05) {
      const lines = greedy(width);
      if (lines.length > best.length) break;
      best = lines;
    }
    return best;
  };
  const min = Math.ceil(base * 0.55);
  // A little smaller on one line reads better than a short second line.
  for (let size = base; size >= Math.ceil(base * 0.8); size--) {
    g.font = fontSpec.replace('SIZE', `${size}px`);
    if (g.measureText(text).width <= w) return { size, lines: [text] };
  }
  for (let size = base; size >= min; size--) {
    g.font = fontSpec.replace('SIZE', `${size}px`);
    const room = Math.max(1, Math.floor((h - size) / (size * LINE_GAP)) + 1);
    if (g.measureText(text).width <= w) return { size, lines: [text] };
    const lines = wrap();
    if (lines.length <= room && lines.every(l => g.measureText(l).width <= w)) return { size, lines };
  }
  g.font = fontSpec.replace('SIZE', `${min}px`);
  const room = Math.max(1, Math.floor((h - min) / (min * LINE_GAP)) + 1);
  const lines = wrap().slice(0, room);
  let last = lines.at(-1);
  if (lines.length < wrap().length || g.measureText(last).width > w) {
    while (last && g.measureText(`${last}…`).width > w) last = last.slice(0, -1);
    lines[lines.length - 1] = `${last.trimEnd()}…`;
  }
  return { size: min, lines };
}

function strftime(fmt, d, utc) {
  const g = utc
    ? { H: d.getUTCHours(), M: d.getUTCMinutes(), S: d.getUTCSeconds(), d: d.getUTCDate(), m: d.getUTCMonth(), Y: d.getUTCFullYear(), w: d.getUTCDay() }
    : { H: d.getHours(), M: d.getMinutes(), S: d.getSeconds(), d: d.getDate(), m: d.getMonth(), Y: d.getFullYear(), w: d.getDay() };
  return fmt.replace(/%([HMSdmyYABab])/g, (_, c) => ({
    H: pad(g.H), M: pad(g.M), S: pad(g.S), d: pad(g.d), m: pad(g.m + 1), y: pad(g.Y % 100), Y: g.Y,
    A: DAYS[g.w], a: DAYS[g.w].slice(0, 3), B: MONTHS[g.m], b: MONTHS[g.m].slice(0, 3),
  }[c]));
}

// env: { symbols: {}, attr(id, sym), now: Date }
export function resolve(text, env, context) {
  if (typeof text !== 'string') return text;
  return text.replace(/\$\(([^)]*)\)/g, (_, expr) => {
    const t = expr.match(/^SYSTEM\.TIME\.(LOCAL|UTC):(.*)$/s);
    if (t) return strftime(t[2], env.now, t[1] === 'UTC');
    const ctx = expr.match(/^CONTEXT\.(\w+)(?:\[(.+)\])?$/);
    if (ctx) {
      const v = context?.[ctx[1]];
      if (ctx[2] === undefined) return resolve(String(v ?? ''), env, context);
      const idx = Number(resolve(`$(${ctx[2]})`, env, context));
      return Array.isArray(v) ? String(v[idx] ?? '') : '';
    }
    const sym = expr.match(/^SYMBOL\.(\w+)$/);
    if (sym) return String(env.symbols[sym[1]] ?? '');
    const at = expr.match(/^ATTRIBUTE\.(\w+)\.(\w+)$/);
    if (at) return String(env.attr(at[1], at[2]) ?? '');
    return '';
  });
}

// '#RRGGBBAA' -> css colour
function colour(c) {
  const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(c || '');
  if (!m) return 'transparent';
  const a = m[2] ? parseInt(m[2], 16) / 255 : 1;
  const n = parseInt(m[1], 16);
  return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${a})`;
}

export class TemplateRenderer {
  // assets: { lookup(pathKey) -> File, fontFamily(file) -> Promise<string> }
  constructor(canvas, assets) {
    this.canvas = canvas;
    this.g = canvas.getContext('2d');
    this.assets = assets;
    this.images = new Map();
    this.fonts = new Map();
    canvas.width = 1280; canvas.height = 720;
  }

  // Returns a CSS font prefix like '800 "tpl-x", sans-serif' (size is added later).
  async font(file) {
    if (!this.fonts.has(file)) {
      this.fonts.set(file, (async () => {
        const vendor = file.match(/^NunitoSans@(\d+)$/);
        if (vendor) {
          if (!this.nunito) {
            this.nunito = new FontFace('tpl-nunito', 'url(vendor/fonts/NunitoSans-latin.woff2)', { weight: '200 1000' });
            document.fonts.add(this.nunito);
          }
          await this.nunito.load();
          return `${vendor[1]} SIZE "tpl-nunito", sans-serif`;
        }
        const f = this.assets.lookup(`media/${file.toLowerCase()}`);
        if (!f) return 'SIZE sans-serif';
        const family = 'tpl-' + file.replace(/\W/g, '_');
        const face = new FontFace(family, await f.arrayBuffer());
        await face.load();
        document.fonts.add(face);
        return `SIZE "${family}", sans-serif`;
      })().catch(() => 'SIZE sans-serif'));
    }
    return this.fonts.get(file);
  }

  setLogo(dataUrl) { this.logo = dataUrl || ''; this.images.delete('operator-logo'); }

  image(file) {
    if (!this.images.has(file)) {
      this.images.set(file, (async () => {
        if (file === 'operator-logo') return this.logo ? await createImageBitmap(await (await fetch(this.logo)).blob()) : null;
        const f = this.assets.lookup(`media/${file.toLowerCase()}`);
        return f ? await createImageBitmap(f) : null;
      })().catch(() => null));
    }
    return this.images.get(file);
  }

  // Draw a whole-screen image (boot screens, test patterns).
  async showImage(file) {
    const img = await this.image(file);
    const { g } = this;
    g.fillStyle = '#000'; g.fillRect(0, 0, 1280, 720);
    if (img) g.drawImage(img, 0, 0, 1280, 720);
  }

  async render(template, env) {
    if (this.busy) return; // a page is still drawing; the next tick will catch up
    this.busy = true;
    // Draw off screen, then copy, so a half-drawn page never shows.
    const screen = this.g;
    this.off ??= Object.assign(document.createElement('canvas'), { width: 1280, height: 720 });
    this.g = this.off.getContext('2d');
    this.g.fillStyle = '#000';
    this.g.fillRect(0, 0, 1280, 720);
    try {
      for (const group of template.Page?.Contents || []) {
        const context = group.Context || {};
        for (const el of group.Contents || []) await this.element(el, env, context);
      }
    } finally {
      this.g = screen;
      this.busy = false;
    }
    screen.drawImage(this.off, 0, 0);
  }

  async element(el, env, context) {
    const { g } = this;
    const [x, y, w, h] = el.Bounds || [0, 0, 0, 0];
    const [fill, border, borderColour] = (el.Display || []).map(v => resolve(v, env, context));
    const c = el.Contents || [];
    switch (el.RenderType) {
      case 1: { // text
        const text = resolve(String(c[0] ?? ''), env, context);
        if (!text) break;
        const fontSpec = await this.font(String(c[1] || ''));
        const { size, lines } = fitText(g, text, fontSpec, Number(c[2]) || 24, w || 1280 - x, h || 720 - y);
        g.font = fontSpec.replace('SIZE', `${size}px`);
        g.fillStyle = colour(fill);
        g.textBaseline = 'alphabetic';
        const m = g.measureText('Hg'), cap = g.measureText('H').actualBoundingBoxAscent;
        const gap = Math.round(size * LINE_GAP), span = (lines.length - 1) * gap;
        // Baseline of the first line: top/bottom use the font's ascent/descent,
        // centre puts the middle of the capitals on the box's centre line.
        const base = el.VAlign === 1 ? y + h / 2 - span / 2 + cap / 2
          : el.VAlign === 2 ? y + h - span - m.fontBoundingBoxDescent : y + m.fontBoundingBoxAscent;
        lines.forEach((line, i) => {
          const tw = g.measureText(line).width;
          const tx = el.HAlign === 1 ? x + (w - tw) / 2 : el.HAlign === 2 ? x + w - tw : x;
          g.fillText(line, Math.round(tx), Math.round(base + i * gap));
        });
        break;
      }
      case 16: { // shape
        g.beginPath();
        if (c[0] === 5) g.ellipse(x + w / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
        else g.rect(x, y, w, h);
        g.fillStyle = colour(fill); g.fill();
        if (Number(border) > 0) { g.lineWidth = Number(border); g.strokeStyle = colour(borderColour); g.stroke(); }
        break;
      }
      case 256: { // image
        const img = await this.image(String(c[0] || ''));
        if (img) { // fit inside the box, keeping the image's shape
          const k = Math.min((w || img.width) / img.width, (h || img.height) / img.height);
          g.drawImage(img, x + ((w || img.width) - img.width * k) / 2, y + ((h || img.height) - img.height * k) / 2, img.width * k, img.height * k);
        }
        break;
      }
      default: break;
    }
  }
}
