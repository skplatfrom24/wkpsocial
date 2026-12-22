'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const D = require('./db');
const U = require('./util');
const C = require('./core');

require('./api_user');
require('./api_money');
require('./api_comm');
require('./admin_api');

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const PORT = Number(process.env.PORT || 3000);
const ADMIN_PATH = '/admin6126';
const MAX_JSON = 1.5 * 1024 * 1024;

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime',
  '.pdf': 'application/pdf', '.txt': 'text/plain; charset=utf-8',
};
const PRIVATE_MEDIA = new Set(['doc']);

function baseHeaders(res, secure) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=()');
  if (secure) res.setHeader('Strict-Transport-Security', 'max-age=15552000; includeSubDomains');
}

function sendJson(res, status, obj, secure) {
  const body = JSON.stringify(obj);
  baseHeaders(res, secure);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) });
  res.end(body);
}

function sendFile(req, res, filePath, secure, cache, extra = {}) {
  let st;
  try { st = fs.statSync(filePath); } catch { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
  if (!st.isFile()) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
  const type = extra.type || MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  const range = req.headers.range;
  baseHeaders(res, secure);
  const headers = { 'Content-Type': type, 'Cache-Control': cache || 'public, max-age=300', 'Accept-Ranges': 'bytes' };
  if (range && /^bytes=\d*-\d*$/.test(range)) {
    const [s, e] = range.replace('bytes=', '').split('-');
    const start = s === '' ? Math.max(0, st.size - Number(e)) : Number(s);
    const end = s === '' || e === '' ? st.size - 1 : Math.min(Number(e), st.size - 1);
    if (start > end || start >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${st.size}`, 'Content-Length': end - start + 1 });
    return fs.createReadStream(filePath, { start, end }).pipe(res);
  }
  res.writeHead(200, { ...headers, 'Content-Length': st.size });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(filePath).pipe(res);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(C.err(413, 'Request too large')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', () => reject(C.err(400, 'Request aborted')));
  });
}

function staticPath(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);
  if (clean.includes('..') || clean.includes('\0')) return null;
  const rel = clean === '/' ? '/index.html' : clean;
  const full = path.join(PUBLIC_DIR, rel);
  if (!full.startsWith(PUBLIC_DIR)) return null;
  return full;
}

/* --------------------------- maintenance + guards --------------------------- */
function preApiGuard(ctx, method, pathname) {
  if (method === 'GET' && (pathname === '/api/health' || pathname === '/api/config')) return;
  const isAdminCall = pathname.startsWith('/api/admin');
  if (isAdminCall) return;
  if (C.flag('maintenance_mode') && !ctx.admin) throw C.err(503, 'SKP is under maintenance. Please try again shortly.');
}

const server = http.createServer(async (req, res) => {
  const secure = (req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https' || req.socket.encrypted;
  const url = new URL(req.url, 'http://localhost');
  const pathname = url.pathname;
  const method = req.method === 'HEAD' ? 'GET' : req.method;
  const ip = (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || '0.0.0.0';

  try {
    /* ---------- health ---------- */
    if (pathname === '/api/health') {
      const counts = D.get('SELECT (SELECT COUNT(*) FROM users) AS users, (SELECT COUNT(*) FROM posts) AS posts, (SELECT COUNT(*) FROM settings) AS settings');
      return sendJson(res, 200, { ok: true, app: C.setting('app_name', 'SKP'), version: '1.0.0', db: 'sqlite', counts, admin_bootstrapped: !!D.get('SELECT id FROM admins WHERE role = ? LIMIT 1', 'super_admin') }, secure);
    }

    /* ---------- media ---------- */
    if (pathname.startsWith('/media/')) {
      const name = path.basename(pathname.slice(7));
      if (!/^[a-zA-Z0-9._-]+$/.test(name)) { res.writeHead(400); return res.end('Bad media name'); }
      const row = D.get('SELECT * FROM media WHERE path = ?', '/media/' + name);
      const ctx = { req, res, cookies: {} };
      C.readSession(ctx);
      if (!row) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      if (PRIVATE_MEDIA.has(row.kind) && !(ctx.admin || (ctx.user && ctx.user.id === row.user_id))) {
        return sendJson(res, 403, { error: 'This document is private' }, secure);
      }
      return sendFile(req, res, path.join(D.UPLOAD_DIR, name), secure, 'private, max-age=600', { type: row.mime || undefined });
    }

    /* ---------- API ---------- */
    if (pathname.startsWith('/api/')) {
      const m = C.match(method, pathname);
      if (!m) throw C.err(404, 'Endpoint not found');
      const ctx = {
        req, res, params: m.params, query: Object.fromEntries(url.searchParams), body: {}, ip, secure, cookies: {},
        req: req,
      };
      C.readSession(ctx);
      try { preApiGuard(ctx, method, pathname); }
      catch (e) { return sendJson(res, e.status || 500, { error: e.message }, secure); }
      const opt = m.route.opts || {};
      if (ctx.banned) return sendJson(res, 403, { error: 'Account is suspended' }, secure);
      if (method !== 'GET') {
        const ctype = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
        if (ctype === 'application/json') {
          const buf = await readBody(req, MAX_JSON);
          if (buf.length) {
            try { ctx.body = JSON.parse(buf.toString('utf8') || '{}'); }
            catch { throw C.err(400, 'Invalid JSON body'); }
          }
        } else if (ctype === 'application/x-www-form-urlencoded') {
          const buf = await readBody(req, MAX_JSON);
          ctx.body = Object.fromEntries(new URLSearchParams(buf.toString('utf8')));
        }
      }
      /* same-origin CSRF guard for cookie-authenticated writes */
      if (method !== 'GET') {
        const origin = req.headers.origin;
        const host = req.headers.host;
        if (origin && host) {
          try { const oh = new URL(origin).host; if (oh !== host) throw C.err(403, 'Cross-origin request blocked'); } catch (e) { if (e.status !== 403) throw C.err(403, 'Cross-origin request blocked'); else throw e; }
        }
      }
      const out = await m.route.handler(ctx);
      if (res.writableEnded || res.headersSent) return;
      return sendJson(res, 200, out === undefined ? { ok: true } : out, secure);
    }

    /* ---------- admin panel ---------- */
    if (pathname === ADMIN_PATH || pathname === ADMIN_PATH + '/') {
      return sendFile(req, res, path.join(PUBLIC_DIR, 'admin.html'), secure, 'no-store');
    }
    if (pathname.startsWith(ADMIN_PATH + '/')) {
      return sendFile(req, res, path.join(PUBLIC_DIR, 'admin.html'), secure, 'no-store');
    }
    if (pathname === '/admin' || pathname === '/admin/') { res.writeHead(302, { Location: ADMIN_PATH }); return res.end(); }

    /* ---------- static ---------- */
    if (method === 'GET') {
      const file = staticPath(pathname);
      if (!file) { res.writeHead(400); return res.end('Bad path'); }
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        const isAsset = /^\/(app|admin|styles)\.(js|css)$/.test(pathname) || pathname === '/sw.js' || pathname.endsWith('.webmanifest') || pathname.startsWith('/icons/');
        return sendFile(req, res, file, secure, isAsset ? 'public, max-age=0, must-revalidate' : 'public, max-age=600');
      }
      /* SPA fallback */
      if (!path.extname(pathname)) return sendFile(req, res, path.join(PUBLIC_DIR, 'index.html'), secure, 'no-store');
      res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found');
    }
    res.writeHead(405, { 'Content-Type': 'text/plain' }); res.end('Method not allowed');
  } catch (e) {
    if (res.headersSent) { try { res.end(); } catch {} return; }
    const status = e.status || 500;
    if (status >= 500) console.error('[skp] error', method, pathname, e && e.stack || e);
    if (status >= 500) D.audit('system', null, 'server_error', 'http', pathname, { message: String(e.message || e).slice(0, 200) }, ip);
    sendJson(res, status, { error: status >= 500 ? 'Something went wrong. Please try again.' : e.message }, secure);
  }
});

server.headersTimeout = 65_000;
server.requestTimeout = 300_000;
server.keepAliveTimeout = 60_000;

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[skp] SKP server running on http://0.0.0.0:${PORT} (admin: ${ADMIN_PATH})`);
  const boot = D.get("SELECT username FROM admins WHERE role = 'super_admin' LIMIT 1");
  if (!boot) console.log('[skp] No super admin yet — set SKP_ADMIN_USERNAME and SKP_ADMIN_PASSWORD in Settings → Environment variables.');
  else console.log('[skp] Super admin ready: ' + boot.username);
});

module.exports = server;
