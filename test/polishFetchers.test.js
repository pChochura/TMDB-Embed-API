const test = require('node:test');
const assert = require('node:assert/strict');
const {
  deburrPolish,
  cleanColonTitle,
  normalizePolish,
  matchesQuery,
  pickMatches, matchesUpload
} = require('../utils/polishMatcher');
const {
  parseSearchResponse: parseBajeczkiSearch,
  parseEmbedUrls: parseBajeczkiEmbeds,
  detectBajeczkiAudioTag,
  searchBajeczki24
} = require('../providers/polish/bajeczki24');
const {
  extractBootstrapData,
  detectObejrzyjAudioTag,
  findBestObejrzyjItem,
  searchObejrzyj
} = require('../providers/polish/obejrzyj');
const {
  mapPremiumsmartVideos,
  searchPremiumsmart
} = require('../providers/polish/premiumsmart');
const { getPolishStreams, resolveCdaStreamUrl, resolveVidneoStreamUrl, resolveFilemoonStreamUrl, scrapeCDA, scrapeVider, parseViderSearchResults } = require('../providers/polish');
const { extractVidneo } = require('../utils/resolvers/vidneo');
const { config } = require('../utils/config');

test('polishMatcher cleanColonTitle, normalizePolish, and matchesQuery operate correctly', () => {
  // 1. cleanColonTitle
  assert.equal(cleanColonTitle('Kraina lodu: Przygoda Olafa'), 'Kraina lodu');
  assert.equal(cleanColonTitle('Psi Patrol: Film (2021)'), 'Psi Patrol');
  assert.equal(cleanColonTitle('Shrek'), 'Shrek');

  // 2. normalizePolish
  assert.equal(normalizePolish('Wiedźmin: Zmora Wilka'), 'wiedzmin zmora wilka');
  assert.equal(normalizePolish('Królewna Śnieżka'), 'krolewna sniezka');

  // 3. matchesQuery word boundary matching
  assert.ok(matchesQuery('Dune: Part Two', 'Dune'));
  assert.ok(matchesQuery('Diuna (2021)', 'Diuna'));
  assert.ok(matchesQuery('Kraina lodu', 'Kraina lodu'));
  // Must NOT match accidental substring without word boundary
  assert.equal(matchesQuery('Zdunek i przyjaciele', 'Dune'), false);
  assert.equal(matchesQuery('Cudowne lata', 'Dune'), false);
});

test('polishMatcher pickMatches keeps only the requested title, allows ±1 year, and trusts IDs', () => {
  const candidates = [
    { title: 'Diuna: Część druga', year: '2024' },
    { title: 'Diuna', year: '2021' },
    { title: 'Diuna: Powrót legendy', year: '2025' },
    { title: 'Diuna Klasyk', year: '1984' }
  ];

  const part2 = pickMatches(candidates, { title: 'Diuna: Część druga', year: '2024' });
  assert.deepEqual(part2.map((m) => m.year), ['2024']);

  // Exact year match (2021)
  const match2021 = pickMatches(candidates, { title: 'Diuna', year: '2021' });
  assert.equal(match2021[0].year, '2021');
  assert.equal(match2021[0].title, 'Diuna');

  // A lone hit from another year is a different title; an unknown year is kept
  assert.deepEqual(pickMatches([{ title: 'Spirited Away', year: 2001 }], { title: 'Spirited', year: '2022' }), []);
  assert.equal(pickMatches([{ title: 'Spirited' }], { title: 'Spirited', year: '2022' }).length, 1);

  // A sibling film released a year apart must not stand in for a missing one
  const towers = { name: 'Władca Pierścieni: Dwie wieże', year: 2002, tmdb_id: 121 };
  const fellowship = { title: 'Władca Pierścieni: Drużyna Pierścienia', year: 2001 };
  assert.deepEqual(pickMatches([towers], fellowship), []);
  assert.deepEqual(pickMatches([towers], { title: 'Two Towers', tmdbId: 121 }), [towers]);
  assert.deepEqual(pickMatches([{ name: 'Diuna', tmdb_id: 1 }], { title: 'Diuna', tmdbId: 2 }), []);
});

