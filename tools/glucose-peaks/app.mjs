import {
  MINUTE, DEFAULTS, addDays, clockGrid, dayKey, dayStart, demoEntries, findTurns,
  groupTurns, median, normalize, splitTrace, turnTime,
} from './analysis.mjs';
import { drawTrace, windowFor } from './trace.mjs';

const $ = id => document.getElementById(id);
const setText = (id, text) => { $(id).textContent = text; };
const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' });
const fullDate = new Intl.DateTimeFormat(undefined, { weekday: 'short', year: 'numeric', month: 'short', day: 'numeric' });
const number = new Intl.NumberFormat();
const hours = value => `${(value / 60).toFixed(1)} h`;
const minutes = value => `${Math.round(value)} min`;
const two = value => String(value).padStart(2, '0');
const typeLabel = { peak: 'Peak', trough: 'Trough' };
const pageSize = 5;

let data;
let segments = [];
let settings = { ...DEFAULTS };
let turns = [];
let groups = [];
let turnIndex = new Map();
let groupFor = new Map();
let selection;
let page = 0;
let requestId = 0;
let timing = 'reversal';

function message(text = '', error = false) {
  setText('status', text);
  $('status').classList.toggle('error', error);
}

function dateRange() {
  const from = dayStart($('from').value);
  const last = dayStart($('through').value);
  if (!(Number.isFinite(from) && Number.isFinite(last) && last >= from)) {
    throw new Error('Choose a valid start and end date.');
  }
  const end = addDays(last, 1);
  if (end > addDays(from, 90)) throw new Error('Choose 90 calendar days or fewer.');
  const to = Math.min(end, Date.now());
  if (from >= to) throw new Error('Choose dates through today.');
  return { from, to };
}

function formatTime(value, relativeTo) {
  const differentDay = dayKey(value) !== dayKey(relativeTo);
  return (differentDay ? `${shortDate.format(value)} ` : '') + clock.format(value);
}

function eventTime(value, relativeTo, atEdge) {
  return formatTime(value, relativeTo) + (atEdge ? '*' : '');
}

function colorsFor(cell) {
  if (!cell.turns.length) return cell.minutes >= 59.5 ? 'observed' : cell.minutes > 0 ? 'partial' : 'gap';
  const peak = cell.turns.some(turn => turn.kind === 'peak');
  const trough = cell.turns.some(turn => turn.kind === 'trough');
  return peak && trough ? 'mixed' : peak ? 'peak' : 'trough';
}

function renderMap(grid) {
  const headers = Array.from({ length: 24 }, (_, hour) =>
    `<span class="map-hour">${hour % 3 === 0 ? two(hour) : ''}</span>`).join('');
  const rows = [];
  for (const [day, cells] of grid) {
    const date = dayStart(day);
    rows.push(`<span class="map-day" title="${fullDate.format(date)}">${shortDate.format(date)}</span>`);
    for (const [hour, cell] of cells.entries()) {
      const { minutes: observed, turns: matches } = cell;
      const peaks = matches.filter(turn => turn.kind === 'peak').length;
      const label = `${fullDate.format(date)} · ${two(hour)}:00 · ${peaks} peaks, ${matches.length - peaks} troughs · ${minutes(observed)} observed`;
      const className = `tile ${colorsFor(cell)}`;
      if (matches.length) {
        rows.push(`<button type="button" class="${className}" title="${label}" aria-label="${label}" aria-pressed="false"
          data-turn="${turnIndex.get(matches[0])}" id="tile-${day}-${hour}">${matches.length}</button>`);
      } else {
        rows.push(`<span class="${className}" title="${label}"></span>`);
      }
    }
  }
  $('heatmap').innerHTML = `<span class="map-hour"></span>${headers}${rows.join('')}`;
}

