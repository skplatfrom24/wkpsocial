'use strict';
const D = require('./db');
const U = require('./util');
const C = require('./core');
const { err, route, requireAdmin, requireModule, requireUser } = C;

/* ============================== admin auth ============================== */
route('POST', '/api/admin/login', (ctx) => {
  C.limit(ctx, 'admin-login', 8, 15 * 60e3);
  const b = ctx.body || {};
  const username = U.str(b.username, 60);
  const password = String(b.password || '');
  const admin = D.get('SELECT * FROM admins WHERE username = ? AND is_active = 1', username);
  if (!admin || !U.verifyPassword(password, admin.password_hash)) {
    D.audit('unknown', admin ? admin.id : null, 'admin.login_failed', 'admin', admin ? admin.id : '', { username }, ctx.ip);
    throw err(401, 'Invalid admin credentials');
  }
  D.run('UPDATE admins SET last_login = ? WHERE id = ?', U.nowISO(), admin.id);
  C.createSession(ctx.res, admin.id, 'admin', ctx.ip, ctx.req.headers['user-agent'], ctx.secure);
  D.audit('admin:' + admin.username, admin.id, 'admin.login', 'admin', admin.id, {}, ctx.ip);
  return {
    admin: { id: admin.id, username: admin.username, role: admin.role, must_change_password: !!admin.must_change_password },
    modules: C.adminModules(admin),
  };
});

route('POST', '/api/admin/logout', (ctx) => {
  const cookies = C.parseCookies(ctx.req);
  const token = cookies[C.ADMIN_SESSION];
  if (token) D.run('DELETE FROM sessions WHERE token_hash = ?', U.sha256(token));
  ctx.res.setHeader('Set-Cookie', [C.makeCookie(C.ADMIN_SESSION, '', 0, ctx.secure)]);
  return { ok: true };
});

route('GET', '/api/admin/me', (ctx) => {
  if (!ctx.admin) throw err(401, 'Admin login required');
  return {
    admin: { id: ctx.admin.id, username: ctx.admin.username, role: ctx.admin.role, must_change_password: !!ctx.admin.must_change_password, last_login: ctx.admin.last_login },
    modules: C.adminModules(ctx.admin),
  };
});

route('POST', '/api/admin/password', (ctx) => {
  const admin = requireAdmin(ctx);
  const b = ctx.body || {};
  const current = String(b.current_password || '');
  const next = String(b.new_password || '');
  if (!U.verifyPassword(current, admin.password_hash)) throw err(400, 'Current password is incorrect');
  if (next.length < 8) throw err(400, 'New password must be at least 8 characters');
  if (!/[A-Za-z]/.test(next) || !/\d/.test(next)) throw err(400, 'New password must contain letters and numbers');
  if (next === current) throw err(400, 'New password must be different');
  D.run('UPDATE admins SET password_hash = ?, must_change_password = 0 WHERE id = ?', U.hashPassword(next), admin.id);
  D.audit('admin:' + admin.username, admin.id, 'admin.password_changed', 'admin', admin.id, {}, ctx.ip);
  return { ok: true };
});

/* ============================== dashboard ============================== */
route('GET', '/api/admin/stats', (ctx) => {
  requireModule(ctx, 'dashboard');
  const one = (sql, ...a) => D.get(sql, ...a).c || 0;
  return {
    users: { total: one('SELECT COUNT(*) AS c FROM users'), male: one("SELECT COUNT(*) AS c FROM users WHERE gender='male'"), female: one("SELECT COUNT(*) AS c FROM users WHERE gender='female'"), online: one('SELECT COUNT(*) AS c FROM users WHERE online = 1'), banned: one('SELECT COUNT(*) AS c FROM users WHERE is_banned = 1') },
    content: { posts: one('SELECT COUNT(*) AS c FROM posts'), reels: one("SELECT COUNT(*) AS c FROM posts WHERE type='reel'"), hidden: one("SELECT COUNT(*) AS c FROM posts WHERE status != 'published'"), live: one("SELECT COUNT(*) AS c FROM live_streams WHERE status='live'") },
    finance: {
      coins_circulating: one('SELECT COALESCE(SUM(coins),0) AS c FROM users'),
      earnings_pending_cents: one('SELECT COALESCE(SUM(earnings_cents),0) AS c FROM users'),
      pending_deposits: one("SELECT COUNT(*) AS c FROM deposits WHERE status='pending'"),
      pending_deposit_coins: one("SELECT COALESCE(SUM(coins),0) AS c FROM deposits WHERE status='pending'"),
      pending_withdrawals: one("SELECT COUNT(*) AS c FROM withdrawals WHERE status='pending'"),
      pending_withdraw_cents: one("SELECT COALESCE(SUM(amount_cents),0) AS c FROM withdrawals WHERE status IN ('pending','approved')"),
      paid_withdraw_cents: one("SELECT COALESCE(SUM(amount_cents),0) AS c FROM withdrawals WHERE status='paid'"),
      deposits_total: one("SELECT COUNT(*) AS c FROM deposits"),
    },
    moderation: { kyc_pending: one("SELECT COUNT(*) AS c FROM kyc WHERE status='pending'"), reports_open: one("SELECT COUNT(*) AS c FROM reports WHERE status='open'"), tickets_open: one("SELECT COUNT(*) AS c FROM support_tickets WHERE status='open'"), calls_total: one('SELECT COUNT(*) AS c FROM calls') },
    commerce: { products: one('SELECT COUNT(*) AS c FROM products'), orders: one('SELECT COUNT(*) AS c FROM orders'), orders_placed: one("SELECT COUNT(*) AS c FROM orders WHERE status='placed'") },
    recent_users: D.all('SELECT id,name,gender,email,phone,coins,earnings_cents,kyc_status,created_at FROM users ORDER BY id DESC LIMIT 8'),
    recent_deposits: D.all('SELECT d.*, u.name AS user_name FROM deposits d JOIN users u ON u.id = d.user_id ORDER BY d.id DESC LIMIT 8'),
    settings: { maintenance_mode: C.flag('maintenance_mode'), install_bonus_enabled: C.flag('install_bonus_enabled') },
  };
});

