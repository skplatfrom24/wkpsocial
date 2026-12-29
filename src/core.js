'use strict';
const D = require('./db');
const U = require('./util');

class ApiError extends Error {
  constructor(status, message, extra) { super(message); this.status = status; this.extra = extra || null; }
}
const err = (status, message, extra) => new ApiError(status, message, extra);

/* ---------------- route table ---------------- */
const routes = [];
function route(method, path, handler, opts = {}) {
  const keys = [];
  const rx = new RegExp('^' + path.replace(/:[a-zA-Z_]+/g, (m) => { keys.push(m.slice(1)); return '([^/]+)'; }) + '$');
  routes.push({ method, rx, keys, handler, opts });
}
function match(method, pathname) {
  for (const r of routes) {
    if (r.method !== method && !(r.method === 'GET' && method === 'HEAD')) continue;
    const m = r.rx.exec(pathname);
    if (m) {
      const params = {};
      r.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route: r, params };
    }
  }
  return null;
}

/* ---------------- cookies ---------------- */
function parseCookies(req) {
  const out = {};
  const raw = req.headers.cookie || '';
  raw.split(';').forEach((part) => {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  });
  return out;
}
function setCookie(res, name, value, maxAgeSec, { httpOnly = true, secure = false, sameSite = 'Lax' } = {}) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', `Max-Age=${maxAgeSec}`, 'SameSite=' + sameSite];
  if (httpOnly) parts.push('HttpOnly');
  if (secure) parts.push('Secure');
  res.setHeader('Set-Cookie', parts.join('; '));
  // support multiple cookies in one response
  const existing = res.getHeader('Set-Cookie');
  if (existing && existing !== parts.join('; ')) {
    res.setHeader('Set-Cookie', Array.isArray(existing) ? existing : [existing].concat(parts.join('; ')));
  }
}
function addCookie(res, cookie) {
  const prev = res.getHeader('Set-Cookie');
  if (!prev) res.setHeader('Set-Cookie', [cookie]);
  else res.setHeader('Set-Cookie', Array.isArray(prev) ? prev.concat(cookie) : [prev, cookie]);
}
function makeCookie(name, value, maxAgeSec, secure) {
  return `${name}=${encodeURIComponent(value)}; Path=/; Max-Age=${maxAgeSec}; SameSite=Lax; HttpOnly${secure ? '; Secure' : ''}`;
}

const USER_SESSION = 'skp_sid';
const ADMIN_SESSION = 'skp_adm';
const SESSION_DAYS = 30;

function createSession(res, userId, kind, ip, ua, secure) {
  const token = U.newToken();
  D.run('INSERT INTO sessions(token_hash,user_id,kind,created_at,expires_at,ip,ua) VALUES (?,?,?,?,?,?,?)',
    U.sha256(token), userId, kind, U.nowISO(), new Date(Date.now() + SESSION_DAYS * 864e5).toISOString(), ip || '', (ua || '').slice(0, 200));
  addCookie(res, makeCookie(kind === 'admin' ? ADMIN_SESSION : USER_SESSION, token, SESSION_DAYS * 86400, secure));
  return token;
}

function readSession(ctx) {
  const cookies = parseCookies(ctx.req);
  ctx.cookies = cookies;
  const token = cookies[USER_SESSION];
  if (token) {
    const row = D.get("SELECT * FROM sessions WHERE token_hash = ? AND kind = 'user' AND expires_at > ?", U.sha256(token), U.nowISO());
    if (row) {
      const u = D.get('SELECT * FROM users WHERE id = ?', row.user_id);
      if (u && !u.is_banned) ctx.user = u;
      else if (u && u.is_banned) ctx.banned = true;
    }
  }
  const atoken = cookies[ADMIN_SESSION];
  if (atoken) {
    const row = D.get("SELECT * FROM sessions WHERE token_hash = ? AND kind = 'admin' AND expires_at > ?", U.sha256(atoken), U.nowISO());
    if (row) {
      const a = D.get('SELECT * FROM admins WHERE id = ? AND is_active = 1', row.user_id);
      if (a) ctx.admin = a;
    }
  }
}