function renderPattern(grid) {
  const blocks = Array.from({ length: 6 }, () => ({ minutes: 0, peak: 0, trough: 0 }));
  for (const cells of grid.values()) {
    for (const [hour, cell] of cells.entries()) {
      const block = blocks[Math.floor(hour / 4)];
      block.minutes += cell.minutes;
      for (const turn of cell.turns) block[turn.kind]++;
    }
  }
  const rates = blocks.map(block => block.minutes ? (block.peak + block.trough) * 600 / block.minutes : 0);
  const scale = Math.max(...rates) || 1;
  $('pattern').innerHTML = blocks.map((block, index) => {
    const total = block.peak + block.trough;
    return `<div class="pattern-line${block.minutes ? '' : ' no-data'}">
      <strong>${two(index * 4)}–${two(index * 4 + 4)} h</strong>
      <div class="bar-track" aria-hidden="true"><span class="peak"></span><span class="trough"></span></div>
      <b>${block.minutes ? rates[index].toFixed(1) : '—'}</b>
      <span class="bar-numbers">${total} ${total === 1 ? 'turn' : 'turns'} · ${hours(block.minutes)} observed</span>
    </div>`;
  }).join('');
  for (const [index, track] of [...$('pattern').querySelectorAll('.bar-track')].entries()) {
    const block = blocks[index];
    for (const kind of ['peak', 'trough']) {
      track.querySelector(`.${kind}`).style.width = `${block.minutes ? block[kind] * 60_000 / block.minutes / scale : 0}%`;
    }
  }
}

function renderMetrics(grid, from, to) {
  const observed = Array.from(grid.values()).flat().reduce((sum, cell) => sum + cell.minutes, 0);
  const peaks = turns.filter(turn => turn.kind === 'peak').length;
  const complete = turns.filter(turn => !turn.startAtEdge && !turn.endAtEdge);
  setText('count', number.format(turns.length));
  setText('count-detail', `${peaks} peaks · ${turns.length - peaks} troughs`);
  setText('frequency', observed ? (turns.length * 1440 / observed).toFixed(1) : '—');
  setText('duration', complete.length ? minutes(median(complete.map(turn => (turn.end.time - turn.start.time) / MINUTE))) : '—');
  setText('duration-detail', `Median of ${complete.length} fully bounded ${complete.length === 1 ? 'turn' : 'turns'}`);
  setText('coverage', to > from ? `${Math.round(observed * MINUTE * 100 / (to - from))}%` : '—');
  setText('coverage-detail', `${hours(observed)} of ${hours((to - from) / MINUTE)} in this window`);
}

function renderClusters() {
  const pages = Math.ceil(groups.length / pageSize);
  const active = groupFor.get(selection);
  setText('cluster-count', number.format(groups.length));
  setText('group-description', `Turns up to ${settings.pause} min apart within one trace`);
  setText('pages', pages ? `${page + 1} / ${pages}` : '0 / 0');
  $('prev-page').disabled = page === 0;
  $('next-page').disabled = page + 1 >= pages;
  $('clusters').innerHTML = groups.slice(page * pageSize, (page + 1) * pageSize).map(group => {
    const peaks = group.turns.filter(turn => turn.kind === 'peak').length;
    const start = group.turns.some(turn => turn.start.time === group.start && turn.startAtEdge);
    const end = group.turns.some(turn => turn.end.time === group.end && turn.endAtEdge);
    return `<button type="button" class="cluster" data-turn="${turnIndex.get(group.turns[0])}" aria-pressed="${active === group}">
        <strong>${shortDate.format(group.start)} · ${eventTime(group.start, group.start, start)}–${eventTime(group.end, group.start, end)}</strong>
        <small>${minutes((group.end - group.start) / MINUTE)}</small>
        <small>${peaks} ${peaks === 1 ? 'peak' : 'peaks'} · ${group.turns.length - peaks} ${group.turns.length - peaks === 1 ? 'trough' : 'troughs'}</small>
      </button>`;
  }).join('') || '<p class="fine">No sharp turns in the selected window.</p>';
}

function slope(value) {
  return (value > 0 ? '+' : '−') + Math.abs(value).toFixed(1);
}

