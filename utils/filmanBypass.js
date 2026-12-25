/**
 * Cloudflare bypass for filman.cc using B00H0O/cloudflare-solver.
 *
 * The solver runs as a sidecar container. We POST the target URL to its
 * /iuam endpoint. It returns cf_clearance cookies + User-Agent that we
 * replay with axios to fetch the real HTML.
 *
 * API: https://github.com/B00H0O/cloudflare-solver
 */

const axios = require('axios');

const DEFAULT_CF_SOLVER_URL = process.env.CF_SOLVER_URL || 'http://cloudflare-solver:407';
const DEFAULT_TIMEOUT = 35000; // solver default is 29 s; give a bit extra

class FilmanBypass {
  /**
   * @param {Object} opts
   * @param {string} [opts.cfSolverUrl]  – base URL, e.g. http://cloudflare-solver:407
   * @param {number} [opts.maxTimeout]   – per-request timeout in ms
   */
  constructor(opts = {}) {
    this.baseUrl = opts.cfSolverUrl || DEFAULT_CF_SOLVER_URL;
    this.maxTimeout = opts.maxTimeout || DEFAULT_TIMEOUT;
    // Cache the solved session so we don't re-solve for every query
    this._session = null;
    this._sessionExpiry = 0;
  }

  /* ------------------------------------------------------------------ */

  /** Health-check: can we reach the solver? */
  async checkAvailability() {
    try {
      const res = await axios.get(`${this.baseUrl}/health`, { timeout: 5000 });
      return { available: true, data: res.data };
    } catch (err) {
      return { available: false, error: err.message };
    }
  }

  /* ------------------------------------------------------------------ */

  /**
   * Solve the Cloudflare challenge for a URL and get clearance cookies.
   * Returns { cf_clearance, userAgent, cookies (header string) } or throws.
   */
  async _solve(url) {
    console.log(`[CF-Solver] Solving challenge for ${url}…`);

    const res = await axios.post(
      `${this.baseUrl}/iuam`,
      { url },
      {
        timeout: this.maxTimeout + 10000,
        headers: { 'Content-Type': 'application/json' },
      }
    );

    const d = res.data;
    if (d.status !== 'completed' && !d.headers) {
      throw new Error(`Solver returned: ${JSON.stringify(d).slice(0, 300)}`);
    }

    // The solver returns { headers: { Cookie, "User-Agent" }, ip, elapsed, status }
    const cookieHeader = d.headers?.Cookie || d.headers?.cookie || '';
    const userAgent = d.headers?.['User-Agent'] || d.headers?.['user-agent'] || '';

    console.log(
      `[CF-Solver] Solved in ${d.elapsed || '?'} – ` +
      `cookies ${cookieHeader.length} chars, UA ${userAgent.slice(0, 50)}…`
    );

    return { cookieHeader, userAgent };
  }

  /* ------------------------------------------------------------------ */

  /**
   * Get a valid session (solve or return cached).
   * cf_clearance typically lasts 15–30 min; we cache for 10 min.
   */
  async _getSession(baseUrl) {
    const now = Date.now();
    if (this._session && this._sessionExpiry > now) {
      return this._session;
    }

    const session = await this._solve(baseUrl);
    this._session = session;
    this._sessionExpiry = now + 10 * 60 * 1000; // 10 min
    return session;
  }

  /* ------------------------------------------------------------------ */

  /**
   * Fetch a URL through the Cloudflare bypass.
   *
   * 1. Solve the challenge (or use cached session)
   * 2. Replay the clearance cookie + UA with axios to fetch the real HTML
   *
   * @param {string} url
   * @param {Object} [opts]
   * @returns {{ success, html, cookies, final_url, error }}
   */
  async bypassCloudflare(url, opts = {}) {
    try {
      // Solve against the base domain, not the full search URL
      const baseUrl = new URL(url).origin + '/';
      const session = await this._getSession(baseUrl);

      console.log(`[CF-Solver] Fetching ${url} with clearance cookies…`);

      const res = await axios.get(url, {
        headers: {
          'User-Agent': session.userAgent,
          'Cookie': session.cookieHeader,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'pl-PL,pl;q=0.9,en;q=0.8',
          'Referer': new URL(url).origin + '/',
        },
        timeout: 15000,
        maxRedirects: 5,
        responseType: 'text',
      });

      const html = typeof res.data === 'string' ? res.data : String(res.data);

      console.log(
        `[CF-Solver] Fetched OK – HTTP ${res.status}, ` +
        `HTML ${html.length} chars, URL ${url}`
      );

      return {
        success: true,
        html,
        cookies: this._parseCookies(session.cookieHeader),
        final_url: res.request?.res?.responseUrl || url,
        error: null,
      };
    } catch (err) {
      // If we got a 403, invalidate the session so the next call re-solves
      if (err.response?.status === 403) {
        this._session = null;
        this._sessionExpiry = 0;
      }
      console.error(`[CF-Solver] Bypass error for ${url}: ${err.message}`);
      return {
        success: false,
        html: null,
        cookies: {},
        final_url: url,
        error: err.message,
      };
    }
  }

  /* ------------------------------------------------------------------ */

  /**
   * Search filman.cc with Cloudflare bypass.
   * @param {string} query
   * @param {Object} [opts]
   */
  async search(query, opts = {}) {
    const searchUrl = `https://filman.cc/item?q=${encodeURIComponent(query)}`;
    return this.bypassCloudflare(searchUrl, opts);
  }

  /* ------------------------------------------------------------------ */

  /** Parse "k1=v1; k2=v2" into { k1: v1, k2: v2 } */
  _parseCookies(header) {
    const cookies = {};
    if (!header) return cookies;
    for (const part of header.split(';')) {
      const [k, ...v] = part.trim().split('=');
      if (k) cookies[k.trim()] = v.join('=').trim();
    }
    return cookies;
  }

  async close() {}
}

module.exports = FilmanBypass;
