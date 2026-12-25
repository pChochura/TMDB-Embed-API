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
        throw new Error(`Python script failed: ${result.stderr}`);
      }
      
      // Parse JSON output
      const output = result.stdout.trim();
      const lines = output.split('\n');
      
      // Find JSON line (skip any print statements)
      let jsonLine = '';
      for (const line of lines) {
        if (line.startsWith('{') && line.endsWith('}')) {
          jsonLine = line;
          break;
        }
      }
      
      if (!jsonLine) {
        throw new Error('No JSON output from Python script');
      }
      
      const data = JSON.parse(jsonLine);
      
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
        timeout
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
    });
  }
}

module.exports = FilmanBypass;