test('matchesUpload tells the requested movie from other uploads', () => {
  const check = (query, accepted, rejected) => {
    for (const title of accepted) assert.equal(matchesUpload(query, { title }), true, `should accept: ${title}`);
    for (const title of rejected) assert.equal(matchesUpload(query, { title }), false, `should reject: ${title}`);
  };

  check({ title: 'Kiler', originalTitle: 'Kiler', year: 1997, type: 'movie' }, [
    '[PL Lektor] Kiler Cały film PL - Auto',
    '[PL Lektor] Kiler [Rekonstrukcja HD] film PL - 720p',
    'Kiler.1997.PL.1080p.BluRay.x264-GRUPA',
    '1997 Kiler'
  ], [
    '[PL Lektor] Kiler-ów 2-óch - Auto',
    '[PL Lektor] Kiler-ów 2-óch [Rekonstrukcja HD] film PL - 720p',
    'Kiler ow 2 och Kilerow Dwoch 1999 Polski Film',
    'Kiler 2',
    'Kiler Wymiatacz (lektor PL) - 480p',
    'Kiler S01E02',
    'Kontakt (1997) lektor pl'
  ]);

  check({ title: 'Kiler-ów 2-óch', year: 1999, type: 'movie' },
    ['Kiler-ów 2-óch', 'Kiler-ow 2 och 1999', 'Kiler-ów 2-óch / Kilerów Dwóch (1999) [PL]'],
    ['Kiler Cały film PL', 'Kiler 1997']);

  check({ title: 'Władca Pierścieni: Drużyna Pierścienia', originalTitle: 'The Lord of the Rings: The Fellowship of the Ring', year: 2001, type: 'movie' }, [
    'Wladca Pierscieni Druzyna Pierscienia lektor',
    'Władca Pierścieni Drużyna Pierścienia / The Lord of the Rings The Fellowship of the Ring PL'
  ], ['Władca Pierścieni Dwie wieże', 'Władca Pierścieni Wojna Rohirrimów', 'The Lord of the Rings Ep3 Extended']);

  check({ title: 'Diuna', originalTitle: 'Dune', year: 2021, type: 'movie' },
    ['Dune 2021 3D 1080p BluRay DTS-p78 (2)', 'Diuna [2021 PL]'],
    ['Diuna: Część druga (2024)', 'Diuna 1984']);
  check({ title: 'Blade Runner 2049', year: 2017, type: 'movie' },
    ['Blade Runner 2049 Lektor PL', 'Blade Runner 2049 (2017)'], ['Blade Runner 1982']);
});

test('matchesUpload reads the series name around the episode marker', () => {
  const query = { title: 'Czarodziejki', originalTitle: 'Charmed', type: 'series', season: 5, episode: 17 };
  for (const title of ['17 Czarodziejki_S05E17 _ Lektor PL', 'Charmed 5x17 Tytuł odcinka', 'Czarodziejki sezon 5 odcinek 17', 'S05E17 Czarodziejki']) {
    assert.equal(matchesUpload(query, { title }), true, title);
  }
  for (const title of ['Czarodziejki S05E16', 'Czarodziejki sezon 4 odcinek 17', 'Xena S05E17 Lektor PL']) {
    assert.equal(matchesUpload(query, { title }), false, title);
  }
});

test('bajeczki24 parses Meilisearch hits and extracts embed URLs accurately', () => {
  const mockApiHits = {
    hits: [
      {
        title: 'Kraina lodu',
        releaseYear: 2013,
        path: '/filmy/animowane/kraina-lodu/'
      },
      {
        title: 'Psi Patrol',
        releaseYear: 2013,
        path: '/seriale/animowane/psi-patrol/'
      },
      {
        title: 'Ignored Path',
        path: '/news/article/'
      }
    ]
  };

  const parsed = parseBajeczkiSearch(mockApiHits);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].type, 'movie');
  assert.equal(parsed[0].url, 'https://bajeczki24.pl/filmy/animowane/kraina-lodu/');
  assert.equal(parsed[1].type, 'tv');

  const mockHtml = `
    <html>
      <body>
        <div class="video-container">
          <iframe src="//bysesukior.com/e/abc1234xyz" allowfullscreen></iframe>
        </div>
      </body>
    </html>
  `;
  const embeds = parseBajeczkiEmbeds(mockHtml);
  assert.equal(embeds.length, 1);
  assert.equal(embeds[0], 'https://bysesukior.com/e/abc1234xyz');
});

