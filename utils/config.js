require('dotenv').config();
const fs = require('fs');
const path = require('path');
function resolveOverridePath() {
  if (process.env.USER_CONFIG_PATH) return process.env.USER_CONFIG_PATH;
  const dataPath = path.join(process.cwd(), 'data', 'user-config.json');
  if (fs.existsSync(dataPath)) return dataPath;

  const newPath = path.join(process.cwd(), 'utils', 'user-config.json');
  if (fs.existsSync(newPath)) {
    try {
      if (fs.statSync(newPath).isDirectory()) {
        return path.join(newPath, 'user-config.json');
      }
    } catch {
      /* ignore stat error */
    }
    return newPath;
  }
  const legacyPath = path.join(process.cwd(), 'user-config.json');
  if (fs.existsSync(legacyPath)) return legacyPath;
  if (fs.existsSync(path.join(process.cwd(), 'data'))) return dataPath;
  return newPath;
}

const OVERRIDE_PATH = resolveOverridePath();
const CONFIG_SCHEMA_VERSION = 1; // Increment when structure / semantics change

function parseJsonMaybe(val) {
  if (!val) return null;
  const trimmed = val.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try { return JSON.parse(trimmed); } catch { return null; }
  }
  return null;
}

function parseCookies(raw) {
  if (!raw) return [];
  const text = raw.trim();
  if (!text) return [];
  let arr = [];
  const json = parseJsonMaybe(text);
  if (Array.isArray(json)) arr = json; else {
    arr = text.split(/[,;\n]+/).map(s => s.trim()).filter(Boolean);
  }
  return Array.from(new Set(arr.map(c => c.replace(/^ui=/,'').trim()).filter(Boolean)));
}

function parseBridgeUrls(raw) {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return Array.from(new Set(raw.map(u => String(u).trim().replace(/\/+$/, '')).filter(Boolean)));
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    const json = parseJsonMaybe(trimmed);
    if (Array.isArray(json)) {
      return Array.from(new Set(json.map(u => String(u).trim().replace(/\/+$/, '')).filter(Boolean)));
    }
    const parts = trimmed.split(/[\n,;]+/).map(s => s.trim().replace(/\/+$/, '')).filter(Boolean);
    return Array.from(new Set(parts));
  }
  return [];
}

function parseLanguages(raw) {
  if (!raw) return null;
  if (Array.isArray(raw)) {
    const arr = raw.map(s => String(s).trim().toLowerCase()).filter(Boolean);
    return arr.length ? Array.from(new Set(arr)) : null;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    const json = parseJsonMaybe(trimmed);
    if (Array.isArray(json)) {
      const arr = json.map(s => String(s).trim().toLowerCase()).filter(Boolean);
      return arr.length ? Array.from(new Set(arr)) : null;
    }
    const parts = trimmed.split(/[\s,;]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
    return parts.length ? Array.from(new Set(parts)) : null;
  }
  return null;
}

function readOverrideFile() {
  try {
    if (fs.existsSync(OVERRIDE_PATH)) {
      const stat = fs.statSync(OVERRIDE_PATH);
      const filePath = stat.isDirectory() ? path.join(OVERRIDE_PATH, 'user-config.json') : OVERRIDE_PATH;
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf8');
        const data = JSON.parse(raw);
        return data && typeof data === 'object' ? data : {};
      }
      return {};
    }
  } catch (e) {
    console.warn('[config] Failed to read override file:', e.message);
  }
  return {};
}

function writeOverrideFile(obj) {
  try {
    const dir = path.dirname(OVERRIDE_PATH);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    fs.writeFileSync(OVERRIDE_PATH, JSON.stringify(obj, null, 2));
    return true;
  } catch (e) {
    console.error('[config] Failed to write override file:', e.message);
    return false;
  }
}

function getProviderNames() {
  try {
    const providersDir = path.join(process.cwd(), 'providers');
    if (!fs.existsSync(providersDir)) return [];
    return fs.readdirSync(providersDir)
      .filter(file => file.endsWith('.js') && file !== 'registry.js')
      .map(file => path.parse(file).name.toLowerCase());
  } catch (e) {
    console.warn('[config] Failed to scan providers directory:', e.message);
    return [];
  }
}

