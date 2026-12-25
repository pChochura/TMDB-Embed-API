/**
 * Ekino.ws Turnstile solver + embed resolver.
 *
 * Ekino embed pages (/watch/f/{host}/{id}) are gated by Cloudflare Turnstile.
 * Flow:
 *   1. POST /turnstile to the cloudflare-solver sidecar → Turnstile token
 *   2. POST token to ekino's /watch/verify.php with the same PHPSESSID → sets verification cookie
 *   3. Re-fetch the embed URL → actual page with iframe src pointing to the real hoster
 *   4. Extract the hoster iframe URL (voe.sx, doodstream, mixdrop, etc.)
 *
 * The existing resolvers in utils/resolvers/ can then resolve the hoster URL to a direct stream.
 */

const axios = require('axios');
const cheerio = require('cheerio');

const CF_SOLVER_URL = process.env.CF_SOLVER_URL || 'http://cloudflare-solver:407';
const EKINO_BASE = 'https://ekino.ws';
const EKINO_SITEKEY = '0x4AAAAAAAFuHEOflkh2qqPw';
const DEFAULT_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Cache the verified session so we don't re-solve for every embed
let _sessionCookie = null;
let _sessionExpiry = 0;

/**
 * Check if the solver sidecar is reachable.
 */
async function isSolverAvailable() {
  try {
    const res = await axios.get(`${CF_SOLVER_URL}/health`, { timeout: 3000 });
    return res.status === 200;
  } catch {
    return false;
  }
}

/**
 * Solve the Turnstile challenge for an ekino embed URL.
 * Returns the PHPSESSID cookie string for a verified session.
 */
async function solveEkinoTurnstile(embedUrl) {
  const now = Date.now();

  // Return cached session if still valid (10 min TTL)
  if (_sessionCookie && _sessionExpiry > now) {
    console.log('[Ekino/Turnstile] Using cached session');
    return _sessionCookie;
  }

  console.log(`[Ekino/Turnstile] Solving Turnstile for ${embedUrl}…`);

  // Step 1: Get a fresh PHPSESSID
  const initRes = await axios.get(embedUrl, {
    headers: { 'User-Agent': DEFAULT_UA, 'Referer': `${EKINO_BASE}/` },
    timeout: 10000,
    maxRedirects: 5,
    validateStatus: () => true, // accept any status
  });
  const setCookies = initRes.headers['set-cookie'] || [];
  let phpSessId = '';
  for (const c of setCookies) {
    const m = c.match(/PHPSESSID=([^;]+)/);
    if (m) { phpSessId = m[1]; break; }
  }
  if (!phpSessId) {
    console.warn('[Ekino/Turnstile] No PHPSESSID from embed page');
    // Try to continue anyway
  }

  // Step 2: Solve Turnstile via the solver sidecar
  const solveRes = await axios.post(`${CF_SOLVER_URL}/turnstile`, {
    url: embedUrl,
    sitekey: EKINO_SITEKEY,
  }, {
    timeout: 40000,
    headers: { 'Content-Type': 'application/json' },
  });

  const token = solveRes.data?.token;
  if (!token) {
    throw new Error(`Solver returned no token: ${JSON.stringify(solveRes.data).slice(0, 200)}`);
  }

  console.log(`[Ekino/Turnstile] Token obtained (${token.length} chars) in ${solveRes.data.elapsed || '?'}`);

  // Step 3: POST the token to verify.php
  const cookieHeader = phpSessId ? `PHPSESSID=${phpSessId}` : '';
  const verifyRes = await axios.post(`${EKINO_BASE}/watch/verify.php`, `verify=${encodeURIComponent(token)}`, {
    headers: {
      'User-Agent': DEFAULT_UA,
      'Referer': embedUrl,
      'Content-Type': 'application/x-www-form-urlencoded',
      'Cookie': cookieHeader,
    },
    timeout: 10000,
    validateStatus: () => true,
  });

  const verifyData = verifyRes.data;
  if (verifyData?.error) {
    // Invalidate cache on error
    _sessionCookie = null;
    _sessionExpiry = 0;
    throw new Error(`Verify rejected token: ${JSON.stringify(verifyData)}`);
  }

  // Collect all cookies from the verify response
  const verifyCookies = verifyRes.headers['set-cookie'] || [];
  const allCookies = new Map();
  if (phpSessId) allCookies.set('PHPSESSID', phpSessId);
  for (const c of [...setCookies, ...verifyCookies]) {
    const m = c.match(/^([^=]+)=([^;]*)/);
    if (m && m[2] !== 'deleted') allCookies.set(m[1], m[2]);
  }
  const fullCookie = [...allCookies.entries()].map(([k, v]) => `${k}=${v}`).join('; ');

  console.log(`[Ekino/Turnstile] Verified – cookies: ${fullCookie.length} chars`);

  // Cache the session
  _sessionCookie = fullCookie;
  _sessionExpiry = now + 10 * 60 * 1000; // 10 min
  return fullCookie;
}

