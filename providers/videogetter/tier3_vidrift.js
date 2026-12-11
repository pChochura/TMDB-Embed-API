const axios = require('axios');
const cfg = require('./config');
const { getTmdbApiKey } = require('../../utils/tmdbKey');

const reEmbedMeta = /embedMeta\s*=\s*(\{.*?\});\s*(?:<\/script>|var\s+|const\s+|let\s+|\n)/s;

function normalizeTitle(value) {
  return String(value || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\(\s*\d{4}\s*\)\s*$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Returns the TMDB titles and runtime (minutes) for an ID, or null when they
 * cannot be determined.
 */
async function fetchTmdbDetails(tmdbId, mediaType) {
  const key = getTmdbApiKey();
  if (!key) return null;
  const type = mediaType === 'movie' ? 'movie' : 'tv';
  try {
    const res = await axios.get(`https://api.themoviedb.org/3/${type}/${tmdbId}`, {
      params: { api_key: key, language: 'en-US' },
      timeout: 6000,
    });
    const d = res.data || {};
    const titles = [d.title, d.original_title, d.name, d.original_name]
      .map(normalizeTitle)
      .filter(Boolean);
    const runtime = Number(d.runtime) > 0 ? Number(d.runtime) : null;
    return titles.length || runtime ? { titles, runtime } : null;
  } catch {
    return null;
  }
}

/**
 * Reads the duration (seconds) from an MP4 `mvhd` box in a buffer, or null.
 */
function parseMp4Duration(buf) {
  const i = buf.indexOf('mvhd');
  if (i < 0 || i + 32 > buf.length) return null;
  const version = buf[i + 4];
  let timescale;
  let duration;
  if (version === 1) {
    timescale = buf.readUInt32BE(i + 24);
    duration = Number(buf.readBigUInt64BE(i + 28));
  } else {
    timescale = buf.readUInt32BE(i + 16);
    duration = buf.readUInt32BE(i + 20);
  }
  if (!timescale || !duration) return null;
  return duration / timescale;
}

const PROBE_BYTES = 512 * 1024;

async function fetchRange(url, range) {
  const res = await axios.get(url, {
    headers: { ...cfg.defaultHeaders, Range: `bytes=${range}` },
    responseType: 'arraybuffer',
    timeout: 8000,
    maxContentLength: 4 * PROBE_BYTES,
    validateStatus: (status) => status === 206,
  });
  return { buf: Buffer.from(res.data), contentRange: res.headers['content-range'] || '' };
}

/**
 * Probes an MP4 file's duration (seconds) from its header, checking the start
 * and then the end of the file. Returns null when it cannot be determined.
 */
async function probeMp4Duration(url) {
  try {
    const head = await fetchRange(url, `0-${PROBE_BYTES - 1}`);
    const fromHead = parseMp4Duration(head.buf);
    if (fromHead) return fromHead;
    // The moov box may sit at the end of files that are not "fast start"
    const total = parseInt((head.contentRange.split('/')[1] || ''), 10);
    if (!total || total <= PROBE_BYTES) return null;
    const tail = await fetchRange(url, `${total - PROBE_BYTES}-${total - 1}`);
    return parseMp4Duration(tail.buf);
  } catch {
    return null;
  }
}

/**
 * True when a file duration fits the TMDB runtime. Allows max(8 min, 10%)
 * difference for credits and different cuts.
 */
function durationMatchesRuntime(durationSec, runtimeMin) {
  if (!durationSec || !runtimeMin) return true;
  const diffMin = Math.abs(durationSec / 60 - runtimeMin);
  return diffMin <= Math.max(8, runtimeMin * 0.1);
}

/**
 * CineTV sometimes answers with a different film than the requested TMDB ID
 * while echoing the requested title (e.g. "Captain America: Brave New World"
 * for "Brave"). Require an exact normalized title match, then compare the
 * file duration against the TMDB runtime. Fails open when either is unknown.
 */
async function cineTVMatches(data, tmdbId, mediaType) {
  if (mediaType !== 'movie') return true;
  const details = await fetchTmdbDetails(tmdbId, mediaType);
  if (!details) return true;
  if (data.name && details.titles.length && !details.titles.includes(normalizeTitle(data.name))) {
    console.log(`[videogetter] CineTV title "${data.name}" does not match TMDB ${tmdbId}; rejecting`);
    return false;
  }
  if (details.runtime && /\.mp4(?:\?|$)/i.test(data.url)) {
    const durationSec = await probeMp4Duration(data.url);
    if (!durationMatchesRuntime(durationSec, details.runtime)) {
      console.log(`[videogetter] CineTV file runs ${(durationSec / 60).toFixed(1)} min, TMDB ${tmdbId} runtime is ${details.runtime} min; rejecting`);
      return false;
    }
  }
  return true;
}

async function resolveCineTV(tmdbId, mediaType = 'movie', season = 1, episode = 1) {
  const cinetvBase = (process.env.CINETV_BASE_URL || cfg.defaultCineTVBaseURL).replace(/\/+$/, '');
  const endpoint = mediaType === 'movie'
    ? `${cinetvBase}/movie/${tmdbId}`
    : `${cinetvBase}/tv/${tmdbId}/${season}/${episode}`;

  try {
    const res = await axios.get(endpoint, {
      headers: cfg.defaultHeaders,
      timeout: 10000,
    });
    const data = res.data;
    if (data && data.url && !data.error) {
      if (!(await cineTVMatches(data, tmdbId, mediaType))) {
        return null;
      }
      return {
        source: 'cinetv',
        title: data.name || (mediaType === 'movie' ? `Movie ${tmdbId}` : `TV ${tmdbId} S${season}E${episode}`),
        url: data.url,
        quality: 'Auto',
        headers: {},
        subtitles: [],
      };
    }
  } catch {
    // cascade
  }
  return null;
}

async function resolveVidrift(tmdbId, mediaType = 'movie', season = 1, episode = 1) {
  const vidriftBase = (process.env.VIDRIFT_BASE_URL || cfg.defaultVidriftBaseURL).replace(/\/+$/, '');
  const mediaPath = mediaType === 'movie' ? `movie/${tmdbId}` : `tv/${tmdbId}/${season}/${episode}`;
  const embedURL = `${vidriftBase}/embed/${mediaPath}`;

  try {
    const res = await axios.get(embedURL, {
      headers: {
        ...cfg.defaultHeaders,
        'Referer': `${vidriftBase}/`,
      },
      timeout: 12000,
    });

    const html = res.data;
    if (!html || typeof html !== 'string') return null;

    const m = html.match(reEmbedMeta);
    if (!m) return null;

    let meta = null;
    try {
      meta = JSON.parse(m[1]);
    } catch {
      return null;
    }
    if (!meta) return null;

    // 1. Evion URL
    if (meta.evionUrl && typeof meta.evionUrl === 'string' && meta.evionUrl.trim()) {
      return {
        source: 'vidrift-evion',
        title: `Vidrift Evion`,
        url: meta.evionUrl.trim(),
        quality: '1080p',
        headers: {
          'Origin': vidriftBase,
          'Referer': `${vidriftBase}/`,
        },
        subtitles: [],
      };
    }

    // 2. Fallback to API providers: atlas -> vela
    const token = meta.playbackToken ? String(meta.playbackToken).trim() : '';
    if (token) {
      for (const prov of ['atlas', 'vela']) {
        try {
          const apiURL = `${vidriftBase}/api/source/${mediaPath}?token=${encodeURIComponent(token)}&provider=${prov}`;
          const apiRes = await axios.get(apiURL, {
            headers: {
              ...cfg.defaultHeaders,
              'Referer': embedURL,
              'Origin': vidriftBase,
            },
            timeout: 8000,
          });

          const apiData = apiRes.data;
          if (apiData && Array.isArray(apiData.streams) && apiData.streams.length > 0) {
            const first = apiData.streams[0];
            const streamURL = first.proxyUrl || first.url;
            if (streamURL) {
              return {
                source: `vidrift-${prov}`,
                title: `Vidrift (${prov})`,
                url: streamURL,
                quality: 'Auto',
                headers: {
                  'Origin': vidriftBase,
                  'Referer': `${vidriftBase}/`,
                },
                subtitles: [],
              };
            }
          }
        } catch {
          // try next
        }
      }
    }

    // 3. Orion Streams
    if (Array.isArray(meta.orionStreams) && meta.orionStreams.length > 0) {
      const first = meta.orionStreams[0];
      let candidate = first.proxyUrl || first.url;
      if (candidate) {
        if (candidate.startsWith('/')) {
          candidate = `${vidriftBase}${candidate}`;
        }
        return {
          source: 'vidrift-orion',
          title: `Vidrift (Orion)`,
          url: candidate,
          quality: 'Auto',
          headers: {
            'Origin': vidriftBase,
            'Referer': `${vidriftBase}/`,
          },
          subtitles: [],
        };
      }
    }
  } catch {
    // cascade
  }
  return null;
}

async function resolveTier3(tmdbId, mediaType = 'movie', season = 1, episode = 1) {
  // 1. CineTV
  try {
    const cinetvStream = await resolveCineTV(tmdbId, mediaType, season, episode);
    if (cinetvStream) return cinetvStream;
  } catch {
    // fallback to vidrift
  }

  // 2. Vidrift
  try {
    const vidriftStream = await resolveVidrift(tmdbId, mediaType, season, episode);
    if (vidriftStream) return vidriftStream;
  } catch {
    // cascade
  }

  return null;
}

module.exports = {
  resolveCineTV,
  parseMp4Duration,
  durationMatchesRuntime,
  resolveVidrift,
  resolveTier3,
};
