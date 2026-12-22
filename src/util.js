'use strict';
const crypto = require('node:crypto');

/* ---------- password hashing (scrypt) ---------- */
function hashPassword(pw, salt) {
  const s = salt || crypto.randomBytes(16).toString('hex');
  const h = crypto.scryptSync(String(pw), s, 64).toString('hex');
  return `scrypt$${s}$${h}`;
}
function verifyPassword(pw, stored) {
  try {
    const parts = String(stored || '').split('$');
    if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
    const calc = crypto.scryptSync(String(pw), parts[1], 64);
    const known = Buffer.from(parts[2], 'hex');
    if (calc.length !== known.length) return false;
    return crypto.timingSafeEqual(calc, known);
  } catch { return false; }
}

/* ---------- tokens ---------- */
const newToken = () => crypto.randomBytes(32).toString('hex');
const sha256 = (v) => crypto.createHash('sha256').update(String(v)).digest('hex');
const rid = (n = 8) => crypto.randomBytes(n).toString('hex');
const nowISO = () => new Date().toISOString();
const nowMs = () => Date.now();

/* ---------- input hygiene ---------- */
function str(v, max = 500) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, max);
}
function num(v, def = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}
function int(v, def = 0) { return Math.trunc(num(v, def)); }
function bool(v) { return v === true || v === 1 || v === '1' || v === 'true'; }
function emailOk(v) { return /^[^\s@]+@[^\s@]+\.[a-zA-Z]{2,}$/.test(String(v || '')); }
function phoneOk(v) { return /^[+0-9][0-9\s\-]{7,17}$/.test(String(v || '').trim()); }
function passwordOk(v) {
  const s = String(v || '');
  return s.length >= 6 && s.length <= 128;
}

/* ---------- rate limiting (in-memory) ---------- */
const buckets = new Map();
function rateLimit(key, max, windowMs) {
  const t = Date.now();
  let b = buckets.get(key);
  if (!b || b.reset <= t) { b = { count: 0, reset: t + windowMs }; buckets.set(key, b); }
  b.count += 1;
  if (buckets.size > 50000) buckets.clear();
  return b.count <= max;
}

/* ---------- contact-info / outside-link filter (chat) ---------- */
const CONTACT_PATTERNS = [
  /(\+?\d[\d\s\-().]{7,}\d)/,                                  // phone-like digit runs
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i,                   // email
  /\b(?:wa|whatsapp|telegram|tg|skype|imo|viber|facebook|fb|instagram|insta|snapchat|twitter|tiktok)\b/i,
  /\b(?:https?:\/\/|www\.)/i,
  /\b(?:bkash|nagad|rocket)\s*\d+/i,
  /\b\d{11,}\b/,
];
function containsContactInfo(text) {
  const s = String(text || '');
  return CONTACT_PATTERNS.some((re) => re.test(s));
}

module.exports = {
  hashPassword, verifyPassword, newToken, sha256, rid, nowISO, nowMs,
  str, num, int, bool, emailOk, phoneOk, passwordOk, rateLimit, containsContactInfo,
};
