const axios = require('axios');

const BASE_URL = 'https://vsembed.ru';
const DEFAULT_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function buildEmbedUrl(tmdbId, mediaType = 'movie', season = null, episode = null) {
  if (mediaType === 'movie') return `${BASE_URL}/embed/movie?tmdb=${encodeURIComponent(tmdbId)}`;
  return `${BASE_URL}/embed/tv?tmdb=${encodeURIComponent(tmdbId)}&season=${encodeURIComponent(season)}&episode=${encodeURIComponent(episode)}`;
}

function extractJsonScript(html, variableName) {
  const escaped = variableName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = html.match(new RegExp(`<script[^>]*>\\s*window\\.${escaped}\\s*=\\s*(\\{.*?\\});\\s*</script>`));
  return match ? JSON.parse(match[1]) : null;
}

async function decryptStreamUrls(j) {
  if (Array.isArray(j?.data?.stream_urls)) return j.data.stream_urls;
  const encrypted = j?.data?.stream_urls;
  const wasmUrl = j?.vs?.wasm_url;
  if (typeof encrypted !== 'string' || !wasmUrl) return [];

  const wasmResponse = await axios.get(wasmUrl, {
    timeout: 15000,
    responseType: 'arraybuffer',
    headers: { 'User-Agent': DEFAULT_UA }
  });
  const module = await WebAssembly.compile(wasmResponse.data);
  const instance = await WebAssembly.instantiate(module, {});
  const exports = instance.exports;
  const encoded = Buffer.from(encrypted, 'base64');
  const ptr = exports.alloc(encoded.length);
  new Uint8Array(exports.memory.buffer, ptr, encoded.length).set(encoded);
  const outputLength = exports.decrypt(ptr, encoded.length);
  return Buffer.from(exports.memory.buffer, ptr + 12, outputLength)
    .toString('utf8')
    .split(/\r?\n/)
    .map(url => url.trim())
    .filter(Boolean);
}

async function getVidsrcStreams(tmdbId, mediaType = 'movie', season = null, episode = null) {
  const isTv = mediaType === 'tv' || mediaType === 'series';
  const embedUrl = buildEmbedUrl(tmdbId, isTv ? 'tv' : 'movie', season, episode);

  try {
    const outer = await axios.get(embedUrl, {
      timeout: 15000,
      headers: { 'User-Agent': DEFAULT_UA, 'Accept': 'text/html,*/*' }
    });
    const apiAttribute = String(outer.data).match(/data-api="([^"]+)"/)?.[1];
    if (!apiAttribute) return [];
    const sourceApi = new URL(apiAttribute.replaceAll('&amp;', '&'), BASE_URL).toString();
    const sourceResponse = await axios.get(sourceApi, {
      timeout: 15000,
      headers: { 'User-Agent': DEFAULT_UA, Referer: embedUrl, Accept: 'application/json' }
    });
    const gateUrl = sourceResponse.data?.src;
    if (!gateUrl) return [];

    const gate = await axios.get(gateUrl, {
      timeout: 15000,
      headers: { 'User-Agent': DEFAULT_UA, Referer: embedUrl, Accept: 'text/html,*/*' }
    });
    const playerMatch = String(gate.data).match(/"playerUrl":"([^"]+)"/);
    if (!playerMatch) return [];
    const playerUrl = new URL(playerMatch[1].replaceAll('\\u0026', '&'), gateUrl).toString();

    const player = await axios.get(playerUrl, {
      timeout: 15000,
      headers: { 'User-Agent': DEFAULT_UA, Referer: gateUrl, Accept: 'text/html,*/*' }
    });
    const configMatch = String(player.data).match(/<script[^>]*>\s*window\.CONFIG\s*=\s*(\{.*?\});\s*<\/script>/);
    if (!configMatch) return [];
    const config = JSON.parse(configMatch[1]);
    if (!config.api) return [];

    const streamUrl = config.api
      .replaceAll('\\u0026', '&')
      .replaceAll('&amp;', '&');
    const separator = streamUrl.includes('?') ? '&' : '?';
    const authenticatedUrl = config.apiToken
      ? `${streamUrl}${separator}api_token=${encodeURIComponent(config.apiToken)}`
      : streamUrl;

    const streamResponse = await axios.get(authenticatedUrl, {
      timeout: 15000,
      headers: { 'User-Agent': DEFAULT_UA, Referer: playerUrl, Accept: 'application/json' }
    });
    const streamUrls = await decryptStreamUrls(streamResponse.data);
    const origin = new URL(playerUrl).origin;
    return streamUrls.map((url, index) => ({
      name: `VidSrc ${index + 1}`,
      title: `VidSrc - ${index === 0 ? 'Primary' : `Server ${index + 1}`}`,
      url,
      quality: '1080p',
      provider: 'vidsrc',
      headers: {
        'User-Agent': DEFAULT_UA,
        Referer: `${origin}/`,
        Origin: origin
      }
    }));
  } catch (error) {
    console.error(`[VidSrc] Extraction failed: ${error.message}`);
    return [];
  }
}

module.exports = { getVidsrcStreams, buildEmbedUrl, decryptStreamUrls };
