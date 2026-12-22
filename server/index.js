'use strict';

// SmartPort IoT - hesap (kayıt / giriş / Google ile giriş / yönetici) sunucusu.
// Harici paket yok: yalnızca Node.js'in yerleşik modülleri kullanılır.

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');

const scrypt = promisify(crypto.scrypt);

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 8080;
const DATA_DIR = process.env.DATA_DIR || path.join(ROOT, 'data');
const PUBLIC_URL = (process.env.PUBLIC_URL || `http://localhost:${PORT}`).replace(/\/+$/, '');
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const GOOGLE_CLIENT_ID = process.env.GOOGLE_CLIENT_ID || '';
const GOOGLE_CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET || '';

const SESSION_COOKIE = 'sp_session';
const STATE_COOKIE = 'sp_oauth_state';
const SESSION_DAYS = 14;
const MAX_BODY_BYTES = 10 * 1024;
const RATE_LIMIT_MAX = 10;
const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const SCRYPT_OPTS = { N: 16384, r: 8, p: 1 };

// ---------------------------------------------------------------- Veritabanı
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'smartport.db'));
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    email TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL DEFAULT '',
    password_hash TEXT,
    google_sub TEXT UNIQUE,
    role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin')),
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'disabled')),
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
`);

const stmt = {
  userByEmail: db.prepare('SELECT * FROM users WHERE email = ?'),
  userByGoogle: db.prepare('SELECT * FROM users WHERE google_sub = ?'),
  userById: db.prepare('SELECT * FROM users WHERE id = ?'),
  listUsers: db.prepare('SELECT id, email, name, role, status, created_at FROM users ORDER BY created_at DESC, id DESC'),
  insertUser: db.prepare('INSERT INTO users (email, name, password_hash, google_sub, role) VALUES (?, ?, ?, ?, ?)'),
  setRole: db.prepare('UPDATE users SET role = ? WHERE id = ?'),
  setStatus: db.prepare('UPDATE users SET status = ? WHERE id = ?'),
  linkGoogle: db.prepare('UPDATE users SET google_sub = ? WHERE id = ?'),
  deleteUser: db.prepare('DELETE FROM users WHERE id = ?'),
  insertSession: db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)'),
  sessionUser: db.prepare(`
    SELECT u.id, u.email, u.name, u.role, u.status, s.expires_at
    FROM sessions s JOIN users u ON u.id = s.user_id
    WHERE s.token_hash = ?`),
  deleteSession: db.prepare('DELETE FROM sessions WHERE token_hash = ?'),
  deleteUserSessions: db.prepare('DELETE FROM sessions WHERE user_id = ?'),
  purgeSessions: db.prepare('DELETE FROM sessions WHERE expires_at < ?'),
};

setInterval(() => stmt.purgeSessions.run(Date.now()), 6 * 60 * 60 * 1000).unref();

// ---------------------------------------------------------------- Yardımcılar
class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

// Giriş ve yönetim sayfaları için sıkı CSP (index.html kendi meta CSP'sini kullanır).
const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
  "object-src 'none'",
].join('; ');

// index.html'in MQTT bağlantıları için connect-src'ye dokunulmaz; sadece çerçeveleme engellenir.
const APP_CSP = "frame-ancestors 'none'";

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
};

// Herkese açık statik dosyalar (sadece bu liste sunulur; yol geçişi yapılamaz).
const PUBLIC_STATIC = new Set([
  'app.js', 'auth.js', 'guard.js', 'sw.js', 'manifest.json', 'icon.svg',
  'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'login.js', 'admin.js',
]);

const rateHits = new Map();

function rateLimited(req, bucket) {
  const key = `${bucket}:${clientIp(req)}`;
  const now = Date.now();
  let entry = rateHits.get(key);
  if (!entry || entry.resetAt < now) {
    entry = { count: 0, resetAt: now + RATE_LIMIT_WINDOW_MS };
    rateHits.set(key, entry);
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT_MAX;
}

function clientIp(req) {
  // Render gibi bir proxy arkasında son girdi, proxy'nin gördüğü gerçek istemci adresidir.
  const forwarded = String(req.headers['x-forwarded-for'] || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  return forwarded.length ? forwarded[forwarded.length - 1] : req.socket.remoteAddress;
}

function sha256(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64, SCRYPT_OPTS);
  return `scrypt$${salt.toString('base64')}$${key.toString('base64')}`;
}

async function verifyPassword(password, stored) {
  const [scheme, saltB64, keyB64] = String(stored).split('$');
  if (scheme !== 'scrypt' || !saltB64 || !keyB64) return false;
  const expected = Buffer.from(keyB64, 'base64');
  const key = await scrypt(password, Buffer.from(saltB64, 'base64'), expected.length, SCRYPT_OPTS);
  return crypto.timingSafeEqual(key, expected);
}

// Kullanıcı yokken de aynı sürede çalışsın diye (zamanlama saldırısına karşı) sahte bir hash.
const dummyHashPromise = hashPassword(crypto.randomBytes(16).toString('hex'));

function normalizeEmail(value) {
  if (typeof value !== 'string') return '';
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/.test(email)) return '';
  return email;
}

function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = part.slice(i + 1).trim();
  }
  return out;
}

function setCookie(res, name, value, maxAgeSec) {
  const parts = [`${name}=${value}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (COOKIE_SECURE) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [...(prev ? [].concat(prev) : []), parts.join('; ')]);
}

