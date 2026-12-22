const path = require('path');
const fs = require('fs');
const readline = require('readline');
const { spawn } = require('child_process');
const { StreamCache } = require('./streamCache');

const LIB_DIR = path.join(__dirname, '..', 'newpipe', 'build', 'install', 'newpipe', 'lib');
const COMMAND = ['java', '-Xmx128m', '-XX:+UseSerialGC', '-XX:TieredStopAtLevel=1',
  '-cp', path.join(LIB_DIR, '*'), 'newpipe.Worker'];
const TIMEOUT_MS = 45 * 1000;
const CACHE_TTL_MS = 3 * 60 * 60 * 1000; // YouTube links work for about six hours
const CACHE_ENTRIES = 200;

class NewPipeError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/**
 * Runs NewPipe Extractor, a Java library, in one long-lived process (see newpipe/).
 * The process starts with the first extraction and again after it dies.
 */
class NewPipe {
  constructor(command = COMMAND, timeoutMs = TIMEOUT_MS) {
    this.command = command;
    this.timeoutMs = timeoutMs;
    this.worker = null;
    this.nextId = 1;
    this.cache = new StreamCache(CACHE_TTL_MS, CACHE_ENTRIES);
  }

  /** The video's details and direct stream links, which work only from this machine's IP address. */
  async extract(videoId) {
    const cached = this.cache.get(videoId);
    if (cached) return cached.result;
    let request = this.cache.getInFlight(videoId);
    if (!request) {
      request = this.request(videoId).then(result => {
        this.cache.set(videoId, { result });
        return result;
      });
      this.cache.setInFlight(videoId, request);
    }
    return request;
  }

  request(videoId) {
    const worker = this.worker || this.start();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        worker.fail(new NewPipeError('EXTRACTION_TIMEOUT', 'YouTube extraction took too long'));
        worker.process.kill('SIGKILL');
      }, this.timeoutMs);
      worker.pending.set(id, { resolve, reject, timer });
      worker.process.stdin.write(`${JSON.stringify({ id, videoId })}\n`);
    });
  }

  start() {
    const [file, ...args] = this.command;
    const child = spawn(file, args, { stdio: ['pipe', 'pipe', 'inherit'] });
    const pending = new Map();
    const settle = id => {
      const entry = pending.get(id);
      if (!entry) return null;
      pending.delete(id);
      clearTimeout(entry.timer);
      return entry;
    };
    const worker = {
      process: child,
      pending,
      fail: error => {
        if (this.worker === worker) this.worker = null;
        for (const id of [...pending.keys()]) settle(id).reject(error);
      }
    };
    child.on('error', error => worker.fail(new NewPipeError('NEWPIPE_UNAVAILABLE', `Cannot run Java: ${error.message}`)));
    child.on('exit', code => worker.fail(new NewPipeError('EXTRACTION_FAILED', `NewPipe worker ended with code ${code}`)));
    child.stdin.on('error', () => {}); // the exit handler reports it
    readline.createInterface({ input: child.stdout }).on('line', line => {
      const answer = JSON.parse(line);
      const entry = settle(answer.id);
      if (!entry) return;
      if (answer.error) entry.reject(new NewPipeError(answer.error, answer.message));
      else entry.resolve(answer.result);
    });
    this.worker = worker;
    return worker;
  }

  stop() {
    this.worker?.process.kill();
  }
}

const isInstalled = () => fs.existsSync(LIB_DIR);

module.exports = { NewPipe, NewPipeError, isInstalled, newPipe: new NewPipe() };
