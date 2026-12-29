'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const U = require('./util');

const DATA_DIR = process.env.SKP_DATA_DIR || path.join(__dirname, '..', 'data');
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'skp.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

/* ------------------------------ schema ------------------------------ */
db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  gender TEXT NOT NULL CHECK(gender IN ('male','female')),
  role TEXT NOT NULL DEFAULT 'user',
  bio TEXT DEFAULT '',
  location TEXT DEFAULT '',
  education TEXT DEFAULT '',
  qualification TEXT DEFAULT '',
  occupation TEXT DEFAULT '',
  avatar_url TEXT DEFAULT '',
  cover_url TEXT DEFAULT '',
  level INTEGER NOT NULL DEFAULT 1,
  coins INTEGER NOT NULL DEFAULT 0,
  earnings_cents INTEGER NOT NULL DEFAULT 0,
  kyc_status TEXT NOT NULL DEFAULT 'none',
  refer_code TEXT UNIQUE,
  referred_by INTEGER,
  premium_plan TEXT,
  premium_until TEXT,
  is_banned INTEGER NOT NULL DEFAULT 0,
  warning_count INTEGER NOT NULL DEFAULT 0,
  warning_at TEXT,
  online INTEGER NOT NULL DEFAULT 0,
  last_seen TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL,
  kind TEXT NOT NULL DEFAULT 'user',
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  ip TEXT, ua TEXT
);
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'super_admin',
  must_change_password INTEGER NOT NULL DEFAULT 1,
  is_active INTEGER NOT NULL DEFAULT 1,
  last_login TEXT,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS roles (
  name TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  modules TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('text','photo','video','reel')),
  body TEXT DEFAULT '',
  media TEXT DEFAULT '[]',
  hashtags TEXT DEFAULT '',
  feeling TEXT DEFAULT '',
  location_tag TEXT DEFAULT '',
  tagged TEXT DEFAULT '',
  audience TEXT DEFAULT 'public',
  status TEXT NOT NULL DEFAULT 'published',
  likes_count INTEGER NOT NULL DEFAULT 0,
  views_count INTEGER NOT NULL DEFAULT 0,
  shares_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_posts_user ON posts(user_id);
