const axios = require('axios');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const voeDirectCache = new Map();
const VOE_CACHE_TTL_MS = 60 * 60 * 1000;

function rot13(str) {
  return str.replace(/[a-zA-Z]/g, (c) => {
    const base = c <= 'Z' ? 65 : 97;
    return String.fromCharCode(base + ((c.charCodeAt(0) - base + 13) % 26));
  });
}

function decodeVoePayload(encoded) {
  if (typeof encoded !== 'string') return null;
  let value = rot13(encoded);
  const tokens = ['@$', '^^', '~@', '%?', '*~', '!!', '#&', '_'];
  for (const token of tokens) {
    value = value.split(token).join('');
  }
  const step1 = Buffer.from(value, 'base64').toString('utf8');
  const shiftedReversed = step1
    .split('')
    .map(c => String.fromCharCode(c.charCodeAt(0) - 3))
    .reverse()
    .join('');
  return Buffer.from(shiftedReversed, 'base64').toString('utf8');
}

function isMediaUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const path = parsed.pathname.toLowerCase();
    return path.endsWith('.m3u8') || path.endsWith('.mp4') || path.includes('/hls/');
  } catch {
    return false;
  }
}

/**
 * Extract direct media URL from VOE HTML
 * @param {string} html
 * @returns {string|null}
 */
function extractVoeFromHtml(html) {
  if (!html || typeof html !== 'string') return null;

  // Modern VOE: script type="application/json" with ROT13+Base64 array
  const jsonScriptRegex = /<script\b[^>]*type\s*=\s*['"]application\/json['"][^>]*>([\s\S]*?)<\/script\s*>/gi;
  let match;
  while ((match = jsonScriptRegex.exec(html)) !== null) {
    try {
      const parsed = JSON.parse(match[1]);
      if (Array.isArray(parsed) && typeof parsed[0] === 'string') {
        const decodedJson = decodeVoePayload(parsed[0]);
        const config = JSON.parse(decodedJson);
        if (config?.source && isMediaUrl(config.source)) {
          return config.source;
        }
      }
    } catch {
      // Continue searching
    }
  }

  // Legacy VOE: sources with 'hls' property (direct or base64)
  const legacyMatch = html.match(/['"]hls['"]\s*:\s*['"]([^'"]+)['"]/i);
  if (legacyMatch) {
    const candidate = legacyMatch[1];
    if (isMediaUrl(candidate)) return candidate;
    try {
      const decoded = Buffer.from(candidate, 'base64').toString('utf8');
      if (isMediaUrl(decoded)) return decoded;
    } catch {
      // ignore
    }
  }

  return null;
}

/**
 * Check if URL belongs to VOE family
 */
function isVoeUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname.includes('voe.') ||
      hostname.includes('voe-network') ||
      hostname.includes('un-block-voe') ||
      hostname.includes('v-o-e-unblock') ||
      /^(?:[a-z0-9-]+\.)*voe\.[a-z]{2,6}$/i.test(hostname);
  } catch {
    return false;
  }
}

/**
 * Resolve direct HLS m3u8 stream from a VOE embed URL
 * @param {string} embedUrl
 * @param {object} options
 * @returns {Promise<string>} Direct stream URL or original embedUrl if failed
 */
async function resolveVoeStreamUrl(embedUrl, options = {}) {
  if (!embedUrl || typeof embedUrl !== 'string') return embedUrl;
  if (embedUrl.includes('.m3u8')) return embedUrl;

  const idMatch = embedUrl.match(/\/(?:e|embed)\/([a-zA-Z0-9_-]+)/);
  const videoId = idMatch ? idMatch[1] : embedUrl;

  const cached = voeDirectCache.get(videoId);
  if (cached && (Date.now() - cached.ts < VOE_CACHE_TTL_MS)) {
    return cached.url;
  }

  const { timeout = 6000, axiosInstance = axios } = options;
  let currentUrl = embedUrl;
  const visited = new Set();

  try {
    for (let depth = 0; depth < 4; depth++) {
      if (visited.has(currentUrl)) break;
      visited.add(currentUrl);

      const res = await axiosInstance.get(currentUrl, {
        headers: {
          'User-Agent': DEFAULT_UA,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Referer': currentUrl
        },
        timeout
      });

      if (!res || !res.data) break;
      const html = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);

      const source = extractVoeFromHtml(html);
      if (source) {
        voeDirectCache.set(videoId, { url: source, ts: Date.now() });
        return source;
      }

      // Check for window.location.href redirect
      const redirectMatch = html.match(/window\.location\.href\s*=\s*['"]([^'"]+)['"]/i);
      if (!redirectMatch) break;

      currentUrl = new URL(redirectMatch[1], currentUrl).href;
    }

    return embedUrl;
  } catch (err) {
    return embedUrl;
  }
}

/**
 * Extract streaming details from a VOE embed URL
 */
async function extractVoe(embedUrl, options = {}) {
  const directUrl = await resolveVoeStreamUrl(embedUrl, options);
  if (!directUrl || directUrl === embedUrl) return null;

  return {
    m3u8: directUrl,
    headers: {
      'User-Agent': DEFAULT_UA,
      'Referer': embedUrl
    }
  };
}

module.exports = {
  rot13,
  decodeVoePayload,
  extractVoeFromHtml,
  isVoeUrl,
  resolveVoeStreamUrl,
  extractVoe
};
