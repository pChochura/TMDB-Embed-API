const axios = require('axios');
const cheerio = require('cheerio');
const { scoreCandidate } = require('../../utils/titleMatch');
const { resolveEkinoEmbed, isSolverAvailable } = require('../../utils/ekinoTurnstile');
const { resolveHosterStreamUrl, playbackHeadersForEmbed } = require('../../utils/resolvers');

const BASE_URL = 'https://ekino.ws';
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const MIN_SCORE = 0.5;

// Re-implemented locally: polish.js requires this module, so importing back would be circular.
function detectAudioTag(text = '', isKidsOrAnimation = false) {
  const str = String(text).toLowerCase();
  if (/\b(dubbing|dub|pl-dubbing|pl dubbing|dubbing pl|polski dubbing|dubb)\b/i.test(str)) return '[PL Dubbing]';
  if (/\b(napisy|sub|subbed|pl-napisy|pl napisy|napisy pl|pl sub|napisy-pl)\b/i.test(str)) return '[PL Napisy]';
  if (/\b(lektor|lekt|pl-lektor|pl lektor|lektor pl|pl-lekt|pl lekt)\b/i.test(str)) return '[PL Lektor]';
  return isKidsOrAnimation ? '[PL Dubbing]' : '[PL Lektor]';
}

function detectQuality(text = '') {
  const str = String(text);
  if (/\b(2160p|4k|uhd)\b/i.test(str)) return '4K';
  if (/\b(1080p|fhd)\b/i.test(str)) return '1080p';
  if (/\b(720p|hd)\b/i.test(str)) return '720p';
  if (/\b(480p|sd)\b/i.test(str)) return '480p';
  if (/\b(360p)\b/i.test(str)) return '360p';
  return 'Auto';
}

function cleanTitle(title = '') {
  return String(title).replace(/\s+/g, ' ').trim();
}

function requestHeaders(extra = {}) {
  return { 'User-Agent': DEFAULT_UA, 'Referer': `${BASE_URL}/`, ...extra };
}

/** Map an Ekino quality hint (title attribute / category text) to a quality string. */
function mapQuality(text = '') {
  const str = String(text).toLowerCase();
  if (/(bardzo wysoka|wysoka) jako/.test(str)) return '1080p';
  if (/(średnia|srednia) jako/.test(str)) return '720p';
  if (/\bhd\b/.test(str)) return '1080p';
  return 'Auto';
}

function detectEkinoAudio(text = '') {
  const str = String(text).toLowerCase();
  if (str.includes('dubbing')) return 'Dubbing';
  if (str.includes('lektor')) return 'Lektor';
  if (str.includes('napisy')) return 'Napisy';
  return '';
}

/**
 * Parse search result HTML into candidates.
 */
function parseSearchResults(html) {
  const $ = cheerio.load(html);
  const results = [];
  const seen = new Set();

  $('.movies-list-item').each((_, el) => {
    const item = $(el);
    const link = item.find('a[href*="/movie/show/"], a[href*="/serie/show/"]').first();
    const href = link.attr('href');
    if (!href || seen.has(href)) return;
    seen.add(href);

    const titleLink = item.find('.title a').first();
    const polish = cleanTitle((titleLink.text() || link.attr('title') || '').split(/\u00a0/)[0]);
    const original = cleanTitle(item.find('a.blue').first().text());
    const info = cleanTitle(item.find('.info-categories p.cates').first().text());
    const yearMatch = info.match(/\b(19|20)\d{2}\b/);
    const isSeries = href.includes('/serie/');

    let audio = '';
    item.find('[title]').each((__, t) => {
      if (!audio) audio = detectEkinoAudio($(t).attr('title'));
    });

    results.push({
      href: href.startsWith('http') ? href : `${BASE_URL}${href}`,
      title: polish,
      originalTitle: original && original !== polish ? original : undefined,
      year: yearMatch ? parseInt(yearMatch[0], 10) : undefined,
      type: isSeries ? 'series' : 'movie',
      info,
      audio
    });
  });

  return results;
}

/**
 * Extract player entries from a movie/episode page.
 */