CREATE INDEX IF NOT EXISTS idx_posts_type ON posts(type, status, created_at);
CREATE TABLE IF NOT EXISTS likes (
  post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, reaction TEXT NOT NULL DEFAULT 'like',
  created_at TEXT NOT NULL,
  PRIMARY KEY(post_id, user_id)
);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, body TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments(post_id, created_at);
CREATE TABLE IF NOT EXISTS follows (
  follower_id INTEGER NOT NULL, following_id INTEGER NOT NULL, created_at TEXT NOT NULL,
  PRIMARY KEY(follower_id, following_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_id INTEGER NOT NULL, to_id INTEGER NOT NULL,
  body TEXT DEFAULT '', attachment_url TEXT DEFAULT '', kind TEXT DEFAULT 'text',
  is_read INTEGER NOT NULL DEFAULT 0, flagged INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_msg_pair ON messages(from_id, to_id, created_at);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  a_id INTEGER NOT NULL, b_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'accepted',
  last_message_at TEXT, created_at TEXT NOT NULL,
  UNIQUE(a_id, b_id)
);
CREATE TABLE IF NOT EXISTS gift_catalog (
  key TEXT PRIMARY KEY, name TEXT NOT NULL, emoji TEXT DEFAULT '🎁',
  coins INTEGER NOT NULL, payout_cents INTEGER NOT NULL DEFAULT 0, is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS gifts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id INTEGER NOT NULL, receiver_id INTEGER NOT NULL,
  gift_key TEXT NOT NULL, gift_name TEXT NOT NULL, emoji TEXT DEFAULT '🎁',
  qty INTEGER NOT NULL DEFAULT 1, coins INTEGER NOT NULL,
  payout_cents INTEGER NOT NULL DEFAULT 0,
  converted INTEGER NOT NULL DEFAULT 0, source TEXT DEFAULT 'chat',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  caller_id INTEGER NOT NULL, callee_id INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('audio','video')),
  rate_coins INTEGER NOT NULL,
  seconds INTEGER NOT NULL DEFAULT 0,
  coins_spent INTEGER NOT NULL DEFAULT 0,
  earnings_cents INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ringing',
  signal_offer TEXT DEFAULT '', signal_answer TEXT DEFAULT '', signal_ice TEXT DEFAULT '[]',
  started_at TEXT, ended_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, type TEXT NOT NULL,
  currency TEXT NOT NULL CHECK(currency IN ('coins','usd')),
  amount INTEGER NOT NULL, balance_after INTEGER NOT NULL,
  ref TEXT DEFAULT '', meta TEXT DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tx_user ON transactions(user_id, created_at);
CREATE TABLE IF NOT EXISTS deposits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, method TEXT NOT NULL,
  currency TEXT NOT NULL DEFAULT 'BDT', amount_minor INTEGER NOT NULL DEFAULT 0,
  coins INTEGER NOT NULL, trx_id TEXT DEFAULT '', slip_url TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', note TEXT DEFAULT '',
  created_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT
);
CREATE TABLE IF NOT EXISTS withdrawals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'BDT', exchange_rate REAL NOT NULL DEFAULT 120,
  payout_amount_minor INTEGER NOT NULL DEFAULT 0,
  service_fee_cents INTEGER NOT NULL DEFAULT 0, net_cents INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL, account TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending', note TEXT DEFAULT '',
  created_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT
);
CREATE TABLE IF NOT EXISTS kyc (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  nid_front TEXT DEFAULT '', nid_back TEXT DEFAULT '',
  face_front TEXT DEFAULT '', face_left TEXT DEFAULT '', face_right TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', note TEXT DEFAULT '',
  created_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT
);
CREATE TABLE IF NOT EXISTS video_views (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL, viewer_id INTEGER NOT NULL,
  earned_cents INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, description TEXT DEFAULT '', category TEXT DEFAULT 'more',
  price_minor INTEGER NOT NULL, old_price_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'BDT', stock INTEGER NOT NULL DEFAULT 0,
  image_url TEXT DEFAULT '', rating REAL NOT NULL DEFAULT 4.5,
  is_active INTEGER NOT NULL DEFAULT 1, sold INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS cart_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, product_id INTEGER NOT NULL, qty INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL, UNIQUE(user_id, product_id)
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, total_minor INTEGER NOT NULL, currency TEXT NOT NULL DEFAULT 'BDT',
  status TEXT NOT NULL DEFAULT 'placed',
  address TEXT NOT NULL DEFAULT '', phone TEXT DEFAULT '', payment_method TEXT DEFAULT 'cod',
  created_at TEXT NOT NULL, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL, product_id INTEGER NOT NULL, title TEXT NOT NULL,
  price_minor INTEGER NOT NULL, qty INTEGER NOT NULL DEFAULT 1, image_url TEXT DEFAULT ''
);
CREATE TABLE IF NOT EXISTS banners (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, subtitle TEXT DEFAULT '', image_url TEXT DEFAULT '',
  link TEXT DEFAULT '', position TEXT DEFAULT 'home_top', sort INTEGER DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1, starts_at TEXT, ends_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL, body TEXT DEFAULT '', advertiser TEXT DEFAULT '',
  image_url TEXT DEFAULT '', link TEXT DEFAULT '', placement TEXT DEFAULT 'feed',
  target_gender TEXT DEFAULT 'all', country TEXT DEFAULT 'BD',
  budget_coins INTEGER NOT NULL DEFAULT 0, spent_coins INTEGER NOT NULL DEFAULT 0,
  impressions INTEGER NOT NULL DEFAULT 0, clicks INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1, starts_at TEXT, ends_at TEXT, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL, type TEXT DEFAULT 'welcome', bonus_coins INTEGER NOT NULL DEFAULT 0,
  is_active INTEGER NOT NULL DEFAULT 1, starts_at TEXT, ends_at TEXT, note TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS boosts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL, user_id INTEGER NOT NULL, coins_spent INTEGER NOT NULL,
  impressions INTEGER NOT NULL DEFAULT 0, starts_at TEXT NOT NULL, ends_at TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_id INTEGER NOT NULL, referee_id INTEGER NOT NULL,
  reward_coins INTEGER NOT NULL DEFAULT 0, bonus_coins INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL, UNIQUE(referee_id)
);
CREATE TABLE IF NOT EXISTS premium_plans (
  key TEXT PRIMARY KEY, name TEXT NOT NULL, price_coins INTEGER NOT NULL DEFAULT 0,
  price_cents INTEGER NOT NULL DEFAULT 0, duration_days INTEGER NOT NULL DEFAULT 30,
  benefits TEXT DEFAULT '', is_active INTEGER NOT NULL DEFAULT 1, sort INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, plan_key TEXT NOT NULL,
  started_at TEXT NOT NULL, ends_at TEXT NOT NULL, is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS live_streams (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  host_id INTEGER NOT NULL, title TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'live', viewers INTEGER NOT NULL DEFAULT 0,
  coins_earned INTEGER NOT NULL DEFAULT 0, started_at TEXT NOT NULL, ended_at TEXT
);
CREATE TABLE IF NOT EXISTS game_plays (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, game_key TEXT NOT NULL, stake_coins INTEGER NOT NULL DEFAULT 0,
  win_coins INTEGER NOT NULL DEFAULT 0, result TEXT DEFAULT '{}', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, title TEXT NOT NULL, body TEXT DEFAULT '',
  type TEXT DEFAULT 'system', link TEXT DEFAULT '', is_read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER NOT NULL, target_type TEXT NOT NULL, target_id INTEGER NOT NULL,
  reason TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'open', note TEXT DEFAULT '',
  created_at TEXT NOT NULL, reviewed_by TEXT, reviewed_at TEXT
);
CREATE TABLE IF NOT EXISTS support_tickets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, subject TEXT NOT NULL, message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open', reply TEXT DEFAULT '',
  created_at TEXT NOT NULL, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor TEXT NOT NULL, actor_id INTEGER, action TEXT NOT NULL,
  entity TEXT DEFAULT '', entity_id TEXT DEFAULT '', detail TEXT DEFAULT '{}',
  ip TEXT DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY, value TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS currencies (
  code TEXT PRIMARY KEY, name TEXT NOT NULL, symbol TEXT DEFAULT '',
  bdt_rate REAL NOT NULL DEFAULT 1, is_active INTEGER NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS password_resets (
  token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL,
  created_at TEXT NOT NULL, expires_at TEXT NOT NULL, used INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS media (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, kind TEXT NOT NULL, path TEXT NOT NULL,
  mime TEXT DEFAULT '', size INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS installs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL, standalone INTEGER NOT NULL DEFAULT 0,
  bonus_coins INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL, UNIQUE(user_id)
);
`);

/* ---- lightweight migrations for existing installs ---- */
(function migrate() {
  const cols = (t) => db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name);
  const add = (t, c, ddl) => { if (!cols(t).includes(c)) db.exec(`ALTER TABLE ${t} ADD COLUMN ${ddl}`); };
  add('users', 'warning_count', 'warning_count INTEGER NOT NULL DEFAULT 0');
  add('users', 'warning_at', 'warning_at TEXT');
  add('users', 'earn_micro_cents', 'earn_micro_cents INTEGER NOT NULL DEFAULT 0');
  add('likes', 'reaction', "reaction TEXT NOT NULL DEFAULT 'like'");
  add('posts', 'feeling', "feeling TEXT NOT NULL DEFAULT ''");
  add('posts', 'location_tag', "location_tag TEXT NOT NULL DEFAULT ''");
  add('posts', 'tagged', "tagged TEXT NOT NULL DEFAULT ''");
})();

/* ------------------------------ helpers ------------------------------ */
function run(sql, ...params) { return db.prepare(sql).run(...params); }
function get(sql, ...params) { return db.prepare(sql).get(...params); }
function all(sql, ...params) { return db.prepare(sql).all(...params); }
let txDepth = 0;
function tx(fn) {
  // Re-entrant: a nested tx() (e.g. moveCoins inside an admin approval tx) runs as a
  // savepoint inside the outer transaction instead of failing to nest BEGIN.
  const outer = txDepth === 0;
  txDepth++;
  if (outer) db.exec('BEGIN IMMEDIATE');
  else db.exec('SAVEPOINT skp_nested_' + txDepth);
  try {
    const out = fn();
    if (outer) db.exec('COMMIT');
    else db.exec('RELEASE skp_nested_' + txDepth);
    txDepth--;
    return out;
  } catch (e) {
    try {
      if (outer) db.exec('ROLLBACK');
      else { db.exec('ROLLBACK TO skp_nested_' + txDepth); db.exec('RELEASE skp_nested_' + txDepth); }
    } catch { /* ignore rollback errors */ }
    txDepth--;
    throw e;
  }
}

/* ------------------------------ settings ------------------------------ */
const DEFAULT_SETTINGS = {
  app_name: 'SKP',
  app_full_name: 'Shahin Khan Platform',
  tagline: 'Create • Connect • Earn',
  logo_url: '', login_logo_url: '', signup_logo_url: '', home_logo_url: '', favicon_url: '',
  theme_primary: '#E6007E', theme_secondary: '#2D0A4E', theme_accent: '#FF0A8E', theme_bg: '#FFF7FD',
  default_language: 'en', default_country: 'BD', default_currency: 'BDT',
  coin_usd_rate: '0.001', usd_bdt_rate: '120',
  call_audio_coins_per_sec: '10', call_video_coins_per_sec: '25', min_call_balance_coins: '50',
  creator_commission_pct: '30',
  video_view_earn_cents: '1',
  gift_convert_min_coins: '100',
  min_withdraw_cents: '500', withdraw_fee_pct: '2',
  welcome_bonus_coins: '50',
  referral_reward_coins: '200', referral_join_coins: '50',
  install_bonus_enabled: '1', install_bonus_coins: '100',
  feature_shopping: '1', feature_gaming: '1', feature_live: '1', feature_reels: '1',
  feature_calls: '1', feature_premium: '1', feature_chat: '1', feature_boost: '1',
  boost_cost_coins: '100', boost_hours: '24', boost_reach_multiplier: '5',
  boost_pkg1_coins: '50', boost_pkg1_hours: '1',
  boost_pkg2_coins: '100', boost_pkg2_hours: '3',
  boost_pkg3_coins: '500', boost_pkg3_hours: '24',
  reaction_coin_deduction: '1', reaction_coin_cost: '1', reaction_creator_pct: '60',
  comment_coin_deduction: '0', comment_coin_cost: '1', comment_creator_pct: '60',
  content_detect_enabled: '1', content_detect_phone: '1', content_detect_email: '1',
  content_detect_url: '1', content_detect_words: '1',
  content_blocked_words: 'whatsapp,telegram,imo,call me on,my number,email me',
  content_blocked_languages: '',
  content_max_warnings: '3', content_auto_ban: '1', content_warning_reset_days: '30',
  content_warn_template: 'Please do not share contact details, links or prohibited content.',

  real_money_games: '0',
  maintenance_mode: '0',
  footer_text: 'SKP — Shahin Khan Platform. All rights reserved.',
  terms_html: '<h2>Terms of Service</h2><p>By using SKP you agree to follow community rules, no sharing of contact details in chat, and no fraudulent activity.</p>',
  privacy_html: '<h2>Privacy Policy</h2><p>SKP stores account data and KYC documents securely. KYC data is only reviewed by authorised admins.</p>',
  install_popup_title: 'Install SKP App',
  install_popup_text: 'Fast, offline-ready and one tap away. Add SKP to your home screen.',
  android_package_id: 'com.skp.platform',
};

function seed() {
  const ins = db.prepare('INSERT OR IGNORE INTO settings(key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) ins.run(k, v);

  const giftIns = db.prepare('INSERT OR IGNORE INTO gift_catalog(key,name,emoji,coins,payout_cents,is_active) VALUES (?,?,?,?,?,1)');
  [
    ['rose', 'Rose', '🌹', 10, 7], ['heart', 'Heart', '❤️', 50, 35], ['crown', 'Crown', '👑', 200, 140],
    ['car', 'Luxury Car', '🚗', 500, 350], ['rocket', 'Rocket', '🚀', 1000, 700], ['diamond', 'Diamond', '💎', 3000, 2100],
  ].forEach((g) => giftIns.run(...g));

  const planIns = db.prepare('INSERT OR IGNORE INTO premium_plans(key,name,price_coins,price_cents,duration_days,benefits,is_active,sort) VALUES (?,?,?,?,?,?,1,?)');
  planIns.run('standard', 'Standard', 500, 499, 30, 'Blue badge • Priority chat', 1);
  planIns.run('silver', 'Silver', 1500, 1499, 30, 'Silver badge • 5% extra earnings • Priority chat', 2);
  planIns.run('weekly', 'Weekly', 300, 299, 7, 'Weekly boost on reels', 3);
  planIns.run('monthly', 'Monthly', 1200, 1199, 30, 'Monthly boost • Featured profile', 4);

  const curIns = db.prepare('INSERT OR IGNORE INTO currencies(code,name,symbol,bdt_rate,is_active) VALUES (?,?,?,?,1)');
  curIns.run('BDT', 'Bangladeshi Taka', '৳', 1);
  curIns.run('USD', 'US Dollar', '$', 120);
  curIns.run('INR', 'Indian Rupee', '₹', 1.45);
  curIns.run('EUR', 'Euro', '€', 130);
  curIns.run('PKR', 'Pakistani Rupee', '₨', 0.43);

  const roleIns = db.prepare('INSERT OR IGNORE INTO roles(name,label,modules) VALUES (?,?,?)');
  const allModules = ['*'];
  roleIns.run('super_admin', 'Super Admin', JSON.stringify(allModules));
  roleIns.run('finance_admin', 'Finance Admin', JSON.stringify(['dashboard', 'wallet', 'deposits', 'withdrawals', 'ledger', 'refunds', 'coins', 'reports']));
  roleIns.run('kyc_admin', 'KYC Admin', JSON.stringify(['dashboard', 'kyc', 'users']));
  roleIns.run('ads_manager', 'Ads Manager', JSON.stringify(['dashboard', 'advertisements', 'campaigns', 'banners', 'boost', 'ad_revenue']));
  roleIns.run('content_moderator', 'Content Moderator', JSON.stringify(['dashboard', 'posts', 'reels', 'reports', 'gifts', 'chat']));
  roleIns.run('user_manager', 'User Manager', JSON.stringify(['dashboard', 'users', 'permissions', 'levels', 'referrals', 'premium']));
  roleIns.run('support_admin', 'Support Admin', JSON.stringify(['dashboard', 'tickets', 'notifications', 'pages']));
  roleIns.run('game_manager', 'Game Manager', JSON.stringify(['dashboard', 'gaming', 'gift_convert']));
  roleIns.run('shopping_manager', 'Shopping Manager', JSON.stringify(['dashboard', 'shopping', 'products', 'orders']));
  roleIns.run('technical_admin', 'Technical Admin', JSON.stringify(['dashboard', 'settings', 'api', 'backup', 'audit', 'maintenance']));

  const prodCount = get('SELECT COUNT(*) AS c FROM products').c;
  if (!prodCount) {
    const pIns = db.prepare('INSERT INTO products(title,description,category,price_minor,old_price_minor,currency,stock,image_url,is_active,created_at) VALUES (?,?,?,?,?,?,?,?,1,?)');
    const demo = [
      ['Stylish Embroidery Kurti for Women', 'Soft cotton embroidered kurti, perfect for daily wear.', 'women_fashion', 1250, 1600, 'BDT', 25, ''],
      ['Ladies Hand Bag Premium Quality', 'Premium leather hand bag with adjustable strap.', 'women_fashion', 1575, 2000, 'BDT', 12, ''],
      ['Baby Girl Dress (2-6 Years)', 'Pastel lavender frock for kids with hair accessory.', 'kids_fashion', 1125, 1400, 'BDT', 18, ''],
      ['Kids Shoes (Soft Sole)', 'Cute pink & white sneakers with soft sole.', 'kids_fashion', 1350, 1700, 'BDT', 30, ''],
    ];
    const now = U.nowISO();
    demo.forEach((d) => pIns.run(...d, now));
  }

  const admin = get('SELECT COUNT(*) AS c FROM admins').c;
  if (!admin) {
    const username = process.env.SKP_ADMIN_USERNAME;
    const password = process.env.SKP_ADMIN_PASSWORD;
    if (username && password) {
      run('INSERT INTO admins(username,password_hash,role,must_change_password,is_active,created_at) VALUES (?,?,?,1,1,?)',
        U.str(username, 60), U.hashPassword(password), 'super_admin', U.nowISO());
      console.log('[SKP] Bootstrap super admin created from environment.');
    } else {
      console.warn('[SKP] SKP_ADMIN_USERNAME / SKP_ADMIN_PASSWORD not set — admin login is disabled until configured.');
    }
  }
}

/* ------------------------------ settings cache ------------------------------ */
let cache = null;
function settings() {
  if (!cache) {
    cache = { ...DEFAULT_SETTINGS };
    for (const row of all('SELECT key, value FROM settings')) cache[row.key] = row.value;
  }
  return cache;
}
function setSetting(key, value) {
  run('INSERT INTO settings(key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value));
  if (cache) cache[key] = String(value); else cache = null;
}
function invalidateSettings() { cache = null; }

/* ------------------------------ ledger ------------------------------ */
function addTransaction(userId, type, currency, amount, ref, meta, balanceAfter) {
  run('INSERT INTO transactions(user_id,type,currency,amount,balance_after,ref,meta,created_at) VALUES (?,?,?,?,?,?,?,?)',
    userId, type, currency, amount, balanceAfter ?? 0, ref || '', JSON.stringify(meta || {}), U.nowISO());
}

/**
 * Server-authoritative coin movement. Never called with client-provided balance.
 * delta may be negative; caller must have validated sufficiency.
 */
function moveCoins(userId, delta, type, ref, meta) {
  return tx(() => {
    const u = get('SELECT id, coins FROM users WHERE id = ?', userId);
    if (!u) throw Object.assign(new Error('User not found'), { status: 404 });
    const balanceAfter = u.coins + delta;
    if (balanceAfter < 0) throw Object.assign(new Error('Insufficient coin balance'), { status: 400 });
    run('UPDATE users SET coins = ? WHERE id = ?', balanceAfter, userId);
    addTransaction(userId, type, 'coins', delta, ref, meta, balanceAfter);
    return balanceAfter;
  });
}

/** Server-authoritative dollar (earnings) movement, stored in cents. */
function moveEarnings(userId, deltaCents, type, ref, meta) {
  return tx(() => {
    const u = get('SELECT id, earnings_cents FROM users WHERE id = ?', userId);
    if (!u) throw Object.assign(new Error('User not found'), { status: 404 });
    const balanceAfter = u.earnings_cents + deltaCents;
    if (balanceAfter < 0) throw Object.assign(new Error('Insufficient balance'), { status: 400 });
    run('UPDATE users SET earnings_cents = ? WHERE id = ?', balanceAfter, userId);
    addTransaction(userId, type, 'usd', deltaCents, ref, meta, balanceAfter);
    return balanceAfter;
  });
}

/** Accrue fractional-cent creator earnings (1/1000 cent units); rolls whole cents into earnings_cents. */
function creditEarningsMicros(userId, micros, type, ref, meta) {
  const add = Math.round(micros);
  if (!(add > 0)) return;
  const u = get('SELECT id, earn_micro_cents FROM users WHERE id = ?', userId);
  if (!u) return;
  const total = (u.earn_micro_cents || 0) + add;
  const cents = Math.floor(total / 1000);
  run('UPDATE users SET earn_micro_cents = ? WHERE id = ?', total - cents * 1000, userId);
  if (cents > 0) moveEarnings(userId, cents, type, ref, meta);
}

function notify(userId, title, body, type = 'system', link = '') {
  run('INSERT INTO notifications(user_id,title,body,type,link,created_at) VALUES (?,?,?,?,?,?)',
    userId, title, body || '', type, link || '', U.nowISO());
}

function audit(actor, actorId, action, entity = '', entityId = '', detail = {}, ip = '') {
  run('INSERT INTO audit_logs(actor,actor_id,action,entity,entity_id,detail,ip,created_at) VALUES (?,?,?,?,?,?,?,?)',
    actor, actorId, action, entity, String(entityId || ''), JSON.stringify(detail || {}), ip || '', U.nowISO());
}

seed();

module.exports = {
  db, DATA_DIR, UPLOAD_DIR, run, get, all, tx, settings, setSetting, invalidateSettings,
  addTransaction, moveCoins, moveEarnings, creditEarningsMicros, notify, audit, DEFAULT_SETTINGS,
};
