const PEN = 2;
const DOWN = 0;
const UP = 1;
const MOVE = 2;
const CANCEL = 3;
const JITTER_RADIUS = 12;
const MAX_AGE_MS = 1500;

export const SNAP_HOLD_MS = 300;

export class PenTiming {
  constructor() {
    this.sequence = 0;
    this.claimed = 0;
    this.active = null;
    this.lastUp = null;
  }

  record(event, receivedAt) {
    if (!event || event.toolType !== PEN ||
        ![event.x, event.y, event.eventTime, event.downTime, receivedAt].every(Number.isFinite)) return;
    if (event.action === DOWN) {
      this.sequence++;
      this.active = {downTime: event.downTime, x: event.x, y: event.y, time: event.eventTime, lastEvent: event.eventTime};
      this.lastUp = null;
      return;
    }
    if (!this.active || event.downTime !== this.active.downTime ||
        event.eventTime < this.active.lastEvent) return;
    if (event.action === CANCEL) {
      this.active = null;
      this.lastUp = null;
      return;
    }
    if (event.action !== MOVE && event.action !== UP) return;
    const moved = Math.hypot(event.x - this.active.x, event.y - this.active.y) > JITTER_RADIUS;
    if (event.action === UP && moved) {
      this.active = null;
      this.lastUp = null;
      return;
    }
    if (moved) {
      this.active.x = event.x;
      this.active.y = event.y;
      this.active.time = event.eventTime;
    }
    this.active.lastEvent = event.eventTime;
    if (event.action === UP) {
      this.lastUp = {sequence: this.sequence, duration: event.eventTime - this.active.time, receivedAt};
      this.active = null;
    }
  }

  ticket() {
    if (!this.sequence || this.claimed === this.sequence) return 0;
    this.claimed = this.sequence;
    return this.sequence;
  }

  duration(ticket, now) {
    const up = this.lastUp;
    if (!ticket || !up || up.sequence !== ticket || this.sequence !== ticket ||
        now < up.receivedAt || now - up.receivedAt > MAX_AGE_MS) return null;
    return up.duration;
  }
}
