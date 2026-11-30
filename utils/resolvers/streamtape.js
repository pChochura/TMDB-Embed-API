const axios = require('axios');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const streamtapeCache = new Map();
const STREAMTAPE_CACHE_TTL_MS = 60 * 60 * 1000;

function isStreamtapeUrl(url) {
  if (!url || typeof url !== 'string') return false;
  try {
    const hostname = new URL(url).hostname.toLowerCase();
    return hostname.includes('streamtape') ||
      hostname.includes('streamta.pe') ||
      hostname.includes('strtape') ||
      hostname.includes('strcloud') ||
      hostname.includes('stape') ||
      hostname.includes('tapead');
  } catch {
    return false;
  }
}

/**
 * Extract direct media URL from Streamtape HTML
 * @param {string} html
 * @returns {string|null}
 */
function extractStreamtapeFromHtml(html) {
  if (!html || typeof html !== 'string') return null;

  // Primary MoonGetter method: robotlink div prefix + script innerHTML token
  const prefixMatch = html.match(/div id="robotlink"[^>]*>(\/\/.*?token=)[^&<]*/i);
  let tokenMatch = html.match(/document\.getElementById\('robotlink'\)\.innerHTML\s*=\s*.*?token=([\w-]+)/i);
  if (!tokenMatch) {
    tokenMatch = html.match(/document\.getElementById\('robotlink'\)\.innerHTML\s*=\s*['"]([^'"]+)['"]/i);
  }

  if (prefixMatch && tokenMatch) {
    return `https:${prefixMatch[1]}${tokenMatch[1]}`;
  }

  // Alternative Streamtape pattern: robotlink innerHTML with substring/slices
  const altMatch = html.match(/document\.getElementById\('robotlink'\)\.innerHTML\s*=\s*['"]([^'"]+)['"]\s*\+\s*['"]([^'"]+)['"]/i);
  if (altMatch) {
    let full = altMatch[1] + altMatch[2];
    if (full.startsWith('//')) full = `https:${full}`;
    return full;
  }

  // Direct robotlink innerHTML fallback
  const directRobotMatch = html.match(/<div id="robotlink"[^>]*>([^<]+)<\/div>/i);
  if (directRobotMatch) {
    let link = directRobotMatch[1].trim();
    if (link.startsWith('//')) link = `https:${link}`;
    if (link.startsWith('https://')) return link;
  }

  return null;
}

/**
 * Resolve direct video stream URL from a Streamtape embed URL
 * @param {string} embedUrl
 * @param {object} options
 * @returns {Promise<string>} Direct stream URL or original embedUrl if failed
 */
async function resolveStreamtapeStreamUrl(embedUrl, options = {}) {
  if (!embedUrl || typeof embedUrl !== 'string') return embedUrl;
  if (embedUrl.includes('.mp4') || embedUrl.includes('.m3u8')) return embedUrl;

  const idMatch = embedUrl.match(/\/(?:e|v)\/([a-zA-Z0-9_-]+)/);
  const videoId = idMatch ? idMatch[1] : embedUrl;

  const cached = streamtapeCache.get(videoId);
  if (cached && (Date.now() - cached.ts < STREAMTAPE_CACHE_TTL_MS)) {
    return cached.url;
  }

  const { timeout = 6000, axiosInstance = axios } = options;

  let targetUrl = embedUrl;
  if (targetUrl.includes('/v/')) {
    targetUrl = targetUrl.replace('/v/', '/e/');
  }

  try {
    const res = await axiosInstance.get(targetUrl, {
      headers: {
        'User-Agent': DEFAULT_UA,
        'Referer': targetUrl
      },
      timeout
    });

    if (!res || !res.data) return embedUrl;
    const html = typeof res.data === 'string' ? res.data : JSON.stringify(res.data);

    const streamUrl = extractStreamtapeFromHtml(html);
    if (streamUrl) {
      streamtapeCache.set(videoId, { url: streamUrl, ts: Date.now() });
      return streamUrl;
    }

    return embedUrl;
  } catch {
    return embedUrl;
  }
}

/**
 * Extract streaming details from a Streamtape embed URL
 */
async function extractStreamtape(embedUrl, options = {}) {
  const directUrl = await resolveStreamtapeStreamUrl(embedUrl, options);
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
  isStreamtapeUrl,
  extractStreamtapeFromHtml,
  resolveStreamtapeStreamUrl,
  extractStreamtape
};
