'use strict';
const fs = require('node:fs');
const path = require('node:path');
const D = require('./db');
const U = require('./util');
const C = require('./core');
const { err, route, requireUser, requireFemale } = C;

/* ============================== config ============================== */
route('GET', '/api/config', (ctx) => {
  const s = D.settings();
  const banners = D.all('SELECT * FROM banners WHERE is_active = 1 ORDER BY sort ASC, id DESC').filter((b) => activeWindow(b));
  return {
    app: {
      name: s.app_name, full_name: s.app_full_name, tagline: s.tagline,
      logo_url: s.logo_url, login_logo_url: s.login_logo_url, signup_logo_url: s.signup_logo_url,
      home_logo_url: s.home_logo_url, favicon_url: s.favicon_url,
      theme_primary: s.theme_primary, theme_secondary: s.theme_secondary, theme_accent: s.theme_accent, theme_bg: s.theme_bg,
      default_language: s.default_language, default_country: s.default_country, default_currency: s.default_currency,
      footer_text: s.footer_text, terms_html: s.terms_html, privacy_html: s.privacy_html,
      install_popup_title: s.install_popup_title, install_popup_text: s.install_popup_text,
    },
    features: {
      shopping: C.flag('feature_shopping'), gaming: C.flag('feature_gaming'), live: C.flag('feature_live'),
      reels: C.flag('feature_reels'), calls: C.flag('feature_calls'), premium: C.flag('feature_premium'),
      chat: C.flag('feature_chat'), real_money_games: C.flag('real_money_games'),
      install_bonus: C.flag('install_bonus_enabled'), maintenance: C.flag('maintenance_mode'),
    },
    boost_packages: [1, 2, 3].map((i) => ({ package: i, coins: C.numSetting(`boost_pkg${i}_coins`, 100), hours: C.numSetting(`boost_pkg${i}_hours`, 24) })),
    rates: {
      coin_usd: C.coinUsd(), usd_bdt: C.usdBdt(),
      coins_per_usd: Math.round(1 / C.coinUsd()),
      coin_bdt: +(C.coinUsd() * C.usdBdt()).toFixed(4),
      audio_coins_per_sec: C.numSetting('call_audio_coins_per_sec', 10),
      video_coins_per_sec: C.numSetting('call_video_coins_per_sec', 25),
      min_call_balance: C.numSetting('min_call_balance_coins', 50),
      min_withdraw_cents: C.numSetting('min_withdraw_cents', 500),
      withdraw_fee_pct: C.numSetting('withdraw_fee_pct', 2),
      commission_pct: C.numSetting('creator_commission_pct', 30),
      install_bonus_coins: C.numSetting('install_bonus_coins', 0),
    },
    banners,
    gifts: D.all('SELECT * FROM gift_catalog WHERE is_active = 1 ORDER BY coins ASC'),
    premium: D.all('SELECT * FROM premium_plans WHERE is_active = 1 ORDER BY sort ASC'),
    currencies: D.all('SELECT * FROM currencies WHERE is_active = 1'),
    categories: ['women_fashion', 'kids_fashion', 'electronics', 'home_kitchen', 'beauty_care', 'more'],
    packages: coinPackages(),
  };
});

function activeWindow(row) {
  const now = U.nowISO();
  if (row.starts_at && row.starts_at > now) return false;
  if (row.ends_at && row.ends_at < now) return false;
  return true;
}
function coinPackages() {
  const coinBdt = +(C.coinUsd() * C.usdBdt()).toFixed(4) || 0.12;
  return [100, 250, 500, 1000, 5000].map((coins) => ({ coins, bdt: Math.round(coins * coinBdt) }));
}

