const express = require('express');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const router = express.Router();
const JWT_SECRET = process.env.SYNC_JWT_SECRET || 'filman_sync_secret_key_change_me';

// --- Auth Middleware for Devices Endpoints ---
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];
  if (!token) {
    return res.status(401).json({ success: false, message: 'Missing auth token' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(401).json({ success: false, message: 'Invalid or expired token' });
    }
    req.user = user;
    next();
  });
}

// In-memory active device registry: Map<userId:deviceId, DeviceEntry>
// DeviceEntry: { userId, deviceId, deviceName, platform, appVersion, lastSeen, sseResponse, pendingCommand }
const activeDevices = new Map();

function getDeviceKey(userId, deviceId) {
  return `${userId}:${deviceId}`;
}

// Heartbeat & Registration
router.post('/devices/heartbeat', authenticateToken, (req, res) => {
  const userId = req.user?.id;
  const { deviceId, deviceName, platform, appVersion } = req.body || {};

  if (!deviceId || typeof deviceId !== 'string' || !deviceId.trim()) {
    return res.status(400).json({ success: false, message: 'deviceId is required' });
  }

  const key = getDeviceKey(userId, deviceId.trim());
  const existing = activeDevices.get(key) || {};
  const now = Date.now();

  const entry = {
    ...existing,
    userId,
    deviceId: deviceId.trim(),
    deviceName: (deviceName && typeof deviceName === 'string' && deviceName.trim()) ? deviceName.trim() : (existing.deviceName || 'Android TV'),
    platform: (platform && typeof platform === 'string' && platform.trim()) ? platform.trim() : (existing.platform || 'android_tv'),
    appVersion: (appVersion && typeof appVersion === 'string') ? appVersion.trim() : (existing.appVersion || ''),
    lastSeen: now,
  };

  activeDevices.set(key, entry);

  res.json({
    success: true,
    timestamp: now,
  });
});