/* ============================== users ============================== */
route('GET', '/api/admin/users', (ctx) => {
  requireModule(ctx, 'users');
  const q = U.str(ctx.query.q, 80);
  const gender = ['male', 'female'].includes(ctx.query.gender) ? ctx.query.gender : null;
  const kyc = ['none', 'pending', 'approved', 'rejected'].includes(ctx.query.kyc) ? ctx.query.kyc : null;
  const where = ['1=1'];
  const args = [];
  if (q) { where.push('(name LIKE ? OR email LIKE ? OR phone LIKE ? OR CAST(id AS TEXT) = ?)'); args.push('%' + q + '%', '%' + q + '%', '%' + q + '%', q); }
  if (gender) { where.push('gender = ?'); args.push(gender); }
  if (kyc) { where.push('kyc_status = ?'); args.push(kyc); }
  const rows = D.all(`SELECT id,name,email,phone,gender,level,coins,earnings_cents,kyc_status,is_banned,online,created_at FROM users WHERE ${where.join(' AND ')} ORDER BY id DESC LIMIT 200`, ...args);
  return { items: rows, total: rows.length };
});

route('GET', '/api/admin/users/:id', (ctx) => {
  requireModule(ctx, 'users');
  const u = D.get('SELECT * FROM users WHERE id = ?', U.int(ctx.params.id));
  if (!u) throw err(404, 'User not found');
  const { password_hash, ...safe } = u;
  return {
    user: safe,
    transactions: D.all('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 50', u.id),
    posts: D.all('SELECT id,type,body,status,created_at FROM posts WHERE user_id = ? ORDER BY id DESC LIMIT 30', u.id),
    kyc: D.all('SELECT id,status,created_at FROM kyc WHERE user_id = ? ORDER BY id DESC LIMIT 5', u.id),
  };
});

route('PATCH', '/api/admin/users/:id', (ctx) => {
  const admin = requireModule(ctx, 'users');
  const u = D.get('SELECT * FROM users WHERE id = ?', U.int(ctx.params.id));
  if (!u) throw err(404, 'User not found');
  const b = ctx.body || {};
  const sets = [];
  const args = [];
  if (b.is_banned !== undefined) { sets.push('is_banned = ?'); args.push(U.bool(b.is_banned) ? 1 : 0); }
  if (b.level !== undefined) { sets.push('level = ?'); args.push(Math.max(1, Math.min(U.int(b.level, 1), 99))); }
  if (b.kyc_status !== undefined && ['none', 'pending', 'approved', 'rejected'].includes(b.kyc_status)) { sets.push('kyc_status = ?'); args.push(b.kyc_status); }
  if (b.name !== undefined) { sets.push('name = ?'); args.push(U.str(b.name, 80) || u.name); }
  if (!sets.length) throw err(400, 'Nothing to update');
  D.run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, ...args, u.id);
  D.audit('admin:' + admin.username, admin.id, 'user.update', 'user', u.id, { ...b, is_banned: b.is_banned === undefined ? undefined : U.bool(b.is_banned) }, ctx.ip);
  return { ok: true };
});

route('POST', '/api/admin/users/:id/coins', (ctx) => {
  const admin = requireModule(ctx, 'coins') || requireModule(ctx, 'wallet');
  const u = D.get('SELECT * FROM users WHERE id = ?', U.int(ctx.params.id));
  if (!u) throw err(404, 'User not found');
  const delta = U.int((ctx.body || {}).delta, 0);
  const note = U.str((ctx.body || {}).note, 200);
  if (!delta) throw err(400, 'Enter a non-zero coin amount');
  const bal = D.moveCoins(u.id, delta, 'admin_adjust', 'admin:' + admin.username, { note });
  D.audit('admin:' + admin.username, admin.id, 'user.coins_adjust', 'user', u.id, { delta, note }, ctx.ip);
  D.notify(u.id, delta > 0 ? 'Coins added' : 'Coins deducted', `${Math.abs(delta)} coins ${delta > 0 ? 'added to' : 'deducted from'} your wallet. ${note}`, 'wallet', '/#/wallet');
  return { ok: true, coins: bal };
});

