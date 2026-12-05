const axios = require('axios');
const { extractEmbedStreams } = require('../utils/browserStreams');
const { getExtractorBaseUrl } = require('./videogetter/tier2_extractor');

const EMBED_BASE = 'https://vidfast.vc';

function buildEmbedUrl(tmdbId, mediaType = 'movie', season = null, episode = null) {
  if (mediaType === 'movie') return `${EMBED_BASE}/movie/${encodeURIComponent(tmdbId)}?autoPlay=true`;
  return `${EMBED_BASE}/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}?autoPlay=true`;
}

async function getVidfastStreams(tmdbId, mediaType = 'movie', season = null, episode = null) {
  const isTv = mediaType === 'tv' || mediaType === 'series';
  const targetUrl = buildEmbedUrl(tmdbId, isTv ? 'tv' : 'movie', season, episode);

  try {
    const extractorBase = await getExtractorBaseUrl();
    if (extractorBase) {
      const response = await axios.get(`${extractorBase}/extract`, {
        timeout: 22000,
        params: { url: targetUrl, timeout: 20 },
        headers: { Accept: 'application/json' }
      });
      if (response.data?.success && response.data.url) {
        return [{
          name: 'VidFast',
          title: 'VidFast - Auto',
          url: response.data.url,
          quality: '1080p',
          provider: 'vidfast',
          headers: {
            Referer: `${EMBED_BASE}/`,
            Origin: EMBED_BASE
          }
        }];
      }
    }
  } catch {
    // Fall back to direct browser extraction.
  }

  try {
    return await extractEmbedStreams({
      provider: 'VidFast',
      url: targetUrl
    });
  } catch (error) {
    console.error(`[VidFast] Extraction failed: ${error.message}`);
    return [];
  }
}

module.exports = { getVidfastStreams, buildEmbedUrl };
