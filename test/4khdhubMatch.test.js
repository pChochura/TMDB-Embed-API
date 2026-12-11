const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveBestMatch, extractTmdbAliases } = require('../providers/4khdhub');

// TMDB 305245: "Wśród nocnej ciszy" (2026 series)
const details = {
  title: 'Wśród nocnej ciszy',
  original_title: 'In the Quiet of the Night',
  aliases: ['In the Quiet of Night'],
  year: '2026'
};

const searchReturning = (results) => async () => results;

test('4khdhub title matching', async (t) => {
  await t.test('rejects a single unrelated result', async () => {
    const match = await resolveBestMatch(details, 'series', searchReturning([
      { title: 'Two Worlds', url: 'https://x/two-worlds', year: 2026 }
    ]));
    assert.equal(match, null);
  });

  await t.test('rejects an unrelated result without a year', async () => {
    const match = await resolveBestMatch(details, 'series', searchReturning([
      { title: 'Two Worlds', url: 'https://x/two-worlds', year: null }
    ]));
    assert.equal(match, null);
  });

  await t.test('rejects a matching title with a conflicting year', async () => {
    const match = await resolveBestMatch(details, 'series', searchReturning([
      { title: 'In the Quiet of the Night', url: 'https://x/old', year: 2015 }
    ]));
    assert.equal(match, null);
  });

  await t.test('accepts a result matching the original title', async () => {
    const good = { title: 'In the Quiet of the Night', url: 'https://x/good', year: 2026 };
    const match = await resolveBestMatch(details, 'series', searchReturning([
      { title: 'Two Worlds', url: 'https://x/two-worlds', year: 2026 },
      good
    ]));
    assert.equal(match.url, good.url);
  });

  await t.test('searches every title variant', async () => {
    const queries = [];
    await resolveBestMatch(details, 'series', async (q) => { queries.push(q); return []; });
    assert.deepEqual(queries, ['Wśród nocnej ciszy', 'In the Quiet of the Night', 'In the Quiet of Night']);
  });

  await t.test('extracts TMDB aliases for tv and movie shapes', () => {
    assert.deepEqual(extractTmdbAliases({ results: [{ title: 'A' }, { title: 'A' }, { title: 'B' }] }), ['A', 'B']);
    assert.deepEqual(extractTmdbAliases({ titles: [{ title: 'C' }] }), ['C']);
    assert.deepEqual(extractTmdbAliases(undefined), []);
  });
});