/* ============================== deposits ============================== */
route('GET', '/api/admin/deposits', (ctx) => {
  requireModule(ctx, 'deposits');
  const st = ['pending', 'approved', 'rejected'].includes(ctx.query.status) ? ctx.query.status : null;
  const rows = st
    ? D.all('SELECT d.*, u.name AS user_name, u.email, u.phone FROM deposits d JOIN users u ON u.id = d.user_id WHERE d.status = ? ORDER BY d.id DESC LIMIT 200', st)
    : D.all('SELECT d.*, u.name AS user_name, u.email, u.phone FROM deposits d JOIN users u ON u.id = d.user_id ORDER BY d.id DESC LIMIT 200');
  return { items: rows };
});

route('POST', '/api/admin/deposits/:id/approve', (ctx) => {
  const admin = requireModule(ctx, 'deposits');
  const dep = D.get('SELECT * FROM deposits WHERE id = ?', U.int(ctx.params.id));
  if (!dep) throw err(404, 'Deposit not found');
  if (dep.status !== 'pending') throw err(409, 'Deposit already reviewed');
  const coins = U.int((ctx.body || {}).coins, dep.coins);
  if (coins <= 0) throw err(400, 'Coin amount must be positive');
  D.tx(() => {
    D.run("UPDATE deposits SET status = 'approved', coins = ?, note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?", coins, U.str((ctx.body || {}).note, 200), admin.username, U.nowISO(), dep.id);
    D.moveCoins(dep.user_id, coins, 'deposit', 'deposit:' + dep.id, { method: dep.method, currency: dep.currency, amount_minor: dep.amount_minor });
  });
  D.audit('admin:' + admin.username, admin.id, 'deposit.approve', 'deposit', dep.id, { coins, user_id: dep.user_id }, ctx.ip);
  D.notify(dep.user_id, 'Deposit approved', `${coins} coins added to your wallet.`, 'deposit', '/#/wallet');
  return { ok: true };
});

route('POST', '/api/admin/deposits/:id/reject', (ctx) => {
  const admin = requireModule(ctx, 'deposits');
  const dep = D.get('SELECT * FROM deposits WHERE id = ?', U.int(ctx.params.id));
  if (!dep) throw err(404, 'Deposit not found');
  if (dep.status !== 'pending') throw err(409, 'Deposit already reviewed');
  D.run("UPDATE deposits SET status = 'rejected', note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?", U.str((ctx.body || {}).note, 200), admin.username, U.nowISO(), dep.id);
  D.audit('admin:' + admin.username, admin.id, 'deposit.reject', 'deposit', dep.id, { note: (ctx.body || {}).note }, ctx.ip);
  D.notify(dep.user_id, 'Deposit rejected', U.str((ctx.body || {}).note, 150) || 'Your deposit could not be verified.', 'deposit', '/#/wallet');
  return { ok: true };
});

/* ============================== withdrawals ============================== */
route('GET', '/api/admin/withdrawals', (ctx) => {
  requireModule(ctx, 'withdrawals');
  const st = ['pending', 'approved', 'paid', 'rejected'].includes(ctx.query.status) ? ctx.query.status : null;
  const rows = st
    ? D.all('SELECT w.*, u.name AS user_name, u.email, u.phone, u.kyc_status FROM withdrawals w JOIN users u ON u.id = w.user_id WHERE w.status = ? ORDER BY w.id DESC LIMIT 200', st)
    : D.all('SELECT w.*, u.name AS user_name, u.email, u.phone, u.kyc_status FROM withdrawals w JOIN users u ON u.id = w.user_id ORDER BY w.id DESC LIMIT 200');
  return { items: rows };
});

route('POST', '/api/admin/withdrawals/:id/:action', (ctx) => {
  const admin = requireModule(ctx, 'withdrawals');
  const w = D.get('SELECT * FROM withdrawals WHERE id = ?', U.int(ctx.params.id));
  if (!w) throw err(404, 'Withdrawal not found');
  const action = ctx.params.action;
  const note = U.str((ctx.body || {}).note, 200);
  if (action === 'approve') {
    if (w.status !== 'pending') throw err(409, 'Invalid status change');
    D.run("UPDATE withdrawals SET status = 'approved', note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?", note, admin.username, U.nowISO(), w.id);
    D.notify(w.user_id, 'Withdrawal approved', `Your withdrawal of $${(w.amount_cents / 100).toFixed(2)} was approved and is being processed.`, 'withdraw', '/#/withdraw');
  } else if (action === 'paid') {
    if (!['pending', 'approved'].includes(w.status)) throw err(409, 'Invalid status change');
    D.run("UPDATE withdrawals SET status = 'paid', note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?", note, admin.username, U.nowISO(), w.id);
    D.notify(w.user_id, 'Withdrawal paid', `$${(w.net_cents / 100).toFixed(2)} sent to your ${w.method} account.`, 'withdraw', '/#/withdraw');
  } else if (action === 'reject') {
    if (!['pending', 'approved'].includes(w.status)) throw err(409, 'Invalid status change');
    D.tx(() => {
      D.run("UPDATE withdrawals SET status = 'rejected', note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?", note, admin.username, U.nowISO(), w.id);
      D.moveEarnings(w.user_id, w.amount_cents, 'withdraw_refund', 'withdraw:' + w.id, { note });
    });
    D.notify(w.user_id, 'Withdrawal rejected', `${note || 'Your withdrawal was rejected'} — the amount has been returned to your balance.`, 'withdraw', '/#/withdraw');
  } else throw err(400, 'Unknown action');
  D.audit('admin:' + admin.username, admin.id, 'withdrawal.' + action, 'withdrawal', w.id, { user_id: w.user_id, amount_cents: w.amount_cents, note }, ctx.ip);
  return { ok: true };
});

