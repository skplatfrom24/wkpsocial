'use strict';
const D = require('./db');
const U = require('./util');
const C = require('./core');
const { err, route, requireUser, requireFemale } = C;

/* ================================ CHAT ================================ */
function pair(a, b) { return a < b ? [a, b] : [b, a]; }
function findConv(a, b) { const [x, y] = pair(a, b); return D.get('SELECT * FROM conversations WHERE a_id = ? AND b_id = ?', x, y); }
function ensureConv(a, b, status) {
  let c = findConv(a, b);
  if (!c) {
    const [x, y] = pair(a, b);
    const r = D.run('INSERT INTO conversations(a_id,b_id,status,last_message_at,created_at) VALUES (?,?,?,?,?)', x, y, status || 'accepted', U.nowISO(), U.nowISO());
    c = D.get('SELECT * FROM conversations WHERE id = ?', Number(r.lastInsertRowid));
  }
  return c;
}
function convOut(c, me) {
  const other = D.get('SELECT * FROM users WHERE id = ?', c.a_id === me.id ? c.b_id : c.a_id);
  const last = D.get('SELECT * FROM messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) ORDER BY id DESC LIMIT 1', me.id, other.id, other.id, me.id);
  const unread = D.get('SELECT COUNT(*) AS n FROM messages WHERE to_id = ? AND from_id = ? AND is_read = 0', me.id, other.id).n;
  return {
    id: c.id, status: c.status, other: other ? C.publicUser(other) : null, last,
    unread, last_message_at: c.last_message_at || c.created_at, created_at: c.created_at,
  };
}

route('GET', '/api/chat/conversations', (ctx) => {
  const u = requireUser(ctx);
  const tab = ['all', 'unread', 'requests', 'online'].includes(ctx.query.tab) ? ctx.query.tab : 'all';
  const rows = D.all('SELECT * FROM conversations WHERE a_id = ? OR b_id = ? ORDER BY COALESCE(last_message_at, created_at) DESC LIMIT 200', u.id, u.id);
  let items = rows.map((c) => convOut(c, u)).filter((c) => c.other);
  if (tab === 'unread') items = items.filter((c) => c.unread > 0);
  else if (tab === 'requests') items = items.filter((c) => c.status === 'pending');
  else if (tab === 'online') items = items.filter((c) => c.other.online);
  else items = items.filter((c) => c.status !== 'pending');
  return { items, counts: { all: rows.length, requests: rows.filter((c) => c.status === 'pending').length } };
});

route('POST', '/api/chat/start', (ctx) => {
  const u = requireUser(ctx);
  const other = D.get('SELECT * FROM users WHERE id = ? AND is_banned = 0', U.int((ctx.body || {}).to_user_id));
  if (!other) throw err(404, 'User not found');
  if (other.id === u.id) throw err(400, 'You cannot message yourself');
  // If a male messages a female who is not followed yet, the request needs her approval.
  let status = 'accepted';
  if (u.gender === 'male' && other.gender === 'female') {
    const f = D.get('SELECT 1 AS x FROM follows WHERE follower_id = ? AND following_id = ?', u.id, other.id);
    const existing = findConv(u.id, other.id);
    status = f || (existing && existing.status === 'accepted') ? 'accepted' : 'pending';
  }
  const c = ensureConv(u.id, other.id, status);
  return { conversation: convOut(c, u) };
});

route('POST', '/api/chat/conversations/:id/accept', (ctx) => {
  const u = requireUser(ctx);
  const c = D.get('SELECT * FROM conversations WHERE id = ?', U.int(ctx.params.id));
  if (!c) throw err(404, 'Conversation not found');
  if (c.a_id !== u.id && c.b_id !== u.id) throw err(403, 'Not your conversation');
  D.run("UPDATE conversations SET status = 'accepted' WHERE id = ?", c.id);
  return { ok: true };
});

route('GET', '/api/chat/messages/:userId', (ctx) => {
  const u = requireUser(ctx);
  const other = D.get('SELECT * FROM users WHERE id = ?', U.int(ctx.params.userId));
  if (!other) throw err(404, 'User not found');
  const c = ensureConv(u.id, other.id, u.gender === 'male' && other.gender === 'female' ? 'pending' : 'accepted');
  D.run('UPDATE messages SET is_read = 1 WHERE to_id = ? AND from_id = ?', u.id, other.id);
  const items = D.all('SELECT * FROM messages WHERE (from_id = ? AND to_id = ?) OR (from_id = ? AND to_id = ?) ORDER BY id ASC LIMIT 300', u.id, other.id, other.id, u.id);
  return { conversation: convOut(c, u), items, other: C.publicUser(other) };
});