test('bajeczki24 searchBajeczki24 executes search and maps streams with mock axiosInstance', async () => {
  const mockAxios = {
    post: async () => ({
      data: {
        hits: [
          {
            title: 'Shrek',
            releaseYear: 2001,
            path: '/filmy/animowane/shrek/'
          }
        ]
      }
    }),
    get: async () => ({
      data: '<html><iframe src="https://bysesukior.com/e/shrek123"></iframe></html>'
    })
  };

  const streams = await searchBajeczki24(
    { title: 'Shrek', polishTitle: 'Shrek', year: 2001, type: 'movie' },
    { axiosInstance: mockAxios }
  );

  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, 'Polish [Bajeczki24]');
  assert.ok(streams[0].title.includes('[PL Dubbing]'));
  assert.equal(streams[0].url, 'https://bysesukior.com/e/shrek123');
  assert.equal(streams[0].quality, '1080p');
});

test('bajeczki24 searches non-kids content and detects [PL Lektor] audio tag', async () => {
  const mockAxios = {
    post: async () => ({
      data: {
        hits: [
          {
            title: 'Gladiator',
            releaseYear: 2000,
            path: '/filmy/akcja/gladiator/',
            categories: ['Akcja', 'Dramat']
          }
        ]
      }
    }),
    get: async () => ({
      data: '<html><iframe src="https://bysesukior.com/e/gladiator123"></iframe></html>'
    })
  };

  const streams = await searchBajeczki24(
    { title: 'Gladiator', polishTitle: 'Gladiator', year: 2000, type: 'movie' },
    { axiosInstance: mockAxios, isKidsOrAnimation: false }
  );

  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, 'Polish [Bajeczki24]');
  assert.ok(streams[0].title.includes('[PL Lektor]'));
  assert.equal(streams[0].url, 'https://bysesukior.com/e/gladiator123');
});

test('polish provider honors the Bajeczki24 configuration and context override', async () => {
  const previous = config.enableBajeczki24;
  let searches = 0;
  const axiosInstance = {
    post: async url => {
      if (url === 'https://api.bajeczki24.pl/radar/v1/multi-search') {
        searches++;
        return { data: { hits: [{ title: 'Shrek', releaseYear: 2001, path: '/filmy/animowane/shrek/' }] } };
      }
      return { data: {} };
    },
    get: async url => ({
      data: url.startsWith('https://bajeczki24.pl/')
        ? '<iframe src="https://example.com/shrek.m3u8"></iframe>'
        : ''
    })
  };
  const ctx = { title: 'Shrek', year: 2001, axiosInstance, polishBridgeUrls: [] };
  try {
    config.enableBajeczki24 = false;
    await getPolishStreams(null, 'movie', null, null, ctx);
    assert.equal(searches, 0);

    config.enableBajeczki24 = true;
    const streams = await getPolishStreams(null, 'movie', null, null, ctx);
    assert.equal(searches, 1);
    assert.ok(streams.some(stream => stream.name === 'Polish [Bajeczki24]' && stream.url === 'https://example.com/shrek.m3u8'));

    await getPolishStreams(null, 'movie', null, null, { ...ctx, enableBajeczki24: false });
    assert.equal(searches, 1);

    config.enableBajeczki24 = false;
    await getPolishStreams(null, 'movie', null, null, { ...ctx, enableBajeczki24: true });
    assert.equal(searches, 2);
  } finally {
    config.enableBajeczki24 = previous;
  }
});