function startSession(res, userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  stmt.insertSession.run(sha256(token), userId, Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  setCookie(res, SESSION_COOKIE, token, SESSION_DAYS * 24 * 60 * 60);
}

function toPublic(row) {
  return { id: row.id, email: row.email, name: row.name, role: row.role };
}

function currentUser(req) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  const row = stmt.sessionUser.get(sha256(token));
  if (!row || row.expires_at < Date.now() || row.status !== 'active') return null;
  return toPublic(row);
}

function requireAdmin(req) {
  const user = currentUser(req);
  if (!user) throw new HttpError(401, 'Oturum açmanız gerekiyor.');
  if (user.role !== 'admin') throw new HttpError(403, 'Bu işlem için yönetici yetkisi gerekir.');
  return user;
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    if (!String(req.headers['content-type'] || '').includes('application/json')) {
      return reject(new HttpError(415, 'Geçersiz istek.'));
    }
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        reject(new HttpError(413, 'İstek çok büyük.'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'Geçersiz JSON.'));
      }
    });
    req.on('error', reject);
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    ...BASE_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function sendText(res, status, text) {
  res.writeHead(status, { ...BASE_HEADERS, 'Content-Type': 'text/plain; charset=utf-8' });
  res.end(text);
}

function redirect(res, location) {
  res.writeHead(302, { ...BASE_HEADERS, Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

async function sendFile(res, relPath, extraHeaders = {}) {
  const ext = path.extname(relPath);
  try {
    const data = await fs.promises.readFile(path.join(ROOT, relPath));
    res.writeHead(200, {
      ...BASE_HEADERS,
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
      ...extraHeaders,
    });
    res.end(data);
  } catch {
    sendText(res, 404, 'Bulunamadı.');
  }
}

function googleRedirectUri() {
  return `${PUBLIC_URL}/auth/google/callback`;
}

// ---------------------------------------------------------------- E-posta ile kayıt / giriş
async function handleRegister(req, res) {
  if (rateLimited(req, 'auth')) throw new HttpError(429, 'Çok fazla deneme. Lütfen 15 dakika sonra tekrar deneyin.');
  const body = await readJson(req);
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';

  if (!email) throw new HttpError(400, 'Geçerli bir e-posta adresi girin.');
  if (password.length < 8 || password.length > 200) throw new HttpError(400, 'Şifre en az 8 karakter olmalıdır.');
  if (stmt.userByEmail.get(email)) throw new HttpError(409, 'Bu e-posta ile zaten bir hesap var. Giriş yapmayı deneyin.');

  const hash = await hashPassword(password);
  const role = email === ADMIN_EMAIL ? 'admin' : 'user';
  const info = stmt.insertUser.run(email, name || email.split('@')[0], hash, null, role);
  const user = stmt.userById.get(Number(info.lastInsertRowid));
  startSession(res, user.id);
  sendJson(res, 201, { user: toPublic(user) });
}

async function handleLogin(req, res) {
  if (rateLimited(req, 'auth')) throw new HttpError(429, 'Çok fazla deneme. Lütfen 15 dakika sonra tekrar deneyin.');
  const body = await readJson(req);
  const email = normalizeEmail(body.email);
  const password = typeof body.password === 'string' ? body.password : '';
  const user = email ? stmt.userByEmail.get(email) : undefined;

  const ok = await verifyPassword(
    password,
    user && user.password_hash ? user.password_hash : await dummyHashPromise,
  );
  if (!user || !user.password_hash || !ok) throw new HttpError(401, 'E-posta veya şifre hatalı.');
  if (user.status !== 'active') throw new HttpError(403, 'Hesabınız devre dışı bırakıldı.');

  if (ADMIN_EMAIL && user.email === ADMIN_EMAIL && user.role !== 'admin') stmt.setRole.run('admin', user.id);
  startSession(res, user.id);
  sendJson(res, 200, { user: toPublic(stmt.userById.get(user.id)) });
}

// ---------------------------------------------------------------- Google ile giriş (OAuth 2.0 / OpenID Connect)
function handleGoogleStart(res) {
  if (!GOOGLE_CLIENT_ID) return redirect(res, '/login.html?error=google');
  const state = crypto.randomBytes(24).toString('base64url');
  setCookie(res, STATE_COOKIE, state, 600);
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: googleRedirectUri(),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  redirect(res, `https://accounts.google.com/o/oauth2/v2/auth?${params}`);
}

async function handleGoogleCallback(req, res, url) {
  const expectedState = parseCookies(req.headers.cookie)[STATE_COOKIE];
  setCookie(res, STATE_COOKIE, '', 0);
  const state = url.searchParams.get('state') || '';
  const code = url.searchParams.get('code') || '';
  if (!GOOGLE_CLIENT_ID || !expectedState || !code || !safeEqual(state, expectedState)) {
    return redirect(res, '/login.html?error=google');
  }

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        redirect_uri: googleRedirectUri(),
        grant_type: 'authorization_code',
      }),
    });
    if (!tokenRes.ok) throw new Error(`Google token hatası: ${tokenRes.status}`);
    const tokens = await tokenRes.json();

    const infoRes = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
      headers: { Authorization: `Bearer ${tokens.access_token}` },
    });
    if (!infoRes.ok) throw new Error(`Google userinfo hatası: ${infoRes.status}`);
    const info = await infoRes.json();

    if (!info.sub || info.email_verified !== true) return redirect(res, '/login.html?error=unverified');
    const email = normalizeEmail(info.email);
    if (!email) return redirect(res, '/login.html?error=google');

    let user = stmt.userByGoogle.get(info.sub);
    if (!user) {
      const existing = stmt.userByEmail.get(email);
      if (existing) {
        // Şifreli hesaba Google ile otomatik bağlanmayız (hesap ele geçirme riski).
        if (existing.password_hash) return redirect(res, '/login.html?error=password_account');
        if (existing.google_sub) return redirect(res, '/login.html?error=google');
        stmt.linkGoogle.run(info.sub, existing.id);
        user = existing;
      } else {
        const role = email === ADMIN_EMAIL ? 'admin' : 'user';
        const name = String(info.name || '').slice(0, 80) || email.split('@')[0];
        const inserted = stmt.insertUser.run(email, name, null, info.sub, role);
        user = stmt.userById.get(Number(inserted.lastInsertRowid));
      }
    }

    if (user.status !== 'active') return redirect(res, '/login.html?error=disabled');
    if (ADMIN_EMAIL && user.email === ADMIN_EMAIL && user.role !== 'admin') stmt.setRole.run('admin', user.id);
    startSession(res, user.id);
    redirect(res, '/');
  } catch (err) {
    console.error('Google girişi başarısız:', err.message);
    redirect(res, '/login.html?error=google');
  }
}