route('POST', '/api/chat/messages/:userId', (ctx) => {
  const u = requireUser(ctx);
  C.limit(ctx, 'chat-msg', 150, 60e3);
  const other = D.get('SELECT * FROM users WHERE id = ? AND is_banned = 0', U.int(ctx.params.userId));
  if (!other) throw err(404, 'User not found');
  if (other.id === u.id) throw err(400, 'You cannot message yourself');
  const b = ctx.body || {};
  const body = U.str(b.body, 2000);
  const attachment = U.str(b.attachment_url, 300);
  if (!body && !attachment) throw err(400, 'Message is empty');
  if (attachment && !attachment.startsWith('/media/') && !attachment.startsWith('https://')) throw err(400, 'Invalid attachment');
  if (U.containsContactInfo(body)) {
    throw err(400, 'Sharing phone numbers, emails, WhatsApp or outside links is not allowed on SKP.');
  }
  let c = findConv(u.id, other.id);
  if (!c) c = ensureConv(u.id, other.id, u.gender === 'male' && other.gender === 'female' ? 'pending' : 'accepted');
  if (c.status === 'pending' && c.b_id === u.id) {
    // the female receiver sent the first reply -> conversation accepted
    D.run("UPDATE conversations SET status = 'accepted' WHERE id = ?", c.id);
  }
  const r = D.run('INSERT INTO messages(from_id,to_id,body,attachment_url,kind,is_read,created_at) VALUES (?,?,?,?,?,0,?)',
    u.id, other.id, body, attachment, attachment ? 'image' : 'text', U.nowISO());
  D.run('UPDATE conversations SET last_message_at = ? WHERE id = ?', U.nowISO(), c.id);
  D.notify(other.id, `${u.name} sent you a message`, body.slice(0, 80) || '📎 Attachment', 'chat', `/#/chat/${u.id}`);
  return { id: Number(r.lastInsertRowid), ok: true };
});

/* ================================ SHOP ================================ */
const CATEGORIES = [
  { key: 'women_fashion', label: 'Women Fashion', emoji: '👗' },
  { key: 'kids_fashion', label: 'Kids Fashion', emoji: '🧸' },
  { key: 'electronics', label: 'Electronics', emoji: '📱' },
  { key: 'home', label: 'Home & Kitchen', emoji: '🏠' },
  { key: 'beauty', label: 'Beauty & Care', emoji: '💄' },
  { key: 'more', label: 'More', emoji: '✨' },
];

route('GET', '/api/shop/categories', () => ({ items: CATEGORIES }));

route('GET', '/api/shop/products', (ctx) => {
  const q = U.str(ctx.query.q, 80);
  const cat = U.str(ctx.query.category, 30);
  const sort = ctx.query.sort === 'price_asc' ? 'price_minor ASC' : ctx.query.sort === 'price_desc' ? 'price_minor DESC' : 'id DESC';
  const where = ['is_active = 1'];
  const args = [];
  if (q) { where.push('(title LIKE ? OR description LIKE ?)'); args.push('%' + q + '%', '%' + q + '%'); }
  if (cat && cat !== 'all') { where.push('category = ?'); args.push(cat); }
  const items = D.all(`SELECT * FROM products WHERE ${where.join(' AND ')} ORDER BY ${sort} LIMIT 100`, ...args);
  return { items, categories: CATEGORIES };
});

route('GET', '/api/shop/products/:id', (ctx) => {
  const p = D.get('SELECT * FROM products WHERE id = ? AND is_active = 1', U.int(ctx.params.id));
  if (!p) throw err(404, 'Product not found');
  return { product: p, related: D.all('SELECT * FROM products WHERE category = ? AND id != ? AND is_active = 1 LIMIT 6', p.category, p.id) };
});

