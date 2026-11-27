import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readHistory } from './nightscout.mjs';

const options = { url: 'https://example.com/nightscout/', token: 'read-token', from: 1_790_000_000_000, to: 1_791_000_000_000 };
const rows = [{ _id: 'two', date: options.from + 5, sgv: 100 }, { _id: 'one', date: options.from, sgv: 105 }];

test('requests a bounded, read-only SGV history even when Nightscout caps page size', async () => {
  const calls = [];
  const data = await readHistory(options, async (address, options) => {
    const url = new URL(address);
    const skip = Number(url.searchParams.get('skip'));
    calls.push(skip);
    assert.equal(url.pathname, '/nightscout/api/v1/entries/sgv.json');
    assert.equal(url.searchParams.get('find[date][$gte]'), '1790000000000');
    assert.equal(url.searchParams.get('find[date][$lt]'), '1791000000000');
    assert.equal(url.searchParams.get('token'), 'read-token');
    assert.equal(options.redirect, 'error');
    return Response.json(rows.slice(skip, skip + 1));
  });
  assert.deepEqual(calls, [0, 1, 2]);
  assert.deepEqual(data.entries.map(({ date, sgv }) => [date, sgv]), rows.map(({ date, sgv }) => [date, sgv]));
});

test('fails cleanly for repeated pages and ignored date filters', async () => {
  await assert.rejects(readHistory(options, async () => Response.json(rows)), /repeated a page/);
  await assert.rejects(readHistory(options, async () => Response.json([{ date: options.to, sgv: 100 }])), /outside the requested window/);
});
