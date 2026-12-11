// AVL engine: follows the HTC's stop-tracking rules.
// Feed it one sample per update ({lat, lon, door, code}); it returns the
// presentation events that fire ({event, args, journey, point}).
//
// Rules (from the HTC's own Lua and checked against real trip logs):
// - The destination code picks the journey whose DestinationCode lists it.
// - A later node of the journey becomes the current stop once the bus is within
//   its TRANSITION_RADIUS (and any dependency nodes have been visited, and the
//   doors are not open at the current stop).
// - The current node's other cues are then evaluated every update:
//   approaching (in range, doors not opened since arriving), at stop (doors
//   opening while in range), after stop (left the range after being inside).
// - Door closing during a journey raises the global DoorClosed event.

import { distance } from './geo.js';
import { stripZeros } from './model.js';

export class Engine {
  constructor(model, cueConfig) {
    this.model = model;
    this.cfg = cueConfig;
    this.reset();
  }

  reset() {
    this.code = '';
    this.journey = null;
    this.index = -1;          // index of current node in journey.nodes
    this.visited = new Set();
    this.latch = {};          // stop latches, cleared on each new stop
    this.cueDone = {};        // cue name -> true once fired (non-repeating)
    this.door = false;
    this.idleShown = false;
    this.passed = false;
    this.nearCurrent = false;
    this.pos = null;
    this.log = [];
  }

  get current() { return this.journey && this.index >= 0 ? this.journey.nodes[this.index] : null; }

  // The stop shown as "next": the current stop until the bus has passed it.
  get nextNode() {
    if (!this.journey) return null;
    const i = this.index < 0 ? 0 : this.passed ? this.index + 1 : this.index;
    return this.journey.nodes[i] || null;
  }

  dist(node) {
    return this.pos && node ? distance(this.pos.lat, this.pos.lon, node.point.lat, node.point.lon) : Infinity;
  }

  selectJourney(journey, out) {
    this.journey = journey;
    this.index = -1;
    this.visited = new Set();
    this.latch = {};
    this.cueDone = {};
    this.passed = false;
    this.idleShown = false;
    this.note(journey ? `Journey ${journey.line} to ${journey.name} (${journey.id})` : 'Journey cleared');
    if (journey) {
      for (const c of journey.cues) {
        const cue = this.cfg.cues[c];
        if (cue?.kind === 'journeySelected') this.emit(out, cue);
      }
    } else {
      out.push({ event: 'ClearDown', args: {} });
    }
  }

  // Start the current journey again from its first stop without re-announcing it.
  rewind() {
    this.index = -1;
    this.visited = new Set();
    this.latch = {};
    this.cueDone = {};
    this.passed = false;
    this.door = false;
    this.pos = null;
  }

  setCode(code, out = []) {
    const c = stripZeros(code);
    if (c === this.code) return out;
    this.code = c;
    const j = this.model.journeyForCode(c);
    if (j !== this.journey) this.selectJourney(j, out);
    return out;
  }

  emit(out, cue) {
    out.push({ event: cue.event, args: cue.args, journey: this.journey, point: this.current?.point, cue: cue.name });
  }

  note(msg) { this.log.push(msg); }

  tick(sample) {
    const out = [];
    if (sample.code !== undefined && sample.code !== null && sample.code !== '') this.setCode(sample.code, out);
    if (Number.isFinite(sample.lat) && Number.isFinite(sample.lon) && sample.lat !== 0) this.pos = { lat: sample.lat, lon: sample.lon };

    const wasOpen = this.door;
    this.door = !!sample.door;
    const opening = this.door && !wasOpen, closing = !this.door && wasOpen;
    if (this.door) this.latch.door = true;

    if (!this.journey) {
      if (!this.idleShown) {
        const idle = Object.values(this.cfg.cues).find(c => c.kind === 'idle');
        if (idle) this.emit(out, idle);
        this.idleShown = true;
      }
      return out;
    }
    if (!this.pos) return out;

    this.advance(out);
    this.passStop();
    this.evaluateStopCues(out, opening);

    if (closing) {
      const dc = Object.values(this.cfg.cues).find(c => c.kind === 'doorClosed');
      if (dc) this.emit(out, dc);
    }
    return out;
  }

  advance(out) {
    const nodes = this.journey.nodes;
    const cur = this.current;
    if (cur && this.door && this.dist(cur) <= cur.radius) return; // can't advance with doors open at the stop
    for (let i = this.index + 1; i < nodes.length; i++) {
      const n = nodes[i];
      if (this.dist(n) > n.radius) continue;
      const deps = this.cfg.dependencies[n.id];
      if (deps && !deps.every(d => this.visited.has(d))) continue;
      this.index = i;
      this.visited.add(n.id);
      this.latch = this.door ? { door: true } : {};
      this.cueDone = {};
      this.passed = false;
      this.nearCurrent = false;
      this.note(`Stop ${n.seq}: ${n.point.NewLocality || ''} ${n.point.StopNameLang1 || n.point.Name || n.point.id} (${n.point.PointIdentifier || ''}) at ${Math.round(this.dist(n))} m`);
      out.push({ event: 'EnterNewStop', args: {}, journey: this.journey, point: n.point, node: n });
      return;
    }
  }

  // Hanover standard: a stop is passed when the doors open or the bus leaves ExitRadius.
  passStop() {
    const cur = this.current;
    if (!cur || this.passed) return;
    const within = this.dist(cur) <= this.cfg.exitRadius;
    if (within) this.nearCurrent = true;
    if (this.door || (this.nearCurrent && !within)) this.passed = true;
  }

  evaluateStopCues(out, opening) {
    const cur = this.current;
    if (!cur) return;
    const d = this.dist(cur);
    for (const name of cur.cues) {
      const cue = this.cfg.cues[name];
      if (!cue || this.cueDone[name]) continue;
      const canRun = !cue.stopTypes.length || cue.stopTypes.includes(cur.stopType);
      let cond = false;
      if (cue.kind === 'approaching') {
        cond = d <= cue.radius && !(cue.doorLatch && this.latch.door);
      } else if (cue.kind === 'atStop') {
        cond = d <= cue.radius && opening;
      } else if (cue.kind === 'afterStop') {
        const key = 'r' + cue.radius;
        if (d <= cue.radius) this.latch[key] = true;
        cond = this.latch[key] && d > cue.radius;
      } else continue;
      if (cond && canRun) this.emit(out, cue);
      if (cond && !cue.repeated) this.cueDone[name] = true;
    }
  }
}
