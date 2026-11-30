const test = require('node:test');
const assert = require('node:assert/strict');
const {
  solveByseProofOfWork,
  decodeBysePlayback,
  resolveFilemoonStreamUrl,
  extractFilemoon,
  extractVideoId,
  isByseFrontend
} = require('../utils/resolvers/filemoon');

test('Filemoon / Byse proof of work solver', async (t) => {
  await t.test('matches MoonGetter public player fixture', () => {
    assert.strictEqual(solveByseProofOfWork('validation-fixture', 8, 170), '169');
    assert.strictEqual(solveByseProofOfWork('validation-fixture', 8, 169), null);
  });

  await t.test('rejects invalid or unbounded inputs', () => {
    assert.throws(() => solveByseProofOfWork('', 8), /Invalid Byse nonce/);
    assert.throws(() => solveByseProofOfWork('validation-fixture', 25), /Invalid Byse difficulty/);
    assert.throws(() => solveByseProofOfWork('validation-fixture', -1), /Invalid Byse difficulty/);
    assert.throws(() => solveByseProofOfWork('invalid-non-ascii-żółw', 8), /Nonce must be ASCII/);
  });
});

test('Filemoon / Byse playback decoding', async (t) => {
  const fixture = {
    algorithm: 'AES-256-GCM',
    key_parts: [
      'AAECAwQFBgcICQoLDA0ODw', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA',
      'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA',
      'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'EBESExQVFhcYGRobHB0eHw'
    ],
    version: '1',
    iv: 'BwcHBwcHBwcHBwcH',
    payload: 'dEjVMxp9tJG1vynb-3OB6c1-t1Hgg_VpjYFx1WGmU3ZXKJRQ4i-ZvW-f0omnZfdLiD2La_mDbGLwjb6WFMjm0n-HkUL5pEOiLa9eL4msZrSgFjNQxsIuGoJKAjkdVWups9LywaR69v0AGc3yED947eDDrA'
  };

  await t.test('authenticates and selects versioned key parts matching MoonGetter fixture', () => {
    const result = decodeBysePlayback(fixture);
    assert.ok(result && Array.isArray(result.sources));
    assert.strictEqual(result.sources[0].url, 'https://example.com/master.m3u8');
  });

  await t.test('rejects modified or tampered payload', () => {
    const tampered = {
      ...fixture,
      payload: 'A' + fixture.payload.slice(1)
    };
    assert.throws(() => decodeBysePlayback(tampered));
  });

  await t.test('rejects unsupported encryption algorithm', () => {
    assert.throws(() => decodeBysePlayback({ ...fixture, algorithm: 'DES' }), /Unsupported Byse encryption/);
  });
});

test('Filemoon URL & HTML helpers', async (t) => {
  await t.test('extractVideoId handles various URL structures', () => {
    assert.strictEqual(extractVideoId('https://bysekoze.com/e/18zevmdbrhpy/Heads_of_State_2025_MULT'), '18zevmdbrhpy');
    assert.strictEqual(extractVideoId('https://filemoon.sx/e/18zevmdbrhpy'), '18zevmdbrhpy');
    assert.strictEqual(extractVideoId('https://streamlyplayero.online/e/test_video-123'), 'test_video-123');
    assert.strictEqual(extractVideoId('https://example.com/other/path'), null);
  });

  await t.test('isByseFrontend detects Byse embed HTML', () => {
    assert.strictEqual(isByseFrontend('<title>Byse Frontend</title>'), true);
    assert.strictEqual(isByseFrontend('<div id="root" class="video-embed-mode"></div>'), true);
    assert.strictEqual(isByseFrontend('<html><body>Ordinary player</body></html>'), false);
  });
});