function renderLedger(group) {
  setText('ledger-subtitle', group
    ? `${fullDate.format(group.start)} · * Edge of available CGM`
    : 'Select a turn to inspect its cluster.');
  $('ledger').innerHTML = group?.turns.map(turn =>
    `<tr class="${selection === turn ? 'selected' : ''}">
      <th scope="row"><button class="turn-button ${turn.kind}" type="button" data-turn="${turnIndex.get(turn)}"
        aria-pressed="${selection === turn}">${typeLabel[turn.kind]}</button></th>
      <td>${eventTime(turn.start.time, group.start, turn.startAtEdge)}</td>
      <td>${formatTime(turn.time, group.start)}</td>
      <td>${eventTime(turn.end.time, group.start, turn.endAtEdge)}</td>
      <td>${minutes((turn.end.time - turn.start.time) / MINUTE)}</td>
      <td>${turn.value} mg/dL</td>
      <td>${slope(turn.incoming)} / ${slope(turn.outgoing)} mg/dL/min</td>
    </tr>`).join('') || '<tr><td colspan="7">No turns to show.</td></tr>';
}

function renderTrace(group) {
  const canvas = $('trace');
  const index = turnIndex.get(selection);
  $('prev-turn').disabled = index == null || index === 0;
  $('next-turn').disabled = index == null || index >= turns.length - 1;
  if (!selection) {
    setText('trace-subtitle', 'Adjust the window or detection settings to explore other turns.');
    $('trace-facts').replaceChildren();
    canvas.setAttribute('aria-label', 'No CGM turn selected');
    setText('trace-note', '');
  } else {
    const { kind, time, value, start, end, startAtEdge, endAtEdge } = selection;
    const facts = [
      ['Estimated start', eventTime(start.time, time, startAtEdge)],
      [`${typeLabel[kind]} · ${value} mg/dL`, clock.format(time)],
      ['Estimated end', eventTime(end.time, time, endAtEdge)],
    ];
    setText('trace-subtitle', `${fullDate.format(time)} · Turn ${index + 1} of ${turns.length}`);
    $('trace-facts').innerHTML = facts.map(([label, value]) => `<div><dt>${label}</dt><dd>${value}</dd></div>`).join('');
    canvas.setAttribute('aria-label', `CGM trace with a ${typeLabel[kind].toLowerCase()} of ${value} mg/dL at ${clock.format(time)}`);
    const notes = ['Shading marks the estimated span of the selected turn.'];
    if (windowFor(group, selection).closeUp) notes.push('The cluster is longer than six hours, so the trace shows the selected turn in close-up.');
    if (startAtEdge || endAtEdge) notes.push('* This boundary reaches the edge of available CGM.');
    setText('trace-note', notes.join(' '));
  }
  drawTrace(canvas, segments, group, selection);
}

function selectTurn(turn, button, follow = true) {
  if (follow && !turn) return;
  const group = groupFor.get(turn);
  selection = turn;
  if (group) page = Math.floor(groups.indexOf(group) / pageSize);
  const previousTile = $('heatmap').querySelector('[aria-pressed="true"]');
  previousTile?.setAttribute('aria-pressed', 'false');
  if (turn) {
    const time = turnTime(turn, timing);
    const hour = new Date(time).getHours();
    const tile = $(`tile-${dayKey(time)}-${hour}`);
    tile?.setAttribute('aria-pressed', 'true');
    setText('map-detail', tile?.getAttribute('aria-label') ?? 'Select a clock hour with turns to inspect its first turn.');
  } else {
    setText('map-detail', 'No turns to select in this window.');
  }
  const focusId = button?.dataset.turn;
  const focusParent = button?.closest('#clusters, #ledger');
  renderClusters();
  renderLedger(group);
  renderTrace(group);
  if (focusParent && focusId !== undefined) focusParent.querySelector(`button[data-turn="${focusId}"]`)?.focus();
}

function render() {
  const { from, to } = dateRange();
  const previouslySelected = selection?.time;
  settings.kind = $('kind').value;
  timing = $('timing').value;
  turns = findTurns(segments, settings).filter(turn => {
    const time = turnTime(turn, timing);
    return from <= time && time < to;
  });
  groups = groupTurns(turns, settings.pause);
  turnIndex = new Map(turns.map((turn, index) => [turn, index]));
  groupFor = new Map(groups.flatMap(group => group.turns.map(turn => [turn, group])));
  const grid = clockGrid(segments, turns, from, to, timing);
  const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone.replaceAll('_', ' ');
  setText('timezone', timing === 'reversal' ? timezone : `${timezone} · boundaries within available CGM`);
  renderMetrics(grid, from, to);
  renderMap(grid);
  renderPattern(grid);
  page = 0;
  selectTurn(turns.find(turn => turn.time === previouslySelected) ?? groups[0]?.turns[0], undefined, false);
  setText('quality', `Loaded ${number.format(data.points.length)} readings. Skipped ${number.format(data.ignored)} unusable rows, merged ${number.format(data.duplicates)} exact duplicates, and excluded ${number.format(data.conflicts)} conflicting timestamps.`);
}

