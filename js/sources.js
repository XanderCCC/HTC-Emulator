// Things that drive the engine: a simulated drive along a journey, or a
// replayed trip log. Both are stepped in simulated seconds by the app clock.

import { distance, lerp } from './geo.js';

// Drives straight lines between the journey's stops (the database has stop
// positions, not road shapes), stopping with doors open at each stop.
export class SimDrive {
  constructor(journey, { speedKmh = 40, dwell = 10, stopChance = 1 } = {}) {
    this.journey = journey;
    this.code = journey.codes[0] || '';
    this.speed = speedKmh / 3.6;
    this.dwell = dwell;
    this.stopChance = stopChance;
    this.pts = journey.nodes.map(n => ({ lat: n.point.lat, lon: n.point.lon }));
    this.seg = 0;           // heading from pts[seg] to pts[seg+1]
    this.along = 0;         // metres along current segment
    this.state = 'dwell';   // 'drive' | 'dwell' | 'done'
    this.timer = 0;
    this.door = false;
    this.pos = { ...this.pts[0] };
    this.doorOverride = null;
    this.planDwell(true);
  }

  planDwell(force = false) {
    const last = this.seg >= this.pts.length - 1;
    const stops = force || last || Math.random() < this.stopChance;
    this.state = stops ? 'dwell' : 'drive';
    // door opens after 2 s, stays open for `dwell`, then 2 s before pulling away
    this.dwellPlan = { open: 2, close: 2 + this.dwell, leave: 4 + this.dwell, last };
    this.timer = 0;
  }

  get finished() { return this.state === 'done'; }

  step(dt = 1) {
    if (this.state === 'dwell') {
      this.timer += dt;
      const p = this.dwellPlan;
      this.door = this.timer >= p.open && (p.last || this.timer < p.close);
      if (p.last && this.timer >= p.close) this.state = 'done';
      else if (!p.last && this.timer >= p.leave) { this.door = false; this.state = 'drive'; }
    } else if (this.state === 'drive') {
      let move = this.speed * dt;
      while (move > 0 && this.state === 'drive') {
        const a = this.pts[this.seg], b = this.pts[this.seg + 1];
        const len = distance(a.lat, a.lon, b.lat, b.lon);
        if (this.along + move < len) {
          this.along += move;
          move = 0;
          this.pos = lerp(a, b, len ? this.along / len : 1);
        } else {
          move -= len - this.along;
          this.seg++;
          this.along = 0;
          this.pos = { ...b };
          this.planDwell();
          if (this.state === 'dwell') move = 0;
        }
      }
    }
    const door = this.doorOverride ?? this.door;
    return { lat: this.pos.lat, lon: this.pos.lon, door, code: this.code };
  }
}

// Replays merged trip-log rows in real (scaled) time.
export class LogReplay {
  constructor(rows) {
    this.rows = rows.filter(r => Number.isFinite(r.t));
    this.i = 0;
    this.t = this.rows.length ? this.rows[0].t : 0;
    this.last = { lat: NaN, lon: NaN, door: false, code: '' };
  }

  get start() { return this.rows[0]?.t ?? 0; }
  get end() { return this.rows[this.rows.length - 1]?.t ?? 0; }
  get finished() { return this.i >= this.rows.length; }

  seek(t) {
    this.t = t;
    while (this.i > 0 && this.rows[this.i - 1].t > t) this.i--;
  }

  // Returns every sample due in the next dt simulated seconds.
  step(dt = 1) {
    this.t += dt * 1000;
    const out = [];
    while (this.i < this.rows.length && this.rows[this.i].t <= this.t) {
      const r = this.rows[this.i++];
      if (Number.isFinite(r.lat) && r.lat !== 0) { this.last.lat = r.lat; this.last.lon = r.lon; }
      if (r.door !== null) this.last.door = r.door;
      if (r.code) this.last.code = r.code;
      out.push({ ...this.last, t: r.t, loggedNode: r.loggedNode });
    }
    return out;
  }
}