function requireUser(ctx) {
  if (!ctx.user) throw err(401, ctx.banned ? 'Account is suspended' : 'Login required');
  return ctx.user;
}
function requireFemale(ctx) {
  const u = requireUser(ctx);
  if (u.gender !== 'female') throw err(403, 'Only female creators can use this feature');
  return u;
}
function requireAdmin(ctx) {
  if (!ctx.admin) throw err(401, 'Admin login required');
  return ctx.admin;
}

const SUPER = '*';
function adminModules(adminRow) {
  if (!adminRow) return [];
  const r = D.get('SELECT modules FROM roles WHERE name = ?', adminRow.role);
  if (!r) return adminRow.role === 'super_admin' ? [SUPER] : [];
  try { return JSON.parse(r.modules); } catch { return []; }
}
function requireModule(ctx, mod) {
  const a = requireAdmin(ctx);
  const mods = adminModules(a);
  if (mods.includes(SUPER) || mods.includes(mod)) return a;
  throw err(403, 'Your role does not have permission for this module');
}

/* ---------------- rate limit wrapper ---------------- */
function limit(ctx, bucket, max, windowMs) {
  const key = `${bucket}:${ctx.ip}`;
  if (!U.rateLimit(key, max, windowMs)) throw err(429, 'Too many attempts. Please wait a moment.');
}

/* ---------------- serializers ---------------- */
function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, name: u.name, gender: u.gender, avatar_url: u.avatar_url || '', cover_url: u.cover_url || '',
    bio: u.bio || '', location: u.location || '', education: u.education || '', qualification: u.qualification || '',
    occupation: u.occupation || '', level: u.level, kyc_status: u.kyc_status, online: !!u.online,
    premium_plan: u.premium_until && new Date(u.premium_until) > new Date() ? u.premium_plan : null,
    followers: D.get('SELECT COUNT(*) AS c FROM follows WHERE following_id = ?', u.id).c,
    following: D.get('SELECT COUNT(*) AS c FROM follows WHERE follower_id = ?', u.id).c,
    posts: D.get("SELECT COUNT(*) AS c FROM posts WHERE user_id = ? AND status = 'published'", u.id).c,
    created_at: u.created_at,
  };
}
function selfUser(u) {
  return {
    ...publicUser(u), email: u.email || '', phone: u.phone || '', coins: u.coins,
    earnings_cents: u.earnings_cents, refer_code: u.refer_code, level: u.level, role: u.role,
    kyc_status: u.kyc_status, premium_plan: u.premium_plan, premium_until: u.premium_until,
    is_banned: !!u.is_banned, must_change: false,
  };
}
function postOut(p, viewer) {
  const author = D.get('SELECT * FROM users WHERE id = ?', p.user_id);
  let liked = false;
  if (viewer) liked = !!D.get('SELECT 1 AS x FROM likes WHERE post_id = ? AND user_id = ?', p.id, viewer.id);
  const rxRows = D.all('SELECT reaction, COUNT(*) AS n FROM likes WHERE post_id = ? GROUP BY reaction', p.id);
  const reactions = {};
  rxRows.forEach((r) => { reactions[r.reaction || 'like'] = r.n; });
  let myReaction = null;
  if (viewer) { const row = D.get('SELECT reaction FROM likes WHERE post_id = ? AND user_id = ?', p.id, viewer.id); myReaction = row ? (row.reaction || 'like') : null; }
  const cc = D.get('SELECT COUNT(*) AS n FROM comments WHERE post_id = ?', p.id);
  return {
    id: p.id, user_id: p.user_id, type: p.type, body: p.body || '',
    media: safeJson(p.media, []), hashtags: p.hashtags || '', audience: p.audience,
    status: p.status, likes: p.likes_count, views: p.views_count, liked, reactions, my_reaction: myReaction,
    comments_count: cc ? cc.n : 0,
    feeling: p.feeling || '', location_tag: p.location_tag || '', tagged: p.tagged || '',
    created_at: p.created_at, updated_at: p.updated_at,
    author: author ? publicUser(author) : null,
    boosted: !!D.get('SELECT 1 AS x FROM boosts WHERE post_id = ? AND is_active = 1 AND ends_at > ?', p.id, U.nowISO()),
    sponsored: !!D.get("SELECT 1 AS x FROM ads WHERE placement = 'feed' AND is_active = 1 AND starts_at <= ? AND ends_at >= ?", U.nowISO(), U.nowISO()),
  };
}
function safeJson(s, def) { try { const v = JSON.parse(s); return v ?? def; } catch { return def; } }