/* ============================== auth ============================== */
route('POST', '/api/auth/signup', (ctx) => {
  C.limit(ctx, 'signup', 12, 3600e3);
  const b = ctx.body || {};
  const name = U.str(b.name, 80);
  const email = U.str(b.email, 120).toLowerCase();
  const phone = U.str(b.phone, 20);
  const password = String(b.password || '');
  const gender = b.gender === 'female' ? 'female' : b.gender === 'male' ? 'male' : '';
  if (name.length < 2) throw err(400, 'Please enter your full name');
  if (!email && !phone) throw err(400, 'Email or phone is required');
  if (email && !U.emailOk(email)) throw err(400, 'Please enter a valid email');
  if (phone && !U.phoneOk(phone)) throw err(400, 'Please enter a valid phone number');
  if (!U.passwordOk(password)) throw err(400, 'Password must be at least 6 characters');
  if (b.confirm && String(b.confirm) !== password) throw err(400, 'Passwords do not match');
  if (!gender) throw err(400, 'Please select Male or Female');
  if (!U.bool(b.terms)) throw err(400, 'You must accept Terms and Privacy Policy');
  if (email && D.get('SELECT id FROM users WHERE email = ?', email)) throw err(409, 'Email already registered');
  if (phone && D.get('SELECT id FROM users WHERE phone = ?', phone)) throw err(409, 'Phone already registered');

  const s = D.settings();
  const now = U.nowISO();
  const welcome = C.numSetting('welcome_bonus_coins', 0);
  const result = D.tx(() => {
    const referCode = U.rid(4).toUpperCase();
    const r = D.run(`INSERT INTO users(name,email,phone,password_hash,gender,coins,refer_code,created_at,last_seen,online)
      VALUES (?,?,?,?,?,?,?,?,?,1)`, name, email || null, phone || null, U.hashPassword(password), gender, welcome, referCode, now, now);
    const userId = Number(r.lastInsertRowid);

    // referral handling
    const code = U.str(b.refer_code, 20).toUpperCase();
    if (code) {
      const ref = D.get('SELECT id FROM users WHERE refer_code = ?', code);
      if (ref && ref.id !== userId) {
        const reward = C.numSetting('referral_reward_coins', 0);
        const joinBonus = C.numSetting('referral_join_coins', 0);
        D.run('INSERT INTO referrals(referrer_id,referee_id,reward_coins,bonus_coins,created_at) VALUES (?,?,?,?,?)', ref.id, userId, reward, joinBonus, now);
        D.run('UPDATE users SET referred_by = ? WHERE id = ?', ref.id, userId);
        if (reward > 0) D.moveCoins(ref.id, reward, 'referral', 'ref:' + userId, { referee: userId });
        if (joinBonus > 0) D.moveCoins(userId, joinBonus, 'referral_join', 'ref:' + ref.id, { referrer: ref.id });
        D.notify(ref.id, 'New referral joined', `${name} joined SKP with your referral code.`, 'referral', '/#/referral');
      }
    }
    if (welcome > 0) {
      D.addTransaction(userId, 'welcome_bonus', 'coins', welcome, 'welcome', {}, welcome);
      D.notify(userId, 'Welcome to SKP', `You received ${welcome} bonus coins.`, 'bonus', '/#/wallet');
    }
    return userId;
  });
  const user = D.get('SELECT * FROM users WHERE id = ?', result);
  C.createSession(ctx.res, user.id, 'user', ctx.ip, ctx.req.headers['user-agent'], ctx.secure);
  D.audit('user', user.id, 'signup', 'user', user.id, { gender }, ctx.ip);
  return { user: C.selfUser(user) };
});

route('POST', '/api/auth/login', (ctx) => {
  C.limit(ctx, 'login', 15, 600e3);
  const b = ctx.body || {};
  const ident = U.str(b.identifier || b.email || b.phone, 120).toLowerCase();
  const password = String(b.password || '');
  if (!ident || !password) throw err(400, 'Enter your email/phone and password');
  const user = D.get('SELECT * FROM users WHERE lower(email) = ? OR phone = ?', ident, ident);
  if (!user || !U.verifyPassword(password, user.password_hash)) throw err(401, 'Wrong email/phone or password');
  if (user.is_banned) throw err(403, 'Your account has been suspended. Contact support.');
  C.createSession(ctx.res, user.id, 'user', ctx.ip, ctx.req.headers['user-agent'], ctx.secure);
  D.run('UPDATE users SET online = 1, last_seen = ? WHERE id = ?', U.nowISO(), user.id);
  return { user: C.selfUser(user) };
});

route('POST', '/api/auth/logout', (ctx) => {
  const token = (ctx.cookies || {})[C.USER_SESSION];
  if (token) D.run('DELETE FROM sessions WHERE token_hash = ?', U.sha256(token));
  if (ctx.user) D.run('UPDATE users SET online = 0 WHERE id = ?', ctx.user.id);
  C.addCookie(ctx.res, C.makeCookie(C.USER_SESSION, '', 0, ctx.secure));
  return { ok: true };
});

