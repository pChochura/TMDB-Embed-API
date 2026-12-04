const crypto = require('crypto');
const axios = require('axios');
const JsUnpacker = require('../jsunpack');

const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const filemoonDirectCache = new Map();
const FILEMOON_CACHE_TTL_MS = 60 * 60 * 1000;

function rotate(value, bits) {
  return ((value << bits) | (value >>> (32 - bits))) | 0;
}

function mix(state) {
  state[0] = (state[0] + state[1]) | 0;
  state[3] = rotate(state[3] ^ state[0], 16);
  state[2] = (state[2] + state[3]) | 0;
  state[1] = rotate(state[1] ^ state[2], 12);
  state[0] = (state[0] + state[1]) | 0;
  state[3] = rotate(state[3] ^ state[0], 8);
  state[2] = (state[2] + state[3]) | 0;
  state[1] = rotate(state[1] ^ state[2], 7);
}

function byseHash(input) {
  const state = new Int32Array([1779033703, 3144134277 | 0, 1013904242, 2773480762 | 0]);
  for (let i = 0; i < input.length; i++) {
    state[0] = (state[0] + (input.charCodeAt(i) & 255)) | 0;
    state[0] = rotate(state[0], 7);
    mix(state);
  }
  for (let i = 0; i < 8; i++) mix(state);

  const memory = new Int32Array(512);
  for (let i = 0; i < 512; i++) {
    mix(state);
    memory[i] = state[0] ^ state[2];
  }

  for (let round = 0; round < 2; round++) {
    for (let index = 0; index < 512; index++) {
      const address = memory[index] & 511;
      let value = rotate((memory[index] + memory[address]) | 0, 13);
      value = value ^ Math.imul(memory[(index + 1) & 511], 2654435761 | 0);
      memory[index] = value;
      state[0] = state[0] ^ value;
      mix(state);
    }
  }

  const result = new Int32Array(8);
  for (let index = 0; index < 8; index++) {
    mix(state);
    let value = state[0];
    for (let offset = 0; offset < 64; offset++) {
      const item = memory[index * 64 + offset];
      value = rotate((value + item) | 0, 5) ^ Math.imul(item, 2246822519 | 0);
    }
    result[index] = value ^ state[2];
  }
  return result;
}

function countLeadingZeros(hashArray) {
  let total = 0;
  for (let i = 0; i < hashArray.length; i++) {
    const word = hashArray[i];
    const clz = Math.clz32(word);
    total += clz;
    if (word !== 0) break;
  }
  return total;
}

/**
 * Solve Byse client proof of work challenge
 * @param {string} nonce
 * @param {number} difficulty
 * @param {number} maxAttempts
 * @returns {string|null} Candidate string if solved, or null
 */
function solveByseProofOfWork(nonce, difficulty, maxAttempts = 1000000) {
  if (!nonce || typeof nonce !== 'string' || nonce.length < 1 || nonce.length > 256) {
    throw new Error('Invalid Byse nonce');
  }
  for (let i = 0; i < nonce.length; i++) {
    if (nonce.charCodeAt(i) > 127) throw new Error('Nonce must be ASCII');
  }
  if (typeof difficulty !== 'number' || difficulty < 0 || difficulty > 24) {
    throw new Error('Invalid Byse difficulty');
  }
  if (maxAttempts <= 0) return null;

  for (let candidate = 0; candidate < maxAttempts; candidate++) {
    const input = `${nonce}:${candidate}`;
    const h = byseHash(input);
    if (countLeadingZeros(h) >= difficulty) {
      return String(candidate);
    }
  }
  return null;
}

function decodeBase64Safe(val) {
  let normalized = String(val).replace(/-/g, '+').replace(/_/g, '/');
  while (normalized.length % 4 !== 0) {
    normalized += '=';
  }
  return Buffer.from(normalized, 'base64');
}

/**
 * Decodes the AES-GCM playback payload returned by Byse
 * @param {object} payload
 * @returns {object} Decrypted JSON object
 */
