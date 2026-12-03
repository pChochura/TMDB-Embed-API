const test = require('node:test');
const assert = require('node:assert/strict');
const {
  playbackHeadersForEmbed,
  resolveHosterStreamUrl,
  voe,
  streamwish,
  doodstream,
  mixdrop,
  streamtape
} = require('../utils/resolvers');

test('VOE resolver', async (t) => {
  const fixturePayload = 'DROH^^nJkp^^J117^^KSqy^^rJf1^^MQqW^^sJH4^^GHMZ^^BHkJ^^KJ48^^AIkc^^JHcy^^p11j^^GTc6^^oRk9^^GSqD^^CSOk^^GJ97^^FzM3^^FHcb^^omEU^^MmWd^^I2q9^^Z3OC^^sSyX^^M31W^^JzI5^^KSgq^^r1kK^^MKye^^AJD3^^FK1y^^BQk8^^KUqZ^^sJM2^^nmIC^^omun^^MUR4^^Jy15^^ZmIy^^oGuJ^^KKMS^^J2Ie^^n1gq^^rQqX^^KJ08^^sR85^^HRgz^^Z1IY^^MTkR^^oSWf^^JQIp^^sSx2^^MK1A^^sTt=';

  await t.test('decodes MoonGetter ROT13+Base64 fixture', () => {
    const decoded = voe.decodeVoePayload(fixturePayload);
    const parsed = JSON.parse(decoded);
    assert.strictEqual(parsed.source, 'https://cdn.example.com/engine/hls2-c/yo1xkhom61ev/master.m3u8?t=example&s=123');
  });

  await t.test('extractVoeFromHtml parses modern JSON script and ignores placeholder', () => {
    const html = `
      <script>var source='https://test-videos.co.uk/placeholder.mp4';</script>
      <SCRIPT type="application/json">
      ["${fixturePayload}"]
      </SCRIPT>
    `;
    const source = voe.extractVoeFromHtml(html);
    assert.strictEqual(source, 'https://cdn.example.com/engine/hls2-c/yo1xkhom61ev/master.m3u8?t=example&s=123');
  });

  await t.test('extractVoeFromHtml decodes legacy base64 hls source', () => {
    const legacyBase64 = Buffer.from('https://cdn.example.com/master.m3u8').toString('base64');
    const html = `<script>var sources = {'hls': '${legacyBase64}'};</script>`;
    const source = voe.extractVoeFromHtml(html);
    assert.strictEqual(source, 'https://cdn.example.com/master.m3u8');
  });

  await t.test('resolveVoeStreamUrl follows window.location redirect', async () => {
    const redirectHtml = `<html><script>window.location.href = 'https://voe.sx/e/redirected123';</script></html>`;
    const playerHtml = `<script type="application/json">["${fixturePayload}"]</script>`;

    const mockAxios = {
      get: async (url) => {
        if (url.includes('redirected123')) return { data: playerHtml };
        return { data: redirectHtml };
      }
    };

    const streamUrl = await voe.resolveVoeStreamUrl('https://voe.sx/e/init123', {
      axiosInstance: mockAxios,
      timeout: 1000
    });
    assert.strictEqual(streamUrl, 'https://cdn.example.com/engine/hls2-c/yo1xkhom61ev/master.m3u8?t=example&s=123');
  });
});

test('Streamwish resolver', async (t) => {
  await t.test('extractStreamwishFromHtml unpacks Dean Edwards packed JS', () => {
    const packedHtml = `<script type='text/javascript'>eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c]);return p}('var sources=[{file:"https://streamwish.cdn.net/hls/master.m3u8"}];',10,2,'sources|file'.split('|')))</script>`;
    const stream = streamwish.extractStreamwishFromHtml(packedHtml);
    assert.strictEqual(stream, 'https://streamwish.cdn.net/hls/master.m3u8');
  });

  await t.test('resolveStreamwishStreamUrl returns direct m3u8 stream', async () => {
    const packedHtml = `<script type='text/javascript'>eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c]);return p}('var sources=[{file:"https://streamwish.cdn.net/hls/live.m3u8"}];',10,2,'sources|file'.split('|')))</script>`;
    const mockAxios = {
      get: async () => ({ data: packedHtml })
    };

    const stream = await streamwish.resolveStreamwishStreamUrl('https://streamwish.to/e/sw123', {
      axiosInstance: mockAxios,
      timeout: 1000
    });
    assert.strictEqual(stream, 'https://streamwish.cdn.net/hls/live.m3u8');
  });
});

