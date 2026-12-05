const test = require('node:test');
const assert = require('node:assert/strict');
const { buildEmbedUrl: buildVidsrcEmbedUrl } = require('../providers/vidsrc');
const { buildEmbedUrl: buildVidfastEmbedUrl } = require('../providers/vidfast');
const { buildEmbedUrl: buildVidnestEmbedUrl } = require('../providers/vidnest');
const { buildEmbedUrl: buildVidcoreEmbedUrl } = require('../providers/vidcore');
const { decryptCustomBase64 } = require('../providers/vidnest');
const { listProviders, getProvider } = require('../providers/registry');

test('embed providers build exact movie and TV URLs', () => {
  assert.equal(buildVidsrcEmbedUrl(550, 'movie'), 'https://vsembed.ru/embed/movie?tmdb=550');
  assert.equal(buildVidsrcEmbedUrl(1399, 'tv', 1, 2), 'https://vsembed.ru/embed/tv?tmdb=1399&season=1&episode=2');
  assert.equal(buildVidfastEmbedUrl(550, 'movie'), 'https://vidfast.vc/movie/550?autoPlay=true');
  assert.equal(buildVidfastEmbedUrl(1399, 'tv', 1, 2), 'https://vidfast.vc/tv/1399/1/2?autoPlay=true');
  assert.equal(buildVidnestEmbedUrl(550, 'movie'), 'https://vidnest.fun/movie/550');
  assert.equal(buildVidnestEmbedUrl(1399, 'tv', 1, 2), 'https://vidnest.fun/tv/1399/1/2');
  assert.equal(buildVidcoreEmbedUrl(550, 'movie'), 'https://vidcore.io/movie/550?autoPlay=true');
  assert.equal(buildVidcoreEmbedUrl(1399, 'tv', 1, 2), 'https://vidcore.io/tv/1399/1/2?autoPlay=true');
});

test('VidNest custom Base64 substitution decrypts standard Base64 payloads', () => {
  const standard = Buffer.from('{"streams":[]}', 'utf8').toString('base64');
  const customAlphabet = 'RB0fpH8ZEyVLkv7c2i6MAJ5u3IKFDxlS1NTsnGaqmXYdUrtzjwObCgQP94hoeW+/=';
  const standardAlphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
  let encoded = '';
  for (const char of standard) {
    const index = standardAlphabet.indexOf(char);
    encoded += index >= 0 ? customAlphabet[index] : char;
  }
  assert.equal(decryptCustomBase64(encoded), '{"streams":[]}');
});

test('registry exposes new embed providers', () => {
  const names = listProviders().map(provider => provider.name);
  assert.ok(names.includes('vidsrc'));
  assert.ok(names.includes('vidfast'));
  assert.ok(names.includes('vidnest'));

  assert.equal(getProvider('vidsrc').enabled, true);
  assert.equal(getProvider('vidnest').enabled, true);
});
