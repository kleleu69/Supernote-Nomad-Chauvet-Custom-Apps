import {PenTiming, SNAP_HOLD_MS} from '../src/penTiming';

const motion = (action, time, x = 20, y = 20) => ({
  toolType: 2, action, x, y, downTime: 100, eventTime: time,
});

test('measures stillness at the end rather than the whole stroke', () => {
  const timing = new PenTiming();
  timing.record(motion(0, 100), 1000);
  timing.record(motion(2, 400, 50, 20), 1300);
  timing.record(motion(1, 450, 51, 20), 1350);
  const ticket = timing.ticket();
  expect(timing.duration(ticket, 1350)).toBe(50);
  expect(timing.duration(ticket, 1350)).toBeLessThan(SNAP_HOLD_MS);
  expect(timing.ticket()).toBe(0);
});

test('rejects a large unobserved movement at pen-up', () => {
  const timing = new PenTiming();
  timing.record(motion(0, 100), 1000);
  const ticket = timing.ticket();
  timing.record(motion(1, 500, 60, 20), 1400);
  expect(timing.duration(ticket, 1400)).toBeNull();
});

test('held strokes reach the Snap threshold despite small jitter', () => {
  const timing = new PenTiming();
  timing.record(motion(0, 100), 1000);
  timing.record(motion(2, 250, 50, 20), 1150);
  timing.record(motion(2, 400, 54, 22), 1300);
  timing.record(motion(1, 550, 53, 20), 1450);
  expect(timing.duration(timing.ticket(), 1450)).toBe(SNAP_HOLD_MS);
});

test('does not reuse cancelled, stale or previous stroke timing', () => {
  const timing = new PenTiming();
  timing.record(motion(0, 100), 1000);
  const first = timing.ticket();
  timing.record(motion(1, 150), 1050);
  expect(timing.duration(first, 2551)).toBeNull();
  timing.record(motion(0, 100), 2600);
  expect(timing.duration(first, 2600)).toBeNull();
  const second = timing.ticket();
  timing.record(motion(3, 150), 2650);
  expect(timing.duration(second, 2650)).toBeNull();
});