function cartOut(userId) {
  const items = D.all('SELECT c.id AS cart_id, c.qty, p.* FROM cart_items c JOIN products p ON p.id = c.product_id WHERE c.user_id = ?', userId);
  const subtotal = items.reduce((a, i) => a + i.price_minor * i.qty, 0);
  return { items, subtotal_minor: subtotal, count: items.reduce((a, i) => a + i.qty, 0), currency: 'BDT' };
}
route('GET', '/api/shop/cart', (ctx) => {
  const u = requireFemale(ctx);
  return cartOut(u.id);
});
route('POST', '/api/shop/cart', (ctx) => {
  const u = requireFemale(ctx);
  const b = ctx.body || {};
  const p = D.get('SELECT * FROM products WHERE id = ? AND is_active = 1', U.int(b.product_id));
  if (!p) throw err(404, 'Product not found');
  const qty = Math.min(Math.max(U.int(b.qty, 1), 1), 20);
  if (p.stock < qty) throw err(400, 'Not enough stock');
  const ex = D.get('SELECT * FROM cart_items WHERE user_id = ? AND product_id = ?', u.id, p.id);
  if (ex) D.run('UPDATE cart_items SET qty = MIN(qty + ?, 20) WHERE id = ?', qty, ex.id);
  else D.run('INSERT INTO cart_items(user_id,product_id,qty,created_at) VALUES (?,?,?,?)', u.id, p.id, qty, U.nowISO());
  return cartOut(u.id);
});
route('PATCH', '/api/shop/cart/:id', (ctx) => {
  const u = requireFemale(ctx);
  const qty = U.int((ctx.body || {}).qty, 0);
  const row = D.get('SELECT * FROM cart_items WHERE id = ? AND user_id = ?', U.int(ctx.params.id), u.id);
  if (!row) throw err(404, 'Cart item not found');
  if (qty <= 0) D.run('DELETE FROM cart_items WHERE id = ?', row.id);
  else D.run('UPDATE cart_items SET qty = ? WHERE id = ?', Math.min(qty, 20), row.id);
  return cartOut(u.id);
});
route('DELETE', '/api/shop/cart/:id', (ctx) => {
  const u = requireFemale(ctx);
  D.run('DELETE FROM cart_items WHERE id = ? AND user_id = ?', U.int(ctx.params.id), u.id);
  return cartOut(u.id);
});

route('POST', '/api/shop/orders', (ctx) => {
  if (!C.flag('feature_shopping')) throw err(403, 'Shopping is currently disabled');
  const u = requireFemale(ctx);
  const b = ctx.body || {};
  const address = U.str(b.address, 400);
  const phone = U.str(b.phone, 20);
  if (address.length < 8) throw err(400, 'Enter a complete delivery address');
  if (!U.phoneOk(phone)) throw err(400, 'Enter a valid phone number');
  const method = ['cod', 'coins'].includes(b.payment_method) ? b.payment_method : 'cod';
  const cart = cartOut(u.id);
  if (!cart.items.length) throw err(400, 'Your cart is empty');
  for (const i of cart.items) if (i.stock < i.qty) throw err(400, `Only ${i.stock} left of ${i.title}`);
  const totalCoins = Math.ceil((cart.subtotal_minor / 100) * C.usdBdt() / 1 / (C.coinUsd() ? 1 / C.coinUsd() : 0.001) / 1);
  const coinsNeeded = Math.ceil(((cart.subtotal_minor / 100) / C.usdBdt()) / C.coinUsd());
  const id = D.tx(() => {
    if (method === 'coins') {
      const fresh = D.get('SELECT coins FROM users WHERE id = ?', u.id);
      if (fresh.coins < coinsNeeded) throw err(400, `Need ${coinsNeeded} coins for this order`);
      D.moveCoins(u.id, -coinsNeeded, 'shop_order', 'order', { items: cart.items.length });
    }
    const r = D.run('INSERT INTO orders(user_id,total_minor,currency,status,address,phone,payment_method,created_at) VALUES (?,?,?,?,?,?,?,?)',
      u.id, cart.subtotal_minor, 'BDT', 'placed', address, phone, method, U.nowISO());
    const orderId = Number(r.lastInsertRowid);
    for (const i of cart.items) {
      D.run('INSERT INTO order_items(order_id,product_id,title,price_minor,qty,image_url) VALUES (?,?,?,?,?,?)', orderId, i.id, i.title, i.price_minor, i.qty, i.image_url || '');
      D.run('UPDATE products SET stock = stock - ?, sold = sold + ? WHERE id = ?', i.qty, i.qty, i.id);
    }
    D.run('DELETE FROM cart_items WHERE user_id = ?', u.id);
    return orderId;
  });
  D.notify(u.id, 'Order placed', `Order #${id} has been placed successfully.`, 'shop', '/#/orders');
  return { id, status: 'placed', total_minor: cart.subtotal_minor, coins_paid: method === 'coins' ? coinsNeeded : 0, unused: totalCoins };
});

route('GET', '/api/shop/orders', (ctx) => {
  const u = requireFemale(ctx);
  const items = D.all('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 50', u.id);
  return { items: items.map((o) => ({ ...o, items: D.all('SELECT * FROM order_items WHERE order_id = ?', o.id) })) };
});