test('polish resolved Bajeczki24 hoster streams keep embed Referer and Origin', async () => {
  const packedHtml = `<html><head><script type='text/javascript'>eval(function(p,a,c,k,e,d){while(c--)if(k[c])p=p.replace(new RegExp('\\\\b'+c+'\\\\b','g'),k[c]);return p}('var sources=[{file:"https://edge.legacy.com/hls/master.m3u8"}];',10,2,'sources|file'.split('|')))</script></head><body></body></html>`;
  const streams = await getPolishStreams(null, 'movie', null, null, {
    title: 'Shrek',
    year: 2001,
    polishBridgeUrls: [],
    axiosInstance: { get: async () => ({ data: packedHtml }) },
    scrapers: [async () => [{
      name: 'Polish [Bajeczki24]',
      title: '[PL Dubbing] Shrek - 1080p',
      url: 'https://bysesukior.com/e/shrek123',
      quality: '1080p'
    }]]
  });

  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, 'https://edge.legacy.com/hls/master.m3u8');
  assert.equal(streams[0].headers.Referer, 'https://bysesukior.com/');
  assert.equal(streams[0].headers.Origin, 'https://bysesukior.com');
});

test('obejrzyj extracts bootstrapData, matches by TMDB/IMDb, and detects audio tags', () => {
  const html = `
    <script>
      window.bootstrapData = {
        "loaders": {
          "searchPage": {
            "results": [
              {
                "id": 100,
                "name": "Diuna",
                "is_series": false,
                "tmdb_id": 438631,
                "imdb_id": "tt1160419",
                "year": 2021
              }
            ]
          }
        }
      };
    </script>
  `;

  const data = extractBootstrapData(html);
  assert.ok(data);
  const results = data.loaders.searchPage.results;

  // Match by TMDB ID
  const matchTmdb = findBestObejrzyjItem(results, { tmdbId: '438631' });
  assert.equal(matchTmdb.id, 100);

  // Match by IMDb ID
  const matchImdb = findBestObejrzyjItem(results, { imdbId: '1160419' });
  assert.equal(matchImdb.id, 100);

  // Detect audio tags
  assert.equal(detectObejrzyjAudioTag({ language_type: 'lektor_pl' }), '[PL Lektor]');
  assert.equal(detectObejrzyjAudioTag({ language_type: 'dubbing_pl' }), '[PL Dubbing]');
  assert.equal(detectObejrzyjAudioTag({ language_type: 'napisy_pl' }), '[PL Napisy]');
  assert.equal(detectObejrzyjAudioTag({}, true), '[PL Dubbing]');
  assert.equal(detectObejrzyjAudioTag({}, false), '[PL Lektor]');
});

test('obejrzyj searchObejrzyj resolves movie and TV video sources with mock axiosInstance', async () => {
  const mockSearchHtml = `
    <script>
      window.bootstrapData = {
        "loaders": {
          "searchPage": {
            "results": [
              { "id": 50908, "name": "Wiedźmin", "is_series": true, "tmdb_id": 71912, "imdb_id": "tt5180504" }
            ]
          }
        }
      };
    </script>
  `;

  const mockEpisodeHtml = `
    <script>
      window.bootstrapData = {
        "loaders": {
          "episodePage": {
            "episode": {
              "videos": [
                {
                  "name": "Filemoon",
                  "src": "https://streamlyplayero.online/e/testvideo",
                  "quality": "1080p",
                  "language_type": "lektor_pl"
                }
              ]
            }
          }
        }
      };
    </script>
  `;

  const mockAxios = {
    get: async (url) => {
      if (url.includes('/search/')) return { data: mockSearchHtml };
      return { data: mockEpisodeHtml };
    }
  };

  const streams = await searchObejrzyj(
    { title: 'The Witcher', polishTitle: 'Wiedźmin', type: 'tv', season: 1, episode: 1, tmdbId: 71912 },
    { axiosInstance: mockAxios }
  );

  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, 'Polish [Filemoon]');
  assert.ok(streams[0].title.includes('[PL Lektor]'));
  assert.equal(streams[0].url, 'https://streamlyplayero.online/e/testvideo');
  assert.equal(streams[0].quality, '1080p');
});

