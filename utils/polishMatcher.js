/**
 * Polish title matching utility ported from GrzegorzWalewski/polish-movies-and-series-fetcher
 * (and zetta's ScraperService matching).
 *
 * Provides word-boundary matching, subtitle colon stripping, strict title matching for
 * catalogue entries and uploads, and ±1 year tolerance to avoid false positives (e.g., "zdunek" for "dune") while accommodating festival vs.
 * theatrical release date discrepancies.
 */

const { scoreCandidate } = require('./titleMatch');

/**
 * Replace Polish diacritics with plain Latin equivalents while preserving casing and structure
 */
function deburrPolish(str = '') {
  if (!str) return '';
  return String(str)
    .replace(/[ąćęłńóśźżĄĆĘŁŃÓŚŹŻ]/g, (c) => {
      const map = {
        'ą': 'a', 'ć': 'c', 'ę': 'e', 'ł': 'l', 'ń': 'n',
        'ó': 'o', 'ś': 's', 'ź': 'z', 'ż': 'z',
        'Ą': 'A', 'Ć': 'C', 'Ę': 'E', 'Ł': 'L', 'Ń': 'N',
        'Ó': 'O', 'Ś': 'S', 'Ź': 'Z', 'Ż': 'Z'
      };
      return map[c] || c;
    })
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

/**
 * "Title: Subtitle" -> "Title" (strips subtitle after colon for broader searching)
 */
function cleanColonTitle(title = '') {
  if (!title) return '';
  return String(title).split(':')[0].trim();
}

/**
 * Normalize title string for diacritics-safe, symbol-stripped comparison
 */
function normalizePolish(title = '') {
  return String(title)
    .toLowerCase()
    .replace(/[ąćęłńóśźż]/gi, (c) => {
      const map = {
        'ą': 'a', 'ć': 'c', 'ę': 'e', 'ł': 'l', 'ń': 'n',
        'ó': 'o', 'ś': 's', 'ź': 'z', 'ż': 'z',
        'Ą': 'a', 'Ć': 'c', 'Ę': 'e', 'Ł': 'l', 'Ń': 'n',
        'Ó': 'o', 'Ś': 's', 'Ź': 'z', 'Ż': 'z'
      };
      return map[c] || c;
    })
    .replace(/[^a-z0-9\s]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Word-boundary-safe title match:
 * Checks exact equality, prefix, suffix, or space-bound containment — prevents
 * accidental substring hits (such as "zdunek" matching "dune").
 */
function matchesQuery(title = '', query = '') {
  const q = normalizePolish(query);
  const n = normalizePolish(title);
  if (!q || !n) return false;
  return (
    n === q ||
    n.startsWith(`${q} `) ||
    n.endsWith(` ${q}`) ||
    n.includes(` ${q} `) ||
    (q.includes(' ') && n.includes(q))
  );
}

/**
 * Pick the catalogue entries that are the requested title, best match first.
 * - A TMDB/IMDb ID on the entry decides on its own, both ways
 * - Otherwise the title must be the same one (see strictTitle in titleMatch) and
 *   a known year may differ by at most 1
 */
function pickMatches(results = [], params = {}) {
  if (!Array.isArray(results)) return [];
  const query = {
    title: params.title || '',
    originalTitle: params.originalTitle,
    year: parseInt(params.year, 10) || null
  };
  const imdb = (id) => String(id || '').replace(/^tt/, '');

  const scoreItem = (item) => {
    if (params.tmdbId && item.tmdb_id) return String(params.tmdbId) === String(item.tmdb_id) ? 2 : 0;
    if (params.imdbId && item.imdb_id) return imdb(params.imdbId) === imdb(item.imdb_id) ? 2 : 0;
    return titleScore(query, {
      title: item.name || item.title || '',
      originalTitle: item.original_title,
      year: parseInt(item.year || item.releaseYear || item.release_date, 10) || null
    });
  };

  return results
    .map((item) => ({ item, score: scoreItem(item) }))
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((r) => r.item);
}

/** Strict title score; 0 when the candidate is a different title */
function titleScore(query, candidate) {
  const { disqualified, score, breakdown } = scoreCandidate(query, candidate, { strictTitle: true });
  const sharesWords = breakdown.normalized > 0 || breakdown.wholeWord > 0;
  return !disqualified && sharesWords ? score : 0;
}

// Words uploaders add around a title that say nothing about which title it is
const UPLOAD_NOISE = new Set((
  'pl pol polski polska polskie lektor lekt napisy dubbing dubb film filmy caly cala online ' +
  'rekonstrukcja cyfrowa zremasterowany remastered remaster wersja rozszerzona rezyserska extended ' +
  'auto sd br aac ac3 dts mp4 mkv avi rmvb'
).split(' '));
const EPISODE_MARKER = /\bs(\d{1,2}) ?e(\d{1,3})\b|\bsezon (\d{1,2}) (?:odcinek|odc) (\d{1,3})\b/;
const SHORT_EPISODE_MARKER = /\b(\d{1,2})x(\d{1,3})\b/;

const uploadWords = (text) => deburrPolish(text).toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

/**
 * Decide whether a user upload (free-form file name) is the requested title.
 * query: { title, originalTitle, aliases, year, type: 'movie' | 'series', season, episode, duration }
 */
function matchesUpload(query, upload = {}) {
  const titles = [...new Set([query.title, query.originalTitle, ...(query.aliases || [])].filter(Boolean))];
  const titleWords = new Set(titles.flatMap((t) => uploadWords(t).split(' ')));
  const isSeries = query.type === 'series';

  const text = uploadWords(upload.title || '');
  const marker = text.match(EPISODE_MARKER) || (isSeries ? text.match(SHORT_EPISODE_MARKER) : null);
  if (marker && !isSeries) return false;
  const [season, episode] = marker ? marker.slice(1).filter(Boolean).map(Number) : [null, null];

  // A number that belongs to the title ("Blade Runner 2049") is not a release year
  const years = (text.match(/\b(?:19|20)\d\d\b/g) || []).filter((y) => !titleWords.has(y)).map(Number);
  const year = years.includes(Number(query.year)) ? Number(query.year) : years[0] || null;

  const clean = (part) => part.split(' ')
    .filter((w) => w && (titleWords.has(w) || !(UPLOAD_NOISE.has(w) || years.includes(Number(w)))))
    .join(' ');
  // The title ends at the release year or episode marker; release tags or the
  // episode's own title follow. When nothing precedes it, the title comes after.
  const cuts = [marker, ...years.map((y) => text.match(new RegExp(`\\b${y}\\b`)))].filter(Boolean);
  const cut = cuts.sort((x, y) => x.index - y.index)[0];
  let name = cut
    ? clean(text.slice(0, cut.index)) || clean(text.slice(cut.index + cut[0].length))
    : clean(text);
  // "17 Czarodziejki S05E17"
  const [first, ...rest] = name.split(' ');
  if (rest.length > 0 && episode !== null && !titleWords.has(first) && Number(first) === episode) name = rest.join(' ');

  // Uploads often carry the Polish and the original title side by side
  const paired = titles.slice(1).map((t) => `${titles[0]} ${t}`);
  return titleScore(
    { ...query, aliases: [...titles, ...paired] },
    { title: name, year, type: query.type, season, episode, duration: upload.duration || null }
  ) > 0;
}

module.exports = {
  deburrPolish,
  cleanColonTitle,
  normalizePolish,
  matchesQuery,
  pickMatches,
  matchesUpload
};
