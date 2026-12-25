/**
 * Ekino.ws Turnstile solver using B00H0O/cloudflare-solver's /turnstile endpoint.
 *
 * Flow:
 *   1. GET embed page → extract PHPSESSID cookie
 *   2. POST /turnstile to solver with { url, sitekey } → Turnstile token
 *   3. POST token to ekino /watch/verify.php with PHPSESSID → verified session
 *   4. GET embed page again with verified PHPSESSID → actual player with hoster iframe
 *   5. Extract hoster iframe src (voe.sx, doodstream, mixdrop, etc.)
 */

const axios = require('axios');
const cheerio = require('cheerio');

const CF_SOLVER_URL = process.env.CF_SOLVER_URL || 'http://cloudflare-solver:407';
const EKINO_BASE = 'https://ekino.ws';
const EKINO_SITEKEY = '0x4AAAAAAAFuHEOflkh2qqPw';
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Cache verified session cookie — one solve unlocks all embeds for ~15 min
let _verifiedCookie = null;
let _cookieExpiry = 0;

async function isSolverAvailable() {
  try {
    const res = await axios.get(`${CF_SOLVER_URL}/health`, { timeout: 3000 });
    return res.status === 200;
  } catch {
    return false;
  }
}

/**
 * Solve the Turnstile and get a verified PHPSESSID cookie.
 */
async function getVerifiedSession(embedUrl) {
  const now = Date.now();
  if (_verifiedCookie && _cookieExpiry > now) {
    console.log('[Ekino/Turnstile] Using cached verified session');
    return _verifiedCookie;
  }

  // Step 1: Get a fresh PHPSESSID
  console.log(`[Ekino/Turnstile] Getting fresh session from ${embedUrl}`);
  const initRes = await axios.get(embedUrl, {
    headers: { 'User-Agent': DEFAULT_UA, 'Referer': `${EKINO_BASE}/` },
    timeout: 10000,
    validateStatus: () => true,
  });
  let phpSessId = '';
  for (const c of (initRes.headers['set-cookie'] || [])) {
    const m = c.match(/PHPSESSID=([^;]+)/);
    if (m) { phpSessId = m[1]; break; }
  }
  if (!phpSessId) {
    throw new Error('No PHPSESSID from embed page');
  }
  console.log(`[Ekino/Turnstile] Got PHPSESSID: ${phpSessId.slice(0, 8)}…`);

  // Step 2: Solve Turnstile via /turnstile endpoint
  console.log(`[Ekino/Turnstile] Solving Turnstile (sitekey ${EKINO_SITEKEY.slice(0, 12)}…)`);
  const solveRes = await axios.post(`${CF_SOLVER_URL}/turnstile`, {
    url: embedUrl,
    sitekey: EKINO_SITEKEY,
  }, {
    timeout: 35000,
    headers: { 'Content-Type': 'application/json' },
  });

  const token = solveRes.data?.token;
  if (!token) {
    throw new Error(`Solver returned no token: ${JSON.stringify(solveRes.data).slice(0, 300)}`);
  }
  console.log(`[Ekino/Turnstile] Token obtained (${token.length} chars, ${solveRes.data.elapsed || '?'})`);

  // Step 3: POST token to verify.php
  const verifyRes = await axios.post(
    `${EKINO_BASE}/watch/verify.php`,
    `verify=${encodeURIComponent(token)}`,
    {
      headers: {
        'User-Agent': DEFAULT_UA,
        'Referer': embedUrl,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Cookie': `PHPSESSID=${phpSessId}`,
      },
      timeout: 10000,
      validateStatus: () => true,
    }
  );

  if (verifyRes.data?.error) {
    _verifiedCookie = null;
    _cookieExpiry = 0;
    throw new Error(`Verify rejected: ${JSON.stringify(verifyRes.data)}`);
  }

  // Collect all cookies
  const allCookies = new Map();
  allCookies.set('PHPSESSID', phpSessId);
  for (const c of [...(initRes.headers['set-cookie'] || []), ...(verifyRes.headers['set-cookie'] || [])]) {
    const m = c.match(/^([^=]+)=([^;]*)/);
    if (m && m[2] !== 'deleted') allCookies.set(m[1], m[2]);
  }
  const cookie = [...allCookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

  console.log(`[Ekino/Turnstile] Verified session (${cookie.length} chars)`);
  _verifiedCookie = cookie;
  _cookieExpiry = now + 10 * 60 * 1000;
  return cookie;
}

/**
 * Resolve an ekino embed URL to the actual hoster iframe URL.
 * @param {string} embedUrl – e.g. https://ekino.ws/watch/f/voe/abc123
 * @returns {string|null} – hoster iframe src, or null
 */
async function resolveEkinoEmbed(embedUrl) {
  try {
    const cookie = await getVerifiedSession(embedUrl);

    // Step 4: Re-fetch embed with verified session
    console.log(`[Ekino/Turnstile] Fetching resolved embed: ${embedUrl.slice(0, 60)}…`);
    const res = await axios.get(embedUrl, {
      headers: {
        'User-Agent': DEFAULT_UA,
        'Referer': `${EKINO_BASE}/`,
        'Cookie': cookie,
      },
      timeout: 10000,
      responseType: 'text',
    });

    const html = typeof res.data === 'string' ? res.data : String(res.data);

    // If we still see Turnstile, session wasn't accepted
    if (html.includes(EKINO_SITEKEY)) {
      console.warn('[Ekino/Turnstile] Session not accepted, invalidating');
      _verifiedCookie = null;
      _cookieExpiry = 0;
      return null;
    }

    // Step 5: Extract hoster iframe src
    const $ = cheerio.load(html);
    let src = $('iframe').attr('src');

    if (!src) {
      // Check meta refresh
      const meta = $('meta[http-equiv="refresh"]').attr('content');
      if (meta) {
        const m = meta.match(/url=(.+)/i);
        if (m) src = m[1].trim();
      }
    }
    if (!src) {
      // Check JS redirects
      const m = html.match(/(?:window\.)?location\.(?:href|replace)\s*[=(]\s*['"]([^'"]+)['"]/);
      if (m) src = m[1];
    }
    if (!src) {
      // Check any external src
      const m = html.match(/src\s*[:=]\s*['"]?(https?:\/\/[^\s'"<>]+)/i);
      if (m && !m[1].includes('ekino') && !m[1].includes('cloudflare') && !m[1].includes('jquery')) {
        src = m[1];
      }
    }

    if (!src) {
      console.log(`[Ekino/Turnstile] No iframe in resolved page (${html.length} chars)`);
      if (html.length < 1500) console.log(`[Ekino/Turnstile] Content: ${html.slice(0, 500)}`);
      return null;
    }

    if (src.startsWith('//')) src = 'https:' + src;
    else if (src.startsWith('/')) src = `${EKINO_BASE}${src}`;

    console.log(`[Ekino/Turnstile] Resolved → ${src.slice(0, 80)}…`);
    return src;
  } catch (err) {
    if (err.response?.status === 403) {
      _verifiedCookie = null;
      _cookieExpiry = 0;
    }
    console.error(`[Ekino/Turnstile] Error: ${err.message}`);
    return null;
  }
}

function invalidateSession() {
  _verifiedCookie = null;
  _cookieExpiry = 0;
}

module.exports = { resolveEkinoEmbed, isSolverAvailable, invalidateSession };