function parsePlayers(html) {
  const $ = cheerio.load(html);
  const players = [];
  const seen = new Set();
  const re = /ShowPlayer\('([^']+)','([^']+)'\)/g;

  const pageQuality = mapQuality(
    $('[title*="jako"]').map((_, e) => $(e).attr('title')).get().join(' ')
  );

  // Row-level attribute lookup: audio/quality icons sit in the same row as the player trigger.
  const rowInfo = new Map();
  $('[onclick*="ShowPlayer"], [href*="ShowPlayer"]').each((_, el) => {
    const attr = ($(el).attr('onclick') || '') + ' ' + ($(el).attr('href') || '');
    const m = /ShowPlayer\('([^']+)','([^']+)'\)/.exec(attr);
    if (!m) return;
    const row = $(el).closest('tr, li');
    const scope = row.length ? row : $(el).parent();
    const titles = scope.find('[title]').addBack('[title]').map((__, t) => $(t).attr('title')).get().join(' | ');
    rowInfo.set(`${m[1]}:${m[2]}`, titles);
  });

  let match;
  while ((match = re.exec(html)) !== null) {
    const [, host, id] = match;
    const key = `${host}:${id}`;
    if (seen.has(key)) continue;
    seen.add(key);

    let info = rowInfo.get(key) || '';
    if (!detectEkinoAudio(info)) {
      // Fall back to the markup around any reference to the player id
      let idx = html.indexOf(id);
      while (idx !== -1 && !detectEkinoAudio(info)) {
        const windowText = html.slice(Math.max(0, idx - 400), idx + 400);
        const titles = [...windowText.matchAll(/title="([^"]+)"/g)].map((t) => t[1]).join(' | ');
        if (detectEkinoAudio(titles)) info = `${info} | ${titles}`;
        idx = html.indexOf(id, idx + id.length);
      }
    }

    players.push({
      host,
      id,
      audio: detectEkinoAudio(info),
      quality: mapQuality(info) !== 'Auto' ? mapQuality(info) : pageQuality
    });
  }

  return players;
}

function mapPlayersToStreams(players, { displayTitle, isKidsOrAnimation, fallbackQuality = 'Auto' }) {
  return players.map((p) => {
    const tag = detectAudioTag(p.audio, isKidsOrAnimation);
    const quality = p.quality !== 'Auto' ? p.quality : fallbackQuality;
    return {
      name: 'Polish [Ekino]',
      title: cleanTitle(`${tag} ${displayTitle} - ${quality}`),
      url: `${BASE_URL}/watch/f/${p.host}/${p.id}`,
      quality,
      provider: 'polish',
      headers: {
        'User-Agent': DEFAULT_UA,
        'Referer': `${BASE_URL}/`
      }
    };
  });
}

async function searchOnce(query, { timeout, axiosInstance }) {
  const body = new URLSearchParams({ q: query }).toString();
  const res = await axiosInstance.post(`${BASE_URL}/search/qf`, body, {
    headers: requestHeaders({ 'Content-Type': 'application/x-www-form-urlencoded' }),
    timeout,
    responseType: 'text'
  });
  return parseSearchResults(typeof res.data === 'string' ? res.data : String(res.data || ''));
}

/**
 * For series pages, find the link to a specific episode (best effort).
 */
