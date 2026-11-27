export const MINUTE = 60_000;
export const MAX_GAP = 10 * MINUTE;
export const DEFAULTS = Object.freeze({ rate: 1.5, change: 18, pause: 60, kind: 'both' });

function number(value) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && value.trim() ? Number(value) : NaN;
}

export function timestamp(value) {
  const numeric = number(value);
  const time = Number.isFinite(numeric) ? numeric : Date.parse(value);
  return Number.isFinite(time) && Math.abs(time) <= 8.64e15 ? time : NaN;
}

export function normalize(payload) {
  const rows = Array.isArray(payload) ? payload : payload?.entries;
  if (!Array.isArray(rows)) throw new Error('Choose a JSON array or a Nightscout export with an entries array.');
  const byTime = new Map();
  let ignored = 0;
  let duplicates = 0;
  let conflicts = 0;
  for (const row of rows) {
    const time = timestamp(row?.date ?? row?.timestamp ?? row?.dateString);
    const glucose = number(row?.sgv ?? row?.glucose);
    if ((row?.type && row.type !== 'sgv') || !Number.isFinite(time) || !(glucose >= 20 && glucose <= 600)) {
      ignored++;
      continue;
    }
    if (byTime.has(time)) {
      if (byTime.get(time) === glucose) duplicates++;
      else if (byTime.get(time) !== null) {
        conflicts++;
        byTime.set(time, null);
      }
    } else {
      byTime.set(time, glucose);
    }
  }
  const points = Array.from(byTime, ([time, glucose]) => ({ time, glucose }))
    .filter(point => point.glucose !== null)
    .sort((a, b) => a.time - b.time);
  return { points, ignored, duplicates, conflicts };
}

export function splitTrace(points) {
  const segments = [];
  for (const point of points) {
    const current = segments.at(-1);
    if (!current || point.time - current.at(-1).time > MAX_GAP) segments.push([point]);
    else current.push(point);
  }
  return segments;
}

function shoulder(points, tip, walk, sign, { rate, change }) {
  const near = points[tip];
  let moves = 0;
  for (let i = tip + walk; points[i]; i += walk) {
    const outer = points[i];
    const minutes = Math.abs(outer.time - near.time) / MINUTE;
    if (minutes > 20) break;
    const move = sign * (points[i - walk].glucose - outer.glucose);
    if (move >= 2) moves++;
    if (move < -2) break;
    if (minutes < 12 || moves < 2) continue;
    const delta = sign * (near.glucose - outer.glucose);
    if (delta < change || delta / minutes < rate) continue;

    let edge = i;
    while (points[edge + walk]) {
      const next = points[edge + walk];
      const edgeRate = sign * (points[edge].glucose - next.glucose)
        / (Math.abs(next.time - points[edge].time) / MINUTE);
      if (edgeRate < 0.4) break;
      edge += walk;
    }
    return { edge, rate: delta / minutes };
  }
  return null;
}

export function findTurns(segments, settings = DEFAULTS) {
  const turns = [];
  for (const [segment, points] of segments.entries()) {
    for (let first = 1; first < points.length - 1;) {
      let last = first;
      while (points[last + 1]?.glucose === points[first].glucose) last++;
      const value = points[first].glucose;
      const leftMove = value - points[first - 1].glucose;
      const rightMove = value - points[last + 1]?.glucose;
      const sign = Math.sign(leftMove);
      const kind = sign === 1 ? 'peak' : 'trough';
      if (sign && sign === Math.sign(rightMove) && points[last].time - points[first].time <= MAX_GAP
          && (settings.kind === 'both' || settings.kind === kind)) {
        const left = shoulder(points, first, -1, sign, settings);
        const right = shoulder(points, last, 1, sign, settings);
        if (left && right) {
          const start = points[left.edge];
          const end = points[right.edge];
          const time = (points[first].time + points[last].time) / 2;
          turns.push({
            start, end, time, value, kind, segment,
            incoming: left.rate * sign,
            outgoing: -right.rate * sign,
            startAtEdge: left.edge === 0,
            endAtEdge: right.edge === points.length - 1,
          });
        }
      }
      first = last + 1;
    }
  }
  return turns;
}