/* ============================== KYC ============================== */
route('GET', '/api/admin/kyc', (ctx) => {
  requireModule(ctx, 'kyc');
  const st = ['pending', 'approved', 'rejected'].includes(ctx.query.status) ? ctx.query.status : null;
  const rows = st
    ? D.all('SELECT k.*, u.name AS user_name, u.email, u.phone FROM kyc k JOIN users u ON u.id = k.user_id WHERE k.status = ? ORDER BY k.id DESC LIMIT 100', st)
    : D.all('SELECT k.*, u.name AS user_name, u.email, u.phone FROM kyc k JOIN users u ON u.id = k.user_id ORDER BY k.id DESC LIMIT 100');
  return { items: rows };
});

route('POST', '/api/admin/kyc/:id/:action', (ctx) => {
  const admin = requireModule(ctx, 'kyc');
  const k = D.get('SELECT * FROM kyc WHERE id = ?', U.int(ctx.params.id));
  if (!k) throw err(404, 'KYC record not found');
  const action = ctx.params.action;
  if (!['approve', 'reject'].includes(action)) throw err(400, 'Unknown action');
  if (k.status !== 'pending') throw err(409, 'KYC already reviewed');
  const note = U.str((ctx.body || {}).note, 200);
  D.tx(() => {
    D.run('UPDATE kyc SET status = ?, note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?', action === 'approve' ? 'approved' : 'rejected', note, admin.username, U.nowISO(), k.id);
    D.run('UPDATE users SET kyc_status = ? WHERE id = ?', action === 'approve' ? 'approved' : 'rejected', k.user_id);
  });
  D.audit('admin:' + admin.username, admin.id, 'kyc.' + action, 'kyc', k.id, { user_id: k.user_id, note }, ctx.ip);
  D.notify(k.user_id, action === 'approve' ? 'KYC approved' : 'KYC rejected', action === 'approve' ? 'You can now withdraw your earnings.' : (note || 'Please re-submit clearer documents.'), 'kyc', '/#/kyc');
  return { ok: true };
});

/* ============================== posts / reels moderation ============================== */
route('GET', '/api/admin/posts', (ctx) => {
  requireModule(ctx, 'posts');
  const type = ['text', 'photo', 'video', 'reel'].includes(ctx.query.type) ? ctx.query.type : null;
  const st = ['published', 'hidden', 'removed'].includes(ctx.query.status) ? ctx.query.status : null;
  const where = ['1=1'];
  const args = [];
  if (type) { where.push('p.type = ?'); args.push(type); }
  if (st) { where.push('p.status = ?'); args.push(st); }
  const rows = D.all(`SELECT p.*, u.name AS author_name, u.gender AS author_gender, u.avatar_url AS author_avatar FROM posts p JOIN users u ON u.id = p.user_id WHERE ${where.join(' AND ')} ORDER BY p.id DESC LIMIT 200`, ...args);
  return { items: rows.map((r) => ({ ...r, media: C.safeJson(r.media, []) })) };
});

route('POST', '/api/admin/posts/:id/moderate', (ctx) => {
  const admin = requireModule(ctx, 'posts');
  const p = D.get('SELECT * FROM posts WHERE id = ?', U.int(ctx.params.id));
  if (!p) throw err(404, 'Post not found');
  const status = ['published', 'hidden', 'removed'].includes((ctx.body || {}).status) ? ctx.body.status : null;
  if (!status) throw err(400, 'Invalid status');
  D.run('UPDATE posts SET status = ?, updated_at = ? WHERE id = ?', status, U.nowISO(), p.id);
  D.audit('admin:' + admin.username, admin.id, 'post.moderate', 'post', p.id, { status }, ctx.ip);
  if (status !== 'published') D.notify(p.user_id, 'Post moderated', `Your ${p.type} post was ${status} by moderation.`, 'moderation', '/#/profile');
  return { ok: true };
});

route('DELETE', '/api/admin/posts/:id', (ctx) => {
  const admin = requireModule(ctx, 'posts');
  const p = D.get('SELECT * FROM posts WHERE id = ?', U.int(ctx.params.id));
  if (!p) throw err(404, 'Post not found');
  D.run('DELETE FROM posts WHERE id = ?', p.id);
  D.run('DELETE FROM likes WHERE post_id = ?', p.id);
  D.audit('admin:' + admin.username, admin.id, 'post.delete', 'post', p.id, {}, ctx.ip);
  return { ok: true };
});

