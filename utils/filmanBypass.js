/**
 * Node.js wrapper for filman.cc Cloudflare bypass using Python/pydoll
 */

const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs').promises;

class FilmanBypass {
  constructor() {
    this.pythonScript = path.join(__dirname, 'filman_bypass.py');
  }

  /**
   * Check if Python and pydoll are available
   */
  async checkAvailability() {
    try {
      // Check if Python script exists
      await fs.access(this.pythonScript);
      
      // Try to run a simple Python command
      const result = await this._runPython(['--version']);
      return {
        available: true,
        python: result.stdout?.trim() || 'Python available',
        script: this.pythonScript
      };
    } catch (error) {
      return {
        available: false,
        error: error.message,
        script: this.pythonScript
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
    
    try {
      const result = await this._runPython([url], { timeout });
      
      if (result.code !== 0) {
        throw new Error(`Python script failed with code ${result.code}: ${result.stderr || result.stdout}`);
      }
      
      // Parse JSON output
      const output = result.stdout.trim();
      
      // Find the JSON line (skip any print statements)
      let jsonLine = '';
      let lastLine = '';
      for (const line of output.split('\n')) {
        if (line.trim().startsWith('{')) {
          jsonLine = line.trim();
        }
        lastLine = line.trim();
      }
      
      // If we found a JSON line, use it; otherwise try the last line
      const jsonToParse = jsonLine || lastLine;
      
      if (!jsonToParse || !jsonToParse.startsWith('{')) {
        throw new Error(`No JSON output from Python script. Full stdout: ${output.substring(0, 500)}`);
      }
      
      const data = JSON.parse(jsonToParse);
      
      if (!data.success) {
        throw new Error(`Cloudflare bypass failed: ${data.error || 'Unknown error'}`);
      }
      
      return data;
    } catch (error) {
      console.error(`Filman bypass error for ${url}:`, error.message);
      throw error;
    }
  }

  /**
   * Search filman.cc with Cloudflare bypass
   * @param {string} query - Search query
   * @returns {Promise<Object>} Search results
   */
  async search(query, options = {}) {
    return this.bypassCloudflare(`search ${query}`, options);
  }

  /**
   * Run Python script with given arguments
   * @private
   */
  _runPython(args, options = {}) {
    return new Promise((resolve, reject) => {
      const { timeout = 60000 } = options;
      
      const pythonProcess = spawn('python3', [this.pythonScript, ...args], {
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout,
        env: { ...process.env, DISPLAY: process.env.DISPLAY || ':99' }
      });
      
      let stdout = '';
      let stderr = '';
      
      pythonProcess.stdout.on('data', (data) => {
        stdout += data.toString();
      });
      
      pythonProcess.stderr.on('data', (data) => {
        stderr += data.toString();
      });
      
      pythonProcess.on('close', (code) => {
        resolve({ code, stdout, stderr });
      });
      
      pythonProcess.on('error', (error) => {
        reject(error);
      });
      
      // Timeout handler
      const timer = setTimeout(() => {
        pythonProcess.kill('SIGTERM');
        resolve({ code: -1, stdout, stderr: 'Timeout exceeded' });
      }, timeout);
      
      pythonProcess.on('close', () => {
        clearTimeout(timer);
      });
    });
  }
}

module.exports = FilmanBypass;