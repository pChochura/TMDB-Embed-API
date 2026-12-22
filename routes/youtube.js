const express = require('express');
const { signedProxyUrl } = require('../proxy/proxyServer');
const { newPipe, isInstalled } = require('../utils/newpipe');

const router = express.Router();

const VIDEO_ID = /^[\w-]{11}$/;
const STATUS = { VIDEO_UNAVAILABLE: 404, NEWPIPE_UNAVAILABLE: 501, EXTRACTION_TIMEOUT: 504 };

/** The video id in a YouTube link, or in the id itself; null for anything else. */
function parseVideoId(input) {
  if (typeof input !== 'string') return null;
  const text = input.trim();
  if (VIDEO_ID.test(text)) return text;
  let url;
  try { url = new URL(text); } catch { return null; }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const [first, second] = url.pathname.split('/').filter(Boolean);
  let id = null;
  if (host === 'youtu.be') id = first;
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = ['embed', 'shorts', 'live', 'v'].includes(first) ? second : url.searchParams.get('v');
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

/** YouTube binds links to the IP address that asked for them, so clients must play them through this server. */
function proxyStreams(result, base) {
  const through = route => stream => ({ ...stream, url: signedProxyUrl(base, route, stream.url) });
  return {
    ...result,
    video: result.video.map(through('/ts-proxy')),
    muxed: result.muxed.map(through('/ts-proxy')),
    audio: result.audio.map(through('/ts-proxy')),
    subtitles: result.subtitles.map(through('/sub-proxy'))
  };
}

router.get('/youtube/extract', async (req, res) => {
  const videoId = parseVideoId(req.query.id ?? req.query.url);
  if (!videoId) {
    return res.status(400).json({ success: false, error: 'INVALID_VIDEO', message: 'Query parameter "url" must be a YouTube link, or "id" a video id.' });
  }
  if (!isInstalled()) {
    return res.status(501).json({ success: false, error: 'NEWPIPE_UNAVAILABLE', message: 'NewPipe Extractor is not built. Run "npm run build:newpipe" (needs Java 21).' });
  }
  try {
    const result = await newPipe.extract(videoId);
    res.setHeader('Cache-Control', 'no-store');
    res.json({ success: true, videoId, ...proxyStreams(result, `${req.protocol}://${req.get('host')}`) });
  } catch (e) {
    console.warn(`[youtube] ${videoId}: ${e.code || ''} ${e.message}`);
    res.status(STATUS[e.code] || 502).json({ success: false, error: e.code || 'EXTRACTION_FAILED', message: e.message });
  }
});

module.exports = router;
module.exports.parseVideoId = parseVideoId;
module.exports.proxyStreams = proxyStreams;