function numSetting(key, def = 0) {
  const s = D.settings();
  const v = Number(s[key]);
  return Number.isFinite(v) ? v : def;
}
function setting(key, def = '') { const s = D.settings(); return s[key] === undefined ? def : s[key]; }
function flag(key) { return String(setting(key, '0')) === '1'; }
function featureEnabled(ctx, key, errMsg) {
  if (!flag(key) && !(ctx.admin)) throw err(403, errMsg || 'This feature is currently disabled');
}
function coinUsd() { return numSetting('coin_usd_rate', 0.001); }        // USD per 1 coin
function usdBdt() { return numSetting('usd_bdt_rate', 120); }
function coinsToCents(coins) { return Math.round(coins * coinUsd() * 100); }

/* ---------------- content detection (admin-configurable) ---------------- */
function detectBadContent(text) {
  const s = D.settings();
  if (String(s.content_detect_enabled) !== '1') return null;
  const t = String(text || '');
  if (!t.trim()) return null;
  const flat = t.replace(/[\s\-_.]/g, '');
  if (String(s.content_detect_phone) === '1' && /(?:01[3-9]\d{8}|\+?8801[3-9]\d{8})/.test(flat)) return 'phone number';
  if (String(s.content_detect_email) === '1' && /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/.test(t)) return 'email address';
  if (String(s.content_detect_url) === '1' && /(https?:\/\/|www\.|[A-Za-z0-9-]+\.(?:com|net|org|info|xyz|me|io|tk|cc|co|link)\b)/i.test(t)) return 'outside link';
  if (String(s.content_detect_words) === '1') {
    const lower = t.toLowerCase();
    const hit = String(s.content_blocked_words || '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean).find((w) => lower.includes(w));
    if (hit) return 'blocked word';
  }
  const langs = String(s.content_blocked_languages || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (langs.length) {
    if (langs.includes('bengali') && /[\u0980-\u09FF]/.test(t)) return 'blocked language';
    if (langs.includes('hindi') && /[\u0900-\u097F]/.test(t)) return 'blocked language';
    if (langs.includes('arabic') && /[\u0600-\u06FF]/.test(t)) return 'blocked language';
    if (langs.includes('english') && /[A-Za-z]/.test(t) && !/[^\x00-\x7F]/.test(t)) return 'blocked language';
  }
  return null;
}

/** Checks user content; blocks + warns + auto-bans on Nth warning. Throws 422 with the warning text. */
function contentGuard(user, fields, ip) {
  for (const f of fields) {
    const reason = detectBadContent(f);
    if (!reason) continue;
    const max = Math.max(1, numSetting('content_max_warnings', 3));
    const resetDays = numSetting('content_warning_reset_days', 30);
    let count = user.warning_count || 0;
    const last = user.warning_at ? new Date(user.warning_at).getTime() : 0;
    if (count > 0 && resetDays > 0 && last && Date.now() - last > resetDays * 86400e3) count = 0;
    count += 1;
    const ban = count >= max && flag('content_auto_ban');
    D.run('UPDATE users SET warning_count = ?, warning_at = ?, is_banned = CASE WHEN ? = 1 THEN 1 ELSE is_banned END WHERE id = ?',
      count, U.nowISO(), ban ? 1 : 0, user.id);
    D.audit('system:content-guard', user.id, ban ? 'user.auto_ban' : 'content.warning', 'user', String(user.id), { reason, warning: count, content: String(f).slice(0, 200) }, ip || '');
    if (ban) {
      D.run('DELETE FROM sessions WHERE user_id = ? AND kind = ?', user.id, 'user');
      throw err(403, 'Your account has been permanently banned');
    }
    const tpl = setting('content_warn_template', 'Please do not share contact details, links or prohibited content.');
    throw err(422, `⚠️ Warning ${count}/${max}: ${reason}. ${tpl}`);
  }
}

module.exports = {
  ApiError, err, route, routes, match, parseCookies, setCookie, addCookie, makeCookie, createSession, readSession,
  requireUser, requireFemale, requireAdmin, requireModule, adminModules, limit, publicUser, selfUser, postOut,
  safeJson, numSetting, setting, flag, featureEnabled, coinUsd, usdBdt, coinsToCents, SUPER,
  detectBadContent, contentGuard, USER_SESSION, ADMIN_SESSION,
};
