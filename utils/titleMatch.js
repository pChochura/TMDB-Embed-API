// Universal search-result matching system.
// Ported from Infinite-streams (src/utils/match.ts) for title-search providers.

const QUALITY_TAGS =
  /\b(4k|2160p|1080p|720p|480p|360p|hd|fhd|uhd|hdr|web[-\s]?dl|webrip|web|bluray|blu-ray|brrip|bdrip|dvdrip|hdrip|hdtv|hdcam|cam|dual audio|multi audio|dual[-\s]?audio|multi[-\s]?audio|x264|x265|hevc|h264|h265|10bit|esub|esubs|msubs|amzn|nf|hin|eng|hindi|english|dubbed|dub|subbed|sub|season\s*\d+|s\d{1,2}|complete|full)\b/gi;

const STOP_WORDS = new Set(['the', 'a', 'an', 'of', 'in', 'at', 'to', 'with', 'and', 'or', 'for', 'on']);

const WORD_NUMS = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10
};

const ROMAN_NUMS = {
  i: 1, ii: 2, iii: 3, iv: 4, v: 5,
  vi: 6, vii: 7, viii: 8, ix: 9, x: 10
};

function parseSequelNum(str) {
  if (!str) return null;
  const num = parseInt(str, 10);
  if (!isNaN(num)) return num;
  const lower = str.toLowerCase();
  return ROMAN_NUMS[lower] || WORD_NUMS[lower] || null;
}

