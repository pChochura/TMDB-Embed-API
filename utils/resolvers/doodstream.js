const axios = require('axios');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const doodstreamCache = new Map();
const DOODSTREAM_CACHE_TTL_MS = 30 * 60 * 1000;

function isDoodstreamUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname.includes('dood') ||
      hostname.includes('ds2play') ||
      hostname.includes('ds2video') ||
      hostname.includes('dsvplay') ||
      hostname.includes('playmogo') ||
      hostname.includes('myvidplay') ||
      hostname.includes('do0od') ||
      hostname.includes('d0o0d');
  } catch {
    return false;
  }
}

function extractDoodstreamConfig(html) {
  if (!html || typeof html !== 'string') return null;

  const endpointMatch = html.match(/["'](\/pass_md5\/[^"']+)["']/i);
  if (!endpointMatch) return null;

  const suffixMatch = html.match(/makePlay[\s\S]*?return[\s\S]*?["'](\?token=[^"']+)["']/i);
  if (!suffixMatch) return null;

  const usesSeconds = /(?:Date\.now\(\)|getTime\(\))\s*\/\s*1000/.test(html);

  return {
    endpoint: endpointMatch[1],
    suffix: suffixMatch[1].replace(/&amp;/g, '&'),
    usesSeconds
  };
}

function generateRandomToken(length = 10) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let result = '';
  for (let i = 0; i < length; i++) {
    result += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return result;
}

/**
 * Resolve direct video stream URL from a Doodstream embed URL
 * @param {string} embedUrl
 * @param {object} options
 * @returns {Promise<string>} Direct stream URL or original embedUrl if failed
 */
async function resolveDoodstreamStreamUrl(embedUrl, options = {}) {
  if (!embedUrl || typeof embedUrl !== 'string') return embedUrl;
  if (embedUrl.includes('.mp4') || embedUrl.includes('.m3u8')) return embedUrl;

  const idMatch = embedUrl.match(/\/(?:e|d)\/([a-zA-Z0-9_-]+)/);
  const videoId = idMatch ? idMatch[1] : embedUrl;

  const cached = doodstreamCache.get(videoId);
  if (cached && (Date.now() - cached.ts < DOODSTREAM_CACHE_TTL_MS)) {
    return cached.url;
  }

  const { timeout = 8000, axiosInstance = axios } = options;

  try {
    let currentUrl = embedUrl;
    let pageRes;

    try {
      pageRes = await axiosInstance.get(currentUrl, {
        headers: {
          'User-Agent': DEFAULT_UA,
          'Referer': currentUrl
        },
        timeout
      });
    } catch {
      // If legacy domain failed, try canonical doodstream.com/e/code
      if (videoId && !currentUrl.includes('doodstream.com')) {
        currentUrl = `https://doodstream.com/e/${videoId}`;
        pageRes = await axiosInstance.get(currentUrl, {
          headers: {
            'User-Agent': DEFAULT_UA,
            'Referer': currentUrl
          },
          timeout
        });
      }
    }

    if (!pageRes || !pageRes.data) return embedUrl;
    const html = typeof pageRes.data === 'string' ? pageRes.data : JSON.stringify(pageRes.data);

    const config = extractDoodstreamConfig(html);
    if (!config) return embedUrl;

    const referer = pageRes.request?.res?.responseUrl || currentUrl;
    const origin = new URL(referer).origin;
    const passUrl = new URL(config.endpoint, referer).href;

    const passRes = await axiosInstance.get(passUrl, {
      headers: {
        'User-Agent': DEFAULT_UA,
        'Referer': referer,
        'Origin': origin
      },
      timeout
    });

    if (!passRes || !passRes.data || typeof passRes.data !== 'string') return embedUrl;
    const base = passRes.data.trim();
    if (!base.startsWith('https://') || /\s/.test(base)) return embedUrl;

    const random = generateRandomToken(10);
    const now = Date.now();
    const expiry = config.usesSeconds ? Math.floor(now / 1000) : now;
    const directUrl = `${base}${random}${config.suffix}${expiry}`;

    doodstreamCache.set(videoId, { url: directUrl, ts: Date.now() });
    return directUrl;
  } catch {
    return embedUrl;
  }
}

/**
 * Extract streaming details from a Doodstream embed URL
 */
async function extractDoodstream(embedUrl, options = {}) {
  const directUrl = await resolveDoodstreamStreamUrl(embedUrl, options);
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
  isDoodstreamUrl,
  extractDoodstreamConfig,
  generateRandomToken,
  resolveDoodstreamStreamUrl,
  extractDoodstream
};