test('obejrzyj searchObejrzyj resolves Vidneo embed to direct HLS m3u8 stream', async () => {
  const mockSearchHtml = `
    <script>
      window.bootstrapData = {
        "loaders": {
          "searchPage": {
            "results": [
              { "id": 58844, "name": "Sparowani", "is_series": false, "tmdb_id": 508101, "year": 2019 }
            ]
          }
        }
      };
    </script>
  `;

  const mockTitleHtml = `
    <script>
      window.bootstrapData = {
        "loaders": {
          "titlePage": {
            "title": {
              "videos": [
                {
                  "name": "Vidneo",
                  "src": "https://vidneo.cc/e/PWpcHW7wVgO",
                  "quality": "1080p",
                  "language_type": "napisy_pl"
                }
              ]
            }
          }
        }
      };
    </script>
  `;

  const mockVidneoRsc = `6:["$","div",null,{"className":"h-full w-full","children":["$","$L10","PWpcHW7wVgO",{"src":"/hls/cmwe9k0nc04nrqj0j6a6b90tv/master.m3u8","title":"Plus.One"}]}]`;

  const mockAxios = {
    get: async (url) => {
      if (url.includes('/search/')) return { data: mockSearchHtml };
      if (url.endsWith('/playback-ticket')) return { data: { ticket: '123.abc' } };
      if (url.includes('vidneo.cc')) return { data: mockVidneoRsc };
      return { data: mockTitleHtml };
    }
  };

  const streams = await searchObejrzyj(
    { title: 'Sparowani', polishTitle: 'Sparowani', type: 'movie', tmdbId: 508101 },
    { axiosInstance: mockAxios }
  );

  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, 'Polish [Vidneo]');
  assert.ok(streams[0].title.includes('[PL Napisy]'));
  assert.equal(streams[0].url, 'https://vidneo.cc/hls/cmwe9k0nc04nrqj0j6a6b90tv/master.m3u8?pt=123.abc');
  assert.equal(streams[0].quality, '1080p');
  assert.equal(streams[0].headers.Referer, 'https://vidneo.cc/');
});

test('obejrzyj searchObejrzyj resolves Filemoon embed to direct HLS m3u8 stream', async () => {
  const mockSearchHtml = `
    <script>
      window.bootstrapData = {
        "loaders": {
          "searchPage": {
            "results": [
              { "id": 99999, "name": "Heads of State", "is_series": false, "tmdb_id": 749170, "year": 2025 }
            ]
          }
        }
      };
    </script>
  `;

  const mockTitleHtml = `
    <script>
      window.bootstrapData = {
        "loaders": {
          "titlePage": {
            "title": {
              "videos": [
                {
                  "name": "Filemoon",
                  "src": "https://streamlyplayero.online/e/18zevmdbrhpy/Heads_of_State_2025_MULT",
                  "quality": "1080p",
                  "language_type": "lektor_pl"
                }
              ]
            }
          }
        }
      };
    </script>
  `;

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
      if (url.includes('/search/')) return { data: mockSearchHtml };
      if (url.includes('streamlyplayero.online')) {
        return { data: '<html><body><iframe src="https://bysekoze.com/e/18zevmdbrhpy/Heads_of_State_2025_MULT"></iframe></body></html>' };
      }
      if (url.includes('bysekoze.com')) {
        return { data: '<!doctype html><html><head><title>Byse Frontend</title></head><body><div id="root"></div></body></html>' };
      }
      return { data: mockTitleHtml };
    },
    post: async (url) => {
      if (url.includes('/captcha/verify')) return { data: { status: 'ok', token: 'tok123' } };
      if (url.includes('/captcha')) return { data: { pow_nonce: 'validation-fixture', pow_difficulty: 8, pow_token: 'tok' } };
      if (url.includes('/playback')) return { data: { playback: fixturePayload } };
      throw new Error('Not found');
    }
  };

  const streams = await searchObejrzyj(
    { title: 'Heads of State', polishTitle: 'Heads of State', type: 'movie', tmdbId: 749170 },
    { axiosInstance: mockAxios }
  );

  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, 'Polish [Filemoon]');
  assert.equal(streams[0].url, 'https://example.com/master.m3u8');
  assert.equal(streams[0].quality, '1080p');
  assert.equal(streams[0].headers.Referer, 'https://bysekoze.com/');
  assert.equal(streams[0].headers.Origin, 'https://bysekoze.com');
  assert.equal(streams[0].byseEmbedUrl, 'https://bysekoze.com/e/18zevmdbrhpy/Heads_of_State_2025_MULT');

  const combined = await getPolishStreams(null, 'movie', null, null, {
    title: 'Heads of State',
    polishBridgeUrls: [],
    scrapers: [async () => streams]
  });
  assert.equal(combined[0].byseEmbedUrl, streams[0].byseEmbedUrl);

  const resolvedByPolish = await getPolishStreams(null, 'movie', null, null, {
    title: 'Heads of State',
    polishBridgeUrls: [],
    axiosInstance: mockAxios,
    scrapers: [async () => [{
      name: 'Polish [Bajeczki24]',
      title: 'Heads of State',
      quality: '1080p',
      url: 'https://streamlyplayero.online/e/18zevmdbrhpy/Heads_of_State_2025_MULT'
    }]]
  });
  assert.equal(resolvedByPolish[0].byseEmbedUrl, streams[0].byseEmbedUrl);
  assert.equal(resolvedByPolish[0].byseIsHls, true);
  assert.equal(resolvedByPolish[0].headers.Origin, 'https://bysekoze.com');
});