// Real-Time SSE Stream for Android TV Device
router.get('/devices/events', authenticateToken, (req, res) => {
  const userId = req.user?.id;
  const deviceId = req.query?.deviceId;

  if (!deviceId || typeof deviceId !== 'string' || !deviceId.trim()) {
    return res.status(400).json({ success: false, message: 'deviceId is required' });
  }

  const key = getDeviceKey(userId, deviceId.trim());
  const now = Date.now();
  const existing = activeDevices.get(key) || {
    userId,
    deviceId: deviceId.trim(),
    deviceName: 'Android TV',
    platform: 'android_tv',
    appVersion: '',
  };

  // Close any existing SSE response for this device key to prevent ghost listeners
  if (existing.sseResponse && !existing.sseResponse.writableEnded) {
    try {
      existing.sseResponse.end();
    } catch (_) {}
  }

  // Setup SSE headers (including X-Accel-Buffering: no for Traefik/Nginx proxies)
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  existing.lastSeen = now;
  existing.sseResponse = res;
  activeDevices.set(key, existing);

  // Send initial connected handshake event
  res.write(`event: connected\ndata: ${JSON.stringify({ status: 'connected', deviceId: deviceId.trim() })}\n\n`);

  // Deliver any pending command immediately if queued while reconnecting
  if (existing.pendingCommand) {
    const cmd = existing.pendingCommand;
    existing.pendingCommand = null;
    res.write(`event: play\ndata: ${JSON.stringify(cmd)}\n\n`);
  }

  // Keep-alive heartbeat every 25 seconds
  const pingInterval = setInterval(() => {
    if (!res.writableEnded) {
      existing.lastSeen = Date.now();
      res.write(': keep-alive\n\n');
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(pingInterval);
    const curr = activeDevices.get(key);
    if (curr && curr.sseResponse === res) {
      curr.sseResponse = null;
      curr.lastSeen = Date.now();
    }
  });
});

// List Active Devices for Authenticated User
router.get('/devices', authenticateToken, (req, res) => {
  const userId = req.user?.id;
  const now = Date.now();
  const ACTIVE_THRESHOLD_MS = 2 * 60 * 1000; // 2 minutes

  const devices = [];
  for (const entry of activeDevices.values()) {
    if (entry.userId === userId) {
      const isOnline = Boolean(entry.sseResponse && !entry.sseResponse.writableEnded) || (now - entry.lastSeen < ACTIVE_THRESHOLD_MS);
      if (isOnline) {
        devices.push({
          deviceId: entry.deviceId,
          deviceName: entry.deviceName,
          platform: entry.platform,
          appVersion: entry.appVersion,
          lastSeen: entry.lastSeen,
          isOnline: true,
        });
      }
    }
  }

  res.json({
    success: true,
    devices,
  });
});

// Send Play Command to Target Device
router.post('/devices/:deviceId/play', authenticateToken, (req, res) => {
  const userId = req.user?.id;
  const targetDeviceId = req.params?.deviceId;
  const { url, episodeUrl, title, progressMs, autoPlay } = req.body || {};

  if (!targetDeviceId || typeof targetDeviceId !== 'string') {
    return res.status(400).json({ success: false, message: 'Target deviceId is required' });
  }

  if (!url || typeof url !== 'string') {
    return res.status(400).json({ success: false, message: 'Media url is required' });
  }

  const key = getDeviceKey(userId, targetDeviceId.trim());
  const device = activeDevices.get(key);

  const now = Date.now();
  const ACTIVE_THRESHOLD_MS = 2 * 60 * 1000;
  const isOnline = device && (Boolean(device.sseResponse && !device.sseResponse.writableEnded) || (now - device.lastSeen < ACTIVE_THRESHOLD_MS));

  if (!device || !isOnline) {
    return res.status(404).json({ success: false, message: 'Device not found or currently offline' });
  }

  const payload = {
    action: 'PLAY_MEDIA',
    url: url.trim(),
    episodeUrl: (episodeUrl && typeof episodeUrl === 'string') ? episodeUrl.trim() : null,
    title: (title && typeof title === 'string') ? title.trim() : null,
    progressMs: Number.isFinite(Number(progressMs)) ? Math.max(0, Number(progressMs)) : 0,
    autoPlay: autoPlay !== false,
    timestamp: now,
  };

  if (device.sseResponse && !device.sseResponse.writableEnded) {
    device.sseResponse.write(`event: play\ndata: ${JSON.stringify(payload)}\n\n`);
  } else {
    // If SSE is reconnecting, store as pending command
    device.pendingCommand = payload;
  }

  res.json({
    success: true,
    message: 'Playback command dispatched successfully',
  });
});

// Fallback Poll for Devices without active SSE connection
router.get('/devices/pending-command', authenticateToken, (req, res) => {
  const userId = req.user?.id;
  const deviceId = req.query?.deviceId;

  if (!deviceId || typeof deviceId !== 'string') {
    return res.status(400).json({ success: false, message: 'deviceId is required' });
  }

  const key = getDeviceKey(userId, deviceId.trim());
  const device = activeDevices.get(key);
  if (!device || !device.pendingCommand) {
    return res.json({ success: true, command: null });
  }

  const command = device.pendingCommand;
  device.pendingCommand = null;
  res.json({ success: true, command });
});

// --- In-memory Device Pairing Sessions ---
const pendingPairings = new Map();
// Cap on unauthenticated pairing sessions so the in-memory map cannot grow without bound
const MAX_PENDING_PAIRINGS = 1000;
const CODE_CHARS = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateUserCode() {
  let code = '';
  for (let i = 0; i < 6; i++) {
    const idx = crypto.randomInt(0, CODE_CHARS.length);
    code += CODE_CHARS[idx];
  }
  return code;
}

function formatDisplayCode(code) {
  if (code && code.length === 6) {
    return `${code.slice(0, 3)}-${code.slice(3)}`;
  }
  return code;
}

function normalizeUserCode(raw) {
  return String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function cleanupExpiredPairings() {
  const now = Date.now();
  for (const [key, entry] of pendingPairings.entries()) {
    if (entry.expiresAt <= now || entry.status === 'consumed') {
      if (entry.sseResponse && !entry.sseResponse.writableEnded) {
        try {
          entry.sseResponse.end();
        } catch (_) {}
      }
      pendingPairings.delete(key);
    }
  }
}

// 1. POST /devices/pair/code - TV requests a new pairing session
router.post('/devices/pair/code', (req, res) => {
  cleanupExpiredPairings();
  if (pendingPairings.size >= MAX_PENDING_PAIRINGS) {
    return res.status(429).json({ success: false, message: 'Too many pending pairing requests' });
  }

  const { clientName, platform } = req.body || {};
  const deviceCode = crypto.randomUUID();

  let userCode = generateUserCode();
  let attempts = 0;
  while (Array.from(pendingPairings.values()).some((e) => e.userCode === userCode) && attempts < 10) {
    userCode = generateUserCode();
    attempts++;
  }

  const displayCode = formatDisplayCode(userCode);
  const now = Date.now();
  const TTL_MS = 5 * 60 * 1000;

  const entry = {
    deviceCode,
    userCode,
    displayCode,
    createdAt: now,
    expiresAt: now + TTL_MS,
    status: 'pending',
    clientName: (clientName && typeof clientName === 'string') ? clientName.trim() : 'Android TV',
    platform: (platform && typeof platform === 'string') ? platform.trim() : 'android_tv',
    token: null,
    user: null,
    sseResponse: null,
  };

  pendingPairings.set(deviceCode, entry);

  const defaultBase = process.env.WEB_BASE_URL || 'https://tiwi-player.duckdns.org';
  const cleanBase = defaultBase.replace(/\/+$/, '');
  const domain = cleanBase.replace(/^https?:\/\//, '');

  res.json({
    success: true,
    deviceCode,
    userCode: displayCode,
    rawUserCode: userCode,
    verificationUrl: `${cleanBase}/pair`,
    verificationUrlComplete: `${cleanBase}/pair?code=${userCode}`,
    verificationDomain: domain,
    expiresIn: 300,
    interval: 2,
  });
});

// 2. GET /devices/pair/events - TV connects to SSE stream to wait for login
router.get('/devices/pair/events', (req, res) => {
  const deviceCode = req.query?.deviceCode;
  if (!deviceCode || typeof deviceCode !== 'string') {
    return res.status(400).json({ success: false, message: 'deviceCode is required' });
  }

  cleanupExpiredPairings();
  const entry = pendingPairings.get(deviceCode.trim());
  if (!entry || entry.expiresAt <= Date.now()) {
    return res.status(404).json({ success: false, message: 'Pairing session not found or expired' });
  }

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Access-Control-Allow-Origin', '*');
  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  entry.sseResponse = res;

  if (entry.status === 'authorized' && entry.token) {
    res.write(`event: authorized\ndata: ${JSON.stringify({ token: entry.token, user: entry.user })}\n\n`);
    entry.status = 'consumed';
  } else {
    res.write(`event: connected\ndata: ${JSON.stringify({ status: 'waiting_for_auth', userCode: entry.displayCode })}\n\n`);
  }

  const pingInterval = setInterval(() => {
    if (!res.writableEnded) {
      res.write(': keep-alive\n\n');
    }
  }, 20000);

  req.on('close', () => {
    clearInterval(pingInterval);
    if (entry.sseResponse === res) {
      entry.sseResponse = null;
    }
  });
});

// 3. GET /devices/pair/status - Polling fallback for TV
router.get('/devices/pair/status', (req, res) => {
  const deviceCode = req.query?.deviceCode;
  if (!deviceCode || typeof deviceCode !== 'string') {
    return res.status(400).json({ success: false, message: 'deviceCode is required' });
  }

  cleanupExpiredPairings();
  const entry = pendingPairings.get(deviceCode.trim());
  if (!entry || entry.expiresAt <= Date.now()) {
    return res.json({ success: true, status: 'expired' });
  }

  if (entry.status === 'authorized' && entry.token) {
    const payload = {
      success: true,
      status: 'authorized',
      token: entry.token,
      user: entry.user,
    };
    entry.status = 'consumed';
    return res.json(payload);
  }

  res.json({
    success: true,
    status: entry.status,
    expiresIn: Math.max(0, Math.round((entry.expiresAt - Date.now()) / 1000)),
  });
});

// 4. GET /devices/pair/check - Phone checks code validity before confirmation
router.get('/devices/pair/check', (req, res) => {
  const rawCode = req.query?.userCode || req.query?.code;
  const normalized = normalizeUserCode(rawCode);

  if (!normalized) {
    return res.status(400).json({ success: false, valid: false, message: 'userCode is required' });
  }

  cleanupExpiredPairings();
  const entry = Array.from(pendingPairings.values()).find(
    (e) => e.userCode === normalized && e.expiresAt > Date.now() && e.status === 'pending'
  );

  if (!entry) {
    return res.status(404).json({ success: false, valid: false, message: 'Invalid or expired code' });
  }

  res.json({
    success: true,
    valid: true,
    userCode: entry.displayCode,
    clientName: entry.clientName,
    platform: entry.platform,
    expiresIn: Math.max(0, Math.round((entry.expiresAt - Date.now()) / 1000)),
  });
});

// 5. POST /devices/pair/authorize - Authenticated phone user approves TV sign-in
router.post('/devices/pair/authorize', authenticateToken, (req, res) => {
  const rawCode = req.body?.userCode || req.body?.code;
  const normalized = normalizeUserCode(rawCode);

  if (!normalized) {
    return res.status(400).json({ success: false, message: 'userCode is required' });
  }

  cleanupExpiredPairings();
  const entry = Array.from(pendingPairings.values()).find(
    (e) => e.userCode === normalized && e.expiresAt > Date.now() && e.status === 'pending'
  );

  if (!entry) {
    return res.status(400).json({ success: false, message: 'Invalid or expired pairing code' });
  }

  const tvToken = jwt.sign(
    { id: req.user.id, username: req.user.username },
    JWT_SECRET,
    { expiresIn: '180d' }
  );

  entry.status = 'authorized';
  entry.token = tvToken;
  entry.user = { id: req.user.id, username: req.user.username };

  if (entry.sseResponse && !entry.sseResponse.writableEnded) {
    entry.sseResponse.write(
      `event: authorized\ndata: ${JSON.stringify({ token: tvToken, user: entry.user })}\n\n`
    );
    entry.status = 'consumed';
  }

  res.json({
    success: true,
    message: 'Device authorized successfully',
    device: {
      clientName: entry.clientName,
      platform: entry.platform,
    },
  });
});

// Helper for testing to reset registry
function _resetDevicesForTest() {
  activeDevices.clear();
  pendingPairings.clear();
}

module.exports = {
  router,
  _resetDevicesForTest,
  activeDevices,
  pendingPairings,
};
