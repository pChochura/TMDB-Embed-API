const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');
const {
  resolveCineTV,
  parseMp4Duration,
} = require('../providers/videogetter/tier3_vidrift');
const { durationMatchesRuntime } = require('../utils/streamValidator');

// Minimal MP4 header containing a version 0 mvhd box
function mp4Header(durationSec, timescale = 1000) {
  const buf = Buffer.alloc(64);
  buf.write('mvhd', 4, 'latin1');
  buf[8] = 0; // version
  buf.writeUInt32BE(timescale, 20);
  buf.writeUInt32BE(Math.round(durationSec * timescale), 24);
  return buf;
}

// Stub axios.get for CineTV, TMDB and the media file
function stubAxios({ name, runtime, fileMinutes }) {
  const original = axios.get;
  axios.get = async (url, options = {}) => {
    if (url.includes('api.themoviedb.org')) {
      return { data: { title: 'Brave', original_title: 'Brave', runtime } };
    }
    if (url.includes('/movie/62177')) {
      return { data: { id: '62177', name, url: 'http://cdn.example/vod/1044437330.mp4?wsSecret=x' } };
    }
    if (url.startsWith('http://cdn.example/')) {
      assert.match(options.headers.Range, /^bytes=/);
      return { data: mp4Header(fileMinutes * 60), headers: { 'content-range': 'bytes 0-63/1044437330' } };
    }
    throw new Error(`unexpected request ${url}`);
  };
  return () => { axios.get = original; };
}

test('CineTV match validation', async (t) => {
  const savedKey = process.env.TMDB_API_KEY;
  process.env.TMDB_API_KEY = 'test-key';
  t.after(() => {
    if (savedKey === undefined) delete process.env.TMDB_API_KEY;
    else process.env.TMDB_API_KEY = savedKey;
  });

  await t.test('parses mvhd durations', () => {
    assert.equal(parseMp4Duration(mp4Header(6753.5)), 6753.5);
    assert.equal(parseMp4Duration(Buffer.from('no movie header here')), null);
  });

  await t.test('duration tolerance is 5% short to 3 min long', () => {
    assert.equal(durationMatchesRuntime(112.6 * 60, 93), false);
    assert.equal(durationMatchesRuntime(137.7 * 60, 142), true);
    assert.equal(durationMatchesRuntime(81.5 * 60, 81), true);
    assert.equal(durationMatchesRuntime(null, 93), true);
    // "Love Sarah" (664035) answered with other films of a similar length
    assert.equal(durationMatchesRuntime(6055.6, 97), false);
    assert.equal(durationMatchesRuntime(5888, 97), true);
  });

  await t.test('rejects Brave (62177) when the file is a 112-minute film', async () => {
    const restore = stubAxios({ name: 'Brave', runtime: 93, fileMinutes: 112.6 });
    try {
      assert.equal(await resolveCineTV(62177, 'movie'), null);
    } finally {
      restore();
    }
  });

  await t.test('accepts Brave when the file duration fits the runtime', async () => {
    const restore = stubAxios({ name: 'Brave', runtime: 93, fileMinutes: 93.2 });
    try {
      const stream = await resolveCineTV(62177, 'movie');
      assert.equal(stream.source, 'cinetv');
      assert.equal(stream.title, 'Brave');
    } finally {
      restore();
    }
  });

  await t.test('rejects a different title', async () => {
    const restore = stubAxios({ name: 'Captain America: Brave New World', runtime: 93, fileMinutes: 93 });
    try {
      assert.equal(await resolveCineTV(62177, 'movie'), null);
    } finally {
      restore();
    }
  });
});
