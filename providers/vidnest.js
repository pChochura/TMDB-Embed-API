const axios = require('axios');

const API_BASE = 'https://new.vidnest.fun';
const EMBED_BASE = 'https://vidnest.fun';
const CUSTOM_BASE64 = 'RB0fpH8ZEyVLkv7c2i6MAJ5u3IKFDxlS1NTsnGaqmXYdUrtzjwObCgQP94hoeW+/=';
const STANDARD_BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';

const SERVERS = [
  ['Delta', 'allmovies'],
  ['Lamda', 'allmovies'],
  ['Catflix', 'movies4f'],
  ['Ophim', 'klikxxi'],
  ['Prime', 'catflix'],
  ['Gama', 'flixhq'],
  ['Hexa', 'vidlink'],
  ['Beta', 'purstream'],
  ['Sigma', 'hollymoviehd']
];

function buildEmbedUrl(tmdbId, mediaType = 'movie', season = null, episode = null) {
  if (mediaType === 'movie') return `${EMBED_BASE}/movie/${encodeURIComponent(tmdbId)}`;
  return `${EMBED_BASE}/tv/${encodeURIComponent(tmdbId)}/${encodeURIComponent(season)}/${encodeURIComponent(episode)}`;
}

function decryptCustomBase64(value) {
  let standard = '';
  for (const char of value) {
    const index = CUSTOM_BASE64.indexOf(char);
    standard += index >= 0 ? STANDARD_BASE64[index] : char;
  }
  return Buffer.from(standard, 'base64').toString('utf8');
}

async function getVidnestStreams(tmdbId, mediaType = 'movie', season = null, episode = null) {
  const isTv = mediaType === 'tv' || mediaType === 'series';
  const streams = [];
  const seen = new Set();

  await Promise.all(SERVERS.map(async ([serverName, path]) => {
    const endpoint = isTv
      ? `${API_BASE}/${path}/tv/${tmdbId}/${season}/${episode}`
      : `${API_BASE}/${path}/movie/${tmdbId}`;
    try {
      const response = await axios.get(endpoint, {
        timeout: 12000,
        headers: {
          'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Referer: buildEmbedUrl(tmdbId, isTv ? 'tv' : 'movie', season, episode),
          Accept: 'application/json'
        }
      });
      let payload = response.data;
      if (payload?.encrypted === true && typeof payload.data === 'string') {
        payload = JSON.parse(decryptCustomBase64(payload.data));
      }
      const rawStreams = Array.isArray(payload)
        ? payload
        : (Array.isArray(payload?.streams) ? payload.streams : (Array.isArray(payload?.sources) ? payload.sources : []));

      for (const item of rawStreams) {
        const url = item.url || item.file || item.stream || item.streamUrl;
        if (!url || seen.has(url)) continue;
        seen.add(url);
        streams.push({
          name: `VidNest (${serverName})`,
          title: `VidNest (${serverName}) - ${item.language || item.quality || 'Auto'}`,
          url,
          quality: item.quality || 'Auto',
          provider: 'vidnest',
          headers: {
            'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            ...(item.headers || {}),
            Referer: item.headers?.Referer || item.headers?.referer || EMBED_BASE,
            Origin: item.headers?.Origin || item.headers?.origin || EMBED_BASE
          },
          subtitles: Array.isArray(item.subtitles) ? item.subtitles : []
        });
      }
    } catch {
      // Continue with the remaining VidNest servers.
    }
  }));

  return streams;
}

module.exports = { getVidnestStreams, buildEmbedUrl, decryptCustomBase64, SERVERS };
