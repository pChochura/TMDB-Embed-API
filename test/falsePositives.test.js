const test = require('node:test');
const assert = require('node:assert/strict');
const { filterFalsePositives } = require('../utils/streamFilters');
const { scoreCandidate, extractSequelNumber } = require('../utils/titleMatch');

test('False positive mitigation: filterFalsePositives', async (t) => {
  await t.test('filters out promotional trailers and teasers for movies', () => {
    const streams = [
      { title: 'The Matrix Official Trailer 1080p', url: 'https://cdn.example.com/trailer.mp4' },
      { title: 'The Matrix Teaser HD', url: 'https://cdn.example.com/teaser.m3u8' },
      { title: 'The Matrix 1080p BluRay', url: 'https://cdn.example.com/full_movie.mp4' },
    ];
    const filtered = filterFalsePositives(streams, {
      type: 'movie',
      title: 'The Matrix',
      year: 1999,
      runtime: 136,
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].title, 'The Matrix 1080p BluRay');
  });

  await t.test('filters out TV series episodes when movie is requested', () => {
    const streams = [
      { title: 'Fargo S01E01 720p HDTV', url: 'https://cdn.example.com/fargo_ep.m3u8' },
      { title: 'Fargo Season 1 Ep 2', url: 'https://cdn.example.com/fargo_s1e2.m3u8' },
      { title: 'Fargo (1996) 1080p BluRay', url: 'https://cdn.example.com/fargo_movie.mp4' },
    ];
    const filtered = filterFalsePositives(streams, {
      type: 'movie',
      title: 'Fargo',
      year: 1996,
      runtime: 98,
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].title, 'Fargo (1996) 1080p BluRay');
  });

  await t.test('filters out wrong season or episode for series requests', () => {
    const streams = [
      { title: 'Breaking Bad S01E01 1080p', url: 'https://cdn.example.com/bb1.m3u8' },
      { title: 'Breaking Bad S02E05 1080p', url: 'https://cdn.example.com/bb2.m3u8' },
      { title: 'Breaking Bad S03E05 1080p', url: 'https://cdn.example.com/bb3.m3u8' },
    ];
    const filtered = filterFalsePositives(streams, {
      type: 'series',
      title: 'Breaking Bad',
      season: 2,
      episode: 5,
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].title, 'Breaking Bad S02E05 1080p');
  });

  await t.test('filters out duration mismatches when stream duration is known', () => {
    const streams = [
      { title: 'Interstellar 1080p', url: 'https://cdn.example.com/clip.mp4', duration: 180 }, // 3 min trailer
      { title: 'Interstellar 1080p', url: 'https://cdn.example.com/full.mp4', duration: 10140 }, // 169 mins
    ];
    const filtered = filterFalsePositives(streams, {
      type: 'movie',
      title: 'Interstellar',
      runtime: 169,
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].duration, 10140);
  });

  await t.test('filters out sequels when the original movie was requested', () => {
    const streams = [
      { title: 'Avatar 2 (2022) 1080p', url: 'https://cdn.example.com/avatar2.m3u8' },
      { title: 'Avatar (2009) 1080p', url: 'https://cdn.example.com/avatar1.m3u8' },
    ];
    const filtered = filterFalsePositives(streams, {
      type: 'movie',
      title: 'Avatar',
      year: 2009,
    });
    assert.equal(filtered.length, 1);
    assert.equal(filtered[0].title, 'Avatar (2009) 1080p');
  });

  await t.test('filters out unresolvable HTML iframe embed URLs unless allowEmbeds is set', () => {
    const streams = [
      { title: 'Polish [Filemoon] - 1080p', url: 'https://streamlyplayero.online/e/18zevmdbrhpy/Heads_of_State' },
      { title: 'Polish [Vidneo] - 1080p', url: 'https://vidneo.cc/hls/abc1234/master.m3u8' },
      { title: 'Vidlink - 1080p', url: 'https://bcdn.hakunaymatata.com/resource/test.mp4' },
      { title: 'VidZee - 720p', url: 'https://cdn.ngcloud.app/movie/wcJ00n6/bigtits.m3u8' },
    ];
    const filtered = filterFalsePositives(streams, {
      type: 'movie',
      title: 'Heads of State',
    });
    assert.equal(filtered.length, 2);
    assert.equal(filtered[0].title, 'Polish [Vidneo] - 1080p');
    assert.equal(filtered[1].title, 'Vidlink - 1080p');

    const withEmbeds = filterFalsePositives(streams, {
      type: 'movie',
      title: 'Heads of State',
      allowEmbeds: true
    });
    assert.equal(withEmbeds.length, 3);
  });
});

test('False positive mitigation: title match & sequel detection', async (t) => {
  await t.test('extractSequelNumber parses Arabic and Roman numerals', () => {
    assert.equal(extractSequelNumber('Iron Man 2'), 2);
    assert.equal(extractSequelNumber('Iron Man'), null);
    assert.equal(extractSequelNumber('Halloween II'), 2);
    assert.equal(extractSequelNumber('Saw IV'), 4);
    assert.equal(extractSequelNumber('Dune: Part Two'), 2);
    assert.equal(extractSequelNumber('Ice Age 2: The Meltdown'), 2);
    assert.equal(extractSequelNumber('Ice Age: Collision Course'), null);
  });

  await t.test('scoreCandidate disqualifies sequels for non-sequel queries', () => {
    const scored = scoreCandidate({ title: 'Scream', type: 'movie' }, { title: 'Scream 2', type: 'movie' });
    assert.equal(scored.disqualified, true);
    assert.equal(scored.disqualificationReason, 'sequel_mismatch');
  });
});
