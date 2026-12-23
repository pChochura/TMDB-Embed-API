const fetch = (...args) => import('node-fetch').then(m => m.default(...args));
const { getTmdbApiKey } = require('./tmdbKey');

const cache = {
  imdbByTmdb: new Map(),
  details: new Map(),
};
const TTL_MS = 6 * 60 * 60 * 1000;
function isFresh(entry) { return entry && (Date.now() - entry.ts) < TTL_MS; }

async function tmdbFetchJson(url) {
  const apiKey = getTmdbApiKey();
  if (!apiKey) throw new Error('TMDB_API_KEY missing');
  const sep = url.includes('?') ? '&' : '?';
  const full = `${url}${sep}api_key=${apiKey}`;
  const res = await fetch(full, { timeout: 15000 });
  if (!res.ok) throw new Error(`TMDB request failed ${res.status}`);
  return res.json();
}
async function getExternalIds(type, tmdbId) {
  const key = `${type}:${tmdbId}`;
  const cached = cache.imdbByTmdb.get(key);
  if (isFresh(cached)) return cached.data;
  const json = await tmdbFetchJson(`https://api.themoviedb.org/3/${type}/${tmdbId}/external_ids`);
  cache.imdbByTmdb.set(key, { data: json, ts: Date.now() });
  return json;
}
async function getDetails(type, tmdbId, language = null) {
  const langKey = language || 'default';
  const key = `${type}:${tmdbId}:details:${langKey}`;
  const cached = cache.details.get(key);
  if (isFresh(cached)) return cached.data;
  const langQuery = language ? `?language=${encodeURIComponent(language)}` : '';
  const json = await tmdbFetchJson(`https://api.themoviedb.org/3/${type}/${tmdbId}${langQuery}`);
  cache.details.set(key, { data: json, ts: Date.now() });
  return json;
}
async function resolveImdbId(type, tmdbId) {
  try { const ext = await getExternalIds(type, tmdbId); return ext.imdb_id || null; } catch { return null; }
}
async function getPolishTitle(type, tmdbId) {
  try {
    const plDetails = await getDetails(type, tmdbId, 'pl-PL');
    return plDetails.title || plDetails.name || null;
  } catch {
    return null;
  }
}
// TMDB returns alternative titles as `results` (tv) or `titles` (movie)
function extractTmdbAliases(alternativeTitles) {
  if (!alternativeTitles) return [];
  const list = alternativeTitles.results || alternativeTitles.titles || [];
  return [...new Set(list.map(entry => entry && entry.title).filter(Boolean))];
}
async function getAliases(type, tmdbId) {
  const key = `${type}:${tmdbId}:aliases`;
  const cached = cache.details.get(key);
  if (isFresh(cached)) return cached.data;
  try {
    const data = extractTmdbAliases(await tmdbFetchJson(`https://api.themoviedb.org/3/${type}/${tmdbId}/alternative_titles`));
    cache.details.set(key, { data, ts: Date.now() });
    return data;
  } catch (err) {
    console.warn(`[TMDB] Could not fetch alternative titles for ${type} ${tmdbId}: ${err.message}`);
    return [];
  }
}
module.exports = { getExternalIds, getDetails, resolveImdbId, getPolishTitle, getAliases, extractTmdbAliases };
