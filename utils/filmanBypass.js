/**
 * Cloudflare bypass for filman.cc / zaluknij.cc using FlareSolverr.
 *
 * FlareSolverr runs as a sidecar container and handles Cloudflare managed
 * challenges via its own headless browser. We just POST the target URL and
 * get the solved HTML back.
 *
 * API docs: https://github.com/FlareSolverr/FlareSolverr
 */

const axios = require('axios');

const DEFAULT_FLARESOLVERR_URL = process.env.FLARESOLVERR_URL || 'http://flaresolverr:8191/v1';
const DEFAULT_TIMEOUT = 60000; // FlareSolverr may need up to 60 s for a challenge

class FilmanBypass {
  /**
   * @param {Object} opts
   * @param {string} [opts.flareSolverrUrl] – base URL, e.g. http://flaresolverr:8191/v1
   * @param {number} [opts.maxTimeout]      – per-request timeout in ms
   */
  constructor(opts = {}) {
    this.baseUrl = opts.flareSolverrUrl || DEFAULT_FLARESOLVERR_URL;
    this.maxTimeout = opts.maxTimeout || DEFAULT_TIMEOUT;
  }

  /* ------------------------------------------------------------------ */

  /** Quick health-check: can we reach FlareSolverr at all? */
  async checkAvailability() {
    try {
      // FlareSolverr doesn't have a dedicated health endpoint on /v1,
      // but any POST with an unknown command returns 200 + errorMessage.
      // A TCP-level failure means the container isn't reachable.
      const res = await axios.post(
        this.baseUrl,
        { cmd: 'sessions.list' },
        { timeout: 5000 }
      );
      return { available: true, version: res.data?.version || 'unknown' };
    } catch (err) {
      return { available: false, error: err.message };
    }
  }

  /* ------------------------------------------------------------------ */

  /**
   * Fetch a URL through FlareSolverr, solving any Cloudflare challenge.
   *
   * @param {string} url      – target URL
   * @param {Object} [opts]
   * @param {number} [opts.timeout] – ms (capped to this.maxTimeout)
   * @returns {{ success: boolean, html: string|null, cookies: Object, final_url: string, error: string|null }}
   */
  async bypassCloudflare(url, opts = {}) {
    const timeout = Math.min(opts.timeout || this.maxTimeout, this.maxTimeout);

    try {
      console.log(`[FlareSolverr] Requesting ${url} (timeout ${timeout}ms)…`);

      const res = await axios.post(
        this.baseUrl,
        {
          cmd: 'request.get',
          url,
          maxTimeout: timeout,
        },
        {
          timeout: timeout + 10000, // give axios a bit more than FlareSolverr
          headers: { 'Content-Type': 'application/json' },
        }
      );

      const data = res.data;

      if (data.status === 'ok' && data.solution) {
        const html = data.solution.response || '';
        const cookies = {};
        for (const c of data.solution.cookies || []) {
          cookies[c.name] = c.value;
        }

        console.log(
          `[FlareSolverr] OK – status ${data.solution.status}, ` +
          `HTML ${html.length} chars, ${Object.keys(cookies).length} cookies, ` +
          `URL ${data.solution.url}`
        );

        return {
          success: data.solution.status >= 200 && data.solution.status < 400,
          html,
          cookies,
          final_url: data.solution.url || url,
          error: data.solution.status >= 400
            ? `upstream ${data.solution.status}`
            : null,
        };
      }

      // FlareSolverr returned an error envelope
      const msg = data.message || JSON.stringify(data);
      console.warn(`[FlareSolverr] solve failed: ${msg}`);
      return { success: false, html: null, cookies: {}, final_url: url, error: msg };

    } catch (err) {
      console.error(`[FlareSolverr] request error: ${err.message}`);
      return { success: false, html: null, cookies: {}, final_url: url, error: err.message };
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

  /** No persistent state to tear down, but keep the interface. */
  async close() {}
}

module.exports = FilmanBypass;