test('Doodstream resolver', async (t) => {
  const playerHtml = `
    <html>
      <head></head>
      <body>
        <script>
          $.get('/pass_md5/ab12cd/passcode', function() {});
          function makePlay() {
            return random + "?token=xyz123&expiry=" + Date.now();
          }
        </script>
      </body>
    </html>
  `;

  await t.test('extractDoodstreamConfig extracts endpoint and suffix', () => {
    const config = doodstream.extractDoodstreamConfig(playerHtml);
    assert.ok(config);
    assert.strictEqual(config.endpoint, '/pass_md5/ab12cd/passcode');
    assert.strictEqual(config.suffix, '?token=xyz123&expiry=');
    assert.strictEqual(config.usesSeconds, false);
  });

  await t.test('resolveDoodstreamStreamUrl fetches pass endpoint and appends token', async () => {
    const mockAxios = {
      get: async (url) => {
        if (url.includes('/pass_md5/')) {
          return { data: 'https://video-server.doodstream.co/video.mp4' };
        }
        return { data: playerHtml, request: { res: { responseUrl: 'https://doodstream.com/e/dood123' } } };
      }
    };

    const stream = await doodstream.resolveDoodstreamStreamUrl('https://doodstream.com/e/dood123', {
      axiosInstance: mockAxios,
      timeout: 1000
    });
    assert.match(stream, /^https:\/\/video-server\.doodstream\.co\/video\.mp4[a-zA-Z0-9]{10}\?token=xyz123&expiry=\d+$/);
  });
});

test('Mixdrop resolver', async (t) => {
  await t.test('extractMixdropFromHtml unpacks wurl parameter', () => {
    const packedHtml = `<script type='text/javascript'>eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c]);return p}('MDCore.wurl="//s-delivery.mixdrop.co/v/abc123.mp4";',10,2,'MDCore|wurl'.split('|')))</script>`;
    const stream = mixdrop.extractMixdropFromHtml(packedHtml);
    assert.strictEqual(stream, 'https://s-delivery.mixdrop.co/v/abc123.mp4');
  });

  await t.test('resolveMixdropStreamUrl converts /f/ to /e/ and resolves mp4', async () => {
    const packedHtml = `<script type='text/javascript'>eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c]);return p}('MDCore.wurl="//s-delivery.mixdrop.co/v/abc123.mp4";',10,2,'MDCore|wurl'.split('|')))</script>`;
    let requestedUrl = '';
    const mockAxios = {
      get: async (url) => {
        requestedUrl = url;
        return { data: packedHtml };
      }
    };

    const stream = await mixdrop.resolveMixdropStreamUrl('https://mixdrop.co/f/file123', {
      axiosInstance: mockAxios,
      timeout: 1000
    });
    assert.strictEqual(requestedUrl, 'https://mixdrop.co/e/file123');
    assert.strictEqual(stream, 'https://s-delivery.mixdrop.co/v/abc123.mp4');
  });
});

test('Streamtape resolver', async (t) => {
  const streamtapeHtml = `
    <div id="robotlink" style="display:none;">//streamtape.com/get_video?id=tape123&token=old</div>
    <script>
      document.getElementById('robotlink').innerHTML = 'xyz-new-token-456';
    </script>
  `;

  await t.test('extractStreamtapeFromHtml combines robotlink div and script token', () => {
    const stream = streamtape.extractStreamtapeFromHtml(streamtapeHtml);
    assert.strictEqual(stream, 'https://streamtape.com/get_video?id=tape123&token=xyz-new-token-456');
  });

  await t.test('resolveStreamtapeStreamUrl resolves video stream', async () => {
    const mockAxios = {
      get: async () => ({ data: streamtapeHtml })
    };

    const stream = await streamtape.resolveStreamtapeStreamUrl('https://streamtape.com/e/tape123', {
      axiosInstance: mockAxios,
      timeout: 1000
    });
    assert.strictEqual(stream, 'https://streamtape.com/get_video?id=tape123&token=xyz-new-token-456');
  });
});

test('Unified resolveHosterStreamUrl routing', async (t) => {
  const mockAxios = {
    get: async (url) => {
      if (url.includes('streamwish')) {
        return {
          data: `<script type='text/javascript'>eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c]);return p}('var sources=[{file:"https://cdn.streamwish.net/master.m3u8"}];',10,2,'sources|file'.split('|')))</script>`
        };
      }
      return { data: '' };
    }
  };

  await t.test('routes Streamwish embed URL automatically', async () => {
    const stream = await resolveHosterStreamUrl('https://streamwish.to/e/testwish', {
      axiosInstance: mockAxios,
      timeout: 1000
    });
    assert.strictEqual(stream, 'https://cdn.streamwish.net/master.m3u8');
  });

  await t.test('passes through non-hoster or direct media URLs', async () => {
    assert.strictEqual(await resolveHosterStreamUrl('https://example.com/video.m3u8'), 'https://example.com/video.m3u8');
    assert.strictEqual(await resolveHosterStreamUrl('https://unknown-hoster.com/embed/123'), 'https://unknown-hoster.com/embed/123');
  });
});

test('playbackHeadersForEmbed keeps Referer on the embed host', () => {
  const byse = playbackHeadersForEmbed('https://bysesukior.com/e/abc123');
  assert.equal(byse.Referer, 'https://bysesukior.com/');
  assert.equal(byse.Origin, 'https://bysesukior.com');

  const vidneo = playbackHeadersForEmbed('https://vidneo.cc/e/xyz');
  assert.equal(vidneo.Referer, 'https://vidneo.cc/');
  assert.equal(vidneo.Origin, 'https://vidneo.cc');
});