test('premiumsmart maps videos and searchPremiumsmart queries API with mock axiosInstance', async () => {
  const mockVideos = [
    {
      src: '//hoster.com/embed/12345',
      name: 'vShare',
      quality: '1080p',
      language_type: 'dubbing_pl'
    }
  ];

  const mapped = mapPremiumsmartVideos(mockVideos, 'Shrek', true);
  assert.equal(mapped.length, 1);
  assert.equal(mapped[0].url, 'https://hoster.com/embed/12345');
  assert.ok(mapped[0].title.includes('[PL Dubbing]'));
  assert.equal(mapped[0].name, 'Polish [vShare]');

  const mockAxios = {
    get: async (url) => {
      if (url.endsWith('/')) {
        return { headers: { 'set-cookie': ['session=test123; path=/'] } };
      }
      if (url.includes('/api/v1/search/')) {
        return {
          data: {
            results: [{ id: 808, name: 'Shrek', model_type: 'title', is_series: false }]
          }
        };
      }
      return {
        data: {
          title: {
            videos: [
              { src: 'https://hoster.com/embed/shrek', name: 'Mixdrop', category: 'full', quality: '1080p' }
            ]
          }
        }
      };
    }
  };

  const streams = await searchPremiumsmart(
    { title: 'Shrek', polishTitle: 'Shrek', type: 'movie' },
    { axiosInstance: mockAxios, isKidsOrAnimation: true }
  );

  assert.equal(streams.length, 1);
  assert.equal(streams[0].name, 'Polish [Mixdrop]');
  assert.ok(streams[0].title.includes('[PL Dubbing]'));
  assert.equal(streams[0].url, 'https://hoster.com/embed/shrek');
});

test('getPolishStreams respects ctx.language and localized ctx.title from query parameter', async () => {
  const executedQueries = [];
  const mockScraper = async (query) => {
    executedQueries.push(query);
    return [
      {
        title: 'Kraina lodu Dubbing PL 1080p',
        url: 'https://vider.info/embed/video/kraina123',
        quality: '1080p',
        provider: 'polish'
      }
    ];
  };

  const streams = await getPolishStreams(109445, 'movie', null, null, {
    title: 'Kraina lodu',
    originalTitle: 'Frozen',
    language: 'pl',
    scrapers: [mockScraper]
  });

  assert.ok(streams.length > 0);
  assert.ok(executedQueries.some(q => q.includes('Kraina lodu')), 'Queries should use localized Polish title');
  assert.equal(streams[0].url, 'https://vider.info/embed/video/kraina123');
});