function findEpisodeUrl(html, season, episode) {
  const $ = cheerio.load(html);
  const s = parseInt(season, 10);
  const e = parseInt(episode, 10);
  const pattern = new RegExp(
    `(?:\\bs0*${s}\\s*e0*${e}\\b|sezon\\s*0*${s}\\D+odcinek\\s*0*${e}\\b|\\[s0*${s}e0*${e}\\])`, 'i'
  );
  let found = null;
  $('a[href]').each((_, a) => {
    if (found) return;
    const href = $(a).attr('href') || '';
    if (!/\/(serie|movie)\/show\//.test(href) && !/\/episode\//.test(href)) return;
    if (pattern.test(`${$(a).text()} ${href}`)) found = href;
  });
  if (!found) return null;
  return found.startsWith('http') ? found : `${BASE_URL}${found}`;
}

/**
 * Scrape ekino.ws for Polish embed URLs.
 */
async function searchEkino(params = {}, options = {}) {
  const { timeout = 6000, axiosInstance = axios, isKidsOrAnimation = false } = options;
  const isTv = params.type === 'tv' || params.type === 'series';
  const polishTitle = params.polishTitle || params.title || '';
  const originalTitle = params.originalTitle || '';
  const queries = [...new Set([polishTitle, originalTitle].map((q) => String(q || '').trim()).filter(Boolean))];
  if (queries.length === 0) return [];

  try {
    const wantedType = isTv ? 'series' : 'movie';
    const query = {
      title: polishTitle || originalTitle,
      originalTitle: originalTitle || undefined,
      year: params.year ? parseInt(params.year, 10) : undefined,
      type: wantedType
    };

    let best = null;
    for (const q of queries) {
      let results;
      try {
        results = await searchOnce(q, { timeout, axiosInstance });
      } catch (err) {
        console.warn(`[Ekino] Search failed for "${q}":`, err.message);
        continue;
      }
      for (const r of results.filter((x) => x.type === wantedType)) {
        const scored = scoreCandidate(query, {
          title: r.title,
          originalTitle: r.originalTitle,
          year: r.year,
          type: r.type
        }, { strictTitle: true });
        if (scored.disqualified || scored.score < MIN_SCORE) continue;
        if (!best || scored.score > best.score) best = { ...r, score: scored.score };
      }
      if (best && best.score >= 0.9) break;
    }

    if (!best) {
      console.log(`[Ekino] No match for "${queries[0]}"`);
      return [];
    }
    console.log(`[Ekino] Matched "${best.title}" (${best.year || '?'}) -> ${best.href}`);

    let pageUrl = best.href;
    let pageRes = await axiosInstance.get(pageUrl, { headers: requestHeaders(), timeout, responseType: 'text' });
    let html = typeof pageRes.data === 'string' ? pageRes.data : String(pageRes.data || '');

    if (isTv) {
      if (params.season == null || params.episode == null) return [];
      const episodeUrl = findEpisodeUrl(html, params.season, params.episode);
      if (!episodeUrl) {
        console.log(`[Ekino] Episode S${params.season}E${params.episode} not found on ${pageUrl}`);
        return [];
      }
      pageUrl = episodeUrl;
      pageRes = await axiosInstance.get(pageUrl, { headers: requestHeaders(), timeout, responseType: 'text' });
      html = typeof pageRes.data === 'string' ? pageRes.data : String(pageRes.data || '');
    }

    const players = parsePlayers(html);
    if (players.length === 0) {
      console.log(`[Ekino] No players found on ${pageUrl}`);
      return [];
    }

    const fallbackQuality = /\bHD\b/.test(best.info || '') ? '1080p' : 'Auto';
    const displayTitle = cleanTitle((best.title || '').replace(/\s*-\s*HD\b/i, ''));
    const streams = mapPlayersToStreams(players, {
      displayTitle,
      isKidsOrAnimation,
      fallbackQuality
    });
    console.log(`[Ekino] Found ${streams.length} embeds`);

    // Try to resolve embeds to direct hoster URLs via Turnstile solvers
    const solverUp = await isSolverAvailable();
    if (solverUp && streams.length > 0) {
      console.log(`[Ekino] Solver(s) available — testing with first embed…`);
      // Test with 1 embed first
      const first = streams[0];
      try {
        const hosterUrl = await resolveEkinoEmbed(first.url);
        if (hosterUrl) {
          first.url = hosterUrl;
          first._resolved = true;
          // It worked — resolve the rest in parallel (up to 5 more)
          console.log(`[Ekino] First embed resolved! Resolving remaining…`);
          const rest = streams.slice(1, 6);
          await Promise.allSettled(rest.map(async (s) => {
            try {
              const url = await resolveEkinoEmbed(s.url);
              if (url) { s.url = url; s._resolved = true; }
            } catch {}
          }));
        }
      } catch (err) {
        console.warn(`[Ekino] First embed resolve failed: ${err.message}`);
      }

      // Try resolving hoster URLs to direct streams
      const resolved = streams.filter(s => s._resolved);
      if (resolved.length > 0) {
        await Promise.allSettled(resolved.map(async (s) => {
          try {
            const direct = await resolveHosterStreamUrl(s.url, { timeout: 8000, axiosInstance });
            if (direct && direct !== s.url) {
              s.headers = playbackHeadersForEmbed(s.url);
              s.url = direct;
            }
          } catch {}
        }));
      }

      const count = streams.filter(s => s._resolved).length;
      console.log(`[Ekino] Resolved ${count} embeds to direct URLs`);
      streams.forEach(s => delete s._resolved);
    } else if (!solverUp) {
      console.log('[Ekino] No solver available — returning embed URLs');
    }

    return streams;
  } catch (err) {
    console.warn(`[Ekino] Error for "${queries[0]}":`, err.message);
    return [];
  }
}

module.exports = {
  searchEkino,
  parseSearchResults,
  parsePlayers,
  mapPlayersToStreams
};