/**
 * Resolve an ekino embed URL to the actual hoster iframe URL.
 *
 * @param {string} embedUrl – e.g. https://ekino.ws/watch/f/voe/abc123
 * @returns {string|null} – the hoster iframe src, or null if not found
 */
async function resolveEkinoEmbed(embedUrl) {
  try {
    const cookie = await solveEkinoTurnstile(embedUrl);

    // Step 4: Re-fetch the embed URL with the verified session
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

    // Check if we still see the Turnstile (session wasn't accepted)
    if (html.includes('turnstile') && html.includes(EKINO_SITEKEY)) {
      console.warn('[Ekino/Turnstile] Session not accepted, invalidating cache');
      _sessionCookie = null;
      _sessionExpiry = 0;
      return null;
    }

    // Extract the iframe src — that's the actual hoster URL
    const $ = cheerio.load(html);
    let iframeSrc = $('iframe').attr('src');

    // Also check for direct video/redirect patterns
    if (!iframeSrc) {
      // Some hosts use a meta refresh or JS redirect
      const metaRefresh = $('meta[http-equiv="refresh"]').attr('content');
      if (metaRefresh) {
        const urlMatch = metaRefresh.match(/url=(.+)/i);
        if (urlMatch) iframeSrc = urlMatch[1].trim();
      }
    }
    if (!iframeSrc) {
      // Check for window.location or location.href redirects
      const locMatch = html.match(/(?:window\.)?location\.(?:href|replace)\s*[=(]\s*['"]([^'"]+)['"]/);
      if (locMatch) iframeSrc = locMatch[1];
    }
    if (!iframeSrc) {
      // Check for src= in script/inline
      const srcMatch = html.match(/src\s*[:=]\s*['"]?(https?:\/\/[^\s'"<>]+)/i);
      if (srcMatch) iframeSrc = srcMatch[1];
    }

    if (!iframeSrc) {
      console.log(`[Ekino/Turnstile] No iframe/redirect found in resolved page (${html.length} chars)`);
      // Log a snippet for debugging
      if (html.length < 2000) {
        console.log(`[Ekino/Turnstile] Page content: ${html.slice(0, 500)}`);
      }
      return null;
    }

    // Normalize relative URLs
    if (iframeSrc.startsWith('//')) iframeSrc = 'https:' + iframeSrc;
    else if (iframeSrc.startsWith('/')) iframeSrc = `${EKINO_BASE}${iframeSrc}`;

    console.log(`[Ekino/Turnstile] Resolved: ${iframeSrc.slice(0, 80)}…`);
    return iframeSrc;
  } catch (err) {
    console.error(`[Ekino/Turnstile] Resolve error for ${embedUrl}: ${err.message}`);
    return null;
  }
}

/** Invalidate the cached session (e.g. after getting 403s). */
function invalidateSession() {
  _sessionCookie = null;
  _sessionExpiry = 0;
}

module.exports = { resolveEkinoEmbed, solveEkinoTurnstile, isSolverAvailable, invalidateSession };