test('resolveCdaStreamUrl extracts direct manifest_apple HLS m3u8 playlist', async () => {
  const mockHtml = `
    <html>
      <div id="mediaplayer123" player_data='{"video":{"manifest_apple":"https://vcze202.cda.pl/abc/123.m3u8"}}'></div>
    </html>
  `;
  const mockAxios = {
    get: async () => ({ data: mockHtml })
  };

  const resolved = await resolveCdaStreamUrl('https://ebd.cda.pl/620x368/123', { axiosInstance: mockAxios });
  assert.equal(resolved, 'https://vcze202.cda.pl/abc/123.m3u8');

  // Fallback when player_data is missing
  const fallbackAxios = {
    get: async () => ({ data: '<html><div>No player</div></html>' })
  };
  const fallback = await resolveCdaStreamUrl('https://ebd.cda.pl/620x368/999', { axiosInstance: fallbackAxios });
  assert.equal(fallback, 'https://ebd.cda.pl/620x368/999');
});

test('resolveVidneoStreamUrl extracts direct HLS master.m3u8 and handles fallbacks', async () => {
  const mockRsc = `6:["$","div",null,{"className":"h-full w-full","children":["$","$L10","slug123",{"src":"/hls/test123hash/master.m3u8","title":"Test Movie"}]}]`;
  const mockAxios = {
    get: async (url) => (url.endsWith('/playback-ticket')
      ? { data: { ticket: '123.abc' } }
      : { data: mockRsc })
  };

  // 1. Resolve relative path to absolute URL
  const resolved = await resolveVidneoStreamUrl('https://vidneo.cc/e/slug123', { axiosInstance: mockAxios });
  assert.equal(resolved, 'https://vidneo.cc/hls/test123hash/master.m3u8?pt=123.abc');

  // 2. Resolve HTML with escaped quotes
  const mockEscapedHtml = `self.__next_f.push([1,"6:[\\"$\\",\\"div\\",null,{\\"src\\":\\"/hls/escaped456/master.m3u8\\"}]"])`;
  const escapedAxios = {
    get: async (url) => (url.endsWith('/playback-ticket')
      ? { data: { ticket: '123.abc' } }
      : { data: mockEscapedHtml })
  };
  const resolvedEscaped = await resolveVidneoStreamUrl('https://vidneo.cc/e/slug456', { axiosInstance: escapedAxios });
  assert.equal(resolvedEscaped, 'https://vidneo.cc/hls/escaped456/master.m3u8?pt=123.abc');

  // 3. extractVidneo helper returns m3u8 and headers
  const extracted = await extractVidneo('https://vidneo.cc/e/slug123', { axiosInstance: mockAxios });
  assert.deepEqual(extracted, {
    m3u8: 'https://vidneo.cc/hls/test123hash/master.m3u8?pt=123.abc',
    headers: {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      'Referer': 'https://vidneo.cc/'
    }
  });

  // 4. Fallback on invalid payload or network error
  const fallbackAxios = {
    get: async () => ({ data: '<html><body>No video here</body></html>' })
  };
  const fallback = await resolveVidneoStreamUrl('https://vidneo.cc/e/slugnone', { axiosInstance: fallbackAxios });
  assert.equal(fallback, 'https://vidneo.cc/e/slugnone');

  const errorAxios = {
    get: async () => { throw new Error('Network error'); }
  };
  const errFallback = await resolveVidneoStreamUrl('https://vidneo.cc/e/slugerr', { axiosInstance: errorAxios });
  assert.equal(errFallback, 'https://vidneo.cc/e/slugerr');

  // 5. Without a ticket the stream answers 403, so it is not returned (or cached) as playable
  const noTicketAxios = {
    get: async (url) => (url.endsWith('/playback-ticket') ? { data: {} } : { data: mockEscapedHtml })
  };
  const noTicket = await resolveVidneoStreamUrl('https://vidneo.cc/e/slugnoticket', { axiosInstance: noTicketAxios });
  assert.equal(noTicket, 'https://vidneo.cc/e/slugnoticket');
  const retried = await resolveVidneoStreamUrl('https://vidneo.cc/e/slugnoticket', { axiosInstance: escapedAxios });
  assert.equal(retried, 'https://vidneo.cc/hls/escaped456/master.m3u8?pt=123.abc');
});