function normalizeConfig(base) {
  const cfg = { ...base };
  // Marker: if user explicitly provided an empty array for tmdbApiKeys in override file we should not resurrect legacy key
  const explicitEmptyKeys = Array.isArray(cfg.tmdbApiKeys) && cfg.tmdbApiKeys.length === 0 && Object.prototype.hasOwnProperty.call(base,'tmdbApiKeys');
  if (!cfg.configVersion) cfg.configVersion = CONFIG_SCHEMA_VERSION;
  // Derive structured views
  cfg.minQualities = parseJsonMaybe(cfg.minQualitiesRaw) || (cfg.minQualitiesRaw ? { default: cfg.minQualitiesRaw } : null);
  cfg.excludeCodecs = parseJsonMaybe(cfg.excludeCodecsRaw) || null;
  cfg.febboxCookies = Array.isArray(cfg.febboxCookies) ? cfg.febboxCookies : parseCookies(cfg.febboxCookies);
  cfg.allowedLanguages = parseLanguages(cfg.allowedLanguages);
  cfg.excludeLanguages = parseLanguages(cfg.excludeLanguages);

  // Stremio HTTP Addon Bridge URLs support
  const rawBridgeUrls = cfg.stremioBridgeUrls ?? cfg.STREMIO_BRIDGE_URLS ?? null;
  cfg.stremioBridgeUrls = parseBridgeUrls(rawBridgeUrls);
  delete cfg.STREMIO_BRIDGE_URLS;

  // Polish Stremio HTTP Addon Bridge URLs support
  const rawPolishBridgeUrls = cfg.polishStremioBridgeUrls ?? cfg.STREMIO_POLISH_BRIDGE_URLS ?? null;
  cfg.polishStremioBridgeUrls = parseBridgeUrls(rawPolishBridgeUrls);
  delete cfg.STREMIO_POLISH_BRIDGE_URLS;

  // TMDB multi-key support: allow tmdbApiKeys (array) or legacy single tmdbApiKey
  if (cfg.tmdbApiKeys && !Array.isArray(cfg.tmdbApiKeys)) {
    if (typeof cfg.tmdbApiKeys === 'string') {
      // split by newline/comma/semicolon
      cfg.tmdbApiKeys = cfg.tmdbApiKeys.split(/[\n,;]+/).map(s=>s.trim()).filter(Boolean);
    } else cfg.tmdbApiKeys = [];
  }
  if (!cfg.tmdbApiKeys || !cfg.tmdbApiKeys.length) {
    if (!explicitEmptyKeys && cfg.tmdbApiKey) cfg.tmdbApiKeys = [cfg.tmdbApiKey];
    else cfg.tmdbApiKeys = [];
  }
  // If user explicitly cleared tmdbApiKeys via override, also clear legacy single key so it is not shown
  if (explicitEmptyKeys) {
    cfg.tmdbApiKey = null;
  }
  // Ensure dedupe + trim
  cfg.tmdbApiKeys = Array.from(new Set(cfg.tmdbApiKeys.map(k=>String(k).trim()).filter(Boolean)));
  // Do not expose legacy single-key field in merged config output
  delete cfg.tmdbApiKey;
  
  // Dynamic provider enable flags (include known providers even if not yet created on disk)
  const providerNames = Array.from(new Set([...getProviderNames(), 'movieweb', 'stremiobridge']));
  const boolKeys = providerNames.map(name => `enable${name.charAt(0).toUpperCase() + name.slice(1)}Provider`);
  boolKeys.push('disableCache', 'enablePStreamApi', 'disableUrlValidation', 'disable4khdhubUrlValidation', 'enableProxy', 'enableFilmanCloudflareBypass');
  
  boolKeys.forEach(k=>{ if (cfg[k] === 'true') cfg[k] = true; else if (cfg[k] === 'false') cfg[k] = false; });

  // Handle camelCase aliases
  if (cfg.enableStremioBridgeProvider !== undefined && cfg.enableStremiobridgeProvider === undefined) {
    cfg.enableStremiobridgeProvider = cfg.enableStremioBridgeProvider === 'true' || cfg.enableStremioBridgeProvider === true;
  }
  if (cfg.enableMovieWebProvider !== undefined && cfg.enableMoviewebProvider === undefined) {
    cfg.enableMoviewebProvider = cfg.enableMovieWebProvider === 'true' || cfg.enableMovieWebProvider === true;
  }
  if (cfg.enableVidZeeProvider !== undefined && cfg.enableVidzeeProvider === undefined) {
    cfg.enableVidzeeProvider = cfg.enableVidZeeProvider === 'true' || cfg.enableVidZeeProvider === true;
  }
  
  // Set defaults for provider enable flags
  // Sidecar-dependent providers (stremiobridge) and slow/unstable providers (cinezo, hexa) default to disabled
  providerNames.forEach(name => {
    const flag = `enable${name.charAt(0).toUpperCase() + name.slice(1)}Provider`;
    if (cfg[flag] === undefined) {
      cfg[flag] = !['cinezo', 'hexa', 'stremiobridge'].includes(name);
    }
  });
  
  // Default values for other flags
  if (cfg.disableCache === undefined) cfg.disableCache = false;
  if (cfg.enablePStreamApi === undefined) cfg.enablePStreamApi = true;
  if (cfg.enableProxy === undefined) cfg.enableProxy = false; // default off
  if (cfg.enableBajeczki24 === undefined) cfg.enableBajeczki24 = true;
  if (cfg.enableFilmanCloudflareBypass === undefined) cfg.enableFilmanCloudflareBypass = false; // Disabled: filman.cc managed challenge can't be solved from datacenter IPs
  // Proxy features removed; always use direct connections
  if (cfg.disableUrlValidation === undefined) cfg.disableUrlValidation = false;
  if (cfg.disable4khdhubUrlValidation === undefined) cfg.disable4khdhubUrlValidation = false;
  // TMDB ID used by the dashboard's "Run Provider Functional Checks" feature
  if (!cfg.providerCheckTmdbId) cfg.providerCheckTmdbId = '278';
  return cfg;
}

