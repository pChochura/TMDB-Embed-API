const DEFAULT_TTL_MS = 45 * 60 * 1000; // 45 minutes
const MAX_CACHE_ENTRIES = 1000;

class StreamCache {
  constructor(ttlMs = DEFAULT_TTL_MS, maxEntries = MAX_CACHE_ENTRIES) {
    this.ttlMs = ttlMs;
    this.maxEntries = maxEntries;
    this.cache = new Map();
    this.inFlight = new Map();
  }

  buildKey(type, tmdbId, season = null, episode = null, lang = null) {
    return `${type}:${tmdbId}:${season || 0}:${episode || 0}:${(lang || '').toLowerCase().trim() || 'default'}`;
  }

  get(key) {
    const entry = this.cache.get(key);
    if (!entry) return null;
    if (Date.now() - entry.cachedAt > this.ttlMs) {
      this.cache.delete(key);
      return null;
    }
    return entry;
  }

  set(key, data) {
    if (this.cache.size >= this.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest) this.cache.delete(oldest);
    }
    this.cache.set(key, {
      ...data,
      cachedAt: Date.now(),
    });
  }

  has(key) {
    return this.get(key) !== null;
  }

  getInFlight(key) {
    return this.inFlight.get(key) || null;
  }

  setInFlight(key, promise) {
    this.inFlight.set(key, promise);
    promise
      .finally(() => {
        if (this.inFlight.get(key) === promise) {
          this.inFlight.delete(key);
        }
      })
      .catch(() => {});
  }

  clear() {
    this.cache.clear();
    this.inFlight.clear();
  }

  size() {
    return this.cache.size;
  }
}

const streamCache = new StreamCache();

module.exports = {
  streamCache,
  StreamCache,
};