test('deburrPolish strips Polish diacritics while preserving words and casing', () => {
  assert.equal(deburrPolish('Kamień'), 'Kamien');
  assert.equal(deburrPolish('Chłopi'), 'Chlopi');
  assert.equal(deburrPolish('Żądło'), 'Zadlo');
  assert.equal(deburrPolish('Świętojańska'), 'Swietojanska');
  assert.equal(deburrPolish('Wiedźmin 3: Dziki Gon'), 'Wiedzmin 3: Dziki Gon');
});

test('scrapeCDA deburrs Polish diacritics in the search URL to avoid redirect loops', async () => {
  let requestedUrl = null;
  const mockAxios = {
    get: async (url) => {
      requestedUrl = url;
      return { data: '<html><div>Empty</div></html>' };
    }
  };

  await scrapeCDA('Harry Potter i Kamień Filozoficzny', { axiosInstance: mockAxios });
  assert.ok(requestedUrl);
  assert.ok(requestedUrl.includes('Kamien'), 'URL should contain Kamien instead of non-ASCII Kamień');
  assert.ok(!requestedUrl.includes('%C5%84'), 'URL should not contain percent-encoded Polish diacritic');
});

test('parseViderSearchResults parses both JSON response and HTML markup', () => {
  // 1. JSON payload from POST /search/get
  const mockJson = {
    response: {
      data_files: {
        data: [
          {
            id: '12345',
            id_url: 'shrek3abc',
            name: 'Shrek Trzeci (2007) Dubbing PL 1080p',
            duration: '1:32:48'
          }
        ]
      }
    }
  };

  const jsonStreams = parseViderSearchResults(mockJson, true);
  assert.equal(jsonStreams.length, 1);
  assert.equal(jsonStreams[0].name, 'Polish [Vider]');
  assert.ok(jsonStreams[0].title.includes('[PL Dubbing]'));
  assert.equal(jsonStreams[0].quality, '1080p');
  assert.equal(jsonStreams[0].duration, 5568);
  assert.equal(jsonStreams[0].url, 'https://vider.info/embed/video/shrek3abc');

  // 2. HTML markup fallback
  const mockHtml = `
    <div class="video-item">
      <a href="/video/shrek4xyz" title="Shrek Forever After 2010 Dubbing PL">Shrek Forever</a>
      <span class="time">1:33:10</span>
    </div>
  `;
  const htmlStreams = parseViderSearchResults(mockHtml, true);
  assert.equal(htmlStreams.length, 1);
  assert.equal(htmlStreams[0].name, 'Polish [Vider]');
  assert.equal(htmlStreams[0].url, 'https://vider.info/embed/video/shrek4xyz');
});

test('scrapeVider queries JSON endpoint and falls back gracefully', async () => {
  let postCalled = false;
  let postPayload = null;
  const mockAxios = {
    post: async (url, data) => {
      postCalled = true;
      postPayload = data;
      return {
        data: {
          response: {
            data_files: {
              data: [
                {
                  id: '999',
                  id_url: 'viderTestId',
                  name: 'Testowy Film Dubbing PL',
                  duration: '01:30:00'
                }
              ]
            }
          }
        }
      };
    }
  };

  const streams = await scrapeVider('Kiler: Dwójka', { axiosInstance: mockAxios });
  assert.ok(postCalled);
  assert.equal(postPayload.search_phrase, 'Kiler Dwojka');
  assert.equal(streams.length, 1);
  assert.equal(streams[0].url, 'https://vider.info/embed/video/viderTestId');
});