function baseNormalize(s) {
  return s
    .toLowerCase()
    // Fold Latin accents ("pokémon" -> "pokemon") but keep letters of every script
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .normalize('NFC')
    // "ł" has no Unicode decomposition, so NFKD leaves it as is
    .replace(/ł/g, 'l')
    .replace(/([a-z])\./g, '$1')
    .replace(/[^\p{L}\p{M}\p{N}_\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeStripQuality(s) {
  return baseNormalize(String(s).replace(QUALITY_TAGS, ' '));
}

function extractSequelNumber(title) {
  if (!title || typeof title !== 'string') return null;
  const whole = extractSequelNumberFromText(title);
  if (whole !== null) return whole;
  // "Ice Age 2: The Meltdown" — the sequel number ends the first segment, not the whole title
  const segments = title.split(/\s*[:–—|]\s*|\s+-\s+/);
  if (segments.length > 1) {
    const first = extractSequelNumberFromText(segments[0]);
    if (first !== null && /\d$/.test(segments[0].trim())) return first;
  }
  return null;
}

function extractSequelNumberFromText(title) {
  const stripped = normalizeStripQuality(title)
    .replace(/\b(19\d\d|20\d\d)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Match "part 2", "part ii", "part two", "chapter 3", "vol 2", etc.
  const partMatch = stripped.match(/\b(?:part|chapter|vol|volume)\s*(\d+|[ivx]+|one|two|three|four|five|six|seven|eight|nine|ten)\b/i);
  if (partMatch) {
    return parseSequelNum(partMatch[1]);
  }
  // Match trailing number or roman numeral: "iron man 2", "halloween ii", "saw iv"
  const trailingMatch = stripped.match(/\b(\d+|[ivx]+|one|two|three|four|five|six|seven|eight|nine|ten)$/i);
  if (trailingMatch) {
    return parseSequelNum(trailingMatch[1]);
  }
  return null;
}

function tokenize(s) {
  return baseNormalize(s).split(' ').filter(Boolean);
}

function significantTokens(s) {
  return tokenize(s).filter((w) => w.length > 1 && !STOP_WORDS.has(w));
}

function bigrams(s) {
  const clean = baseNormalize(s).replace(/\s+/g, '');
  const out = [];
  for (let i = 0; i < clean.length - 1; i++) out.push(clean.slice(i, i + 2));
  return out;
}

function diceCoefficient(a, b) {
  const ba = bigrams(a);
  const bb = bigrams(b);
  if (ba.length === 0 || bb.length === 0) return ba.length === bb.length ? 1 : 0;
  const counts = new Map();
  for (const g of ba) counts.set(g, (counts.get(g) || 0) + 1);
  let matches = 0;
  for (const g of bb) {
    const c = counts.get(g) || 0;
    if (c > 0) {
      matches++;
      counts.set(g, c - 1);
    }
  }
  return (2 * matches) / (ba.length + bb.length);
}

function scoreTitleText(query, candidate) {
  if (!query || !candidate) {
    return { exact: 0, normalized: 0, fuzzy: 0, wholeWord: 0, startsWith: 0, score: 0 };
  }
  const exact = String(query).trim().toLowerCase() === String(candidate).trim().toLowerCase() ? 1 : 0;

  const nq = normalizeStripQuality(query);
  const nc = normalizeStripQuality(candidate);
  // Titles that normalize to nothing carry no evidence of being the same
  let normalized = nq && nq === nc ? 1 : 0;
  if (!normalized && nq && nq.replace(/\s+/g, '') === nc.replace(/\s+/g, '')) normalized = 0.92;

  const tokenJaccardOf = () => {
    const qa = new Set(significantTokens(nq));
    const ca = new Set(significantTokens(nc));
    if (qa.size === 0 || ca.size === 0) return 0;
    let intersection = 0;
    for (const t of qa) if (ca.has(t)) intersection++;
    const union = qa.size + ca.size - intersection;
    return union === 0 ? 0 : intersection / union;
  };
  const fuzzy = 0.5 * tokenJaccardOf() + 0.5 * diceCoefficient(nq, nc);

  const qSig = significantTokens(nq);
  const cSig = significantTokens(nc);
  const cSigSet = new Set(cSig);
  const qSigSet = new Set(qSig);
  const qInC = qSig.length === 0 ? 0 : qSig.filter((w) => cSigSet.has(w)).length / qSig.length;
  const cInQ = cSig.length === 0 ? 0 : cSig.filter((w) => qSigSet.has(w)).length / cSig.length;
  const wholeWord = (qInC + cInQ) / 2;

  let startsWith = 0;
  if (nc === nq) {
    startsWith = 1;
  } else if (nc.startsWith(nq) || nq.startsWith(nc)) {
    const minLen = Math.min(qSig.length, cSig.length);
    const maxLen = Math.max(qSig.length, cSig.length, 1);
    startsWith = minLen / maxLen;
  } else {
    const qFirst = nq.split(' ')[0];
    const cFirst = nc.split(' ')[0];
    if (qFirst && cFirst && qFirst === cFirst) startsWith = 0.5 * (1 / Math.max(qSig.length, cSig.length, 1));
  }

  const score = exact * 0.35 + normalized * 0.25 + fuzzy * 0.2 + wholeWord * 0.1 + startsWith * 0.1;
  return { exact, normalized, fuzzy, wholeWord, startsWith, score: Math.min(1, score) };
}

function bestTitleScore(query, candidate) {
  const attempts = [{ label: 'title', text: candidate.title }];
  if (candidate.originalTitle) attempts.push({ label: 'originalTitle', text: candidate.originalTitle });
  for (const alias of candidate.aliases || []) attempts.push({ label: `alias:${alias}`, text: alias });

  const queryTitles = [query.title, query.originalTitle, ...(query.aliases || [])].filter((t) => !!t);

  let best = null;
  for (const q of queryTitles) {
    for (const a of attempts) {
      const breakdown = scoreTitleText(q, a.text);
      if (!best || breakdown.score > best.score) {
        best = { score: breakdown.score, breakdown, matchedOn: a.label, queryText: q, candidateText: a.text };
      }
    }
  }
  return best || { score: 0, breakdown: scoreTitleText('', ''), matchedOn: 'title' };
}

// Compare the distinguishing words of two titles (years, stop words and
// quality tags ignored). "Avengers: Doomsday" vs "Avengers: Age of Ultron"
// differ on both sides; vs "The Avengers" only the query has extra words.
function titleWordDifference(queryText, candidateText) {
  const words = (s) => new Set(significantTokens(normalizeStripQuality(s)).filter((w) => !/^(19|20)\d\d$/.test(w)));
  const q = words(queryText);
  const c = words(candidateText);
  const queryExtra = [...q].filter((w) => !c.has(w)).length;
  const candidateExtra = [...c].filter((w) => !q.has(w)).length;
  return { queryExtra, candidateExtra };
}

function scoreYear(query, candidate) {
  if (!query || !candidate) return 0.5;
  const diff = Math.abs(query - candidate);
  if (diff === 0) return 1;
  if (diff === 1) return 0.6;
  if (diff === 2) return 0.1;
  return 0;
}

function scoreType(query, candidate) {
  if (!query || !candidate) return 0.5;
  return query === candidate ? 1 : 0;
}

function scoreSeasonEpisode(query, candidate) {
  if (query.type !== 'series') return 1;
  if (query.season == null || candidate.season == null) {
    if (query.episode != null && candidate.episode != null && query.episode !== candidate.episode) {
      return 0;
    }
    return 0.7;
  }
  if (query.season !== candidate.season) return 0;
  if (query.episode != null && candidate.episode != null) {
    return query.episode === candidate.episode ? 1 : 0;
  }
  return 0.8;
}

function scoreDuration(queryDurationSec, candidateDurationSec) {
  if (!queryDurationSec || !candidateDurationSec) return 1;
  const q = Number(queryDurationSec);
  const c = Number(candidateDurationSec);
  if (isNaN(q) || isNaN(c) || q <= 0 || c <= 0) return 1;

  // Hard reject trailers or samples (< 5 min for full length media > 15 min)
  if (q > 15 * 60 && c < 5 * 60) return 0;

  const ratio = c / q;
  if (ratio >= 0.8 && ratio <= 1.25) return 1;
  if (ratio >= 0.7 && ratio <= 1.35) return 0.7;
  if (ratio >= 0.5 && ratio <= 1.5) return 0.3;
  return 0;
}

function round(n) {
  return Math.round(n * 1000) / 1000;
}

function scoreCandidate(query, candidate, opts = {}) {
  const text = bestTitleScore(query, candidate);
  const year = scoreYear(query.year, candidate.year);
  const type = scoreType(query.type, candidate.type);
  const seasonEpisode = scoreSeasonEpisode(query, candidate);
  const duration = scoreDuration(
    query.duration || query.runtimeSeconds || (query.runtime ? query.runtime * 60 : null),
    candidate.duration || candidate.runtimeSeconds || (candidate.runtime ? candidate.runtime * 60 : null)
  );

  // Hard disqualifiers to prevent severe mismatches:
  // 1. Explicit season or episode mismatch on TV series
  const hasSeasonMismatch = query.type === 'series' && seasonEpisode === 0;
  // 2. Year difference > 1 on movies (e.g. remakes/reboots or unrelated homonymous titles)
  const hasYearMismatch = query.year && candidate.year && Math.abs(query.year - candidate.year) > 1;
  // 3. Duration mismatch (e.g. trailers, samples, or wrong cuts/episodes)
  const hasDurationMismatch = duration === 0;
  // 4. Media type mismatch (e.g. movie vs series)
  const hasTypeMismatch = query.type && candidate.type && query.type !== candidate.type;
  // 5. Sequel mismatch: candidate has sequel number that query does not have, or numbers differ
  const qSequel = extractSequelNumber(query.title);
  const cSequel = extractSequelNumber(candidate.title);
  let hasSequelMismatch = false;
  if (text.breakdown.normalized === 1) {
    // Same title (possibly via an alias), so its numbering agrees by definition
  } else if (qSequel !== null && cSequel !== null && qSequel !== cSequel) {
    hasSequelMismatch = true;
  } else if (qSequel === null && cSequel !== null && cSequel >= 2) {
    const allQueryTitles = [query.title, query.originalTitle, ...(query.aliases || [])].filter(Boolean);
    const anyAliasHasSequel = allQueryTitles.some((t) => extractSequelNumber(t) === cSequel);
    if (!anyAliasHasSequel) {
      hasSequelMismatch = true;
    }
  } else if (qSequel !== null && qSequel >= 2 && cSequel === null) {
    const allCandTitles = [candidate.title, candidate.originalTitle, ...(candidate.aliases || [])].filter(Boolean);
    const anyCandHasSequel = allCandTitles.some((t) => extractSequelNumber(t) === qSequel);
    if (!anyCandHasSequel) {
      hasSequelMismatch = true;
    }
  }

  // 6. Different title words: the best-matching title pair is not the same title.
  //    Words missing on both sides always mismatch. When only one side has extra
  //    words (e.g. "The Avengers" for "Avengers: Doomsday"), accept it only if
  //    both release years are known and agree.
  let hasTitleMismatch = false;
  if (opts.strictTitle && text.queryText && text.candidateText && !(text.breakdown.normalized > 0)) {
    const diff = titleWordDifference(text.queryText, text.candidateText);
    if (diff.queryExtra > 0 && diff.candidateExtra > 0) {
      hasTitleMismatch = true;
    } else if (diff.queryExtra > 0 || diff.candidateExtra > 0) {
      const yearsAgree = query.year && candidate.year && Math.abs(query.year - candidate.year) === 0;
      hasTitleMismatch = !yearsAgree;
    }
  }

  const isDisqualified = hasSeasonMismatch || hasYearMismatch || hasDurationMismatch || hasTypeMismatch || hasSequelMismatch || hasTitleMismatch;
  const disqualificationReason = hasSeasonMismatch
    ? 'season_episode_mismatch'
    : hasYearMismatch
    ? 'year_mismatch'
    : hasDurationMismatch
    ? 'duration_mismatch'
    : hasTypeMismatch
    ? 'type_mismatch'
    : hasSequelMismatch
    ? 'sequel_mismatch'
    : hasTitleMismatch
    ? 'title_mismatch'
    : null;

  if (isDisqualified) {
    return {
      score: 0,
      matchedOn: text.matchedOn,
      disqualified: true,
      disqualificationReason,
      breakdown: {
        textScore: round(text.score),
        exact: round(text.breakdown.exact),
        normalized: round(text.breakdown.normalized),
        fuzzy: round(text.breakdown.fuzzy),
        wholeWord: round(text.breakdown.wholeWord),
        startsWith: round(text.breakdown.startsWith),
        year: round(year),
        type: round(type),
        seasonEpisode: round(seasonEpisode),
        duration: round(duration),
      },
    };
  }

  const score = text.score * 0.5 + year * 0.15 + type * 0.15 + seasonEpisode * 0.1 + duration * 0.1;
  return {
    score: Math.min(1, Math.max(0, score)),
    matchedOn: text.matchedOn,
    disqualified: false,
    breakdown: {
      textScore: round(text.score),
      exact: round(text.breakdown.exact),
      normalized: round(text.breakdown.normalized),
      fuzzy: round(text.breakdown.fuzzy),
      wholeWord: round(text.breakdown.wholeWord),
      startsWith: round(text.breakdown.startsWith),
      year: round(year),
      type: round(type),
      seasonEpisode: round(seasonEpisode),
      duration: round(duration),
    },
  };
}

const DEFAULT_THRESHOLD = 0.45;

function findBestMatch(query, candidates, options) {
  const threshold = options.threshold || DEFAULT_THRESHOLD;
  const ranked = candidates
    .map((candidate) => {
      const { score, breakdown, matchedOn } = scoreCandidate(query, candidate, { strictTitle: options.strictTitle !== false });
      return { candidate, score, breakdown, matchedOn };
    })
    .sort((a, b) => b.score - a.score);

  if (!options.quiet) {
    console.log(`[Match:${options.provider}] scored candidates`, {
      provider: options.provider,
      query: options.query || query.title,
      resultCount: candidates.length,
      candidates: ranked.map((r) => ({
        title: r.candidate.title,
        year: r.candidate.year,
        type: r.candidate.type,
        score: round(r.score),
        matchedOn: r.matchedOn,
      })),
    });
  }

  const top = ranked[0];
  if (!top) {
    console.log(`[Match:${options.provider}] no candidates returned by search`);
    return { best: null, score: 0, breakdown: {}, matchedOn: '', reason: 'no candidates returned by search', ranked };
  }

  const minTextScore = options.minTextScore || 0.28;
  const textPassed = (top.breakdown.textScore >= minTextScore) || (top.breakdown.exact > 0) || (top.breakdown.normalized > 0);
  const passed = top.score >= threshold && textPassed;
  const reason = passed
    ? `best candidate "${top.candidate.title}" scored ${round(top.score)} (>= threshold ${threshold}) via ${top.matchedOn}`
    : `best candidate "${top.candidate.title}" scored ${round(top.score)} (textScore ${top.breakdown.textScore}) which failed threshold ${threshold} or min text score ${minTextScore} — rejected as a likely mismatch`;

  console.log(`[Match:${options.provider}] ${passed ? 'selected result' : 'rejected — no match above threshold'}`, {
    provider: options.provider,
    query: options.query || query.title,
    resultCount: candidates.length,
    selected: passed ? top.candidate.title : null,
    score: round(top.score),
    threshold,
    breakdown: top.breakdown,
    reason,
  });

  if (!passed) {
    return { best: null, score: top.score, breakdown: top.breakdown, matchedOn: top.matchedOn, reason, ranked };
  }
  return { best: top.candidate, score: top.score, breakdown: top.breakdown, matchedOn: top.matchedOn, reason, ranked };
}

async function findBestMatchWithRetry(query, variantTitles, search, options) {
  const threshold = options.threshold || DEFAULT_THRESHOLD;
  const tried = new Set();
  let bestSoFar = null;

  for (const variant of variantTitles) {
    const key = String(variant).trim().toLowerCase();
    if (!key || tried.has(key)) continue;
    tried.add(key);

    let candidates;
    try {
      candidates = await search(variant);
    } catch (err) {
      console.warn(`[Match:${options.provider}] retry search failed:`, err.message);
      continue;
    }
    if (!candidates || !candidates.length) continue;

    const result = findBestMatch({ ...query, title: variant }, candidates, { ...options, query: variant });
    if (!bestSoFar || result.score > bestSoFar.score) bestSoFar = result;
    if (result.best && result.score >= threshold) {
      console.log(`[Match:${options.provider}] retry succeeded with variant "${variant}"`);
      return result;
    }
  }

  if (bestSoFar && bestSoFar.score > 0) {
    console.log(`[Match:${options.provider}] no variant cleared threshold — treating as not found (near-miss logged, not returned)`);
  } else {
    console.log(`[Match:${options.provider}] no results found across any title variant`);
  }

  return {
    best: null,
    score: bestSoFar ? bestSoFar.score : 0,
    breakdown: bestSoFar ? bestSoFar.breakdown : {},
    matchedOn: bestSoFar ? bestSoFar.matchedOn : '',
    reason: bestSoFar
      ? `best candidate across all variants scored ${round(bestSoFar.score)}, below threshold ${threshold} — rejected`
      : 'no results found across any title variant',
    ranked: bestSoFar ? bestSoFar.ranked : [],
  };
}

function buildRetryTitleVariants(opts) {
  const variants = [opts.title, opts.originalTitle, ...(opts.aliases || [])].filter((t) => !!t && String(t).trim().length > 0);
  return [...new Set(variants)];
}

module.exports = { findBestMatch, findBestMatchWithRetry, buildRetryTitleVariants, scoreCandidate, scoreDuration, titleWordDifference, normalizeStripQuality, extractSequelNumber };