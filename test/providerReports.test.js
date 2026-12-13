const test = require('node:test');
const assert = require('node:assert');
const { createProviderReports } = require('../utils/providerReports');

function setup(cfg = {}) {
  const clock = { t: 1_700_000_000_000 };
  const disabled = [];
  const pr = createProviderReports({
    getConfig: () => ({ reportMinReporters: 3, reportMinReports: 3, reportFailureThreshold: 0.5, ...cfg }),
    disableProvider: (name) => { disabled.push(name); return true; },
    now: () => clock.t
  });
  return { pr, clock, disabled };
}

const urls = (n) => Array.from({ length: n }, (_, i) => `https://cdn.example/${i}.m3u8`);

test('rejects bad input', () => {
  const { pr, clock } = setup();
  pr.recordServed('foo', urls(2));
  assert.equal(pr.report({ url: urls(1)[0], timestamp: clock.t }).error, 'MISSING_PROVIDER');
  assert.equal(pr.report({ provider: 'foo', timestamp: clock.t }).error, 'MISSING_URL');
  assert.equal(pr.report({ provider: 'foo', url: urls(1)[0], timestamp: 'nope' }).error, 'INVALID_TIMESTAMP');
  assert.equal(pr.report({ provider: 'foo', url: urls(1)[0], timestamp: clock.t + 3_600_000 }).error, 'TIMESTAMP_IN_FUTURE');
  assert.equal(pr.report({ provider: 'foo', url: urls(1)[0], timestamp: clock.t - 48 * 3_600_000 }).error, 'TIMESTAMP_TOO_OLD');
  assert.equal(pr.report({ provider: 'foo', url: 'https://other', timestamp: clock.t }).error, 'URL_NOT_SERVED');
  assert.equal(pr.report({ provider: 'x', url: 'u', timestamp: clock.t, isKnownProvider: () => false }).status, 404);
});

test('accepts ISO and second-based timestamps', () => {
  const { pr, clock } = setup();
  pr.recordServed('foo', urls(2));
  const r1 = pr.report({ provider: 'foo', url: urls(2)[0], timestamp: new Date(clock.t).toISOString(), reporter: 'a' });
  const r2 = pr.report({ provider: 'foo', url: urls(2)[1], timestamp: Math.floor(clock.t / 1000), reporter: 'a' });
  assert.ok(r1.ok && r2.ok);
});

test('duplicate reports from one reporter count once', () => {
  const { pr, clock } = setup();
  pr.recordServed('foo', urls(2));
  pr.report({ provider: 'foo', url: urls(2)[0], timestamp: clock.t, reporter: 'a' });
  const r = pr.report({ provider: 'foo', url: urls(2)[0], timestamp: clock.t, reporter: 'a' });
  assert.equal(r.duplicate, true);
  assert.equal(r.stats.reports, 1);
});

test('one reporter cannot disable a provider', () => {
  const { pr, clock, disabled } = setup();
  pr.recordServed('foo', urls(4));
  for (const u of urls(4)) pr.report({ provider: 'foo', url: u, timestamp: clock.t, reporter: 'a' });
  assert.deepEqual(disabled, []);
});

test('disables once rate and reporter count reach thresholds', () => {
  const { pr, clock, disabled } = setup();
  pr.recordServed('foo', urls(4));
  assert.equal(pr.report({ provider: 'foo', url: urls(4)[0], timestamp: clock.t, reporter: 'a' }).disabled, false);
  assert.equal(pr.report({ provider: 'foo', url: urls(4)[1], timestamp: clock.t, reporter: 'b' }).disabled, false);
  const r = pr.report({ provider: 'foo', url: urls(4)[2], timestamp: clock.t, reporter: 'c' });
  assert.equal(r.disabled, true);
  assert.deepEqual(disabled, ['foo']);
  assert.equal(pr.stats('foo').reports, 0);
});

test('low failure rate does not disable', () => {
  const { pr, clock, disabled } = setup();
  pr.recordServed('foo', urls(20));
  ['a', 'b', 'c'].forEach((who, i) => pr.report({ provider: 'foo', url: urls(20)[i], timestamp: clock.t, reporter: who }));
  assert.deepEqual(disabled, []);
  assert.ok(pr.stats('foo').failureRate < 0.5);
});

test('old reports and served URLs expire', () => {
  const { pr, clock } = setup({ reportWindowHours: 1 });
  pr.recordServed('foo', urls(2));
  pr.report({ provider: 'foo', url: urls(2)[0], timestamp: clock.t, reporter: 'a' });
  clock.t += 2 * 3_600_000;
  const s = pr.stats('foo');
  assert.equal(s.served, 0);
  assert.equal(s.reports, 0);
});
