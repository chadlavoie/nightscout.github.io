import { MINUTE } from './analysis.mjs';

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const colors = { peak: '#19775f', trough: '#9c526a' };

export function windowFor(group, turn) {
  const closeUp = group.end - group.start > 6 * 60 * MINUTE;
  return {
    closeUp,
    from: (closeUp ? turn.start.time : group.start) - 30 * MINUTE,
    to: (closeUp ? turn.end.time : group.end) + 30 * MINUTE,
  };
}

export function drawTrace(canvas, segments, group, turn) {
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  if (!width || !height) return;
  const resolution = window.devicePixelRatio || 1;
  canvas.width = Math.round(width * resolution);
  canvas.height = Math.round(height * resolution);
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.scale(resolution, resolution);
  ctx.font = '12px system-ui, sans-serif';
  ctx.fillStyle = '#526863';
  if (!turn) {
    ctx.textAlign = 'center';
    ctx.fillText('No turns to inspect in this window', width / 2, height / 2);
    return;
  }

  const { from, to } = windowFor(group, turn);
  const plot = { left: 43, top: 27, right: width - 15, bottom: height - 29 };
  const lines = [];
  let low = turn.value;
  let high = turn.value;
  for (const segment of segments) {
    if (segment[0].time > to || segment.at(-1).time < from) continue;
    const line = segment.filter(point => from <= point.time && point.time <= to);
    if (!line.length) continue;
    for (const point of line) {
      low = Math.min(low, point.glucose);
      high = Math.max(high, point.glucose);
    }
    lines.push(line);
  }
  const yStep = high - low > 110 ? 40 : 20;
  low = Math.max(0, Math.floor((low - 7) / yStep) * yStep);
  high = Math.ceil((high + 7) / yStep) * yStep;
  const x = time => plot.left + (time - from) / (to - from) * (plot.right - plot.left);
  const y = glucose => plot.bottom - (glucose - low) / (high - low) * (plot.bottom - plot.top);

  ctx.fillStyle = turn.kind === 'peak' ? '#dcefe4' : '#f3e6eb';
  ctx.fillRect(x(turn.start.time), plot.top, x(turn.end.time) - x(turn.start.time), plot.bottom - plot.top);

  ctx.textAlign = 'left';
  ctx.fillStyle = '#526863';
  ctx.fillText('mg/dL', 9, 17);
  ctx.textAlign = 'right';
  ctx.strokeStyle = '#dce6df';
  for (let value = low; value <= high; value += yStep) {
    const row = y(value);
    ctx.beginPath();
    ctx.moveTo(plot.left, row);
    ctx.lineTo(plot.right, row);
    ctx.stroke();
    ctx.fillText(String(value), plot.left - 7, row + 4);
  }
  const tickCount = Math.max(2, Math.floor((plot.right - plot.left) / 62));
  const minutes = (to - from) / MINUTE / tickCount;
  const tick = ([15, 30, 60, 120, 180, 360].find(value => value >= minutes) ?? Math.ceil(minutes / 60) * 60) * MINUTE;
  const offset = new Date(from).getTimezoneOffset() * MINUTE;
  ctx.textAlign = 'center';
  for (let time = Math.ceil((from - offset) / tick) * tick + offset; time <= to; time += tick) {
    const column = x(time);
    if (column < 24 || column > width - 24) continue;
    ctx.fillText(clock.format(time), column, height - 9);
  }

  ctx.strokeStyle = '#50746c';
  ctx.lineWidth = 2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const line of lines) {
    ctx.beginPath();
    ctx.moveTo(x(line[0].time), y(line[0].glucose));
    for (const point of line.slice(1)) ctx.lineTo(x(point.time), y(point.glucose));
    ctx.stroke();
    if (line.length < 100) {
      ctx.fillStyle = '#50746c';
      for (const point of line) {
        ctx.beginPath();
        ctx.arc(x(point.time), y(point.glucose), 2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.strokeStyle = colors[turn.kind];
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 4]);
  for (const edge of [turn.start, turn.end]) {
    ctx.beginPath();
    ctx.moveTo(x(edge.time), plot.top);
    ctx.lineTo(x(edge.time), plot.bottom);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (const marker of group.turns.filter(marker => marker !== turn).concat(turn)) {
    if (marker.time < from || marker.time > to) continue;
    const column = x(marker.time);
    const row = y(marker.value);
    const markerSize = marker === turn ? 6.5 : 4.5;
    ctx.fillStyle = colors[marker.kind];
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(column, row - markerSize);
    ctx.lineTo(column + markerSize, row);
    ctx.lineTo(column, row + markerSize);
    ctx.lineTo(column - markerSize, row);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
}
