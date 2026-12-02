const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseGradleAppVersion,
  fetchLatestAppVersion,
  resetAppVersionCache,
} = require('../utils/appVersion');

test('parseGradleAppVersion extracts versionCode and versionName', () => {
  const gradle = `
    defaultConfig {
        applicationId = "com.pointlessapps.filman"
        versionCode = 130
        versionName = "2.61"
    }
  `;
  assert.deepEqual(parseGradleAppVersion(gradle), {
    versionCode: 130,
    versionName: '2.61',
  });
});

test('fetchLatestAppVersion caches within TTL and returns stale cache on error', async () => {
  resetAppVersionCache();
  let calls = 0;
  let clock = 1000;

  const okFetch = async () => {
    calls++;
    return {
      ok: true,
      text: async () => 'versionCode = 130\nversionName = "2.61"',
    };
  };

  const first = await fetchLatestAppVersion({
    fetchImpl: okFetch,
    ttlMs: 60_000,
    now: () => clock,
  });
  assert.deepEqual(first, { versionCode: 130, versionName: '2.61' });
  assert.equal(calls, 1);

  clock += 10_000;
  const second = await fetchLatestAppVersion({
    fetchImpl: okFetch,
    ttlMs: 60_000,
    now: () => clock,
  });
  assert.deepEqual(second, { versionCode: 130, versionName: '2.61' });
  assert.equal(calls, 1);

  clock += 60_000;
  const failingFetch = async () => {
    calls++;
    throw new Error('network error');
  };
  const stale = await fetchLatestAppVersion({
    fetchImpl: failingFetch,
    ttlMs: 60_000,
    now: () => clock,
  });
  assert.deepEqual(stale, { versionCode: 130, versionName: '2.61' });
  assert.equal(calls, 2);
});
