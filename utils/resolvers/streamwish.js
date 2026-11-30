const axios = require('axios');
const JsUnpacker = require('../jsunpack');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const streamwishCache = new Map();
const STREAMWISH_CACHE_TTL_MS = 60 * 60 * 1000;

function isStreamwishUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname.includes('streamwish') ||
      hostname.includes('wishembed') ||
      hostname.includes('flaswish') ||
      hostname.includes('filelions') ||
      hostname.includes('swishsrv') ||
      hostname.includes('strwish') ||
      hostname.includes('asnwish') ||
      hostname.includes('dwish');
  } catch {
    return false;
  }
}

/**
 * Extract direct HLS stream from Streamwish embed HTML
 * @param {string} html
 * @returns {string|null}
 */
function extractStreamwishFromHtml(html) {
  if (!html || typeof html !== 'string') return null;

  try {
    const unpacker = new JsUnpacker(html);
    if (unpacker.detect()) {
      const unpacked = unpacker.unpack();
      if (unpacked) {
        const match = unpacked.match(/(https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?)/i);
        if (match) return match[1];
      }
    }
  } catch {
    // Unpacker failure fallback
  }

  // Fallback: direct m3u8 pattern
  const directMatch = html.match(/(https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?)/i);
  if (directMatch && !directMatch[1].includes('{') && !directMatch[1].includes('$')) {
    return directMatch[1];
  }

  return null;
}

/**
 * Resolve direct HLS m3u8 stream from a Streamwish embed URL
 * @param {string} embedUrl
 * @param {object} options
 * @returns {Promise<string>} Direct stream URL or original embedUrl if failed
 */
async function resolveStreamwishStreamUrl(embedUrl, options = {}) {
  if (!embedUrl || typeof embedUrl !== 'string') return embedUrl;
  if (embedUrl.includes('.m3u8')) return embedUrl;

  const idMatch = embedUrl.match(/\/(?:e|embed|f|v)\/([a-zA-Z0-9_-]+)/);
  const videoId = idMatch ? idMatch[1] : embedUrl;

  const cached = streamwishCache.get(videoId);
  if (cached && (Date.now() - cached.ts < STREAMWISH_CACHE_TTL_MS)) {
    return cached.url;
  }

  const { timeout = 5000, axiosInstance = axios } = options;

  try {
    const res = await axiosInstance.get(embedUrl, {
      headers: {
        'User-Agent': DEFAULT_UA,
        'Referer': embedUrl,
        'Origin': new URL(embedUrl).origin
      },
      timeout
    });

    if (!res || !res.data) return embedUrl;
    const html = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);

    const streamUrl = extractStreamwishFromHtml(html);
    if (streamUrl) {
      streamwishCache.set(videoId, { url: streamUrl, ts: Date.now() });
      return streamUrl;
    }

    return embedUrl;
  } catch {
    return embedUrl;
  }
}

/**
 * Extract streaming details from a Streamwish embed URL
 */
async function extractStreamwish(embedUrl, options = {}) {
  const directUrl = await resolveStreamwishStreamUrl(embedUrl, options);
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
  isStreamwishUrl,
  extractStreamwishFromHtml,
  resolveStreamwishStreamUrl,
  extractStreamwish
};
