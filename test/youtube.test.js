const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { NewPipe } = require('../utils/newpipe');
const { requireSignedProxy } = require('../proxy/proxyServer');
const { parseVideoId, proxyStreams } = require('../routes/youtube');

const WORKER = [process.execPath, path.join(__dirname, 'fixtures', 'newpipe-worker.js')];

function start(t, command = WORKER, timeoutMs) {
  const newPipe = new NewPipe(command, timeoutMs);
  t.after(() => newPipe.stop());
  return newPipe;
}

test('finds the video id in every kind of YouTube link', () => {
  for (const link of [
    'zSWdZVtXT7E',
    'https://www.youtube.com/watch?v=zSWdZVtXT7E&t=10',
    'https://m.youtube.com/watch?v=zSWdZVtXT7E',
    'https://youtu.be/zSWdZVtXT7E?si=x',
    'https://www.youtube.com/shorts/zSWdZVtXT7E',
    'https://www.youtube-nocookie.com/embed/zSWdZVtXT7E'
  ]) assert.equal(parseVideoId(link), 'zSWdZVtXT7E', link);
  for (const link of [undefined, ['zSWdZVtXT7E'], '', 'short', 'https://youtube.com/', 'https://youtu.be/',
    'https://evil.test/watch?v=zSWdZVtXT7E', 'https://youtube.com.evil.test/watch?v=zSWdZVtXT7E',
    'https://youtube.com/watch?v=../../../etc']) assert.equal(parseVideoId(link), null, String(link));
});

test('answers go to the request they belong to', async t => {
  const newPipe = start(t);
  const [slow, fast] = await Promise.all([newPipe.extract('slow'), newPipe.extract('fast')]);
  assert.equal(slow.title, 'slow');
  assert.equal(fast.title, 'fast');
  assert.equal(slow.pid, fast.pid);
});

test('a video is extracted once, a failure is not remembered', async t => {
  const newPipe = start(t);
  const [a, b] = await Promise.all([newPipe.extract('slow'), newPipe.extract('slow')]);
  assert.equal(a.request, b.request);
  assert.equal((await newPipe.extract('slow')).request, a.request);
  await assert.rejects(newPipe.extract('missing'), { code: 'VIDEO_UNAVAILABLE' });
  await assert.rejects(newPipe.extract('missing'), { code: 'VIDEO_UNAVAILABLE' });
  assert.equal(newPipe.nextId, 4);
});

test('a crashed or stuck worker fails its requests and is replaced', async t => {
  const newPipe = start(t, WORKER, 1000);
  await assert.rejects(newPipe.extract('crash'), { code: 'EXTRACTION_FAILED' });
  const { pid } = await newPipe.extract('one');
  await assert.rejects(newPipe.extract('hang'), { code: 'EXTRACTION_TIMEOUT' });
  assert.notEqual((await newPipe.extract('two')).pid, pid);
});

test('reports a missing Java', async t => {
  await assert.rejects(start(t, ['no-such-java']).extract('one'), { code: 'NEWPIPE_UNAVAILABLE' });
});

test('stream links lead through the signed proxy', () => {
  const stream = url => [{ url, quality: '720p' }];
  const result = proxyStreams({ title: 'T', video: stream('https://a.test/v'), muxed: [],
    audio: stream('https://a.test/a'), subtitles: stream('https://a.test/s') }, 'http://api.test');
  assert.equal(result.title, 'T');
  assert.equal(result.video[0].quality, '720p');
  for (const [list, route] of [['video', '/ts-proxy'], ['audio', '/ts-proxy'], ['subtitles', '/sub-proxy']]) {
    const url = new URL(result[list][0].url);
    assert.equal(url.pathname, route);
    let accepted = false;
    requireSignedProxy({ baseUrl: route, query: Object.fromEntries(url.searchParams) }, null, () => { accepted = true; });
    assert.ok(accepted);
  }
});
