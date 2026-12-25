/**
 * Ekino.ws Turnstile resolver — tries multiple solvers in sequence.
 *
 * Solver 1: B00H0O/cloudflare-solver /turnstile (fast, sitekey-based)
 * Solver 2: FlareSolverr request.get (full browser, loads the page and waits)
 *
 * After getting past Turnstile, the embed page shows an iframe with the
 * actual hoster URL (voe, dood, mix, etc.)
 */

const axios = require('axios');
const cheerio = require('cheerio');

const CF_SOLVER_URL = process.env.CF_SOLVER_URL || 'http://cloudflare-solver:407';
const FLARESOLVERR_URL = process.env.FLARESOLVERR_URL || 'http://flaresolverr:8191/v1';
const EKINO_BASE = 'https://ekino.ws';
const EKINO_SITEKEY = '0x4AAAAAAAFuHEOflkh2qqPw';
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

let _verifiedCookie = null;
let _cookieExpiry = 0;
let _solverStatus = { b00h0o: null, flaresolverr: null }; // null=untested, true=works, false=broken

/* ── Availability checks ─────────────────────────────────────────── */

async function isB00H0OAvailable() {
  try {
    const r = await axios.get(`${CF_SOLVER_URL}/health`, { timeout: 3000 });
    return r.status === 200;
  } catch { return false; }
}

async function isFlareSolverrAvailable() {
  try {
    const r = await axios.post(FLARESOLVERR_URL, { cmd: 'sessions.list' }, { timeout: 5000 });
    return r.status === 200;
  } catch { return false; }
}

async function isSolverAvailable() {
  const [b, f] = await Promise.all([isB00H0OAvailable(), isFlareSolverrAvailable()]);
  return b || f;
}

/* ── Solver 1: B00H0O /turnstile ─────────────────────────────────── */

async function solveWithB00H0O(embedUrl, phpSessId) {
  console.log(`[Ekino/B00H0O] Solving Turnstile for ${embedUrl.slice(0, 60)}…`);
  const res = await axios.post(`${CF_SOLVER_URL}/turnstile`, {
    url: embedUrl,
    sitekey: EKINO_SITEKEY,
  }, { timeout: 35000, headers: { 'Content-Type': 'application/json' } });

  const token = res.data?.token;
  if (!token) throw new Error(`No token: ${JSON.stringify(res.data).slice(0, 200)}`);
  console.log(`[Ekino/B00H0O] Token (${token.length} chars, ${res.data.elapsed || '?'})`);
  return token;
}

/* ── Solver 2: FlareSolverr request.get ──────────────────────────── */

async function solveWithFlareSolverr(embedUrl) {
  console.log(`[Ekino/FlareSolverr] Loading ${embedUrl.slice(0, 60)}…`);
  const res = await axios.post(FLARESOLVERR_URL, {
    cmd: 'request.get',
    url: embedUrl,
    maxTimeout: 45000,
  }, { timeout: 55000, headers: { 'Content-Type': 'application/json' } });

  const data = res.data;
  if (data.status !== 'ok' || !data.solution) {
    throw new Error(`FlareSolverr: ${data.message || JSON.stringify(data).slice(0, 200)}`);
  }

  const html = data.solution.response || '';
  const cookies = {};
  for (const c of (data.solution.cookies || [])) {
    cookies[c.name] = c.value;
  }

  console.log(`[Ekino/FlareSolverr] Got page (${html.length} chars, status ${data.solution.status})`);

  // FlareSolverr already loaded the page through the challenge
  // Check if the HTML has the actual player (not Turnstile)
  if (html.includes(EKINO_SITEKEY)) {
    throw new Error('FlareSolverr page still shows Turnstile');
  }

  // Return the HTML directly — no need for verify step
  return { html, cookies };
}

/* ── Main resolution logic ───────────────────────────────────────── */

/**
 * Extract the hoster iframe URL from resolved embed HTML.
 */
