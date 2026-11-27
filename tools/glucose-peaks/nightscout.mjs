import { timestamp } from './analysis.mjs';

const DAY = 86_400_000;

export async function readHistory({ url, token = '', from, to }, fetchEntries = fetch) {
  let base;
  try {
    base = new URL(url);
  } catch {
    throw new Error('Enter the HTTPS URL for your Nightscout site.');
  }
  if (base.protocol !== 'https:' || base.username || base.password || base.search || base.hash) {
    throw new Error('Use your Nightscout HTTPS site URL and enter the read token separately.');
  }
  if (!Number.isSafeInteger(from) || !Number.isSafeInteger(to) || to <= from || to - from > 92 * DAY) {
    throw new Error('Choose a history window of up to 90 calendar days.');
  }
  if (typeof token !== 'string') throw new Error('Enter a Nightscout read token.');

  const endpoint = new URL(base.origin);
  endpoint.pathname = base.pathname.replace(/\/+$/, '') + '/api/v1/entries/sgv.json';
  endpoint.searchParams.set('find[date][$gte]', String(from));
  endpoint.searchParams.set('find[date][$lt]', String(to));
  endpoint.searchParams.set('count', '1000');
  if (token.trim()) endpoint.searchParams.set('token', token.trim());

  const entries = [];
  const starts = new Set();
  for (let page = 0; page < 100; page++) {
    endpoint.searchParams.set('skip', String(entries.length));
    let response;
    try {
      response = await fetchEntries(endpoint.href, {
        redirect: 'error',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(20_000),
      });
    } catch {
      throw new Error('Could not reach Nightscout. Check the HTTPS URL or import an export.');
    }
    if (!response.ok) throw new Error(`Nightscout returned HTTP ${response.status}. Check the URL and read token.`);
    const rows = await response.json().catch(() => null);
    if (!Array.isArray(rows)) throw new Error('Nightscout returned an unexpected response. Check the URL or import an export.');
    if (!rows.length) return { entries };
    const first = rows[0];
    const pageStart = first?._id ?? JSON.stringify([first?.date, first?.dateString, first?.sgv, first?.device]);
    if (starts.has(pageStart)) throw new Error('Nightscout repeated a page. Import an export for this date range.');
    starts.add(pageStart);
    for (const row of rows) {
      const time = timestamp(row?.date ?? row?.dateString);
      if (Number.isFinite(time) && (time < from || time >= to)) {
        throw new Error('Nightscout returned readings outside the requested window. Import an export for this date range.');
      }
      entries.push({ date: row?.date, dateString: row?.dateString, sgv: row?.sgv, type: row?.type });
    }
  }
  throw new Error('Nightscout reached the paging limit. Choose a shorter window or import an export.');
}