route('GET', '/api/shop/orders/:id', (ctx) => {
  const u = requireFemale(ctx);
  const o = D.get('SELECT * FROM orders WHERE id = ? AND user_id = ?', U.int(ctx.params.id), u.id);
  if (!o) throw err(404, 'Order not found');
  return { order: { ...o, items: D.all('SELECT * FROM order_items WHERE order_id = ?', o.id) }, timeline: ['placed', 'confirmed', 'packed', 'shipped', 'delivered'] };
});

/* ================================ GAMING ================================ */
const GAMES = [
  { key: 'monfooly', name: 'Monfooly', emoji: '🎯', stakes: [10, 50, 100], edge: 0.42, prize_mult: 2, hint: 'Pick a colour. Correct colour pays 2× your stake.' },
  { key: 'crazy_time', name: 'Crazy Time', emoji: '🎡', stakes: [10, 50, 100], edge: 0.30, prize_mult: 3, hint: 'Spin the wheel. Multiplier slot pays 3× your stake.' },
  { key: 'crazy_ball', name: 'Crazy Ball', emoji: '⚽', stakes: [10, 50, 100], edge: 1 / 6, prize_mult: 5, hint: 'Choose a number 1–6. Correct number pays 5× your stake.' },
  { key: 'ludo', name: 'Ludo Dice', emoji: '🎲', stakes: [10, 50, 100], edge: 0.45, prize_mult: 2, hint: 'Roll higher than the dealer to double your stake.' },
];
const gameByKey = (k) => GAMES.find((g) => g.key === k);

route('GET', '/api/games', () => ({ items: GAMES }));
route('GET', '/api/games/history', (ctx) => {
  const u = requireUser(ctx);
  return { items: D.all('SELECT * FROM game_plays WHERE user_id = ? ORDER BY id DESC LIMIT 50', u.id).map((g) => ({ ...g, result: C.safeJson(g.result, {}) })) };
});

route('POST', '/api/games/play', (ctx) => {
  if (!C.flag('feature_gaming')) throw err(403, 'Gaming is currently disabled');
  const u = requireUser(ctx);
  C.limit(ctx, 'game', 120, 60e3);
  const b = ctx.body || {};
  const game = gameByKey(U.str(b.game_key, 30));
  if (!game) throw err(404, 'Game not found');
  const stake = U.int(b.stake, 0);
  if (!game.stakes.includes(stake)) throw err(400, 'Invalid stake amount');
  const pick = U.str(b.pick, 20);
  const rnd = Math.random();
  let won = false, result = {};
  if (game.key === 'crazy_ball') {
    const n = 1 + Math.floor(rnd * 6);
    result = { pick: pick || '1', rolled: n };
    won = String(n) === String(pick || '1');
  } else if (game.key === 'monfooly') {
    const colours = ['red', 'green', 'blue'];
    const c = colours[Math.floor(rnd * 3)];
    result = { pick: pick || 'red', rolled: c };
    won = (pick || 'red') === c;
  } else if (game.key === 'ludo') {
    const dice = 1 + Math.floor(rnd * 6);
    const dealer = 1 + Math.floor(Math.random() * 6);
    result = { dice, dealer };
    won = dice > dealer;
  } else {
    const slots = ['lose', 'lose', 'lose', 'x1', 'x3', 'lose', 'x2', 'lose'];
    const s = slots[Math.floor(rnd * slots.length)];
    result = { slot: s, pick: pick || '' };
    won = s !== 'lose' && (!pick || pick === s);
  }
  const winCoins = won ? stake * (game.prize_mult - 1) : 0; // stake returned + profit
  const id = D.tx(() => {
    const fresh = D.get('SELECT coins FROM users WHERE id = ?', u.id);
    if (fresh.coins < stake) throw err(400, 'Not enough coins');
    D.moveCoins(u.id, -stake, 'game_stake', game.key, result);
    if (winCoins > 0) D.moveCoins(u.id, stake + winCoins, 'game_win', game.key, result);
    const r = D.run('INSERT INTO game_plays(user_id,game_key,stake_coins,win_coins,result,created_at) VALUES (?,?,?,?,?,?)',
      u.id, game.key, stake, won ? stake + winCoins : 0, JSON.stringify(result), U.nowISO());
    return Number(r.lastInsertRowid);
  });
  return {
    id, won, result, stake, stake_mult: game.prize_mult,
    payout: won ? stake + winCoins : 0,
    coins: D.get('SELECT coins FROM users WHERE id = ?', u.id).coins,
  };
});

/* ================================ LIVE ================================ */
route('GET', '/api/live', (ctx) => {
  const rows = D.all("SELECT l.*, u.name AS host_name, u.avatar_url AS host_avatar, u.level AS host_level FROM live_streams l JOIN users u ON u.id = l.host_id WHERE l.status = 'live' ORDER BY l.id DESC LIMIT 50");
  return { items: rows };
});