function extractHosterUrl(html) {
  const $ = cheerio.load(html);
  let src = $('iframe').attr('src');

  if (!src) {
    const meta = $('meta[http-equiv="refresh"]').attr('content');
    if (meta) { const m = meta.match(/url=(.+)/i); if (m) src = m[1].trim(); }
  }
  if (!src) {
    const m = html.match(/(?:window\.)?location\.(?:href|replace)\s*[=(]\s*['"]([^'"]+)['"]/);
    if (m) src = m[1];
  }
  if (!src) {
    const m = html.match(/src\s*[:=]\s*['"]?(https?:\/\/[^\s'"<>]+)/i);
    if (m && !m[1].includes('ekino') && !m[1].includes('cloudflare') && !m[1].includes('jquery')) {
      src = m[1];
    }
  }
  if (!src) return null;
  if (src.startsWith('//')) src = 'https:' + src;
  else if (src.startsWith('/')) src = `${EKINO_BASE}${src}`;
  return src;
}

/**
 * Resolve an ekino embed URL to the actual hoster URL.
 * Tries B00H0O first, then FlareSolverr.
 */
async function resolveEkinoEmbed(embedUrl) {
  // ── Try B00H0O /turnstile (token → verify → fetch) ──
  if (_solverStatus.b00h0o !== false) {
    try {
      const now = Date.now();
      let cookie = (_verifiedCookie && _cookieExpiry > now) ? _verifiedCookie : null;

      if (!cookie) {
        // Get session
        const initRes = await axios.get(embedUrl, {
          headers: { 'User-Agent': DEFAULT_UA, 'Referer': `${EKINO_BASE}/` },
          timeout: 10000, validateStatus: () => true,
        });
        let phpSessId = '';
        for (const c of (initRes.headers['set-cookie'] || [])) {
          const m = c.match(/PHPSESSID=([^;]+)/); if (m) { phpSessId = m[1]; break; }
        }
        if (!phpSessId) throw new Error('No PHPSESSID');

        // Solve
        const token = await solveWithB00H0O(embedUrl, phpSessId);

        // Verify
        const verifyRes = await axios.post(`${EKINO_BASE}/watch/verify.php`,
          `verify=${encodeURIComponent(token)}`, {
            headers: {
              'User-Agent': DEFAULT_UA, 'Referer': embedUrl,
              'Content-Type': 'application/x-www-form-urlencoded',
              'Cookie': `PHPSESSID=${phpSessId}`,
            }, timeout: 10000, validateStatus: () => true,
          });
        if (verifyRes.data?.error) throw new Error('Verify rejected token');

        const allCookies = new Map();
        allCookies.set('PHPSESSID', phpSessId);
        for (const c of [...(initRes.headers['set-cookie'] || []), ...(verifyRes.headers['set-cookie'] || [])]) {
          const m = c.match(/^([^=]+)=([^;]*)/);
          if (m && m[2] !== 'deleted') allCookies.set(m[1], m[2]);
        }
        cookie = [...allCookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
        _verifiedCookie = cookie;
        _cookieExpiry = Date.now() + 10 * 60 * 1000;
      }

      // Fetch resolved page
      const res = await axios.get(embedUrl, {
        headers: { 'User-Agent': DEFAULT_UA, 'Referer': `${EKINO_BASE}/`, 'Cookie': cookie },
        timeout: 10000, responseType: 'text',
      });
      const html = typeof res.data === 'string' ? res.data : String(res.data);
      if (html.includes(EKINO_SITEKEY)) {
        _verifiedCookie = null; _cookieExpiry = 0;
        throw new Error('Still shows Turnstile after verify');
      }
      const hosterUrl = extractHosterUrl(html);
      if (hosterUrl) {
        _solverStatus.b00h0o = true;
        console.log(`[Ekino/B00H0O] Resolved → ${hosterUrl.slice(0, 80)}…`);
        return hosterUrl;
      }
      throw new Error(`No iframe in resolved page (${html.length} chars)`);

    } catch (err) {
      console.warn(`[Ekino/B00H0O] Failed: ${err.message}`);
      _solverStatus.b00h0o = false;
    }
  }

  // ── Try FlareSolverr (full browser load) ──
  if (_solverStatus.flaresolverr !== false) {
    try {
      const { html } = await solveWithFlareSolverr(embedUrl);
      const hosterUrl = extractHosterUrl(html);
      if (hosterUrl) {
        _solverStatus.flaresolverr = true;
        console.log(`[Ekino/FlareSolverr] Resolved → ${hosterUrl.slice(0, 80)}…`);
        return hosterUrl;
      }
      throw new Error(`No iframe in FlareSolverr page (${html.length} chars)`);
    } catch (err) {
      console.warn(`[Ekino/FlareSolverr] Failed: ${err.message}`);
      _solverStatus.flaresolverr = false;
    }
  }

  console.warn('[Ekino/Turnstile] All solvers failed');
  return null;
}

function invalidateSession() {
  _verifiedCookie = null;
  _cookieExpiry = 0;
  _solverStatus = { b00h0o: null, flaresolverr: null };
}

module.exports = { resolveEkinoEmbed, isSolverAvailable, invalidateSession };
