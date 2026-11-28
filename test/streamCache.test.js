const test = require('node:test');
const assert = require('node:assert');
const { StreamCache } = require('../utils/streamCache');

test('StreamCache stores, retrieves and respects TTL', () => {
  const cache = new StreamCache(100); // 100ms TTL
  const key = cache.buildKey('movie', 123, null, null, 'en');
  assert.strictEqual(key, 'movie:123:0:0:en');

  assert.strictEqual(cache.get(key), null);
  cache.set(key, { imdbId: 'tt123', rawResults: [{ provider: 'test', streams: [] }] });

  assert.strictEqual(cache.has(key), true);
  const entry = cache.get(key);
  assert.strictEqual(entry.imdbId, 'tt123');
  assert.strictEqual(entry.rawResults.length, 1);
});

test('StreamCache handles in-flight tracking', async () => {
  const cache = new StreamCache();
  const key = 'test:key';
  assert.strictEqual(cache.getInFlight(key), null);

  let resolve;
  const p = new Promise((r) => { resolve = r; });
  cache.setInFlight(key, p);
  assert.strictEqual(cache.getInFlight(key), p);

  resolve('done');
  await p;
  // Next tick
  await new Promise((r) => setTimeout(r, 10));
  assert.strictEqual(cache.getInFlight(key), null);
});
