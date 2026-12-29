'use strict';
/* Regression test for the user-panel gap fixes: 6-reaction billing, comments,
   boost packages + boosted-first feed order, and contact-info content guard. */
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert');

const ROOT = path.join(__dirname, '..');
const PORT = Number(process.env.GAP_PORT || 3921);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'skp-gap-'));
const NODE_BIN = process.env.NODE_BIN || process.execPath;

let passed = 0;
const ok = (name, extra) => { passed++; console.log(`ok ${passed} - ${name}${extra ? ' (' + extra + ')' : ''}`); };

function client() {
  const jar = new Map();
  async function req(method, url, body) {
    const h = {};
    if (jar.size) h.Cookie = [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ');
    let payload;
    if (body !== undefined) { h['Content-Type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + url, { method, headers: h, body: payload });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const c of setCookies) { const [pair] = c.split(';'); const i = pair.indexOf('='); if (i > 0) jar.set(pair.slice(0, i).trim(), pair.slice(i + 1).trim()); }
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch { /* not json */ }
    return { status: res.status, json, text };
  }
  return {
    get: (u) => req('GET', u),
    post: (u, b) => req('POST', u, b === undefined ? {} : b),
  };
}

async function waitForServer() {
  for (let i = 0; i < 80; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return; } catch { /* retry */ }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error('server did not start');
}

(async () => {
  const server = spawn(NODE_BIN, [path.join(ROOT, 'src/server.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), SKP_DATA_DIR: DATA_DIR, SKP_ADMIN_USERNAME: 'gap_admin', SKP_ADMIN_PASSWORD: 'GapAdmin#6126' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let logs = '';
  server.stdout.on('data', (d) => { logs += d; });
  server.stderr.on('data', (d) => { logs += d; });
  try {
    await waitForServer();
    const owner = client();
    const male = client();
    const su1 = await owner.post('/api/auth/signup', { name: 'Tanha Akter', email: 'tanha@example.com', password: 'secret123', confirm: 'secret123', gender: 'female', terms: true });
    assert.strictEqual(su1.status, 200, su1.text.slice(0, 200));
    const su2 = await male.post('/api/auth/signup', { name: 'Rafiul Islam', email: 'rafiul@example.com', password: 'secret123', confirm: 'secret123', gender: 'male', terms: true });
    assert.strictEqual(su2.status, 200, su2.text.slice(0, 200));
    ok('female + male signup');

    // female publishes a post, male publishes? (male blocked)
    const p = await owner.post('/api/posts', { type: 'text', body: 'Beautiful life ❤️', audience: 'public', feeling: 'happy', location_tag: 'Dhaka, Bangladesh', tagged: '@nusrat' });
    assert.strictEqual(p.status, 200, p.text.slice(0, 200));
    const postId = p.json.post.id;
    assert.strictEqual(p.json.post.feeling, 'happy');
    assert.strictEqual(p.json.post.location_tag, 'Dhaka, Bangladesh');
    ok('post metadata saved', `post=${postId}`);

    // female coins before male's reaction
    const e0 = (await owner.get('/api/wallet')).json.earnings_cents || 0;
    const m0 = (await male.get('/api/wallet')).json.coins;

    // 6-reaction: male chooses 'love' -> charged 1 coin
    const r1 = await male.post(`/api/posts/${postId}/like`, { reaction: 'love' });
    assert.strictEqual(r1.status, 200, r1.text.slice(0, 200));
    assert.strictEqual(r1.json.liked, true);
    assert.strictEqual(r1.json.reaction, 'love');
    assert.strictEqual(r1.json.charged, 1, 'male charged 1 coin for reaction');
    const m1 = (await male.get('/api/wallet')).json.coins;
    assert.strictEqual(m0 - m1, 1, 'male coin balance decreased by 1');
    ok('reaction billing deducted from male', `charged=${r1.json.charged}`);

    // feed shows reaction breakdown + my_reaction
    const feed = await male.get('/api/feed?kind=home');
    const fp = feed.json.items.find((x) => x.id === postId);
    assert.ok(fp && fp.reactions && fp.reactions.love === 1, 'feed exposes reaction breakdown');
    assert.strictEqual(fp.my_reaction, 'love');
    ok('feed reaction breakdown');

    // creator credited fractionally (0.6 coin = 60 millicents) — micro accumulator may or may not roll to a cent yet
    const e1 = (await owner.get('/api/wallet')).json.earnings_cents || 0;
    assert.ok(e1 >= e0, 'creator earnings did not decrease');

    // switching reaction does not double-charge; toggling same reaction removes like
    const r2 = await male.post(`/api/posts/${postId}/like`, { reaction: 'haha' });
    assert.strictEqual(r2.json.reaction, 'haha');
    assert.strictEqual(r2.json.liked, true);
    assert.strictEqual(r2.json.charged, 0, 'changing reaction is free');
    const r3 = await male.post(`/api/posts/${postId}/like`, { reaction: 'haha' });
    assert.strictEqual(r3.json.liked, false);
    assert.strictEqual(r3.json.likes, 0);
    ok('reaction switch + toggle off');

    // comments
    const c1 = await male.post(`/api/posts/${postId}/comments`, { body: 'Love this ❤️' });
    assert.strictEqual(c1.status, 200, c1.text.slice(0, 200));
    assert.strictEqual(c1.json.comments_count, 1);
    const cl = await male.get(`/api/posts/${postId}/comments`);
    assert.strictEqual(cl.json.items.length, 1);
    assert.strictEqual(cl.json.items[0].body, 'Love this ❤️');
    assert.strictEqual(cl.json.items[0].author.name, 'Rafiul Islam');
    ok('comment create + list');

    // content guard: contact info blocked with warning
    const warn = await male.post(`/api/posts/${postId}/comments`, { body: 'call me 01712345678' });
    assert.strictEqual(warn.status, 422, warn.text.slice(0, 200));
    assert.ok(/Warning 1\/3/.test(warn.json.error), `warning text: ${warn.json.error}`);
    const warn2 = await owner.post('/api/posts', { type: 'text', body: 'add me on whatsapp' });
    assert.strictEqual(warn2.status, 422);
    assert.strictEqual((await male.get(`/api/posts/${postId}/comments`)).json.items.length, 1, 'blocked comment not saved');
    ok('content guard blocks contact info with warning');

    // boost packages + boosted-first feed order
    const cfg = await owner.get('/api/config');
    const pk = cfg.json.boost_packages || [];
    assert.strictEqual(pk.length, 3, '3 boost packages exposed');
    assert.deepStrictEqual(pk.map((x) => [x.coins, x.hours]), [[50, 1], [100, 3], [500, 24]]);
    const c0 = (await owner.get('/api/wallet')).json.coins;
    const b1 = await owner.post(`/api/posts/${postId}/boost`, { package: 1 });
    assert.strictEqual(b1.status, 200, b1.text.slice(0, 200));
    assert.strictEqual(b1.json.cost, 50);
    assert.strictEqual(b1.json.hours, 1);
    const c1w = (await owner.get('/api/wallet')).json.coins;
    assert.ok(c0 - c1w === 50 || c0 < 50, `female coins before=${c0} after=${c1w}`);
    // newer post from female should appear after the boosted one in male feed
    const p2 = await owner.post('/api/posts', { type: 'text', body: 'Second post', audience: 'public' });
    const p2Id = p2.json.post.id;
    const feed2 = await male.get('/api/feed?kind=home');
    const first = feed2.json.items[0];
    assert.strictEqual(first.id, postId, 'boosted post is first in feed');
    assert.strictEqual(first.boosted, true);
    ok('boost package + boosted-first ordering');
    assert.ok(feed2.json.items.some((x) => x.id === p2Id), 'newer post still in feed');

    // male cannot boost
    const mb = await male.post(`/api/posts/${postId}/boost`, { package: 1 });
    assert.strictEqual(mb.status, 403);
    ok('male boost blocked');
    console.log(`PASS: ${passed} gap-fix checks`);
  } catch (e) {
    console.error(logs.slice(-1500));
    throw e;
  } finally {
    server.kill();
  }
})().catch((e) => { console.error('GAP TEST FAILED:', e); process.exit(1); });
