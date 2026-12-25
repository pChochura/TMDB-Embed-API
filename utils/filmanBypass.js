/**
 * Node.js wrapper for filman.cc Cloudflare bypass using Playwright
 */

const { chromium } = require('playwright-core');
const path = require('path');

class FilmanBypass {
  constructor() {
    this.browser = null;
    this.context = null;
    this.page = null;
  }

  /**
   * Initialize Playwright browser
   */
  async initialize() {
    if (this.browser) return;

    try {
      // Check if Chromium is available at system path
      const chromiumPath = process.env.BROWSER_EXECUTABLE_PATH || '/usr/bin/chromium-browser';
      
      console.log(`[Filman] Initializing Playwright with Chromium at: ${chromiumPath}`);
      
      this.browser = await chromium.launch({
        executablePath: chromiumPath,
        headless: true,
        args: [
          '--no-sandbox',
          '--disable-dev-shm-usage',
          '--disable-gpu',
          '--disable-setuid-sandbox',
          '--disable-extensions',
          '--disable-background-networking',
          '--disable-sync',
          '--disable-translate',
          '--metrics-recording-only',
          '--no-first-run',
          '--safebrowsing-disable-auto-update',
          '--enable-automation',
          '--password-store=basic',
        ]
      });

      this.context = await this.browser.newContext({
        viewport: { width: 1920, height: 1080 },
        userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        permissions: ['geolocation', 'notifications'],
      });

      this.page = await this.context.newPage();
      
      // Set network idle timeout
      await this.page.setDefaultNavigationTimeout(60000);
      
      console.log('[Filman] Playwright initialized successfully');
    } catch (error) {
      console.error('[Filman] Failed to initialize Playwright:', error.message);
      throw error;
    }
  }

  /**
   * Check if Playwright is available
   */
  async checkAvailability() {
    try {
      const chromiumPath = process.env.BROWSER_EXECUTABLE_PATH || '/usr/bin/chromium-browser';
      
      // Check if Chromium exists
      const fs = require('fs');
      if (!fs.existsSync(chromiumPath)) {
        return {
          available: false,
          error: `Chromium not found at ${chromiumPath}`,
          chromiumPath
        };
      }
      
      return {
        available: true,
        chromiumPath
      };
    } catch (error) {
      return {
        available: false,
        error: error.message
      };
    }
  }

  /**
   * Bypass Cloudflare protection on filman.cc
   * @param {string} url - The URL to access
   * @param {Object} options - Additional options
   * @returns {Promise<Object>} Result with HTML and cookies
   */
  async bypassCloudflare(url, options = {}) {
    const { timeout = 30000 } = options;
    
    await this.initialize();
    
    try {
      console.log(`[Filman] Navigating to ${url} with Playwright (timeout: ${timeout}ms)...`);
      
      // Navigate to URL with shorter timeout and networkidle0 (faster than networkidle)
      await this.page.goto(url, { 
        waitUntil: 'domcontentloaded',  // Changed from 'networkidle' to 'domcontentloaded'
        timeout: timeout
      });
      
      console.log(`[Filman] Navigation complete. Current URL: ${this.page.url()}`);
      
      // Wait for any JS to execute (shorter wait)
      await this.page.waitForTimeout(2000);
      
      // Get page HTML
      const html = await this.page.content();
      const finalUrl = this.page.url();
      
      // Get cookies
      const cookies = await this.page.cookies();
      const cookieDict = {};
      for (const cookie of cookies) {
        cookieDict[cookie.name] = cookie.value;
      }
      
      console.log(`[Filman] Page loaded successfully. HTML size: ${html.length} chars`);
      console.log(`[Filman] Cookies: ${Object.keys(cookieDict).length} found`);
      
      return {
        success: true,
        html: html,
        cookies: cookieDict,
        final_url: finalUrl,
        error: null
      };
      
    } catch (error) {
      console.error(`[Filman] Error during bypass:`, error.message);
      // Get any error details
      if (error.message && error.message.includes('Timeout')) {
        console.error('[Filman] Navigation timed out - Cloudflare may be blocking this IP or the page is not loading');
      }
      return {
        success: false,
        error: error.message,
        html: null,
        cookies: {},
        final_url: url
      };
    }
  }

  /**
   * Search filman.cc with Cloudflare bypass
   * @param {string} query - Search query
   * @returns {Promise<Object>} Search results
   */
  async search(query, options = {}) {
    const searchUrl = `https://filman.cc/item?q=${encodeURIComponent(query)}`;
    return this.bypassCloudflare(searchUrl, options);
  }

  /**
   * Close browser
   */
  async close() {
    if (this.page) {
      await this.page.close().catch(() => {});
      this.page = null;
    }
    if (this.context) {
      await this.context.close().catch(() => {});
      this.context = null;
    }
    if (this.browser) {
      await this.browser.close().catch(() => {});
      this.browser = null;
    }
  }
}

module.exports = FilmanBypass;