// ---------------------------------------------------------------- Yönetici API'si
function handleAdminList(req, res) {
  const admin = requireAdmin(req);
  sendJson(res, 200, { me: admin.id, users: stmt.listUsers.all() });
}

async function handleAdminUpdate(req, res, id) {
  const admin = requireAdmin(req);
  if (id === admin.id) throw new HttpError(400, 'Kendi yetkinizi veya durumunuzu değiştiremezsiniz.');
  const target = stmt.userById.get(id);
  if (!target) throw new HttpError(404, 'Kullanıcı bulunamadı.');
  const body = await readJson(req);

  if (body.role !== undefined) {
    if (!['user', 'admin'].includes(body.role)) throw new HttpError(400, 'Geçersiz rol.');
    if (ADMIN_EMAIL && target.email === ADMIN_EMAIL && body.role !== 'admin') {
      throw new HttpError(400, 'Bu hesap sunucu ayarındaki ADMIN_EMAIL ile tanımlı; rolü düşürülemez.');
    }
    stmt.setRole.run(body.role, id);
  }
  if (body.status !== undefined) {
    if (!['active', 'disabled'].includes(body.status)) throw new HttpError(400, 'Geçersiz durum.');
    stmt.setStatus.run(body.status, id);
    if (body.status === 'disabled') stmt.deleteUserSessions.run(id);
  }
  sendJson(res, 200, { ok: true });
}