route('GET', '/api/auth/me', (ctx) => ({ user: ctx.user ? C.selfUser(ctx.user) : null, admin: ctx.admin ? { id: ctx.admin.id, username: ctx.admin.username, role: ctx.admin.role, must_change_password: !!ctx.admin.must_change_password } : null }));

route('POST', '/api/auth/forgot', (ctx) => {
  C.limit(ctx, 'forgot', 6, 600e3);
  const ident = U.str((ctx.body || {}).identifier, 120).toLowerCase();
  const user = D.get('SELECT * FROM users WHERE lower(email) = ? OR phone = ?', ident, ident);
  if (user) {
    const token = U.newToken();
    D.run('INSERT INTO password_resets(token_hash,user_id,created_at,expires_at,used) VALUES (?,?,?,?,0)',
      U.sha256(token), user.id, U.nowISO(), new Date(Date.now() + 3600e3).toISOString());
    D.audit('user', user.id, 'password_reset_requested', 'user', user.id, {}, ctx.ip);
  }
  return { ok: true, message: 'If the account exists, a reset request was opened. Support can hand you a one-time reset link.' };
});

route('POST', '/api/auth/reset', (ctx) => {
  C.limit(ctx, 'reset', 8, 600e3);
  const b = ctx.body || {};
  const token = U.str(b.token, 128);
  const password = String(b.password || '');
  if (!U.passwordOk(password)) throw err(400, 'Password must be at least 6 characters');
  const row = D.get('SELECT * FROM password_resets WHERE token_hash = ? AND used = 0 AND expires_at > ?', U.sha256(token), U.nowISO());
  if (!row) throw err(400, 'Reset link is invalid or expired');
  D.run('UPDATE users SET password_hash = ? WHERE id = ?', U.hashPassword(password), row.user_id);
  D.run('UPDATE password_resets SET used = 1 WHERE token_hash = ?', row.token_hash);
  D.run('DELETE FROM sessions WHERE user_id = ?', row.user_id);
  return { ok: true };
});

/* ============================== profile ============================== */
route('PATCH', '/api/me', (ctx) => {
  const u = requireUser(ctx);
  const b = ctx.body || {};
  const fields = { name: 80, bio: 300, location: 80, education: 100, qualification: 100, occupation: 80 };
  const sets = []; const args = [];
  for (const [k, max] of Object.entries(fields)) {
    if (b[k] !== undefined) { sets.push(`${k} = ?`); args.push(U.str(b[k], max)); }
  }
  if (!sets.length) throw err(400, 'Nothing to update');
  D.run(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, ...args, u.id);
  return { user: C.selfUser(D.get('SELECT * FROM users WHERE id = ?', u.id)) };
});

route('POST', '/api/me/avatar', (ctx) => {
  const u = requireUser(ctx);
  const url = U.str((ctx.body || {}).url, 300);
  if (!url) throw err(400, 'Image URL required');
  D.run('UPDATE users SET avatar_url = ? WHERE id = ?', url, u.id);
  return { user: C.selfUser(D.get('SELECT * FROM users WHERE id = ?', u.id)) };
});

route('POST', '/api/me/cover', (ctx) => {
  const u = requireFemale(ctx);
  const url = U.str((ctx.body || {}).url, 300);
  if (!url) throw err(400, 'Image URL required');
  D.run('UPDATE users SET cover_url = ? WHERE id = ?', url, u.id);
  return { user: C.selfUser(D.get('SELECT * FROM users WHERE id = ?', u.id)) };
});