export function groupTurns(turns, pauseMinutes) {
  const groups = [];
  for (const turn of turns) {
    const group = groups.at(-1);
    if (!group || turn.segment !== group.turns[0].segment || turn.start.time - group.end > pauseMinutes * MINUTE) {
      groups.push({ start: turn.start.time, end: turn.end.time, turns: [turn] });
      continue;
    }
    group.turns.push(turn);
    group.start = Math.min(group.start, turn.start.time);
    group.end = Math.max(group.end, turn.end.time);
  }
  return groups;
}

export function dayKey(time) {
  const date = new Date(time);
  return [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part, i) => String(part).padStart(i === 0 ? 4 : 2, '0')).join('-');
}

export function dayStart(key) {
  return new Date(`${key}T00:00:00`).getTime();
}

export function addDays(time, days) {
  const date = new Date(time);
  date.setDate(date.getDate() + days);
  return date.getTime();
}

export function turnTime(turn, timing) {
  if (timing === 'start') return turn.startAtEdge ? NaN : turn.start.time;
  if (timing === 'end') return turn.endAtEdge ? NaN : turn.end.time;
  return turn.time;
}

export function clockGrid(segments, turns, from, to, timing = 'reversal') {
  const days = new Map();
  for (let day = from; day < to; day = addDays(day, 1)) {
    days.set(dayKey(day), Array.from({ length: 24 }, () => ({ minutes: 0, turns: [] })));
  }
  for (const points of segments) {
    for (let i = 1; i < points.length; i++) {
      let time = Math.max(from, points[i - 1].time);
      const end = Math.min(to, points[i].time);
      while (time < end) {
        const local = new Date(time);
        const next = Math.min(end, time + (60 - local.getMinutes()) * MINUTE
          - local.getSeconds() * 1000 - local.getMilliseconds());
        days.get(dayKey(time))[local.getHours()].minutes += (next - time) / MINUTE;
        time = next;
      }
    }
  }
  for (const turn of turns) {
    const time = turnTime(turn, timing);
    if (from <= time && time < to) days.get(dayKey(time))[new Date(time).getHours()].turns.push(turn);
  }
  return days;
}

export function median(values) {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function demoEntries(now = Date.now()) {
  const entries = [];
  const today = dayStart(dayKey(now));
  const start = addDays(today, -14);
  let random = 1708;
  function noise() {
    random = (Math.imul(1664525, random) + 1013904223) >>> 0;
    return random / 2 ** 32 - 0.5;
  }
  for (let time = start; time < today; time += 5 * MINUTE) {
    const local = new Date(time);
    const day = Math.round((dayStart(dayKey(time)) - start) / (1440 * MINUTE));
    const minute = local.getHours() * 60 + local.getMinutes();
    if ((day === 3 && minute >= 425 && minute < 570) || (day === 9 && minute >= 1250)) continue;
    const shift = ((day % 4) * 2 - 4) * 5;
    const triangle = (center, width, height) => height * Math.max(0, 1 - Math.abs(minute - center - shift) / width);
    let value = 133 + 15 * Math.sin((minute - 420) / 200) + 7 * Math.sin(minute / 46 + day) + 2.5 * noise();
    if (day !== 2 && day !== 8) value += triangle(470, 25, 49) + triangle(515, 20, -43) + triangle(560, 25, 43);
    if (day % 3 !== 1) value += triangle(1230, 25, 53) + triangle(1280, 25, -46);
    if (day % 4 === 0) value += triangle(840, 20, 41);
    value += triangle(730, 85, 23);
    if (day === 4 && minute === 1000) value += 75;
    entries.push({ date: time, sgv: Math.round(value), type: 'sgv' });
  }
  return entries;
}