function applyConfigToEnv(cfg){
  // Mirror config values into process.env so legacy provider code continues to work without .env file
  if (cfg.port) process.env.API_PORT = String(cfg.port);
  // Backward compat: set single TMDB_API_KEY env to first key if available
  if (cfg.tmdbApiKeys && cfg.tmdbApiKeys.length) process.env.TMDB_API_KEY = cfg.tmdbApiKeys[0];
  else if (cfg.tmdbApiKey) process.env.TMDB_API_KEY = cfg.tmdbApiKey; else delete process.env.TMDB_API_KEY;
  if (cfg.defaultProviders) process.env.DEFAULT_PROVIDERS = cfg.defaultProviders.join(',');
  if (cfg.minQualitiesRaw) process.env.MIN_QUALITIES = cfg.minQualitiesRaw; else delete process.env.MIN_QUALITIES;
  if (cfg.excludeCodecsRaw) process.env.EXCLUDE_CODECS = cfg.excludeCodecsRaw; else delete process.env.EXCLUDE_CODECS;
  if (cfg.allowedLanguages && cfg.allowedLanguages.length) process.env.ALLOWED_LANGUAGES = cfg.allowedLanguages.join(',');
  else delete process.env.ALLOWED_LANGUAGES;
  if (cfg.excludeLanguages && cfg.excludeLanguages.length) process.env.EXCLUDE_LANGUAGES = cfg.excludeLanguages.join(',');
  else delete process.env.EXCLUDE_LANGUAGES;
  if (cfg.febboxCookies && cfg.febboxCookies.length) process.env.FEBBOX_COOKIES = cfg.febboxCookies.join(',');
  else delete process.env.FEBBOX_COOKIES;
  if (cfg.defaultRegion) process.env.DEFAULT_REGION = cfg.defaultRegion; else delete process.env.DEFAULT_REGION;

  // Stremio HTTP Addon Bridge URLs env
  if (cfg.stremioBridgeUrls && cfg.stremioBridgeUrls.length) {
    process.env.STREMIO_BRIDGE_URLS = cfg.stremioBridgeUrls.join(',');
  } else {
    delete process.env.STREMIO_BRIDGE_URLS;
  }
  
  // Dynamic provider enable flags
  const providerNames = Array.from(new Set([...getProviderNames(), 'movieweb', 'stremiobridge']));
  providerNames.forEach(name => {
    const flag = `enable${name.charAt(0).toUpperCase() + name.slice(1)}Provider`;
    const envName = `ENABLE_${name.toUpperCase()}_PROVIDER`;
    process.env[envName] = cfg[flag] ? 'true' : 'false';
  });
  if (process.env.ENABLE_STREMIOBRIDGE_PROVIDER) {
    process.env.ENABLE_STREMIO_BRIDGE_PROVIDER = process.env.ENABLE_STREMIOBRIDGE_PROVIDER;
  }
  if (process.env.ENABLE_MOVIEWWEB_PROVIDER) {
    process.env.ENABLE_MOVIE_WEB_PROVIDER = process.env.ENABLE_MOVIEWWEB_PROVIDER;
  }
  
  // Caching / validation / PStream
  process.env.DISABLE_CACHE = cfg.disableCache ? 'true':'false';
  process.env.ENABLE_PSTREAM_API = cfg.enablePStreamApi ? 'true':'false';
  process.env.DISABLE_URL_VALIDATION = cfg.disableUrlValidation ? 'true':'false';
  process.env.DISABLE_4KHDHUB_URL_VALIDATION = cfg.disable4khdhubUrlValidation ? 'true':'false';
  process.env.ENABLE_PROXY = cfg.enableProxy ? 'true':'false';
  process.env.ENABLE_FILMAN_CLOUDFLARE_BYPASS = cfg.enableFilmanCloudflareBypass ? 'true':'false';
  if (cfg.cfSolverUrl) process.env.CF_SOLVER_URL = cfg.cfSolverUrl; else delete process.env.CF_SOLVER_URL;
  if (cfg.providerCheckTmdbId) process.env.PROVIDER_CHECK_TMDB_ID = String(cfg.providerCheckTmdbId);
  else delete process.env.PROVIDER_CHECK_TMDB_ID;
  // Showbox specific
  if (cfg.showboxCacheDir) process.env.SHOWBOX_CACHE_DIR = cfg.showboxCacheDir; else delete process.env.SHOWBOX_CACHE_DIR;
  // Proxy settings removed; ensure legacy envs are cleared
  delete process.env.SHOWBOX_USE_ROTATING_PROXY;
  delete process.env.SHOWBOX_PROXY_URL_VALUE;
  delete process.env.SHOWBOX_PROXY_URL_ALTERNATE;
  delete process.env.VIDZEE_PROXY_URL;
  delete process.env.VIDSRC_PROXY_URL;
  delete process.env.MOVIESMOD_PROXY_URL;
  if (cfg.defaultRegion) process.env.FEBBOX_REGION = cfg.defaultRegion; // alias
}