function decodeBysePlayback(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Invalid Byse payload');
  }
  if (payload.algorithm !== 'AES-GCM' && payload.algorithm !== 'AES-256-GCM') {
    throw new Error('Unsupported Byse encryption');
  }
  const parts = payload.key_parts;
  if (!Array.isArray(parts) || parts.length < 1 || parts.length > 64) {
    throw new Error('Invalid Byse key parts');
  }

  const version = parseInt(payload.version, 10);
  let indices;
  if (!isNaN(version) && version >= 1 && version <= 20 && version <= parts.length && (31 - version) <= parts.length) {
    indices = [version - 1, 30 - version];
  } else {
    indices = parts.map((_, i) => i);
  }

  const keyBuffers = indices.map(idx => decodeBase64Safe(parts[idx]));
  const key = Buffer.concat(keyBuffers);
  if (payload.algorithm === 'AES-256-GCM' && key.length !== 32) {
    throw new Error(`Invalid Byse AES key length: ${key.length}`);
  }

  const iv = decodeBase64Safe(payload.iv);
  if (iv.length !== 12) throw new Error('Invalid Byse IV');

  const ciphertextAndTag = decodeBase64Safe(payload.payload);
  if (ciphertextAndTag.length < 16) throw new Error('Invalid Byse ciphertext');

  const ciphertext = ciphertextAndTag.subarray(0, ciphertextAndTag.length - 16);
  const authTag = ciphertextAndTag.subarray(ciphertextAndTag.length - 16);

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(authTag);
  const cleartext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(cleartext.toString('utf8'));
}

/**
 * Extract packed JS or direct HLS source from HTML
 */
