'use strict';
/* SKP end-to-end API smoke test — runs against a real server + SQLite database (Node >= 24).
   Usage: node tests/smoke.test.js  (or npm test) */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.SMOKE_PORT || 3917);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'skp-smoke-'));
const ADMIN_USER = 'smoke_admin';
const ADMIN_PASS = 'SmokeAdmin#6126';

let passed = 0;
const ok = (name, extra) => { passed++; console.log(`ok ${passed} - ${name}${extra ? ' (' + extra + ')' : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* ---------- cookie-aware fetch client ---------- */
function client() {
  const jar = new Map();
  async function req(method, url, body, { raw = false, headers = {} } = {}) {
    const h = { ...headers };
    if (jar.size) h.Cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    let payload;
    if (raw) payload = body;
    else if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + url, { method, headers: h, body: payload, redirect: 'manual' });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of setCookies) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim());
    }
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text, headers: res.headers };
  }
  return {
    get: (u, o) => req('GET', u, undefined, o),
    post: (u, b, o) => req('POST', u, b === undefined ? {} : b, o),
    patch: (u, b, o) => req('PATCH', u, b === undefined ? {} : b, o),
    del: (u, o) => req('DELETE', u, undefined, o),
  };
}

async function upload(c, kind, mime, buf) {
  const res = await c.post(`/api/upload?kind=${kind}`, buf, { raw: true, headers: { 'Content-Type': mime } });
  assert.strictEqual(res.status, 200, `upload ${kind} failed: ${res.status} ${res.text.slice(0, 200)}`);
  return res.json.url;
}

const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try {
      const r = await fetch(BASE + '/api/health');
      if (r.ok) return;
    } catch { /* not up yet */ }
    await sleep(150);
  }
  throw new Error('Server did not start');
}

(async () => {
  const server = spawn(process.execPath, [path.join(ROOT, 'src', 'server.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), SKP_DATA_DIR: DATA_DIR, SKP_ADMIN_USERNAME: ADMIN_USER, SKP_ADMIN_PASSWORD: ADMIN_PASS },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverErr = '';
  server.stderr.on('data', (d) => { serverErr += d.toString(); });
  const cleanup = () => { try { server.kill('SIGKILL'); } catch {} };
  process.on('exit', cleanup);

  try {
    await waitForServer();
    const owner = client(); // main female creator
    const male = client();
    const admin = client();

    /* ---------------- 1. platform boot, config, PWA ---------------- */
    const health = await owner.get('/api/health');
    assert.strictEqual(health.status, 200);
    assert.strictEqual(health.json.ok, true);
    ok('health endpoint', `app=${health.json.app}, db=${health.json.db}`);

    const cfg = await owner.get('/api/config');
    assert.strictEqual(cfg.status, 200);
    assert.ok(cfg.json.app && cfg.json.app.name, 'config has app settings');
    assert.ok(cfg.json.gifts && cfg.json.gifts.length > 0, 'gift catalog exists');
    assert.ok(cfg.json.currencies && cfg.json.currencies.some((c) => c.code === 'BDT'), 'BDT currency seeded');
    ok('config', `name=${cfg.json.app.name}, features=${Object.keys(cfg.json.features || {}).length}`);

    for (const p of ['/', '/admin6126', '/manifest.webmanifest', '/sw.js', '/icons/icon-192.png', '/icons/icon-512.png', '/styles.css', '/app.js', '/admin.js']) {
      const r = await fetch(BASE + p);
      assert.strictEqual(r.status, 200, `${p} should be served`);
    }
    const adminHtml = await (await fetch(BASE + '/admin6126')).text();
    assert.ok(adminHtml.includes('admin.js'), 'admin page loads admin.js');
    ok('static assets, PWA files and /admin6126 route');

    /* ---------------- 2. auth + gender rules ---------------- */
    const fEmail = 'nusrat@example.com';
    const su = await owner.post('/api/auth/signup', {
      name: 'Nusrat Jahan', email: fEmail, password: 'secret123', confirm: 'secret123', gender: 'female', terms: true,
    });
    assert.strictEqual(su.status, 200, su.text.slice(0, 200));
    assert.ok(su.json.user && su.json.user.gender === 'female', 'female account created');
    const femaleId = su.json.user.id;
    ok('female signup');

    const refCode = (await owner.get('/api/referral')).json.code;
    const su2 = await male.post('/api/auth/signup', {
      name: 'Rahim Uddin', email: 'rahim@example.com', password: 'secret123', confirm: 'secret123', gender: 'male', terms: true, ref: refCode,
    });
    assert.strictEqual(su2.status, 200, su2.text.slice(0, 200));
    const maleId = su2.json.user.id;
    ok('male signup with referral code');

    const su3 = await client().post('/api/auth/signup', {
      name: 'Tania Akter', phone: '01812345678', password: 'secret123', confirm: 'secret123', gender: 'female', terms: true,
    });
    assert.strictEqual(su3.status, 200, su3.text.slice(0, 200));
    assert.ok(su3.json.user.gender === 'female', 'phone signup works');
    ok('phone-based signup');

    const bad = await client().post('/api/auth/login', { email: fEmail, password: 'wrong-password' });
    assert.strictEqual(bad.status, 401, 'wrong password rejected');

    const me = await owner.get('/api/auth/me');
    assert.strictEqual(me.json.user.gender, 'female');
    assert.strictEqual((await male.get('/api/auth/me')).json.user.gender, 'male');
    ok('login + session cookies');

    /* ---------------- 3. posting permissions & composer flow ---------------- */
    const malePost = await male.post('/api/posts', { type: 'text', body: 'Male should not post' });
    assert.strictEqual(malePost.status, 403, 'male must not be able to create posts');
    ok('male post creation blocked (403)');

    const textPost = await owner.post('/api/posts', { type: 'text', body: 'Hello SKP family 💜 #welcome', audience: 'public' });
    assert.strictEqual(textPost.status, 200, textPost.text.slice(0, 200));
    const textPostId = textPost.json.post.id;
    ok('female text post');

    const imgUrl = await upload(owner, 'image', 'image/png', PNG);
    const photoPost = await owner.post('/api/posts', { type: 'photo', body: 'My new photo', media: [imgUrl] });
    assert.strictEqual(photoPost.status, 200, photoPost.text.slice(0, 200));
    ok('photo upload + photo post', imgUrl);

    const vidUrl = await upload(owner, 'video', 'video/mp4', Buffer.from('00000018ftypmp42fake-smoke-video'));
    const reelPost = await owner.post('/api/posts', { type: 'reel', body: 'New reel #dance', media: [vidUrl] });
    assert.strictEqual(reelPost.status, 200, reelPost.text.slice(0, 200));
    ok('video upload + reel post', vidUrl);

    const feed = await male.get('/api/feed?kind=home');
    assert.strictEqual(feed.status, 200);
    const ids = feed.json.items.map((p) => p.id);
    assert.ok(ids.includes(textPostId), 'male home feed shows female creator post');
    ok('male home feed includes creator posts', `items=${feed.json.items.length}`);

    const reels = await male.get('/api/feed?kind=reels');
    assert.ok(reels.json.items.some((p) => p.type === 'reel'), 'reels feed returns reel');
    ok('reels feed');

    const mediaRes = await fetch(BASE + imgUrl);
    assert.strictEqual(mediaRes.status, 200, 'uploaded image is served');

    const like = await male.post(`/api/posts/${textPostId}/like`);
    assert.strictEqual(like.status, 200);
    await male.post(`/api/posts/${textPostId}/view`);
    const follow = await male.post(`/api/users/${femaleId}/follow`);
    assert.strictEqual(follow.status, 200);
    ok('like, view and follow');

    const edit = await owner.patch(`/api/posts/${textPostId}`, { body: 'Hello SKP family 💜 (edited)' });
    assert.strictEqual(edit.status, 200);
    ok('post edit');

    /* ---------------- 4. admin auth, forced password change, coins ---------------- */
    const adminNoAuth = await male.get('/api/admin/stats');
    assert.strictEqual(adminNoAuth.status, 401, 'non-admin cannot read admin stats');
    ok('admin API protected');

    const al = await admin.post('/api/admin/login', { username: ADMIN_USER, password: ADMIN_PASS });
    assert.strictEqual(al.status, 200, al.text.slice(0, 200));
    assert.strictEqual(al.json.admin.must_change_password, true, 'bootstrap admin must change password');
    assert.ok(Array.isArray(al.json.modules) && (al.json.modules.includes('*') || al.json.modules.includes('dashboard')), 'admin modules returned');
    ok('admin login', `modules=${al.json.modules.length}`);

    const pw = await admin.post('/api/admin/password', { current_password: ADMIN_PASS, new_password: 'NewAdminPass#9876' });
    assert.strictEqual(pw.status, 200, pw.text.slice(0, 200));
    const afterPw = await admin.get('/api/admin/me');
    assert.strictEqual(afterPw.json.admin.must_change_password, false, 'password change clears must_change_password');
    ok('forced admin password change');

    const stats = await admin.get('/api/admin/stats');
    assert.strictEqual(stats.status, 200);
    assert.ok(stats.json.users && stats.json.users.female >= 2 && stats.json.users.male >= 1, 'stats count users');
    ok('admin dashboard stats');

    const beforeTopUp = (await male.get('/api/wallet')).json.coins;
    const addCoins = await admin.post(`/api/admin/users/${maleId}/coins`, { delta: 5000, note: 'smoke test load' });
    assert.strictEqual(addCoins.status, 200, addCoins.text.slice(0, 200));
    const w1 = await male.get('/api/wallet');
    const baseCoins = beforeTopUp + 5000;
    assert.strictEqual(w1.json.coins, baseCoins, 'coins credited to male wallet');
    ok('admin coin top-up', `balance=${baseCoins}`);

    /* ---------------- 5. deposits, manual approval, gift, convert ---------------- */
    const noKycWithdraw = await owner.post('/api/wallet/withdraw', { amount: 5, currency: 'BDT', method: 'bkash', account: '01700000000' });
    assert.strictEqual(noKycWithdraw.status, 403, 'withdraw blocked before KYC');
    ok('withdraw blocked without KYC');

    const dep = await male.post('/api/wallet/deposit', { method: 'bkash', currency: 'BDT', amount: 59, trx_id: 'SMK-TRX-1001' });
    assert.strictEqual(dep.status, 200, dep.text.slice(0, 200));
    const depId = dep.json.id;
    const coinsAfterManual = (await male.get('/api/wallet')).json.coins;
    assert.strictEqual(coinsAfterManual, baseCoins, 'coins are not added before admin approval');
    ok('manual deposit pending (no auto coins)');

    const approve = await admin.post(`/api/admin/deposits/${depId}/approve`, { note: 'verified' });
    assert.strictEqual(approve.status, 200, approve.text.slice(0, 200));
    const coinsAfterApprove = (await male.get('/api/wallet')).json.coins;
    assert.ok(coinsAfterApprove > baseCoins, `deposit coins credited (${coinsAfterApprove})`);
    ok('admin deposit approval credits coins');

    const giftCat = cfg.json.gifts;
    const gift = giftCat.find((g) => g.key === 'diamond') || giftCat[giftCat.length - 1];
    const send = await male.post('/api/gifts/send', { to_user_id: femaleId, gift_key: gift.key, qty: 1, source: 'profile' });
    assert.strictEqual(send.status, 200, send.text.slice(0, 200));
    ok('male sends gift to female creator', `gift=${gift.key}`);

    const received = await owner.get('/api/gifts/received');
    assert.ok(received.json.items && received.json.items.length > 0, 'female sees received gift');
    const giftId = received.json.items[0].id;
    const conv = await owner.post(`/api/gifts/${giftId}/convert`);
    assert.strictEqual(conv.status, 200, conv.text.slice(0, 200));
    assert.ok(conv.json.earnings_cents > 0, 'gift converted into earnings');
    const convAgain = await owner.post(`/api/gifts/${giftId}/convert`);
    assert.strictEqual(convAgain.status, 409, 'gift cannot be converted twice');
    ok('gift convert once only', `earnings_cents=${conv.json.earnings_cents}`);

    /* ---------------- 6. KYC + withdrawal ---------------- */
    const kycUpload = {};
    for (const field of ['nid_front', 'nid_back', 'face_front', 'face_left', 'face_right']) {
      kycUpload[field] = await upload(owner, 'doc', 'image/png', PNG);
    }
    const kyc = await owner.post('/api/kyc', kycUpload);
    assert.strictEqual(kyc.status, 200, kyc.text.slice(0, 200));
    assert.strictEqual((await owner.get('/api/auth/me')).json.user.kyc_status, 'pending');
    const docRes = await fetch(BASE + kycUpload.nid_front);
    assert.strictEqual(docRes.status, 403, 'private KYC document is not publicly readable');
    ok('KYC submission with private documents');

    const kycList = await admin.get('/api/admin/kyc');
    assert.strictEqual(kycList.status, 200);
    const myKyc = (kycList.json.items || []).find((k) => k.user_id === femaleId);
    assert.ok(myKyc, 'admin sees pending KYC');
    const kycApprove = await admin.post(`/api/admin/kyc/${myKyc.id}/approve`, { note: 'clear' });
    assert.strictEqual(kycApprove.status, 200, kycApprove.text.slice(0, 200));
    assert.strictEqual((await owner.get('/api/auth/me')).json.user.kyc_status, 'approved');
    ok('admin KYC approval');

    const earnings = (await owner.get('/api/earnings')).json.available_cents;
    const wdAmount = Math.min(5, Math.floor(earnings / 100));
    assert.ok(wdAmount >= 5, `creator earnings sufficient for withdrawal (${earnings})`);
    const wd = await owner.post('/api/wallet/withdraw', { amount: wdAmount, currency: 'BDT', method: 'bkash', account: '01700000000' });
    assert.strictEqual(wd.status, 200, wd.text.slice(0, 200));
    const wdApprove = await admin.post(`/api/admin/withdrawals/${wd.json.id}/approve`, { note: 'ok' });
    assert.strictEqual(wdApprove.status, 200, wdApprove.text.slice(0, 200));
    const wdPaid = await admin.post(`/api/admin/withdrawals/${wd.json.id}/paid`, { note: 'sent' });
    assert.strictEqual(wdPaid.status, 200, wdPaid.text.slice(0, 200));
    ok('withdraw request → approve → paid', `amount=$${wdAmount}`);

    /* ---------------- 7. chat + contact-info protection ---------------- */
    const chatStart = await male.post('/api/chat/start', { to_user_id: femaleId });
    assert.strictEqual(chatStart.status, 200, chatStart.text.slice(0, 200));
    const msg = await male.post(`/api/chat/messages/${femaleId}`, { body: 'Hi Nusrat, loved your reel!' });
    assert.strictEqual(msg.status, 200, msg.text.slice(0, 200));
    const blocked = await male.post(`/api/chat/messages/${femaleId}`, { body: 'WhatsApp me 01712345678' });
    assert.strictEqual(blocked.status, 400, 'contact info sharing must be blocked');
    ok('chat message + contact-info protection');

    const convs = await owner.get('/api/chat/conversations');
    assert.ok(convs.json.items.length >= 1, 'female sees conversation');
    ok('conversation list');

    /* ---------------- 8. audio call billing ---------------- */
    const call = await male.post('/api/calls', { to_user_id: femaleId, kind: 'audio' });
    assert.strictEqual(call.status, 200, call.text.slice(0, 200));
    const callId = call.json.call.id;
    const accept = await owner.post(`/api/calls/${callId}/accept`);
    assert.strictEqual(accept.status, 200, accept.text.slice(0, 200));
    const tick = await male.post(`/api/calls/${callId}/tick`);
    assert.strictEqual(tick.status, 200, tick.text.slice(0, 200));
    const end = await male.post(`/api/calls/${callId}/end`);
    assert.strictEqual(end.status, 200, end.text.slice(0, 200));
    const walletAfterCall = await male.get('/api/wallet');
    assert.ok(walletAfterCall.json.coins < baseCoins, `call deducted coins (${walletAfterCall.json.coins})`);
    ok('server-side call billing (ring → accept → tick → end)');

    /* ---------------- 9. shopping (female only) ---------------- */
    const maleCart = await male.post('/api/shop/cart', { product_id: 1, qty: 1 });
    assert.strictEqual(maleCart.status, 403, 'male cannot use shopping');
    ok('shopping hidden/blocked for male');

    const products = await owner.get('/api/shop/products');
    assert.ok(products.json.items && products.json.items.length > 0, 'products exist');
    const product = products.json.items[0];
    const cart = await owner.post('/api/shop/cart', { product_id: product.id, qty: 1 });
    assert.strictEqual(cart.status, 200, cart.text.slice(0, 200));
    const order = await owner.post('/api/shop/orders', { address: 'House 12, Road 4, Dhanmondi, Dhaka', phone: '01812345678', payment_method: 'cod' });
    assert.strictEqual(order.status, 200, order.text.slice(0, 200));
    const orderStatus = await admin.post(`/api/admin/orders/${order.json.id}/status`, { status: 'delivered' });
    assert.strictEqual(orderStatus.status, 200, orderStatus.text.slice(0, 200));
    ok('cart → order → admin order status', `order #${order.json.id}`);

    /* ---------------- 10. gaming (coin-controlled) ---------------- */
    const games = await male.get('/api/games');
    assert.ok(games.json.items.length >= 4, 'games listed');
    const g = games.json.items[0];
    const play = await male.post('/api/games/play', { game_key: g.key, stake: g.stakes[0], pick: 'red' });
    assert.strictEqual(play.status, 200, play.text.slice(0, 200));
    const history = await male.get('/api/games/history');
    assert.ok(history.json.items.length >= 1, 'game play recorded');
    ok('game play with coin stake', `game=${g.key}`);

    /* ---------------- 11. live stream + gift ---------------- */
    const live = await owner.post('/api/live/start', { title: 'Smoke live' });
    assert.strictEqual(live.status, 200, live.text.slice(0, 200));
    const join = await male.post(`/api/live/${live.json.id}/join`);
    assert.strictEqual(join.status, 200, join.text.slice(0, 200));
    const rose = giftCat.find((g) => g.key === 'rose') || giftCat[0];
    const liveGift = await male.post(`/api/live/${live.json.id}/gift`, { gift_key: rose.key, qty: 1 });
    assert.strictEqual(liveGift.status, 200, liveGift.text.slice(0, 200));
    const liveEnd = await owner.post(`/api/live/${live.json.id}/end`);
    assert.strictEqual(liveEnd.status, 200, liveEnd.text.slice(0, 200));
    ok('live stream start → join → gift → end');

    /* ---------------- 12. notifications, admin reporting, settings, backup ---------------- */
    const notif = await owner.get('/api/notifications');
    assert.ok(notif.json.items && notif.json.items.length > 0, 'notifications generated');
    ok('notifications', `count=${notif.json.items.length}`);

    for (const [name, url] of [
      ['ledger', '/api/admin/transactions'],
      ['users', '/api/admin/users'],
      ['posts', '/api/admin/posts'],
      ['deposits', '/api/admin/deposits'],
      ['withdrawals', '/api/admin/withdrawals'],
      ['settings', '/api/admin/settings'],
      ['api-status', '/api/admin/api-status'],
      ['audit logs', '/api/admin/audit-logs'],
      ['backup', '/api/admin/backup'],
    ]) {
      const r = await admin.get(url);
      assert.strictEqual(r.status, 200, `${url} responded ${r.status} ${r.text.slice(0, 120)}`);
    }
    const exported = await admin.get('/api/admin/backup');
    assert.ok(exported.json && exported.json.tables && exported.json.tables.settings, 'backup export contains settings table');
    const backupPost = await admin.post('/api/admin/backup', { action: 'restore', dump: exported.json });
    assert.strictEqual(backupPost.status, 200, backupPost.text.slice(0, 200));
    assert.ok(backupPost.json.restored > 0, `backup restore applied (${backupPost.json.restored} rows)`);
    ok('admin reporting endpoints + backup export/restore');

    /* ---------------- 13. logout ---------------- */
    await owner.post('/api/auth/logout');
    assert.strictEqual((await owner.get('/api/auth/me')).json.user, null, 'logout clears session');
    ok('logout');

    console.log(`\n1..${passed}`);
    console.log(`PASS: ${passed} smoke checks`);
    cleanup();
    fs.rmSync(DATA_DIR, { recursive: true, force: true });
    process.exit(0);
  } catch (e) {
    console.error('\nSMOKE TEST FAILED:', e && e.stack || e);
    if (serverErr) console.error('server stderr:\n' + serverErr.slice(-2000));
    cleanup();
    process.exit(1);
  }
})();