function loadConfig() {
  // Start with env for backward compat, then override with user-config.json
  const envCfg = {
    port: Number(process.env.API_PORT) || 8787,
    defaultRegion: process.env.DEFAULT_REGION || process.env.FEBBOX_REGION || null,
    defaultProviders: (process.env.DEFAULT_PROVIDERS || '').split(/[\s,]+/).map(p=>p.trim().toLowerCase()).filter(Boolean),
    minQualitiesRaw: process.env.MIN_QUALITIES || null,
    excludeCodecsRaw: process.env.EXCLUDE_CODECS || null,
    allowedLanguages: parseLanguages(process.env.ALLOWED_LANGUAGES),
    excludeLanguages: parseLanguages(process.env.EXCLUDE_LANGUAGES),
    tmdbApiKey: process.env.TMDB_API_KEY || null,
    tmdbApiKeys: parseJsonMaybe(process.env.TMDB_API_KEYS) || null,
    febboxCookies: parseCookies(process.env.FEBBOX_COOKIES),
    stremioBridgeUrls: parseBridgeUrls(process.env.STREMIO_BRIDGE_URLS),
    // Extended advanced config (may not exist in env)
    disableCache: process.env.DISABLE_CACHE,
    enablePStreamApi: process.env.ENABLE_PSTREAM_API,
    showboxCacheDir: process.env.SHOWBOX_CACHE_DIR || null,
    enableFilmanCloudflareBypass: process.env.ENABLE_FILMAN_CLOUDFLARE_BYPASS,
    cfSolverUrl: process.env.CF_SOLVER_URL || null,
    // Proxy/env paths removed; always direct connections
    disableUrlValidation: process.env.DISABLE_URL_VALIDATION,
    disable4khdhubUrlValidation: process.env.DISABLE_4KHDHUB_URL_VALIDATION,
    enableProxy: process.env.ENABLE_PROXY,
    providerCheckTmdbId: process.env.PROVIDER_CHECK_TMDB_ID || null
  };
  
  // Dynamic provider enable flags from env
  const providerNames = Array.from(new Set([...getProviderNames(), 'movieweb', 'stremiobridge']));
  providerNames.forEach(name => {
    const envName = `ENABLE_${name.toUpperCase()}_PROVIDER`;
    envCfg[`enable${name.charAt(0).toUpperCase() + name.slice(1)}Provider`] = process.env[envName];
  });
  if (process.env.ENABLE_STREMIO_BRIDGE_PROVIDER !== undefined && !envCfg.enableStremiobridgeProvider) {
    envCfg.enableStremiobridgeProvider = process.env.ENABLE_STREMIO_BRIDGE_PROVIDER;
  }
  if (process.env.ENABLE_MOVIE_WEB_PROVIDER !== undefined && !envCfg.enableMoviewebProvider) {
    envCfg.enableMoviewebProvider = process.env.ENABLE_MOVIE_WEB_PROVIDER;
  }
  
  const override = readOverrideFile();
  const merged = { ...envCfg, ...override };
  const normalized = normalizeConfig(merged);
  applyConfigToEnv(normalized); // ensure providers see updated process.env values
  return normalized;
}

const config = loadConfig();

function saveConfigPatch(patch) {
  const currentOverride = readOverrideFile();
  const updated = { ...currentOverride, ...patch };
  if (!updated.configVersion) updated.configVersion = CONFIG_SCHEMA_VERSION;
  // Remove keys set to null to fall back to env
  Object.keys(updated).forEach(k => { if (updated[k] === null) delete updated[k]; });
  if (writeOverrideFile(updated)) {
    Object.assign(config, loadConfig());
    return true;
  }
  return false;
}

module.exports = { config, reloadConfig: () => Object.assign(config, loadConfig()), saveConfigPatch, OVERRIDE_PATH, CONFIG_SCHEMA_VERSION };
