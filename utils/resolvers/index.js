const kwik = require('./kwik');
const vidneo = require('./vidneo');
const filemoon = require('./filemoon');
const voe = require('./voe');
const streamwish = require('./streamwish');
const doodstream = require('./doodstream');
const mixdrop = require('./mixdrop');
const streamtape = require('./streamtape');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Headers the client player must send when requesting a resolved hoster URL.
 * Referer/Origin must stay on the embed host, not the CDN playlist.
 */
function playbackHeadersForEmbed(embedUrl) {
  const headers = { 'User-Agent': DEFAULT_UA };
  if (!embedUrl || typeof embedUrl !== 'string') return headers;

  const lower = embedUrl.toLowerCase();
  if (lower.includes('vidneo.')) {
    headers.Referer = 'https://vidneo.cc/';
    headers.Origin = 'https://vidneo.cc';
    return headers;
  }

  try {
    const origin = new URL(embedUrl).origin;
    headers.Referer = `${origin}/`;
    headers.Origin = origin;
  } catch {
    headers.Referer = embedUrl;
  }
  return headers;
}

/**
 * Automatically detects and resolves an embed URL across all supported hosters
 * @param {string} embedUrl
 * @param {object} options
 * @returns {Promise<string>} Direct playable stream URL or original embed URL
 */
async function resolveHosterStreamUrl(embedUrl, options = {}) {
  if (!embedUrl || typeof embedUrl !== 'string') return embedUrl;
  if (embedUrl.includes('.m3u8') || embedUrl.includes('.mp4')) return embedUrl;

  const urlLower = embedUrl.toLowerCase();

  if (urlLower.includes('vidneo.') || urlLower.includes('/hls/')) {
    return vidneo.resolveVidneoStreamUrl(embedUrl, options);
  }
  if (urlLower.includes('filemoon.') || urlLower.includes('byse') || urlLower.includes('streamly')) {
    return filemoon.resolveFilemoonStreamUrl(embedUrl, options);
  }
  if (voe.isVoeUrl(embedUrl) || urlLower.includes('voe')) {
    return voe.resolveVoeStreamUrl(embedUrl, options);
  }
  if (streamwish.isStreamwishUrl(embedUrl) || urlLower.includes('wish') || urlLower.includes('filelions')) {
    return streamwish.resolveStreamwishStreamUrl(embedUrl, options);
  }
  if (doodstream.isDoodstreamUrl(embedUrl) || urlLower.includes('dood')) {
    return doodstream.resolveDoodstreamStreamUrl(embedUrl, options);
  }
  if (mixdrop.isMixdropUrl(embedUrl) || urlLower.includes('mixdrop')) {
    return mixdrop.resolveMixdropStreamUrl(embedUrl, options);
  }
  if (streamtape.isStreamtapeUrl(embedUrl) || urlLower.includes('streamtape') || urlLower.includes('strtape')) {
    return streamtape.resolveStreamtapeStreamUrl(embedUrl, options);
  }

  return embedUrl;
}

module.exports = {
  ...kwik,
  ...vidneo,
  ...filemoon,
  ...voe,
  ...streamwish,
  ...doodstream,
  ...mixdrop,
  ...streamtape,
  playbackHeadersForEmbed,
  resolveHosterStreamUrl,
  kwik,
  vidneo,
  filemoon,
  voe,
  streamwish,
  doodstream,
  mixdrop,
  streamtape
};
