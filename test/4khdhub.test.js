const test = require('node:test');
const assert = require('node:assert');
const { unwrapHbPlayUrl, isPixeldrainBlockedResponse } = require('../providers/4khdhub');

test('isPixeldrainBlockedResponse flags hotlink and error responses', () => {
  const hotlink = '{"success":false,"value":"hotlink_detected","message":"We have detected the use of hotlinking"}';
  assert.strictEqual(isPixeldrainBlockedResponse(200, 'application/json', hotlink), true);
  assert.strictEqual(isPixeldrainBlockedResponse(403, 'application/json; charset=utf-8', hotlink), true);
  assert.strictEqual(isPixeldrainBlockedResponse(403, 'video/x-matroska', ''), true);
  assert.strictEqual(isPixeldrainBlockedResponse(200, 'text/html', '<html>'), true);
});

test('isPixeldrainBlockedResponse accepts real file responses', () => {
  assert.strictEqual(isPixeldrainBlockedResponse(206, 'video/x-matroska', '\x1aE\xdf\xa3'), false);
  assert.strictEqual(isPixeldrainBlockedResponse(200, 'application/octet-stream', 'binary'), false);
});

const b64 = (s) => Buffer.from(s, 'utf-8').toString('base64');

const R2_URL =
  'https://701ab416771ea1b49a24683d35a33206.r2.cloudflarestorage.com/hub/Clayface.2026.2160p.AMZN.WEB-DL.mkv' +
  '?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Expires=18000&X-Amz-SignedHeaders=host&X-Amz-Signature=abc';
const FILENAME = 'Clayface.2026.2160p.AMZN.WEB-DL.mkv';

test('unwrapHbPlayUrl returns the direct URL, mime and filename', () => {
  const wrapped =
    `https://hbplay.pages.dev/?u=${b64(R2_URL)}&m=${b64('video/x-matroska')}&t=${b64(FILENAME)}`;
  const result = unwrapHbPlayUrl(wrapped);
  assert.strictEqual(result.url, R2_URL);
  assert.strictEqual(result.mime, 'video/x-matroska');
  assert.strictEqual(result.filename, FILENAME);
});

test('unwrapHbPlayUrl handles URL-safe and unpadded base64', () => {
  const urlSafe = b64(R2_URL).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const result = unwrapHbPlayUrl(`https://hbplay.pages.dev/?u=${urlSafe}`);
  assert.strictEqual(result.url, R2_URL);
  assert.strictEqual(result.mime, null);
  assert.strictEqual(result.filename, null);
});

test('unwrapHbPlayUrl leaves other URLs unchanged', () => {
  for (const url of [
    'https://pixeldrain.dev/api/file/aYwxqpQZ',
    `https://example.com/?u=${b64(R2_URL)}`,
    'not a url',
    '',
    null,
  ]) {
    assert.strictEqual(unwrapHbPlayUrl(url).url, url);
  }
});

test('unwrapHbPlayUrl leaves malformed or non-https payloads unchanged', () => {
  const cases = [
    'https://hbplay.pages.dev/',
    'https://hbplay.pages.dev/?u=%%%not-base64%%%',
    `https://hbplay.pages.dev/?u=${b64('http://insecure.example/file.mkv')}`,
    `https://hbplay.pages.dev/?u=${b64('just some text')}`,
  ];
  for (const url of cases) {
    assert.strictEqual(unwrapHbPlayUrl(url).url, url);
  }
});