route('POST', '/api/live/start', (ctx) => {
  if (!C.flag('feature_live')) throw err(403, 'Live streaming is currently disabled');
  const u = requireFemale(ctx);
  const active = D.get("SELECT id FROM live_streams WHERE host_id = ? AND status = 'live'", u.id);
  if (active) throw err(409, 'You already have a live stream running');
  const r = D.run("INSERT INTO live_streams(host_id,title,status,started_at) VALUES (?,?,'live',?)", u.id, U.str((ctx.body || {}).title, 120) || `${u.name} is live`, U.nowISO());
  return { id: Number(r.lastInsertRowid) };
});

route('POST', '/api/live/:id/end', (ctx) => {
  const u = requireFemale(ctx);
  const s = D.get('SELECT * FROM live_streams WHERE id = ?', U.int(ctx.params.id));
  if (!s) throw err(404, 'Stream not found');
  if (s.host_id !== u.id) throw err(403, 'Not your stream');
  D.run("UPDATE live_streams SET status = 'ended', ended_at = ? WHERE id = ?", U.nowISO(), s.id);
  return { ok: true };
});

route('GET', '/api/live/:id', (ctx) => {
  const s = D.get('SELECT l.*, u.name AS host_name, u.avatar_url AS host_avatar, u.level AS host_level FROM live_streams l JOIN users u ON u.id = l.host_id WHERE l.id = ?', U.int(ctx.params.id));
  if (!s) throw err(404, 'Stream not found');
  return { stream: s };
});

route('POST', '/api/live/:id/join', (ctx) => {
  const u = requireUser(ctx);
  const s = D.get('SELECT * FROM live_streams WHERE id = ?', U.int(ctx.params.id));
  if (!s) throw err(404, 'Stream not found');
  D.run('UPDATE live_streams SET viewers = viewers + 1 WHERE id = ?', s.id);
  return { ok: true, viewers: D.get('SELECT viewers FROM live_streams WHERE id = ?', s.id).viewers };
});

route('POST', '/api/live/:id/gift', (ctx) => {
  const u = requireUser(ctx);
  const s = D.get('SELECT * FROM live_streams WHERE id = ?', U.int(ctx.params.id));
  if (!s || s.status !== 'live') throw err(404, 'Stream is not live');
  if (s.host_id === u.id) throw err(400, 'You cannot gift your own stream');
  const b = ctx.body || {};
  const gift = D.get('SELECT * FROM gift_catalog WHERE key = ? AND is_active = 1', U.str(b.gift_key, 30));
  if (!gift) throw err(404, 'Gift not found');
  const qty = Math.min(Math.max(U.int(b.qty, 1), 1), 50);
  const cost = gift.coins * qty;
  const commission = C.numSetting('creator_commission_pct', 30) / 100;
  const payout = Math.round(cost * C.coinUsd() * 100 * (1 - commission));
  D.tx(() => {
    const fresh = D.get('SELECT coins FROM users WHERE id = ?', u.id);
    if (fresh.coins < cost) throw err(400, 'Not enough coins');
    D.moveCoins(u.id, -cost, 'live_gift', 'live:' + s.id, { gift: gift.key, qty });
    D.run('INSERT INTO gifts(sender_id,receiver_id,gift_key,gift_name,emoji,qty,coins,payout_cents,converted,source,created_at) VALUES (?,?,?,?,?,?,?,?,1,?,?)',
      u.id, s.host_id, gift.key, gift.name, gift.emoji, qty, cost, payout, 'live', U.nowISO());
    D.moveEarnings(s.host_id, payout, 'live_gift', 'live:' + s.id, { gift: gift.key, qty });
    D.run('UPDATE live_streams SET coins_earned = coins_earned + ? WHERE id = ?', cost, s.id);
  });
  D.notify(s.host_id, `${gift.emoji} Live gift`, `${u.name} sent ${qty} × ${gift.name}.`, 'live', `/#/live/${s.id}`);
  return { ok: true, coins: D.get('SELECT coins FROM users WHERE id = ?', u.id).coins };
});

/* ================================ CURRENCY RATES ================================ */
route('GET', '/api/rates', () => {
  return {
    coins_per_usd: Math.round(1 / C.coinUsd()), usd_bdt: C.usdBdt(),
    coin_bdt: +(C.coinUsd() * C.usdBdt()).toFixed(4),
    currencies: D.all('SELECT * FROM currencies WHERE is_active = 1'),
  };
});