test('resolveFilemoonStreamUrl end-to-end resolution', async (t) => {
  await t.test('extracts legacy packed JS stream', async () => {
    const packedHtml = `<html><head><script type='text/javascript'>eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c]);return p}('var sources=[{file:"https://edge.legacy.com/hls/master.m3u8"}];',10,2,'sources|file'.split('|')))</script></head><body></body></html>`;

    const mockAxios = {
      get: async () => ({ data: packedHtml })
    };

    const resolved = await resolveFilemoonStreamUrl('https://filemoon.sx/e/legacy123', {
      axiosInstance: mockAxios,
      timeout: 1000
    });

    assert.strictEqual(resolved, 'https://edge.legacy.com/hls/master.m3u8');
  });

  await t.test('resolves Byse challenge and decrypts playback with mock flow', async () => {
    const fixturePayload = {
      algorithm: 'AES-256-GCM',
      key_parts: [
        'AAECAwQFBgcICQoLDA0ODw', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA',
        'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA',
        'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'EBESExQVFhcYGRobHB0eHw'
      ],
      version: '1',
      iv: 'BwcHBwcHBwcHBwcH',
      payload: 'dEjVMxp9tJG1vynb-3OB6c1-t1Hgg_VpjYFx1WGmU3ZXKJRQ4i-ZvW-f0omnZfdLiD2La_mDbGLwjb6WFMjm0n-HkUL5pEOiLa9eL4msZrSgFjNQxsIuGoJKAjkdVWups9LywaR69v0AGc3yED947eDDrA'
    };

    const mockAxios = {
      get: async () => ({
        data: '<!doctype html><html><head><title>Byse Frontend</title></head><body><div id="root"></div></body></html>'
      }),
      post: async (url, body) => {
        if (url.includes('/captcha/verify')) {
          return { data: { status: 'ok', token: 'mock-verify-token' } };
        }
        if (url.includes('/captcha')) {
          return {
            data: {
              pow_nonce: 'validation-fixture',
              pow_difficulty: 8,
              pow_token: 'mock-pow-token'
            }
          };
        }
        if (url.includes('/playback')) {
          return {
            data: {
              playback: fixturePayload
            }
          };
        }
        throw new Error(`Unexpected post url: ${url}`);
      }
    };

    const resolved = await resolveFilemoonStreamUrl('https://bysekoze.com/e/mockvid123', {
      axiosInstance: mockAxios,
      timeout: 2000
    });

    assert.strictEqual(resolved, 'https://example.com/master.m3u8');

    // extractFilemoon returns structured payload
    const extracted = await extractFilemoon('https://bysekoze.com/e/mockvid123', {
      axiosInstance: mockAxios,
      timeout: 2000
    });
    assert.ok(extracted && extracted.m3u8 === 'https://example.com/master.m3u8');
    assert.strictEqual(extracted.headers.Referer, 'https://bysekoze.com/e/mockvid123');
  });

  await t.test('resolves wrapper iframe to Byse embed', async () => {
    const fixturePayload = {
      algorithm: 'AES-256-GCM',
      key_parts: [
        'AAECAwQFBgcICQoLDA0ODw', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA',
        'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA',
        'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'AA', 'EBESExQVFhcYGRobHB0eHw'
      ],
      version: '1',
      iv: 'BwcHBwcHBwcHBwcH',
      payload: 'dEjVMxp9tJG1vynb-3OB6c1-t1Hgg_VpjYFx1WGmU3ZXKJRQ4i-ZvW-f0omnZfdLiD2La_mDbGLwjb6WFMjm0n-HkUL5pEOiLa9eL4msZrSgFjNQxsIuGoJKAjkdVWups9LywaR69v0AGc3yED947eDDrA'
    };

    const mockAxios = {
      get: async (url) => {
        if (url.includes('streamlyplayero.online')) {
          return {
            data: '<html><body><iframe src="https://bysekoze.com/e/nestedvid456"></iframe></body></html>'
          };
        }
        return {
          data: '<!doctype html><html><head><title>Byse Frontend</title></head><body><div id="root"></div></body></html>'
        };
      },
      post: async (url) => {
        if (url.includes('/captcha/verify')) {
          return { data: { status: 'ok', token: 'mock-verify-token-2' } };
        }
        if (url.includes('/captcha')) {
          return {
            data: {
              pow_nonce: 'validation-fixture',
              pow_difficulty: 8,
              pow_token: 'mock-pow-token-2'
            }
          };
        }
        if (url.includes('/playback')) {
          return {
            data: {
              playback: fixturePayload
            }
          };
        }
        throw new Error(`Unexpected post url: ${url}`);
      }
    };

    const resolved = await resolveFilemoonStreamUrl('https://streamlyplayero.online/e/nestedvid456/Some_Movie', {
      axiosInstance: mockAxios,
      timeout: 2000
    });

    assert.strictEqual(resolved, 'https://example.com/master.m3u8');
  });

  await t.test('falls back gracefully to embed URL on network failure', async () => {
    const mockAxios = {
      get: async () => { throw new Error('Network error'); }
    };
    const fallback = await resolveFilemoonStreamUrl('https://filemoon.sx/e/broken999', {
      axiosInstance: mockAxios,
      timeout: 1000
    });
    assert.strictEqual(fallback, 'https://filemoon.sx/e/broken999');
  });
});