/* ============================== feed / posts ============================== */
route('GET', '/api/feed', (ctx) => {
  const viewer = ctx.user;
  const kind = ctx.query.kind === 'reels' ? 'reels' : 'home';
  const filter = ctx.query.filter || 'for_you';
  const limit = Math.min(U.int(ctx.query.limit, 20), 50);
  const offset = Math.max(U.int(ctx.query.offset, 0), 0);
  if (kind === 'reels' && !C.flag('feature_reels')) throw err(403, 'Reels are currently disabled');

  const now = U.nowISO();
  let rows;
  let sql = `SELECT p.* FROM posts p JOIN users u ON u.id = p.user_id
             WHERE p.status = 'published' AND u.is_banned = 0 AND `
    + (kind === 'reels' ? "p.type = 'reel'" : "p.type IN ('text','photo','video','post')");
  const args = [];
  if (ctx.query.type) { sql += ' AND p.type = ?'; args.push(U.str(ctx.query.type, 10)); }
  if (ctx.query.following === '1' || filter === 'following') {
    if (!viewer) throw err(401, 'Login required');
    sql += ' AND p.user_id IN (SELECT following_id FROM follows WHERE follower_id = ?)';
    args.push(viewer.id);
  }
  if (kind === 'reels') {
    // reels come from creators (female) only
    sql += " AND u.gender = 'female'";
    if (filter === 'trending') sql += ' ORDER BY p.likes_count * 3 + p.views_count DESC, p.created_at DESC';
    else if (filter === 'popular') sql += ' ORDER BY p.views_count DESC, p.created_at DESC';
    else sql += ' ORDER BY p.created_at DESC, p.likes_count DESC';
  } else {
    sql += " AND (u.gender = 'female')";
    if (viewer && viewer.gender === 'female') sql += " AND (p.audience != 'private' OR p.user_id = ?)";
    else if (viewer) sql += " AND p.audience != 'private'";
    else sql += " AND p.audience = 'public'";
    if (kind !== 'home') args.push(viewer ? viewer.id : 0);
    // boosted posts first (active boost), then newest
    sql += ' ORDER BY (SELECT COUNT(*) FROM boosts b WHERE b.post_id = p.id AND b.is_active = 1 AND b.ends_at > ?) DESC, p.created_at DESC';
    args.push(now);
  }
  sql += ' LIMIT ? OFFSET ?';
  args.push(limit, offset);
  rows = D.all(sql, ...args);

  // injected sponsored content (admin controlled, respects target gender + budget)
  let ads = [];
  if (kind === 'home') {
    const gender = viewer ? viewer.gender : 'male';
    ads = D.all(`SELECT * FROM ads WHERE is_active = 1 AND placement = 'feed' AND (target_gender = 'all' OR target_gender = ?)
                 AND (budget_coins = 0 OR spent_coins < budget_coins) ORDER BY id DESC LIMIT 3`, gender)
      .filter((a) => activeWindow(a));
    ads.forEach((a) => D.run('UPDATE ads SET impressions = impressions + 1 WHERE id = ?', a.id));
  }
  return { items: rows.map((p) => C.postOut(p, viewer)), ads: ads.map(publicAd), has_more: rows.length === limit };
});

function publicAd(a) {
  return { id: a.id, title: a.title, body: a.body, advertiser: a.advertiser, image_url: a.image_url, link: a.link, placement: a.placement };
}

