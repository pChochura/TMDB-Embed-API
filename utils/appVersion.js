const fetch = require('node-fetch');

const TIWI_GRADLE_URL =
  process.env.TIWI_VERSION_URL ||
  'https://raw.githubusercontent.com/pChochura/Tiwi/master/app/build.gradle.kts';
const CACHE_TTL_MS = 5 * 60 * 1000;

let cachedVersion = null;
let cachedAt = 0;

function parseGradleAppVersion(gradleText) {
  if (typeof gradleText !== 'string') return null;
  const codeMatch = gradleText.match(/versionCode\s*=\s*(\d+)/);
  const nameMatch = gradleText.match(/versionName\s*=\s*"([^"]+)"/);
  if (!codeMatch && !nameMatch) return null;
  return {
    versionCode: codeMatch ? Number.parseInt(codeMatch[1], 10) : null,
    versionName: nameMatch ? nameMatch[1] : null,
  };
}

async function fetchLatestAppVersion({
  fetchImpl = fetch,
  url = TIWI_GRADLE_URL,
  ttlMs = CACHE_TTL_MS,
  now = Date.now,
} = {}) {
  const currentTime = now();
  if (cachedVersion && currentTime - cachedAt < ttlMs) {
    return cachedVersion;
  }

  try {
    const response = await fetchImpl(url, { timeout: 5000 });
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const text = await response.text();
    const parsed = parseGradleAppVersion(text);
    if (!parsed) {
      throw new Error('Could not parse versionCode/versionName');
    }
    cachedVersion = parsed;
    cachedAt = currentTime;
    return parsed;
  } catch (err) {
    if (cachedVersion) {
      return cachedVersion;
    }
    throw err;
  }
}

function resetAppVersionCache() {
  cachedVersion = null;
  cachedAt = 0;
}

module.exports = {
  parseGradleAppVersion,
  fetchLatestAppVersion,
  resetAppVersionCache,
};