test('Filemoon / SprintCDN M3U8 proxy rewriting', async (t) => {
  const { rewriteM3u8 } = require('../proxy/proxyServer');

  await t.test('rewrites master playlist media, iframes, and sub-playlists to m3u8-proxy', () => {
    const masterM3u8 = `#EXTM3U
#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio0",NAME="Polski",LANGUAGE="pl",URI="https://edge2-waw-sprintcdn.r66nv9ed.com/hls/audio.m3u8"
#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs0",NAME="Polski",LANGUAGE="pl",URI="https://edge2-waw-sprintcdn.r66nv9ed.com/hls/sub.m3u8"
#EXT-X-STREAM-INF:BANDWIDTH=3000000,RESOLUTION=1920x1080
https://edge2-waw-sprintcdn.r66nv9ed.com/hls/video.m3u8`;

    const rewritten = rewriteM3u8(masterM3u8, 'https://edge2-waw-sprintcdn.r66nv9ed.com/hls/master.m3u8', 'http://127.0.0.1:8787', {});

    assert.ok(rewritten.includes('URI="http://127.0.0.1:8787/m3u8-proxy?url=https%3A%2F%2Fedge2-waw-sprintcdn.r66nv9ed.com%2Fhls%2Faudio.m3u8'));
    assert.ok(rewritten.includes('URI="http://127.0.0.1:8787/m3u8-proxy?url=https%3A%2F%2Fedge2-waw-sprintcdn.r66nv9ed.com%2Fhls%2Fsub.m3u8'));
    assert.ok(rewritten.includes('http://127.0.0.1:8787/m3u8-proxy?url=https%3A%2F%2Fedge2-waw-sprintcdn.r66nv9ed.com%2Fhls%2Fvideo.m3u8'));
  });

  await t.test('rewrites media chunks (TS and VTT) and initialization map to ts-proxy', () => {
    const subM3u8 = `#EXTM3U
#EXT-X-TARGETDURATION:10
#EXT-X-MAP:URI="https://usa7-a3-01-1.shegu.net/video/51040/video_1080p_init.mp4?KEY1=test"
#EXTINF:10.0,
seg-1.ts
#EXTINF:10.0,
https://edge2-waw-sprintcdn.r66nv9ed.com/hls/seg-2.vtt`;

    const rewritten = rewriteM3u8(subM3u8, 'https://edge2-waw-sprintcdn.r66nv9ed.com/hls/video.m3u8', 'http://127.0.0.1:8787', {});

    assert.ok(rewritten.includes('URI="http://127.0.0.1:8787/ts-proxy?url=https%3A%2F%2Fusa7-a3-01-1.shegu.net%2Fvideo%2F51040%2Fvideo_1080p_init.mp4%3FKEY1%3Dtest'));
    assert.ok(rewritten.includes('http://127.0.0.1:8787/ts-proxy?url=https%3A%2F%2Fedge2-waw-sprintcdn.r66nv9ed.com%2Fhls%2Fseg-1.ts'));
    assert.ok(rewritten.includes('http://127.0.0.1:8787/ts-proxy?url=https%3A%2F%2Fedge2-waw-sprintcdn.r66nv9ed.com%2Fhls%2Fseg-2.vtt'));
  });
});