function handleAdminDelete(req, res, id) {
  const admin = requireAdmin(req);
  if (id === admin.id) throw new HttpError(400, 'Kendi hesabınızı silemezsiniz.');
  if (!stmt.userById.get(id)) throw new HttpError(404, 'Kullanıcı bulunamadı.');
  stmt.deleteUser.run(id);
  sendJson(res, 200, { ok: true });
}

// ---------------------------------------------------------------- Yönlendirme
async function handle(req, res) {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  const m = req.method === 'HEAD' ? 'GET' : req.method;

  // Sayfalar
  if (m === 'GET' && (p === '/' || p === '/index.html')) {
    if (!currentUser(req)) return redirect(res, '/login.html');
    return sendFile(res, 'index.html', { 'Content-Security-Policy': APP_CSP });
  }
  if (m === 'GET' && p === '/login.html') {
    if (currentUser(req)) return redirect(res, '/');
    return sendFile(res, 'login.html', { 'Content-Security-Policy': PAGE_CSP });
  }
  if (m === 'GET' && p === '/admin.html') {
    const user = currentUser(req);
    if (!user) return redirect(res, '/login.html');
    if (user.role !== 'admin') return sendText(res, 403, 'Bu sayfaya yalnızca yöneticiler erişebilir.');
    return sendFile(res, 'admin.html', { 'Content-Security-Policy': PAGE_CSP });
  }

  // Statik dosyalar (allowlist)
  if (m === 'GET' && PUBLIC_STATIC.has(p.slice(1))) return sendFile(res, p.slice(1));
  if (m === 'GET' && /^\/vendor\/[A-Za-z0-9][\w.-]*$/.test(p)) return sendFile(res, p.slice(1));

  // Google
  if (m === 'GET' && p === '/auth/google') return handleGoogleStart(res);
  if (m === 'GET' && p === '/auth/google/callback') return handleGoogleCallback(req, res, url);

  // API
  if (m === 'GET' && p === '/api/config') return sendJson(res, 200, { google: Boolean(GOOGLE_CLIENT_ID) });
  if (m === 'GET' && p === '/api/me') {
    const user = currentUser(req);
    if (!user) return sendJson(res, 401, { error: 'Oturum yok.' });
    return sendJson(res, 200, { user });
  }
  if (m === 'POST' && p === '/api/register') return handleRegister(req, res);
  if (m === 'POST' && p === '/api/login') return handleLogin(req, res);
  if (m === 'POST' && p === '/api/logout') {
    const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    if (token) stmt.deleteSession.run(sha256(token));
    setCookie(res, SESSION_COOKIE, '', 0);
    return sendJson(res, 200, { ok: true });
  }
  if (m === 'GET' && p === '/api/admin/users') return handleAdminList(req, res);

  const userMatch = p.match(/^\/api\/admin\/users\/(\d+)$/);
  if (userMatch && m === 'PATCH') return handleAdminUpdate(req, res, Number(userMatch[1]));
  if (userMatch && m === 'DELETE') return handleAdminDelete(req, res, Number(userMatch[1]));

  return sendText(res, 404, 'Bulunamadı.');
}

const server = http.createServer(async (req, res) => {
  try {
    await handle(req, res);
  } catch (err) {
    if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message });
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: 'Sunucu hatası.' });
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`SmartPort sunucusu ${PORT} portunda çalışıyor (${PUBLIC_URL}).`);
  if (!ADMIN_EMAIL) console.warn('Uyarı: ADMIN_EMAIL tanımlı değil; yönetici hesabı oluşturulamaz.');
});