/* ============================== read-only reporting lists ============================== */
function listRoute(path, moduleName, sql, mapper) {
  route('GET', path, (ctx) => {
    requireModule(ctx, moduleName);
    const rows = D.all(sql, ...(ctx.query.user_id ? [U.int(ctx.query.user_id)] : []));
    return { items: mapper ? rows.map(mapper) : rows };
  });
}
listRoute('/api/admin/transactions', 'ledger', 'SELECT t.*, u.name AS user_name FROM transactions t JOIN users u ON u.id = t.user_id ORDER BY t.id DESC LIMIT 300');
listRoute('/api/admin/calls', 'call_billing', 'SELECT c.*, a.name AS caller_name, b.name AS callee_name FROM calls c JOIN users a ON a.id = c.caller_id JOIN users b ON b.id = c.callee_id ORDER BY c.id DESC LIMIT 200');
listRoute('/api/admin/gifts', 'gifts', 'SELECT g.*, s.name AS sender_name, r.name AS receiver_name FROM gifts g JOIN users s ON s.id = g.sender_id JOIN users r ON r.id = g.receiver_id ORDER BY g.id DESC LIMIT 200');
listRoute('/api/admin/video_views', 'reels', 'SELECT v.*, u.name AS viewer_name, p.type FROM video_views v JOIN users u ON u.id = v.viewer_id LEFT JOIN posts p ON p.id = v.post_id ORDER BY v.id DESC LIMIT 200');
listRoute('/api/admin/live', 'live', 'SELECT l.*, u.name AS host_name FROM live_streams l JOIN users u ON u.id = l.host_id ORDER BY l.id DESC LIMIT 100');
listRoute('/api/admin/game_plays', 'gaming', 'SELECT g.*, u.name AS user_name FROM game_plays g JOIN users u ON u.id = g.user_id ORDER BY g.id DESC LIMIT 200', (r) => ({ ...r, result: C.safeJson(r.result, {}) }));
listRoute('/api/admin/banners', 'banners', 'SELECT * FROM banners ORDER BY sort ASC, id DESC');
listRoute('/api/admin/ads', 'advertisements', 'SELECT * FROM ads ORDER BY id DESC');
listRoute('/api/admin/campaigns', 'campaigns', 'SELECT * FROM campaigns ORDER BY id DESC');
listRoute('/api/admin/boosts', 'boost', 'SELECT b.*, u.name AS user_name, p.type AS post_type FROM boosts b JOIN users u ON u.id = b.user_id LEFT JOIN posts p ON p.id = b.post_id ORDER BY b.id DESC LIMIT 100');
listRoute('/api/admin/products', 'products', 'SELECT * FROM products ORDER BY id DESC');
listRoute('/api/admin/orders', 'orders', 'SELECT o.*, u.name AS user_name FROM orders o JOIN users u ON u.id = o.user_id ORDER BY o.id DESC LIMIT 200');
listRoute('/api/admin/reports', 'reports', 'SELECT r.*, u.name AS reporter_name FROM reports r JOIN users u ON u.id = r.reporter_id ORDER BY r.id DESC LIMIT 200');
listRoute('/api/admin/tickets', 'tickets', 'SELECT t.*, u.name AS user_name FROM support_tickets t JOIN users u ON u.id = t.user_id ORDER BY t.id DESC LIMIT 200');
listRoute('/api/admin/notifications', 'notifications', 'SELECT n.*, u.name AS user_name FROM notifications n JOIN users u ON u.id = n.user_id ORDER BY n.id DESC LIMIT 200');
listRoute('/api/admin/premium-plans', 'premium', 'SELECT * FROM premium_plans ORDER BY sort ASC');
listRoute('/api/admin/subscriptions', 'premium', 'SELECT s.*, u.name AS user_name FROM subscriptions s JOIN users u ON u.id = s.user_id ORDER BY s.id DESC LIMIT 200');
listRoute('/api/admin/currencies', 'currency', 'SELECT * FROM currencies ORDER BY code ASC');
listRoute('/api/admin/referrals', 'referrals', 'SELECT r.*, a.name AS referrer_name, b.name AS referee_name FROM referrals r JOIN users a ON a.id = r.referrer_id JOIN users b ON b.id = r.referee_id ORDER BY r.id DESC LIMIT 200');
listRoute('/api/admin/audit-logs', 'audit', 'SELECT * FROM audit_logs ORDER BY id DESC LIMIT 300');
listRoute('/api/admin/gift-catalog', 'gifts', 'SELECT * FROM gift_catalog ORDER BY coins ASC');
listRoute('/api/admin/roles', 'roles', 'SELECT * FROM roles');
listRoute('/api/admin/admins', 'roles', 'SELECT id,username,role,is_active,must_change_password,last_login,created_at FROM admins ORDER BY id ASC');