function extractSourceFromHtml(html) {
  if (!html || typeof html !== 'string') return null;

  // 1. Direct unescaped m3u8 in html
  const directMatch = html.match(/(https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?)/i);
  if (directMatch && !directMatch[1].includes('{') && !directMatch[1].includes('$')) {
    return directMatch[1];
  }

  // 2. Packed JS (Dean Edwards)
  try {
    const unpacker = new JsUnpacker(html);
    if (unpacker.detect()) {
      const unpacked = unpacker.unpack();
      if (unpacked) {
        const m3u8Match = unpacked.match(/(https?:\/\/[^\s"'<>\\]+\.m3u8(?:\?[^\s"'<>\\]*)?)/i);
        if (m3u8Match) return m3u8Match[1];
      }
    }
  } catch {
    // Ignore unpacker error
  }

  return null;
}

/**
 * Check if HTML is a Byse frontend player
 */
function isByseFrontend(html) {
  if (!html || typeof html !== 'string') return false;
  return html.toLowerCase().includes('byse frontend') ||
    (html.includes('id="root"') && html.includes('video-embed-mode'));
}

/**
 * Extract iframe src from HTML
 */
function extractIframeSrc(html) {
  if (!html || typeof html !== 'string') return null;
  const match = html.match(/<iframe\b[^>]*\bsrc\s*=\s*["']((?:https?:\/\/|\/)[^"']+)["'][^>]*>/i);
  return match ? match[1] : null;
}

/**
 * Extract video ID from Byse / Filemoon URL
 */
function extractVideoId(url) {
  if (!url || typeof url !== 'string') return null;
  const match = url.match(/\/(?:e|embed|d)\/([a-zA-Z0-9_-]+)/i);
  return match ? match[1] : null;
}

/**
 * Perform Byse CAPTCHA challenge and decrypt playback stream
 */
async function extractByseStream(targetUrl, axiosInstance, timeout) {
  const parsed = new URL(targetUrl);
  const videoId = extractVideoId(targetUrl);
  if (!videoId) return null;

  const endpoint = `${parsed.protocol}//${parsed.host}/api/videos/${videoId}/embed`;
  const reqHeaders = {
    'User-Agent': DEFAULT_UA,
    'Accept': 'application/json',
    'Content-Type': 'application/json',
    'Referer': targetUrl,
    'Origin': `${parsed.protocol}//${parsed.host}`
  };

  // 1. Request PoW challenge
  const challengeRes = await axiosInstance.post(`${endpoint}/captcha`, {}, {
    headers: reqHeaders,
    timeout
  });

  const challenge = challengeRes.data;
  if (!challenge || !challenge.pow_nonce || typeof challenge.pow_difficulty !== 'number') {
    return null;
  }

  // 2. Solve PoW
  const solution = solveByseProofOfWork(challenge.pow_nonce, challenge.pow_difficulty);
  if (!solution) return null;

  // 3. Verify PoW solution
  const verifyRes = await axiosInstance.post(`${endpoint}/captcha/verify`, {
    pow_token: challenge.pow_token,
    solution
  }, {
    headers: reqHeaders,
    timeout
  });

  if (!verifyRes.data || verifyRes.data.status !== 'ok' || !verifyRes.data.token) {
    return null;
  }

  // 4. Request playback payload
  const playbackRes = await axiosInstance.post(`${endpoint}/playback`, {
    fingerprint: {
      token: '',
      viewer_id: '',
      device_id: ''
    }
  }, {
    headers: {
      ...reqHeaders,
      'X-Captcha-Token': verifyRes.data.token
    },
    timeout
  });

  const payload = playbackRes.data?.playback;
  if (!payload) return null;

  // 5. Decrypt playback
  const decoded = decodeBysePlayback(payload);
  const sources = decoded?.sources;
  if (!Array.isArray(sources) || sources.length === 0) return null;

  // Prefer HLS .m3u8, otherwise first valid source
  const hlsSource = sources.find(s => s.url && (s.url.includes('.m3u8') || (s.mime_type && s.mime_type.includes('mpegurl'))));
  if (hlsSource?.url) return { url: hlsSource.url, isHls: true };

  const validSource = sources.find(s => s.url && typeof s.url === 'string');
  return validSource ? { url: validSource.url, isHls: false } : null;
}

/**
 * Resolve direct HLS m3u8 stream from a Filemoon / Byse embed URL
 * Handles iframe wrappers (e.g. streamlyplayero.online) and Byse PoW decryption.
 * @param {string} embedUrl Embed URL (e.g. https://bysekoze.com/e/18zevmdbrhpy, https://filemoon.sx/e/...)
 * @param {object} options
 * @returns {Promise<string>} Direct m3u8 URL or original embedUrl if failed
 */
async function resolveFilemoonStreamUrl(embedUrl, options = {}) {
  if (!embedUrl || typeof embedUrl !== 'string') return embedUrl;
  if (embedUrl.includes('.m3u8')) return embedUrl;

  const cached = filemoonDirectCache.get(embedUrl);
  if (cached && (Date.now() - cached.ts < FILEMOON_CACHE_TTL_MS)) {
    if (cached.byseEmbedUrl) options.onByseResolved?.(cached.byseEmbedUrl, cached.byseIsHls);
    return cached.url;
  }

  const { timeout = 12000, axiosInstance = axios } = options;
  let currentUrl = embedUrl;
  const visited = new Set();

  try {
    for (let depth = 0; depth < 3; depth++) {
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

      // Check for legacy Filemoon / direct HLS unpack
      const directSource = extractSourceFromHtml(html);
      if (directSource) {
        filemoonDirectCache.set(embedUrl, { url: directSource, ts: Date.now() });
        return directSource;
      }

      // Check for Byse player frontend
      if (isByseFrontend(html) || currentUrl.includes('byse') || currentUrl.includes('filemoon')) {
        const stream = await extractByseStream(currentUrl, axiosInstance, timeout);
        if (stream) {
          filemoonDirectCache.set(embedUrl, { url: stream.url, byseEmbedUrl: currentUrl, byseIsHls: stream.isHls, ts: Date.now() });
          options.onByseResolved?.(currentUrl, stream.isHls);
          return stream.url;
        }
      }

      // Check for wrapper iframe
      const iframeSrc = extractIframeSrc(html);
      if (!iframeSrc) break;

      currentUrl = new URL(iframeSrc, currentUrl).href;
    }

    return embedUrl;
  } catch (err) {
    return embedUrl;
  }
}

/**
 * Extract streaming details from a Filemoon / Byse embed URL
 * @param {string} embedUrl
 * @param {object} options
 * @returns {Promise<{m3u8?: string, headers: object}|null>}
 */
async function extractFilemoon(embedUrl, options = {}) {
  const directUrl = await resolveFilemoonStreamUrl(embedUrl, options);
  if (!directUrl || directUrl === embedUrl) return null;

  let origin;
  try {
    origin = new URL(embedUrl).origin;
  } catch {
    origin = undefined;
  }
  return {
    m3u8: directUrl,
    headers: {
      'User-Agent': DEFAULT_UA,
      'Referer': origin ? `${origin}/` : embedUrl,
      ...(origin ? { Origin: origin } : {})
    }
  };
}

module.exports = {
  solveByseProofOfWork,
  decodeBysePlayback,
  resolveFilemoonStreamUrl,
  extractFilemoon,
  extractVideoId,
  isByseFrontend
};
