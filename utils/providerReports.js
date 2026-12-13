// Client reports of broken provider streams, with automatic provider disabling.
//
// A report names a provider, the exact stream URL that failed, and when it failed.
// The URL must be one this server served for that provider within the window, so
// reports cannot be made up for URLs we never handed out.
//
// Failure rate = distinct broken URLs reported / distinct URLs served (both within
// the window). A provider is disabled once the rate reaches the threshold AND
// enough distinct reporters have contributed, so one client cannot disable it.

const DEFAULTS = {
  reportWindowHours: 24,
  reportFailureThreshold: 0.5,
  reportMinReporters: 1,
  reportMinReports: 3
};
const MAX_SERVED_PER_PROVIDER = 5000;
const MAX_REPORTS_PER_PROVIDER = 5000;
const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000;

function parseTimestamp(value) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value < 1e11 ? value * 1000 : value; // seconds vs milliseconds
  }
  if (typeof value === 'string') {
    if (/^\d+$/.test(value.trim())) return parseTimestamp(Number(value));
    const t = Date.parse(value);
    return Number.isNaN(t) ? null : t;
  }
  return null;
}

function createProviderReports({ getConfig = () => ({}), disableProvider, now = Date.now } = {}) {
  const served = new Map();  // provider -> Map<url, servedAt>
  const reports = new Map(); // provider -> Map<`${reporter}\n${url}`, { url, reporter, at }>

  function settings() {
    const c = getConfig() || {};
    const num = (v, d, min) => (Number.isFinite(Number(v)) && Number(v) >= min ? Number(v) : d);
    return {
      windowMs: num(c.reportWindowHours, DEFAULTS.reportWindowHours, 0.01) * 3600 * 1000,
      threshold: Math.min(1, num(c.reportFailureThreshold, DEFAULTS.reportFailureThreshold, 0.01)),
      minReporters: Math.max(1, Math.floor(num(c.reportMinReporters, DEFAULTS.reportMinReporters, 1))),
      minReports: Math.max(1, Math.floor(num(c.reportMinReports, DEFAULTS.reportMinReports, 1)))
    };
  }

  function prune(provider, windowMs) {
    const cutoff = now() - windowMs;
    const s = served.get(provider);
    if (s) for (const [url, at] of s) if (at < cutoff) s.delete(url);
    const r = reports.get(provider);
    if (r) for (const [key, rep] of r) if (rep.at < cutoff) r.delete(key);
  }

  function recordServed(provider, urls) {
    if (!provider || !Array.isArray(urls)) return;
    const name = String(provider).toLowerCase();
    let map = served.get(name);
    if (!map) served.set(name, (map = new Map()));
    const t = now();
    for (const url of urls) {
      if (typeof url !== 'string' || !url) continue;
      map.delete(url); // refresh insertion order so eviction drops the oldest
      map.set(url, t);
    }
    while (map.size > MAX_SERVED_PER_PROVIDER) map.delete(map.keys().next().value);
  }

  function stats(provider) {
    const name = String(provider).toLowerCase();
    const cfg = settings();
    prune(name, cfg.windowMs);
    const s = served.get(name) || new Map();
    const r = reports.get(name) || new Map();
    const brokenUrls = new Set();
    const reporters = new Set();
    for (const rep of r.values()) { brokenUrls.add(rep.url); reporters.add(rep.reporter); }
    const servedCount = s.size;
    return {
      provider: name,
      served: servedCount,
      brokenUrls: brokenUrls.size,
      reports: r.size,
      reporters: reporters.size,
      failureRate: servedCount ? brokenUrls.size / servedCount : 0,
      thresholds: { failureRate: cfg.threshold, minReports: cfg.minReports, minReporters: cfg.minReporters }
    };
  }

  // Returns { ok:true, ... } or { ok:false, status, error }.
  function report({ provider, url, timestamp, reporter, isKnownProvider = () => true, isEnabled = () => true }) {
    if (typeof provider !== 'string' || !provider.trim()) return { ok: false, status: 400, error: 'MISSING_PROVIDER' };
    if (typeof url !== 'string' || !url.trim()) return { ok: false, status: 400, error: 'MISSING_URL' };
    const name = provider.trim().toLowerCase();
    const cleanUrl = url.trim();
    if (!isKnownProvider(name)) return { ok: false, status: 404, error: 'PROVIDER_NOT_FOUND' };
    const at = parseTimestamp(timestamp);
    if (at === null) return { ok: false, status: 400, error: 'INVALID_TIMESTAMP' };
    const cfg = settings();
    const t = now();
    if (at > t + MAX_CLOCK_SKEW_MS) return { ok: false, status: 400, error: 'TIMESTAMP_IN_FUTURE' };
    if (at < t - cfg.windowMs) return { ok: false, status: 400, error: 'TIMESTAMP_TOO_OLD' };

    prune(name, cfg.windowMs);
    if (!served.get(name)?.has(cleanUrl)) return { ok: false, status: 400, error: 'URL_NOT_SERVED' };
    if (!isEnabled(name)) return { ok: true, accepted: false, reason: 'PROVIDER_ALREADY_DISABLED' };

    let map = reports.get(name);
    if (!map) reports.set(name, (map = new Map()));
    const key = `${reporter || 'unknown'}\n${cleanUrl}`;
    const duplicate = map.has(key);
    if (!duplicate) {
      map.set(key, { url: cleanUrl, reporter: reporter || 'unknown', at });
      while (map.size > MAX_REPORTS_PER_PROVIDER) map.delete(map.keys().next().value);
    }

    const s = stats(name);
    let disabled = false;
    if (s.reports >= cfg.minReports && s.reporters >= cfg.minReporters && s.failureRate >= cfg.threshold) {
      disabled = disableProvider ? disableProvider(name, s) !== false : false;
      if (disabled) { reports.delete(name); served.delete(name); }
    }
    return { ok: true, accepted: !duplicate, duplicate, disabled, stats: s };
  }

  function reset() { served.clear(); reports.clear(); }

  return { recordServed, report, stats, reset, parseTimestamp };
}

module.exports = { createProviderReports, parseTimestamp, DEFAULTS };
