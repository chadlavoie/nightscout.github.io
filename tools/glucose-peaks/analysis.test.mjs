import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MINUTE, DEFAULTS, normalize, splitTrace, findTurns, groupTurns, clockGrid,
  dayKey, addDays, turnTime, demoEntries,
} from './analysis.mjs';

const midnight = new Date(2026, 10, 20).getTime();
const trace = (values, origin = midnight) =>
  values.map((glucose, i) => ({ time: origin + i * 5 * MINUTE, glucose }));
const box = [101, 102, 108, 117, 129, 140, 129, 118, 109, 101, 100];

test('filters unusable readings and omits conflicting timestamps', () => {
  const { points, ignored, duplicates, conflicts } = normalize({ entries: [
    { date: midnight, sgv: 122 },
    { date: midnight, sgv: 122 },
    { date: midnight, sgv: 124 },
    { date: midnight + MINUTE, sgv: 120, type: 'mbg' },
    { date: midnight + MINUTE, sgv: 5, type: 'sgv' },
    { timestamp: new Date(midnight + 5 * MINUTE).toISOString(), glucose: 130 },
  ] });
  assert.deepEqual(points, [{ time: midnight + 5 * MINUTE, glucose: 130 }]);
  assert.deepEqual([ignored, duplicates, conflicts], [2, 1, 1]);
});

test('sharp peaks and troughs are symmetric and independent of an absolute glucose threshold', () => {
  for (const [kind, values] of [['peak', box], ['trough', box.map(value => 240 - value)]]) {
    const points = trace(values);
    const [turn, extra] = findTurns([points]);
    assert.equal(extra, undefined);
    assert.equal(turn.kind, kind);
    assert.equal(turn.time, points[5].time);
    assert.equal(turn.start.time, points[1].time);
    assert.equal(turn.end.time, points[9].time);
    assert.equal(turn.startAtEdge, false);
    assert.equal(turn.endAtEdge, false);
    assert.equal(Math.sign(turn.incoming), kind === 'peak' ? 1 : -1);
    assert.equal(Math.sign(turn.outgoing), kind === 'peak' ? -1 : 1);
  }
});

test('rejects one-reading spikes, gradual bends, and turns with a data gap on a flank', () => {
  const isolated = trace([110, 110, 110, 111, 110, 165, 110, 110, 111, 110, 110]);
  const gradual = trace([100, 105, 110, 115, 120, 125, 120, 115, 110, 105, 100]);
  const gapped = trace(box).filter((_, index) => index !== 6 && index !== 7);
  for (const points of [isolated, gradual, gapped]) {
    assert.deepEqual(findTurns(splitTrace(points)), []);
  }
});

test('handles a short flat tip and marks a rising flank cut off by available data', () => {
  const points = trace([108, 117, 129, 140, 140, 129, 118, 109, 101, 100]);
  const [turn] = findTurns([points]);
  assert.equal(turn.time, midnight + 17.5 * MINUTE);
  assert.equal(turn.startAtEdge, true);
  assert.equal(turn.endAtEdge, false);
  assert.equal(turnTime(turn, 'start'), NaN);
  assert.equal(turnTime(turn, 'end'), points[8].time);
  assert.equal(findTurns([points], { ...DEFAULTS, kind: 'trough' }).length, 0);
});

test('clusters overlapping or nearby turns, while keeping gaps and longer pauses separate', () => {
  const event = (start, end, segment = 0) => ({
    start: { time: start * MINUTE }, end: { time: end * MINUTE }, segment,
  });
  const groups = groupTurns([event(0, 40), event(35, 55), event(95, 110), event(112, 135, 1), event(210, 235, 1)], 60);
  assert.deepEqual(groups.map(group => [group.start / MINUTE, group.end / MINUTE, group.turns.length]),
    [[0, 110, 3], [112, 135, 1], [210, 235, 1]]);
});

test('coverage splits at clock hours and excludes missing data', () => {
  const points = trace([120, 121, 122, 123, 124, 125, 126], midnight + 50 * MINUTE)
    .filter((_, index) => index !== 3 && index !== 4);
  const [cells] = clockGrid(splitTrace(points), [], midnight, addDays(midnight, 1)).values();
  assert.equal(cells[0].minutes, 10);
  assert.equal(cells[1].minutes, 5);
  assert.equal(cells[2].minutes, 0);
});

test('start, reversal, and end can fall in distinct clock cells', () => {
  const [turn] = findTurns([trace(box, midnight + 40 * MINUTE)]);
  const date = dayKey(midnight);
  const to = addDays(midnight, 1);
  assert.deepEqual(clockGrid([], [turn], midnight, to, 'start').get(date)[0].turns, [turn]);
  assert.deepEqual(clockGrid([], [turn], midnight, to, 'reversal').get(date)[1].turns, [turn]);
  assert.deepEqual(clockGrid([], [turn], midnight, to, 'end').get(date)[1].turns, [turn]);
  assert.deepEqual(clockGrid([], [turn], midnight, to, 'end').get(date)[0].turns, []);
});

test('synthetic data contains both turn types and gaps for the demo', () => {
  const segments = splitTrace(normalize(demoEntries(midnight)).points);
  const turns = findTurns(segments);
  assert.ok(segments.length > 1);
  assert.ok(turns.some(turn => turn.kind === 'peak'));
  assert.ok(turns.some(turn => turn.kind === 'trough'));
  assert.ok(groupTurns(turns, 60).some(group => group.turns.length > 1));
});
