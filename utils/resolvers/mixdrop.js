const axios = require('axios');
const JsUnpacker = require('../jsunpack');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const mixdropCache = new Map();
const MIXDROP_CACHE_TTL_MS = 60 * 60 * 1000;

function isMixdropUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname.includes('mixdrop') ||
      hostname.includes('mixdrp') ||
      hostname.includes('miixdrop') ||
      hostname.includes('m1xdrop') ||
      hostname.includes('mixdroop') ||
      hostname.includes('mxdrop');
  } catch {
    return false;
  }
}

/**
 * Extract direct media URL from Mixdrop HTML
 * @param {string} html
 * @returns {string|null}
 */
function extractMixdropFromHtml(html) {
  if (!html || typeof html !== 'string') return null;

  try {
    const unpacker = new JsUnpacker(html);
    if (unpacker.detect()) {
      const unpacked = unpacker.unpack();
      if (unpacked) {
        // Look for wurl="something" or MDCore.wurl="something"
        const match = unpacked.match(/wurl\s*=\s*["']([^"']+)["']/i);
        if (match) {
          let streamUrl = match[1];
          if (streamUrl.startsWith('//')) streamUrl = `https:${streamUrl}`;
          return streamUrl;
        }
      }
    }
  } catch {
    // Unpack error fallback
  }

  // Direct regex fallback
  const directMatch = html.match(/wurl\s*=\s*["']([^"']+)["']/i);
  if (directMatch) {
    let streamUrl = directMatch[1];
    if (streamUrl.startsWith('//')) streamUrl = `https:${streamUrl}`;
    return streamUrl;
  }

  return null;
}

/**
 * Resolve direct video stream URL from a Mixdrop embed URL
 * @param {string} embedUrl
 * @param {object} options
 * @returns {Promise<string>} Direct stream URL or original embedUrl if failed
 */
async function resolveMixdropStreamUrl(embedUrl, options = {}) {
  if (!embedUrl || typeof embedUrl !== 'string') return embedUrl;
  if (embedUrl.includes('.mp4') || embedUrl.includes('.m3u8')) return embedUrl;

  const idMatch = embedUrl.match(/\/(?:e|f)\/([a-zA-Z0-9_-]+)/);
  const videoId = idMatch ? idMatch[1] : embedUrl;

  const cached = mixdropCache.get(videoId);
  if (cached && (Date.now() - cached.ts < MIXDROP_CACHE_TTL_MS)) {
    return cached.url;
  }

  const { timeout = 6000, axiosInstance = axios } = options;

  // Mixdrop embed path is /e/id
  let targetUrl = embedUrl;
  if (targetUrl.includes('/f/')) {
    targetUrl = targetUrl.replace('/f/', '/e/');
  }

  try {
    const origin = new URL(targetUrl).origin;
    const res = await axiosInstance.get(targetUrl, {
      headers: {
        'User-Agent': DEFAULT_UA,
        'Referer': `${origin}/`,
        'Origin': origin
      },
      timeout
    });

    if (!res || !res.data) return embedUrl;
    const html = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);

    const streamUrl = extractMixdropFromHtml(html);
    if (streamUrl) {
      mixdropCache.set(videoId, { url: streamUrl, ts: Date.now() });
      return streamUrl;
    }

    return embedUrl;
  } catch {
    return embedUrl;
  }
}

/**
 * Extract streaming details from a Mixdrop embed URL
 */
async function extractMixdrop(embedUrl, options = {}) {
  const directUrl = await resolveMixdropStreamUrl(embedUrl, options);
  if (!directUrl || directUrl === embedUrl) return null;

  return {
    streamUrl: directUrl,
    headers: {
      'User-Agent': DEFAULT_UA,
      'Referer': embedUrl
    }
  };
}

module.exports = {
  isMixdropUrl,
  extractMixdropFromHtml,
  resolveMixdropStreamUrl,
  extractMixdrop
};