function load(payload, source, useDataDates = true) {
  const normalized = normalize(payload);
  if (!normalized.points.length) throw new Error('No usable CGM readings were found.');
  if (useDataDates) {
    const latest = dayStart(dayKey(Math.min(Date.now(), normalized.points.at(-1).time)));
    const earliest = dayStart(dayKey(normalized.points[0].time));
    if (earliest > latest) throw new Error('No CGM readings are dated today or earlier.');
    $('from').value = dayKey(Math.max(earliest, addDays(latest, -29)));
    $('through').value = dayKey(latest);
  }
  data = normalized;
  segments = splitTrace(data.points);
  selection = undefined;
  setText('source', source);
  render();
  message();
}

function showDemo() {
  requestId++;
  $('connect-button').disabled = false;
  $('token').value = '';
  load(demoEntries(), 'Synthetic demo');
}

function guarded(fn) {
  try {
    fn();
  } catch (error) {
    message(error.message, true);
  }
}

$('filters').addEventListener('submit', event => {
  event.preventDefault();
  guarded(() => { render(); message(); });
});
$('timing').addEventListener('change', () => guarded(() => { render(); message(); }));
$('detection').addEventListener('submit', event => {
  event.preventDefault();
  guarded(() => {
    dateRange();
    settings = { ...settings, rate: $('rate').valueAsNumber, change: $('change').valueAsNumber, pause: $('pause').valueAsNumber };
    render();
    message();
  });
});
$('connect').addEventListener('submit', async event => {
  event.preventDefault();
  const id = ++requestId;
  $('connect-button').disabled = true;
  try {
    const { from, to } = dateRange();
    const dates = { from: $('from').value, through: $('through').value };
    message('Loading CGM history from Nightscout…');
    const response = await fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        from: from - 2 * 60 * MINUTE,
        to: Math.min(Date.now(), to + 2 * 60 * MINUTE),
        url: $('nightscout').value,
        token: $('token').value,
      }),
    });
    const payload = await response.json();
    if (id !== requestId) return;
    if (!response.ok) throw new Error(payload.error ?? 'Could not load Nightscout history.');
    if ($('from').value !== dates.from || $('through').value !== dates.through) {
      message('The date fields changed while Nightscout was loading. Load the new dates to continue.');
      return;
    }
    load(payload, 'Nightscout CGM', false);
    $('token').value = '';
  } catch (error) {
    if (id === requestId) message(error.message, true);
  } finally {
    if (id === requestId) $('connect-button').disabled = false;
  }
});
$('import').addEventListener('change', async event => {
  const file = event.currentTarget.files[0];
  if (!file) return;
  event.currentTarget.value = '';
  const id = ++requestId;
  $('connect-button').disabled = false;
  try {
    const payload = JSON.parse(await file.text());
    if (id === requestId) load(payload, 'Imported CGM');
  } catch (error) {
    if (id === requestId) message(error instanceof SyntaxError ? 'The selected file could not be read as JSON.' : error.message, true);
  }
});
$('demo').addEventListener('click', showDemo);
for (const id of ['heatmap', 'clusters', 'ledger']) {
  $(id).addEventListener('click', event => {
    const button = event.target.closest('button[data-turn]');
    if (button) selectTurn(turns[Number(button.dataset.turn)], button);
  });
}
$('prev-turn').addEventListener('click', () => selectTurn(turns[turnIndex.get(selection) - 1]));
$('next-turn').addEventListener('click', () => selectTurn(turns[turnIndex.get(selection) + 1]));
$('prev-page').addEventListener('click', () => { page--; renderClusters(); });
$('next-page').addEventListener('click', () => { page++; renderClusters(); });
new ResizeObserver(() => drawTrace($('trace'), segments, groupFor.get(selection), selection)).observe($('trace'));

showDemo();