route('POST', '/api/posts', (ctx) => {
  const u = requireFemale(ctx);
  const b = ctx.body || {};
  const type = ['text', 'photo', 'video', 'reel'].includes(b.type) ? b.type : 'text';
  const body = U.str(b.body, 5000);
  const media = Array.isArray(b.media) ? b.media.filter((m) => typeof m === 'string' && (m.startsWith('/media/') || m.startsWith('https://'))).slice(0, 10) : [];
  if (type === 'text' && !body) throw err(400, 'Write something to post');
  if ((type === 'photo' || type === 'video' || type === 'reel') && !media.length) throw err(400, `Please add at least one ${type === 'photo' ? 'photo' : 'video'}`);
  if (type === 'reel' && !C.flag('feature_reels')) throw err(403, 'Reels are currently disabled');
  const feeling = U.str(b.feeling, 40);
  const location_tag = U.str(b.location_tag, 120);
  const tagged = U.str(b.tagged, 300);
  C.contentGuard(u, [body, feeling, location_tag, tagged], ctx.ip);
  const hashtags = [...new Set((body.match(/#[\p{L}\p{N}_]+/gu) || []).map((h) => h.toLowerCase()))].join(' ') || U.str(b.hashtags, 200);
  const audience = ['public', 'followers', 'private'].includes(b.audience) ? b.audience : 'public';
  const now = U.nowISO();
  const r = D.run(`INSERT INTO posts(user_id,type,body,media,hashtags,audience,feeling,location_tag,tagged,status,created_at)
    VALUES (?,?,?,?,?,?,?,?,?,'published',?)`, u.id, type, body, JSON.stringify(media), hashtags, audience, feeling, location_tag, tagged, now);
  const post = D.get('SELECT * FROM posts WHERE id = ?', Number(r.lastInsertRowid));
  return { post: C.postOut(post, u) };
});

route('PATCH', '/api/posts/:id', (ctx) => {
  const u = requireUser(ctx);
  const post = D.get('SELECT * FROM posts WHERE id = ?', Number(ctx.params.id));
  if (!post) throw err(404, 'Post not found');
  if (post.user_id !== u.id) throw err(403, 'You can only edit your own post');
  const body = U.str((ctx.body || {}).body, 5000);
  C.contentGuard(u, [body], ctx.ip);
  D.run('UPDATE posts SET body = ?, updated_at = ? WHERE id = ?', body, U.nowISO(), post.id);
  return { post: C.postOut(D.get('SELECT * FROM posts WHERE id = ?', post.id), u) };
});

route('DELETE', '/api/posts/:id', (ctx) => {
  const u = requireUser(ctx);
  const post = D.get('SELECT * FROM posts WHERE id = ?', Number(ctx.params.id));
  if (!post) throw err(404, 'Post not found');
  if (post.user_id !== u.id && u.role !== 'admin') throw err(403, 'Not your post');
  D.run('DELETE FROM posts WHERE id = ?', post.id);
  D.run('DELETE FROM likes WHERE post_id = ?', post.id);
  D.run('DELETE FROM comments WHERE post_id = ?', post.id);
  return { ok: true };
});

const REACTION_ICONS = { like: '❤️', love: '😍', haha: '😂', wow: '😮', sad: '😢', angry: '😡' };

route('POST', '/api/posts/:id/like', (ctx) => {
  const u = requireUser(ctx);
  const post = D.get('SELECT * FROM posts WHERE id = ?', Number(ctx.params.id));
  if (!post || post.status !== 'published') throw err(404, 'Post not found');
  const wanted = String((ctx.body || {}).reaction || 'like').toLowerCase();
  const reaction = REACTION_ICONS[wanted] ? wanted : 'like';
  const existing = D.get('SELECT reaction FROM likes WHERE post_id = ? AND user_id = ?', post.id, u.id);
  let liked = true;
  let charged = 0;
  if (existing) {
    if ((existing.reaction || 'like') === reaction) {
      liked = false;
      D.tx(() => {
        D.run('DELETE FROM likes WHERE post_id = ? AND user_id = ?', post.id, u.id);
        D.run('UPDATE posts SET likes_count = MAX(likes_count - 1, 0) WHERE id = ?', post.id);
      });
    } else {
      D.run('UPDATE likes SET reaction = ? WHERE post_id = ? AND user_id = ?', reaction, post.id, u.id);
    }
  } else {
    const cost = Math.max(0, C.numSetting('reaction_coin_cost', 1));
    const charge = u.gender === 'male' && post.user_id !== u.id && C.flag('reaction_coin_deduction') && cost > 0;
    if (charge && u.coins < cost) throw err(400, 'Not enough coins');
    D.tx(() => {
      D.run('INSERT INTO likes(post_id,user_id,reaction,created_at) VALUES (?,?,?,?)', post.id, u.id, reaction, U.nowISO());
      D.run('UPDATE posts SET likes_count = likes_count + 1 WHERE id = ?', post.id);
      if (charge) {
        D.moveCoins(u.id, -cost, 'reaction', 'post:' + post.id, { reaction, author: post.user_id });
        charged = cost;
        const pct = C.numSetting('reaction_creator_pct', 60);
        D.creditEarningsMicros(post.user_id, Math.round(cost * C.coinUsd() * 1e5 * pct / 100), 'reaction_earning', 'post:' + post.id, { reaction, from_id: u.id });
      }
      if (post.user_id !== u.id) D.notify(post.user_id, `${REACTION_ICONS[reaction]} New reaction`, `${u.name} reacted ${REACTION_ICONS[reaction]} on your post.`, 'reaction', `/#/p/${post.id}`);
    });
  }
  const p = D.get('SELECT likes_count FROM posts WHERE id = ?', post.id);
  return { liked, reaction: liked ? reaction : null, likes: p.likes_count, charged };
});

/* ---- comments (male comment coin deduction configurable by admin) ---- */
route('GET', '/api/posts/:id/comments', (ctx) => {
  const post = D.get('SELECT id FROM posts WHERE id = ?', Number(ctx.params.id));
  if (!post) throw err(404, 'Post not found');
  const rows = D.all('SELECT c.*, u.name AS author_name, u.avatar_url AS author_avatar FROM comments c JOIN users u ON u.id = c.user_id WHERE c.post_id = ? ORDER BY c.id DESC LIMIT 100', post.id);
  return { items: rows.map((c) => ({ id: c.id, post_id: c.post_id, user_id: c.user_id, body: c.body, created_at: c.created_at, author: { id: c.user_id, name: c.author_name, avatar_url: c.author_avatar } })) };
});

route('POST', '/api/posts/:id/comments', (ctx) => {
  const u = requireUser(ctx);
  const post = D.get('SELECT * FROM posts WHERE id = ?', Number(ctx.params.id));
  if (!post || post.status !== 'published') throw err(404, 'Post not found');
  const body = U.str((ctx.body || {}).body, 1000);
  if (!body.trim()) throw err(400, 'Write a comment');
  C.contentGuard(u, [body], ctx.ip);
  const cost = Math.max(0, C.numSetting('comment_coin_cost', 1));
  const charge = u.gender === 'male' && post.user_id !== u.id && C.flag('comment_coin_deduction') && cost > 0;
  if (charge && u.coins < cost) throw err(400, 'Not enough coins');
  let id = 0;
  D.tx(() => {
    const r = D.run('INSERT INTO comments(post_id,user_id,body,created_at) VALUES (?,?,?,?)', post.id, u.id, body, U.nowISO());
    id = Number(r.lastInsertRowid);
    if (charge) {
      D.moveCoins(u.id, -cost, 'comment', 'post:' + post.id, { author: post.user_id });
      const pct = C.numSetting('comment_creator_pct', 60);
      D.creditEarningsMicros(post.user_id, Math.round(cost * C.coinUsd() * 1e5 * pct / 100), 'comment_earning', 'post:' + post.id, { from_id: u.id });
    }
    if (post.user_id !== u.id) D.notify(post.user_id, '💬 New comment', `${u.name}: ${body.slice(0, 80)}`, 'comment', `/#/p/${post.id}`);
  });
  const cc = D.get('SELECT COUNT(*) AS n FROM comments WHERE post_id = ?', post.id);
  return { ok: true, id, comments_count: cc.n };
});

route('POST', '/api/posts/:id/view', (ctx) => {
  const u = requireUser(ctx);
  const post = D.get('SELECT * FROM posts WHERE id = ?', Number(ctx.params.id));
  if (!post) throw err(404, 'Post not found');
  const since = new Date(Date.now() - 6 * 3600e3).toISOString();
  const dup = D.get('SELECT 1 AS x FROM video_views WHERE post_id = ? AND viewer_id = ? AND created_at > ?', post.id, u.id, since);
  if (dup) return { counted: false, views: post.views_count };
  if (post.type !== 'reel' && post.type !== 'video') return { counted: false, views: post.views_count };
  const earn = Math.max(C.numSetting('video_view_earn_cents', 0), 0);
  D.tx(() => {
    D.run('UPDATE posts SET views_count = views_count + 1 WHERE id = ?', post.id);
    D.run('INSERT INTO video_views(post_id,viewer_id,earned_cents,created_at) VALUES (?,?,?,?)', post.id, u.id, earn, U.nowISO());
    if (earn > 0 && post.user_id !== u.id) D.moveEarnings(post.user_id, earn, 'video_view', 'post:' + post.id, { viewer: u.id });
  });
  return { counted: true, views: post.views_count + 1 };
});

route('POST', '/api/ads/:id/click', (ctx) => {
  const ad = D.get('SELECT * FROM ads WHERE id = ?', Number(ctx.params.id));
  if (!ad) throw err(404, 'Ad not found');
  D.run('UPDATE ads SET clicks = clicks + 1, spent_coins = spent_coins + 1 WHERE id = ?', ad.id);
  return { ok: true };
});

/* ============================== social graph / discovery ============================== */
route('POST', '/api/users/:id/follow', (ctx) => {
  const u = requireUser(ctx);
  const target = D.get('SELECT * FROM users WHERE id = ?', Number(ctx.params.id));
  if (!target) throw err(404, 'User not found');
  if (target.id === u.id) throw err(400, "You can't follow yourself");
  const existing = D.get('SELECT 1 AS x FROM follows WHERE follower_id = ? AND following_id = ?', u.id, target.id);
  if (existing) D.run('DELETE FROM follows WHERE follower_id = ? AND following_id = ?', u.id, target.id);
  else {
    D.run('INSERT INTO follows(follower_id,following_id,created_at) VALUES (?,?,?)', u.id, target.id, U.nowISO());
    if (target.gender === 'female') D.notify(target.id, 'New follower', `${u.name} started following you.`, 'follow', `/#/u/${u.id}`);
  }
  return {
    following: !existing,
    followers: D.get('SELECT COUNT(*) AS c FROM follows WHERE following_id = ?', target.id).c,
  };
});

route('GET', '/api/users/:id', (ctx) => {
  const target = D.get('SELECT * FROM users WHERE id = ?', Number(ctx.params.id));
  if (!target) throw err(404, 'User not found');
  const viewer = ctx.user;
  const posts = D.all("SELECT * FROM posts WHERE user_id = ? AND status = 'published' ORDER BY created_at DESC LIMIT 30", target.id);
  return {
    user: C.publicUser(target),
    is_following: viewer ? !!D.get('SELECT 1 AS x FROM follows WHERE follower_id = ? AND following_id = ?', viewer.id, target.id) : false,
    posts: posts.map((p) => C.postOut(p, viewer)),
    is_self: viewer ? viewer.id === target.id : false,
  };
});

route('GET', '/api/users', (ctx) => {
  const gender = ctx.query.gender === 'male' ? 'male' : 'female';
  const q = U.str(ctx.query.q, 60);
  const rows = q
    ? D.all('SELECT * FROM users WHERE is_banned = 0 AND gender = ? AND (name LIKE ? OR bio LIKE ?) ORDER BY coins DESC LIMIT 40', gender, `%${q}%`, `%${q}%`)
    : D.all("SELECT * FROM users WHERE is_banned = 0 AND gender = ? ORDER BY online DESC, (SELECT COUNT(*) FROM follows f WHERE f.following_id = users.id) DESC LIMIT 40", gender);
  return { users: rows.map(C.publicUser) };
});

route('GET', '/api/popular', (ctx) => {
  const rows = D.all(`SELECT u.*, (SELECT COUNT(*) FROM follows f WHERE f.following_id = u.id) AS fl
                      FROM users u WHERE u.gender = 'female' AND u.is_banned = 0
                      ORDER BY u.online DESC, fl DESC, u.level DESC LIMIT 15`);
  return { users: rows.map((u) => ({ ...C.publicUser(u), followers: u.fl })) };
});

route('GET', '/api/search', (ctx) => {
  const q = U.str(ctx.query.q, 60);
  if (!q) return { users: [], posts: [] };
  const like = `%${q}%`;
  const users = D.all("SELECT * FROM users WHERE is_banned = 0 AND gender = 'female' AND name LIKE ? ORDER BY level DESC LIMIT 20", like);
  const posts = D.all("SELECT * FROM posts WHERE status = 'published' AND (body LIKE ? OR hashtags LIKE ?) ORDER BY created_at DESC LIMIT 20", like, like);
  return { users: users.map(C.publicUser), posts: posts.map((p) => C.postOut(p, ctx.user)) };
});

/* ============================== notifications / support / reports ============================== */
route('GET', '/api/notifications', (ctx) => {
  const u = requireUser(ctx);
  const rows = D.all('SELECT * FROM notifications WHERE user_id = ? ORDER BY id DESC LIMIT 60', u.id);
  return { items: rows, unread: D.get('SELECT COUNT(*) AS c FROM notifications WHERE user_id = ? AND is_read = 0', u.id).c };
});
route('POST', '/api/notifications/read', (ctx) => {
  const u = requireUser(ctx);
  D.run('UPDATE notifications SET is_read = 1 WHERE user_id = ?', u.id);
  return { ok: true };
});

route('GET', '/api/support', (ctx) => {
  const u = requireUser(ctx);
  return { items: D.all('SELECT * FROM support_tickets WHERE user_id = ? ORDER BY id DESC', u.id) };
});
route('POST', '/api/support', (ctx) => {
  const u = requireUser(ctx);
  const b = ctx.body || {};
  const subject = U.str(b.subject, 120);
  const message = U.str(b.message, 2000);
  if (!subject || !message) throw err(400, 'Subject and message are required');
  D.run('INSERT INTO support_tickets(user_id,subject,message,created_at) VALUES (?,?,?,?)', u.id, subject, message, U.nowISO());
  return { ok: true };
});

route('POST', '/api/reports', (ctx) => {
  const u = requireUser(ctx);
  const b = ctx.body || {};
  const reason = U.str(b.reason, 300);
  if (!reason) throw err(400, 'Reason required');
  D.run('INSERT INTO reports(reporter_id,target_type,target_id,reason,created_at) VALUES (?,?,?,?,?)',
    u.id, U.str(b.target_type, 30) || 'post', U.int(b.target_id), reason, U.nowISO());
  return { ok: true };
});

/* ============================== PWA install ============================== */
route('POST', '/api/pwa/installed', (ctx) => {
  const u = requireUser(ctx);
  const standalone = U.bool((ctx.body || {}).standalone);
  const existing = D.get('SELECT * FROM installs WHERE user_id = ?', u.id);
  if (existing) return { ok: true, already: true, bonus_coins: existing.bonus_coins };
  const enabled = C.flag('install_bonus_enabled');
  const bonus = enabled && standalone ? Math.max(C.numSetting('install_bonus_coins', 0), 0) : 0;
  D.tx(() => {
    D.run('INSERT INTO installs(user_id,standalone,bonus_coins,created_at) VALUES (?,?,?,?)', u.id, standalone ? 1 : 0, bonus, U.nowISO());
    if (bonus > 0) {
      D.moveCoins(u.id, bonus, 'install_bonus', 'install', { standalone });
      D.notify(u.id, 'SKP installed 🎉', `${bonus} install bonus coins added to your balance.`, 'bonus', '/#/wallet');
    }
  });
  return { ok: true, bonus_coins: bonus };
});

/* ============================== uploads ============================== */
const UPLOAD_RULES = {
  image: { mime: ['image/jpeg', 'image/png', 'image/webp', 'image/gif'], max: 12 * 1024 * 1024 },
  video: { mime: ['video/mp4', 'video/webm', 'video/quicktime', 'video/3gpp'], max: 80 * 1024 * 1024 },
  doc: { mime: ['application/pdf', 'image/jpeg', 'image/png'], max: 12 * 1024 * 1024 },
};
route('POST', '/api/upload', (ctx) => {
  const u = requireUser(ctx);
  const kind = ctx.query.kind === 'video' ? 'video' : ctx.query.kind === 'doc' ? 'doc' : 'image';
  const rule = UPLOAD_RULES[kind];
  const mime = String(ctx.req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!rule.mime.includes(mime)) throw err(415, 'Unsupported file type: ' + mime);
  return new Promise((resolve, reject) => {
    const ext = mime === 'image/jpeg' ? 'jpg' : mime === 'video/quicktime' ? 'mov' : mime.split('/')[1].replace(/[^a-z0-9]/g, '');
    const name = `${U.rid(12)}.${ext}`;
    const dest = path.join(D.UPLOAD_DIR, name);
    const out = fs.createWriteStream(dest);
    let size = 0;
    let aborted = false;
    ctx.req.on('data', (chunk) => {
      size += chunk.length;
      if (size > rule.max) {
        aborted = true;
        out.destroy();
        fs.rm(dest, { force: true }, () => {});
        reject(err(413, 'File is too large'));
        ctx.req.destroy();
        return;
      }
      out.write(chunk);
    });
    ctx.req.on('aborted', () => { if (!aborted) reject(err(400, 'Upload aborted')); });
    ctx.req.on('error', () => { if (!aborted) reject(err(500, 'Upload failed')); });
    out.on('error', () => { if (!aborted) reject(err(500, 'Storage error')); });
    out.on('finish', () => {
      if (aborted) return;
      D.run('INSERT INTO media(user_id,kind,path,mime,size,created_at) VALUES (?,?,?,?,?,?)',
        u.id, kind, `/media/${name}`, mime, size, U.nowISO());
      resolve({ url: `/media/${name}`, kind, mime, size });
    });
    ctx.req.on('end', () => out.end());
  });
});