/* ============================== generic write CRUD ============================== */
const CRUD = {
  banners: { module: 'banners', table: 'banners', cols: ['title', 'subtitle', 'image_url', 'link', 'position', 'sort', 'is_active', 'starts_at', 'ends_at'] },
  ads: { module: 'advertisements', table: 'ads', cols: ['title', 'body', 'advertiser', 'image_url', 'link', 'placement', 'target_gender', 'country', 'budget_coins', 'is_active', 'starts_at', 'ends_at'] },
  campaigns: { module: 'campaigns', table: 'campaigns', cols: ['name', 'type', 'bonus_coins', 'is_active', 'starts_at', 'ends_at', 'note'] },
  products: { module: 'products', table: 'products', cols: ['title', 'description', 'category', 'price_minor', 'old_price_minor', 'currency', 'stock', 'image_url', 'rating', 'is_active'] },
  'premium-plans': { module: 'premium', table: 'premium_plans', key: 'key', cols: ['name', 'price_coins', 'price_cents', 'duration_days', 'benefits', 'is_active', 'sort'] },
  'gift-catalog': { module: 'gifts', table: 'gift_catalog', key: 'key', cols: ['name', 'emoji', 'coins', 'payout_cents', 'is_active'] },
  currencies: { module: 'currency', table: 'currencies', key: 'code', cols: ['name', 'symbol', 'bdt_rate', 'is_active'] },
};
function coerce(v) {
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'number') return v;
  const s = U.str(v, 4000);
  if (/^-?\d+$/.test(s)) return Number(s);
  if (s === 'true') return 1;
  if (s === 'false') return 0;
  return s;
}
for (const [res, spec] of Object.entries(CRUD)) {
  route('POST', `/api/admin/${res}`, (ctx) => {
    const admin = requireModule(ctx, spec.module);
    const b = ctx.body || {};
    const cols = [];
    const args = [];
    for (const c of spec.cols) if (b[c] !== undefined) { cols.push(c); args.push(coerce(b[c])); }
    if (!cols.length) throw err(400, 'No fields provided');
    if (spec.key && b[spec.key] !== undefined) { cols.unshift(spec.key); args.unshift(U.str(b[spec.key], 60)); }
    if (!spec.key) { cols.push('created_at'); args.push(U.nowISO()); }
    const r = D.run(`INSERT INTO ${spec.table}(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...args);
    D.audit('admin:' + admin.username, admin.id, res + '.create', res, r.lastInsertRowid, b, ctx.ip);
    return { id: Number(r.lastInsertRowid), ok: true };
  });
  route('PATCH', `/api/admin/${res}/:id`, (ctx) => {
    const admin = requireModule(ctx, spec.module);
    const b = ctx.body || {};
    const sets = [];
    const args = [];
    for (const c of spec.cols) if (b[c] !== undefined) { sets.push(`${c} = ?`); args.push(coerce(b[c])); }
    if (!sets.length) throw err(400, 'No fields provided');
    const id = U.str(ctx.params.id, 60);
    const col = spec.key || 'id';
    D.run(`UPDATE ${spec.table} SET ${sets.join(', ')} WHERE ${col} = ?`, ...args, id);
    D.audit('admin:' + admin.username, admin.id, res + '.update', res, id, b, ctx.ip);
    return { ok: true };
  });
  route('DELETE', `/api/admin/${res}/:id`, (ctx) => {
    const admin = requireModule(ctx, spec.module);
    const id = U.str(ctx.params.id, 60);
    const col = spec.key || 'id';
    D.run(`DELETE FROM ${spec.table} WHERE ${col} = ?`, id);
    D.audit('admin:' + admin.username, admin.id, res + '.delete', res, id, {}, ctx.ip);
    return { ok: true };
  });
}

/* orders status + reports/tickets actions */
route('POST', '/api/admin/orders/:id/status', (ctx) => {
  const admin = requireModule(ctx, 'orders');
  const st = ['placed', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled'].includes((ctx.body || {}).status) ? ctx.body.status : null;
  if (!st) throw err(400, 'Invalid status');
  const o = D.get('SELECT * FROM orders WHERE id = ?', U.int(ctx.params.id));
  if (!o) throw err(404, 'Order not found');
  D.run('UPDATE orders SET status = ?, updated_at = ? WHERE id = ?', st, U.nowISO(), o.id);
  D.audit('admin:' + admin.username, admin.id, 'order.status', 'order', o.id, { status: st }, ctx.ip);
  D.notify(o.user_id, 'Order update', `Order #${o.id} is now ${st}.`, 'shop', '/#/orders');
  return { ok: true };
});

route('POST', '/api/admin/reports/:id/resolve', (ctx) => {
  const admin = requireModule(ctx, 'reports');
  const r = D.get('SELECT * FROM reports WHERE id = ?', U.int(ctx.params.id));
  if (!r) throw err(404, 'Report not found');
  D.run("UPDATE reports SET status = ?, note = ?, reviewed_by = ?, reviewed_at = ? WHERE id = ?", (ctx.body || {}).status === 'dismissed' ? 'dismissed' : 'resolved', U.str((ctx.body || {}).note, 300), admin.username, U.nowISO(), r.id);
  D.audit('admin:' + admin.username, admin.id, 'report.resolve', 'report', r.id, {}, ctx.ip);
  return { ok: true };
});

route('POST', '/api/admin/tickets/:id/reply', (ctx) => {
  const admin = requireModule(ctx, 'tickets');
  const t = D.get('SELECT * FROM support_tickets WHERE id = ?', U.int(ctx.params.id));
  if (!t) throw err(404, 'Ticket not found');
  const reply = U.str((ctx.body || {}).reply, 2000);
  if (!reply) throw err(400, 'Reply is required');
  D.run("UPDATE support_tickets SET reply = ?, status = 'answered', updated_at = ? WHERE id = ?", reply, U.nowISO(), t.id);
  D.audit('admin:' + admin.username, admin.id, 'ticket.reply', 'ticket', t.id, {}, ctx.ip);
  D.notify(t.user_id, 'Support replied', reply.slice(0, 120), 'support', '/#/support');
  return { ok: true };
});

/* notifications broadcast */
route('POST', '/api/admin/notify', (ctx) => {
  const admin = requireModule(ctx, 'notifications');
  const b = ctx.body || {};
  const title = U.str(b.title, 120);
  const body = U.str(b.body, 500);
  if (!title) throw err(400, 'Title is required');
  const gender = ['male', 'female'].includes(b.gender) ? b.gender : null;
  const users = gender ? D.all('SELECT id FROM users WHERE gender = ? AND is_banned = 0', gender) : D.all('SELECT id FROM users WHERE is_banned = 0');
  D.tx(() => { for (const u of users) D.notify(u.id, title, body, 'system', U.str(b.link, 200)); });
  D.audit('admin:' + admin.username, admin.id, 'notify.broadcast', 'users', users.length, { title, gender }, ctx.ip);
  return { ok: true, sent: users.length };
});

/* ============================== roles & admins ============================== */
route('POST', '/api/admin/roles', (ctx) => {
  const admin = requireModule(ctx, 'roles');
  const b = ctx.body || {};
  const name = U.str(b.name, 40).toLowerCase().replace(/[^a-z0-9_]/g, '');
  if (!name) throw err(400, 'Role name is required');
  const modules = Array.isArray(b.modules) ? b.modules.map((m) => U.str(m, 40)) : ['dashboard'];
  D.run('INSERT INTO roles(name,label,modules) VALUES (?,?,?) ON CONFLICT(name) DO UPDATE SET label=excluded.label, modules=excluded.modules', name, U.str(b.label, 60) || name, JSON.stringify(modules));
  D.audit('admin:' + admin.username, admin.id, 'role.upsert', 'role', name, { modules }, ctx.ip);
  return { ok: true };
});

route('POST', '/api/admin/admins', (ctx) => {
  const admin = requireModule(ctx, 'roles');
  const b = ctx.body || {};
  const username = U.str(b.username, 60);
  const password = String(b.password || '');
  const role = U.str(b.role, 40) || 'super_admin';
  if (username.length < 4) throw err(400, 'Username must be at least 4 characters');
  if (password.length < 8) throw err(400, 'Admin password must be at least 8 characters');
  if (D.get('SELECT id FROM admins WHERE username = ?', username)) throw err(409, 'Username already exists');
  const r = D.run('INSERT INTO admins(username,password_hash,role,must_change_password,is_active,created_at) VALUES (?,?,?,1,1,?)', username, U.hashPassword(password), role, U.nowISO());
  D.audit('admin:' + admin.username, admin.id, 'admin.create', 'admin', r.lastInsertRowid, { username, role }, ctx.ip);
  return { ok: true, id: Number(r.lastInsertRowid) };
});

route('PATCH', '/api/admin/admins/:id', (ctx) => {
  const admin = requireModule(ctx, 'roles');
  const target = D.get('SELECT * FROM admins WHERE id = ?', U.int(ctx.params.id));
  if (!target) throw err(404, 'Admin not found');
  const b = ctx.body || {};
  if (U.bool(b.is_active) === false && target.id === admin.id) throw err(400, 'You cannot deactivate yourself');
  if (b.is_active !== undefined) D.run('UPDATE admins SET is_active = ? WHERE id = ?', U.bool(b.is_active) ? 1 : 0, target.id);
  if (b.role !== undefined) D.run('UPDATE admins SET role = ? WHERE id = ?', U.str(b.role, 40) || target.role, target.id);
  if (b.new_password) {
    if (String(b.new_password).length < 8) throw err(400, 'Password must be at least 8 characters');
    D.run('UPDATE admins SET password_hash = ?, must_change_password = 1 WHERE id = ?', U.hashPassword(String(b.new_password)), target.id);
  }
  D.audit('admin:' + admin.username, admin.id, 'admin.update', 'admin', target.id, { ...b, new_password: b.new_password ? '***' : undefined }, ctx.ip);
  return { ok: true };
});

/* ============================== settings ============================== */
const EDITABLE_PREFIXES = ['feature_', 'perm_', 'theme_', 'app_', 'install_', 'welcome_', 'referral_', 'call_', 'min_', 'coin_', 'usd_', 'call_'];
const EDITABLE_EXACT = ['logo_url', 'login_logo_url', 'signup_logo_url', 'home_logo_url', 'favicon_url', 'tagline', 'footer_text', 'terms_html', 'privacy_html', 'default_language', 'default_country', 'default_currency', 'creator_commission_pct', 'video_view_earn_cents', 'gift_convert_min_coins', 'withdraw_fee_pct', 'min_withdraw_cents', 'install_bonus_coins', 'install_popup_title', 'install_popup_text', 'android_package_id', 'maintenance_mode', 'real_money_games', 'boost_cost_coins', 'boost_hours', 'app_name', 'app_full_name', 'support_email', 'support_phone'];
const PROTECTED = ['usd_bdt_rate', 'coin_usd_rate']; // sensitive only to super admin

route('GET', '/api/admin/settings', (ctx) => {
  requireModule(ctx, 'settings');
  return { settings: D.settings(), defaults: D.DEFAULT_SETTINGS };
});

route('POST', '/api/admin/settings', (ctx) => {
  const admin = requireModule(ctx, 'settings');
  const b = ctx.body || {};
  const isSuper = C.adminModules(admin).includes('*');
  const changed = [];
  for (const [k, v] of Object.entries(b)) {
    const key = U.str(k, 60);
    if (!/^[a-z0-9_]+$/.test(key)) continue;
    if (!(EDITABLE_EXACT.includes(key) || EDITABLE_PREFIXES.some((p) => key.startsWith(p)) || (isSuper && PROTECTED.includes(key)))) continue;
    D.setSetting(key, typeof v === 'boolean' ? (v ? '1' : '0') : U.str(v, 20000));
    changed.push(key);
  }
  if (!changed.length) throw err(400, 'No editable settings provided');
  D.audit('admin:' + admin.username, admin.id, 'settings.update', 'settings', '', { keys: changed }, ctx.ip);
  return { ok: true, changed, settings: D.settings() };
});

/* ============================== API configuration status ============================== */
route('GET', '/api/admin/api-status', (ctx) => {
  requireModule(ctx, 'api');
  const has = (k) => !!(process.env[k] && String(process.env[k]).trim());
  return {
    items: [
      { key: 'PAYMENT_GATEWAY_KEY', label: 'Payment gateway (bKash/Nagad/aggregator)', configured: has('PAYMENT_GATEWAY_KEY') },
      { key: 'PAYPAL_CLIENT_ID', label: 'PayPal client id', configured: has('PAYPAL_CLIENT_ID') },
      { key: 'PAYPAL_CLIENT_SECRET', label: 'PayPal client secret', configured: has('PAYPAL_CLIENT_SECRET') },
      { key: 'SMS_PROVIDER_KEY', label: 'SMS / OTP provider', configured: has('SMS_PROVIDER_KEY') },
      { key: 'SKP_ADMIN_USERNAME', label: 'Admin bootstrap username', configured: has('SKP_ADMIN_USERNAME') },
      { key: 'SKP_ADMIN_PASSWORD', label: 'Admin bootstrap password', configured: has('SKP_ADMIN_PASSWORD') },
    ],
    mode: {
      deposits: 'Manual (transaction ID + slip) with admin approval — live gateways activate when keys are configured',
      otp: 'Disabled — email/phone verification is not sent until an SMS provider key is configured',
      calling: 'WebRTC signalling with server-side per-second coin billing',
    },
  };
});

/* ============================== backup ============================== */
route('GET', '/api/admin/backup', (ctx) => {
  const admin = requireModule(ctx, 'backup');
  const tables = ['users', 'posts', 'messages', 'conversations', 'transactions', 'deposits', 'withdrawals', 'gifts', 'products', 'orders', 'order_items', 'settings', 'premium_plans', 'currencies', 'gift_catalog', 'audit_logs', 'banners', 'ads', 'campaigns'];
  const dump = { generated_at: U.nowISO(), tables: {} };
  for (const t of tables) {
    let rows = D.all(`SELECT * FROM ${t} LIMIT 5000`);
    if (t === 'users') rows = rows.map(({ password_hash, ...r }) => r);
    dump.tables[t] = rows;
  }
  D.audit('admin:' + admin.username, admin.id, 'backup.export', 'system', '', {}, ctx.ip);
  return dump;
});

route('POST', '/api/admin/backup', (ctx) => {
  const admin = requireModule(ctx, 'backup');
  const b = ctx.body || {};
  if (b.action === 'restore') {
    const dump = b.dump;
    if (!dump || typeof dump !== 'object' || !dump.tables) throw err(400, 'Invalid backup file');
    const allowed = ['settings', 'premium_plans', 'currencies', 'gift_catalog', 'banners', 'products'];
    let restored = 0;
    D.tx(() => {
      for (const t of allowed) {
        const rows = dump.tables[t];
        if (!Array.isArray(rows) || !rows.length) continue;
        for (const row of rows) {
          const cols = Object.keys(row);
          D.run(`INSERT OR REPLACE INTO ${t}(${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`, ...cols.map((c) => row[c]));
          restored += 1;
        }
      }
    });
    D.invalidateSettings();
    D.audit('admin:' + admin.username, admin.id, 'backup.restore', 'system', '', { restored }, ctx.ip);
    return { ok: true, restored, note: 'Settings, plans, currencies, gifts, banners and products restored. User tables stay untouched for safety.' };
  }
  throw err(400, 'Unsupported backup action');
});
