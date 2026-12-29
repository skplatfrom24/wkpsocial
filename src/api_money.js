'use strict';
const D = require('./db');
const U = require('./util');
const C = require('./core');
const { err, route, requireUser, requireFemale } = C;

/* ============================== helpers ============================== */
function currencyRow(code) { return D.get('SELECT * FROM currencies WHERE code = ?', code) || { code: 'BDT', bdt_rate: 1, symbol: '৳' }; }
function coinsFor(currency, amountMinor) {
  const cur = currencyRow(currency);
  const bdt = (amountMinor / 100) * cur.bdt_rate;
  const usd = bdt / C.usdBdt();
  return Math.max(Math.floor(usd / C.coinUsd()), 0);
}
function centsToBdtMinor(cents) { return Math.round((cents / 100) * C.usdBdt() * 100); }
function balanceOf(userId) {
  const u = D.get('SELECT coins, earnings_cents, kyc_status, premium_plan, premium_until, refer_code FROM users WHERE id = ?', userId);
  return {
    coins: u.coins, earnings_cents: u.earnings_cents, kyc_status: u.kyc_status,
    premium_plan: u.premium_until && u.premium_until > U.nowISO() ? u.premium_plan : null,
    premium_until: u.premium_until, refer_code: u.refer_code,
  };
}

/* ============================== wallet ============================== */
route('GET', '/api/wallet', (ctx) => {
  const u = requireUser(ctx);
  const bal = balanceOf(u.id);
  return {
    ...bal,
    rates: {
      coin_usd: C.coinUsd(), usd_bdt: C.usdBdt(), coins_per_usd: Math.round(1 / C.coinUsd()),
      coin_bdt: +(C.coinUsd() * C.usdBdt()).toFixed(4),
      min_withdraw_cents: C.numSetting('min_withdraw_cents', 500),
      withdraw_fee_pct: C.numSetting('withdraw_fee_pct', 2),
      min_convert_coins: C.numSetting('gift_convert_min_coins', 100),
    },
    currencies: D.all('SELECT * FROM currencies WHERE is_active = 1'),
    methods: ['bkash', 'nagad', 'rocket', 'bank', 'visa', 'mastercard', 'paypal'],
    pending_deposits: D.get("SELECT COUNT(*) AS c FROM deposits WHERE user_id = ? AND status = 'pending'", u.id).c,
    pending_withdrawals: D.get("SELECT COUNT(*) AS c FROM withdrawals WHERE user_id = ? AND status IN ('pending','approved')", u.id).c,
  };
});

route('GET', '/api/wallet/transactions', (ctx) => {
  const u = requireUser(ctx);
  const limit = Math.min(U.int(ctx.query.limit, 50), 200);
  const cur = ctx.query.currency === 'usd' ? 'usd' : ctx.query.currency === 'coins' ? 'coins' : null;
  const rows = cur
    ? D.all('SELECT * FROM transactions WHERE user_id = ? AND currency = ? ORDER BY id DESC LIMIT ?', u.id, cur, limit)
    : D.all('SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT ?', u.id, limit);
  return { items: rows.map((r) => ({ ...r, meta: C.safeJson(r.meta, {}) })) };
});

route('GET', '/api/earnings', (ctx) => {
  const u = requireFemale(ctx);
  const bal = balanceOf(u.id);
  const sum = (type) => D.get("SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE user_id = ? AND currency = 'usd' AND type = ?", u.id, type).s;
  const withdrawn = -sum('withdraw_hold') - sum('withdraw_fee');
  const pending = D.get("SELECT COALESCE(SUM(amount_cents),0) AS s FROM withdrawals WHERE user_id = ? AND status IN ('pending','approved')", u.id).s;
  return {
    available_cents: bal.earnings_cents,
    total_earnings_cents: D.get("SELECT COALESCE(SUM(amount),0) AS s FROM transactions WHERE user_id = ? AND currency = 'usd' AND amount > 0", u.id).s,
    total_withdrawn_cents: Math.max(0, withdrawn),
    pending_withdrawals_cents: pending,
    gift_income_cents: sum('gift_convert'),
    audio_call_income_cents: sum('call_earn_audio'),
    video_call_income_cents: sum('call_earn_video'),
    video_view_income_cents: sum('video_view'),
    live_gift_income_cents: sum('live_gift'),
    referral_income_cents: sum('referral_convert'),
    bonus_income_cents: sum('bonus') + sum('install_bonus_convert'),
    kyc_status: bal.kyc_status,
    recent: D.all("SELECT * FROM transactions WHERE user_id = ? AND currency = 'usd' ORDER BY id DESC LIMIT 20", u.id),
  };
});

/* ============================== deposits ============================== */
route('POST', '/api/wallet/deposit', (ctx) => {
  const u = requireUser(ctx);
  C.limit(ctx, 'deposit', 20, 600e3);
  const b = ctx.body || {};
  const methods = ['bkash', 'nagad', 'rocket', 'bank', 'visa', 'mastercard', 'paypal'];
  const method = methods.includes(b.method) ? b.method : null;
  if (!method) throw err(400, 'Select a payment method');
  const cur = D.get('SELECT * FROM currencies WHERE code = ? AND is_active = 1', U.str(b.currency, 6).toUpperCase());
  if (!cur) throw err(400, 'Unsupported currency');
  const amountMinor = U.int(b.amount_minor || Math.round(U.num(b.amount) * 100), 0);
  if (amountMinor < 100) throw err(400, 'Minimum deposit is 1.00 ' + cur.code);
  if (amountMinor > 100000000) throw err(400, 'Amount too large');
  const coins = coinsFor(cur.code, amountMinor);
  if (coins < 1) throw err(400, 'Amount is too small for coin purchase');
  const manual = ['bkash', 'nagad', 'rocket', 'bank'].includes(method);
  const trxId = U.str(b.trx_id, 60);
  const slipUrl = U.str(b.slip_url, 300);
  if (manual && !trxId) throw err(400, 'Transaction ID is required for manual payment');
  if (slipUrl && !slipUrl.startsWith('/media/') && !slipUrl.startsWith('https://')) throw err(400, 'Invalid payment slip');
  const r = D.run(`INSERT INTO deposits(user_id,method,currency,amount_minor,coins,trx_id,slip_url,status,created_at)
    VALUES (?,?,?,?,?,?,?,?,?)`, u.id, method, cur.code, amountMinor, coins, trxId, slipUrl, 'pending', U.nowISO());
  D.notify(u.id, 'Deposit submitted', `${coins} coins will be added after admin approval.`, 'deposit', '/#/wallet');
  return {
    id: Number(r.lastInsertRowid), status: 'pending', coins,
    deposit: D.get('SELECT * FROM deposits WHERE id = ?', Number(r.lastInsertRowid)),
  };
});

route('GET', '/api/wallet/deposits', (ctx) => {
  const u = requireUser(ctx);
  return { items: D.all('SELECT * FROM deposits WHERE user_id = ? ORDER BY id DESC LIMIT 60', u.id) };
});

/* ============================== withdrawals ============================== */
route('POST', '/api/wallet/withdraw', (ctx) => {
  const u = requireFemale(ctx);
  C.limit(ctx, 'withdraw', 15, 600e3);
  const b = ctx.body || {};
  if (u.kyc_status !== 'approved') throw err(403, 'KYC must be approved before withdrawing');
  const amountCents = U.int(b.amount_cents || Math.round(U.num(b.amount) * 100), 0);
  const minCents = C.numSetting('min_withdraw_cents', 500);
  if (amountCents < minCents) throw err(400, `Minimum withdrawal is $${(minCents / 100).toFixed(2)}`);
  const cur = D.get('SELECT * FROM currencies WHERE code = ? AND is_active = 1', U.str(b.currency, 6).toUpperCase() || 'BDT');
  if (!cur) throw err(400, 'Unsupported currency');
  const method = U.str(b.method, 30) || 'bkash';
  const account = U.str(b.account, 200);
  if (account.length < 4) throw err(400, 'Enter your payout account details');
  const feePct = C.numSetting('withdraw_fee_pct', 2);
  const feeCents = Math.round((amountCents * feePct) / 100);
  const netCents = amountCents - feeCents;
  const payoutMinor = Math.round((netCents / 100) * cur.bdt_rate * C.usdBdt() * 100);

  const result = D.tx(() => {
    const fresh = D.get('SELECT earnings_cents FROM users WHERE id = ?', u.id);
    if (fresh.earnings_cents < amountCents) throw err(400, 'Insufficient available balance');
    D.moveEarnings(u.id, -amountCents, 'withdraw_hold', 'withdraw', { fee_pct: feePct });
    const r = D.run(`INSERT INTO withdrawals(user_id,amount_cents,currency,exchange_rate,payout_amount_minor,service_fee_cents,net_cents,method,account,status,created_at)
      VALUES (?,?,?,?,?,?,?,?,?, 'pending', ?)`, u.id, amountCents, cur.code, cur.bdt_rate * C.usdBdt(), payoutMinor, feeCents, netCents, method, account, U.nowISO());
    return Number(r.lastInsertRowid);
  });
  D.notify(u.id, 'Withdrawal requested', `$${(amountCents / 100).toFixed(2)} withdrawal is pending admin review.`, 'withdraw', '/#/withdraw');
  return { id: result, status: 'pending', withdrawal: D.get('SELECT * FROM withdrawals WHERE id = ?', result) };
});

route('GET', '/api/wallet/withdrawals', (ctx) => {
  const u = requireFemale(ctx);
  return { items: D.all('SELECT * FROM withdrawals WHERE user_id = ? ORDER BY id DESC LIMIT 60', u.id) };
});

/* ============================== KYC ============================== */
route('GET', '/api/kyc', (ctx) => {
  const u = requireUser(ctx);
  return {
    status: u.kyc_status,
    documents: D.all('SELECT id,user_id,nid_front,nid_back,face_front,face_left,face_right,status,note,created_at,reviewed_at FROM kyc WHERE user_id = ? ORDER BY id DESC LIMIT 5', u.id),
  };
});

route('POST', '/api/kyc', (ctx) => {
  const u = requireFemale(ctx);
  C.limit(ctx, 'kyc', 10, 3600e3);
  const b = ctx.body || {};
  const need = ['nid_front', 'nid_back', 'face_front', 'face_left', 'face_right'];
  for (const k of need) {
    const v = U.str(b[k], 300);
    if (!v || !(v.startsWith('/media/') || v.startsWith('https://'))) throw err(400, `Missing or invalid ${k.replace('_', ' ')} photo`);
  }
  const pending = D.get("SELECT id FROM kyc WHERE user_id = ? AND status IN ('pending')", u.id);
  if (pending) throw err(409, 'You already have a KYC submission under review');
  D.tx(() => {
    D.run(`INSERT INTO kyc(user_id,nid_front,nid_back,face_front,face_left,face_right,status,created_at)
      VALUES (?,?,?,?,?,?,'pending',?)`, u.id, ...need.map((k) => U.str(b[k], 300)), U.nowISO());
    D.run("UPDATE users SET kyc_status = 'pending' WHERE id = ?", u.id);
  });
  D.notify(u.id, 'KYC submitted', 'Your verification documents are under review.', 'kyc', '/#/kyc');
  return { status: 'pending' };
});

/* ============================== gifts ============================== */
route('GET', '/api/gifts/catalog', () => ({ items: D.all('SELECT * FROM gift_catalog WHERE is_active = 1 ORDER BY coins ASC') }));

route('POST', '/api/gifts/send', (ctx) => {
  const u = requireUser(ctx);
  const b = ctx.body || {};
  const to = D.get('SELECT * FROM users WHERE id = ? AND is_banned = 0', U.int(b.to_user_id));
  if (!to) throw err(404, 'Recipient not found');
  if (to.id === u.id) throw err(400, 'You cannot send a gift to yourself');
  if (to.gender !== 'female') throw err(403, 'Gifts can only be sent to female creators');
  const gift = D.get('SELECT * FROM gift_catalog WHERE key = ? AND is_active = 1', U.str(b.gift_key, 30));
  if (!gift) throw err(404, 'Gift not found');
  const qty = Math.min(Math.max(U.int(b.qty, 1), 1), 100);
  const cost = gift.coins * qty;
  const source = ['chat', 'reel', 'live', 'profile'].includes(b.source) ? b.source : 'profile';
  const id = D.tx(() => {
    const fresh = D.get('SELECT coins FROM users WHERE id = ?', u.id);
    if (fresh.coins < cost) throw err(400, 'Not enough coins. Please buy coins.');
    D.moveCoins(u.id, -cost, 'gift_sent', 'gift', { gift: gift.key, qty, to: to.id });
    const r = D.run(`INSERT INTO gifts(sender_id,receiver_id,gift_key,gift_name,emoji,qty,coins,payout_cents,converted,source,created_at)
      VALUES (?,?,?,?,?,?,?,?,0,?,?)`, u.id, to.id, gift.key, gift.name, gift.emoji, qty, cost, gift.payout_cents, source, U.nowISO());
    const giftId = Number(r.lastInsertRowid);
    D.notify(to.id, `${gift.emoji} Gift received`, `${u.name} sent you ${qty} × ${gift.name}.`, 'gift', '/#/gifts');
    return giftId;
  });
  return { id, gift: D.get('SELECT * FROM gifts WHERE id = ?', id), coins_left: D.get('SELECT coins FROM users WHERE id = ?', u.id).coins };
});

route('GET', '/api/gifts/received', (ctx) => {
  const u = requireFemale(ctx);
  const items = D.all('SELECT g.*, s.name AS sender_name, s.avatar_url AS sender_avatar FROM gifts g JOIN users s ON s.id = g.sender_id WHERE g.receiver_id = ? ORDER BY g.id DESC LIMIT 100', u.id);
  const unconverted = items.filter((g) => !g.converted);
  const totalCoins = items.reduce((a, g) => a + g.coins, 0);
  const convertible_cents = unconverted.reduce((a, g) => a + g.payout_cents * g.qty, 0);
  return { items, total_coins: totalCoins, total_gifts: items.length, convertible_cents, min_convert_coins: C.numSetting('gift_convert_min_coins', 100) };
});

route('POST', '/api/gifts/:id/convert', (ctx) => {
  const u = requireFemale(ctx);
  const gift = D.get('SELECT * FROM gifts WHERE id = ?', U.int(ctx.params.id));
  if (!gift) throw err(404, 'Gift not found');
  if (gift.receiver_id !== u.id) throw err(403, 'Not your gift');
  if (gift.converted) throw err(409, 'This gift has already been converted');
  const cents = gift.payout_cents * gift.qty;
  if (cents <= 0) throw err(400, 'This gift has no convertible value');
  D.tx(() => {
    const fresh = D.get('SELECT converted FROM gifts WHERE id = ?', gift.id);
    if (fresh.converted) throw err(409, 'This gift has already been converted');
    D.run('UPDATE gifts SET converted = 1 WHERE id = ?', gift.id);
    D.moveEarnings(u.id, cents, 'gift_convert', 'gift:' + gift.id, { gift: gift.gift_key, qty: gift.qty });
  });
  return { ok: true, earnings_cents: D.get('SELECT earnings_cents FROM users WHERE id = ?', u.id).earnings_cents };
});

/* ============================== calls ============================== */
function callOut(c, viewer) {
  const other = D.get('SELECT * FROM users WHERE id = ?', c.caller_id === viewer.id ? c.callee_id : c.caller_id);
  return {
    id: c.id, caller_id: c.caller_id, callee_id: c.callee_id, kind: c.kind, rate_coins: c.rate_coins,
    seconds: c.seconds, coins_spent: c.coins_spent, earnings_cents: c.earnings_cents, status: c.status,
    started_at: c.started_at, ended_at: c.ended_at, created_at: c.created_at,
    other: other ? C.publicUser(other) : null,
    is_caller: c.caller_id === viewer.id,
    signal: {
      offer: c.caller_id === viewer.id ? '' : C.safeJson(c.signal_offer, null),
      answer: c.caller_id === viewer.id ? C.safeJson(c.signal_answer, null) : null,
      ice_local: C.safeJson(c.signal_ice, []),
    },
  };
}

route('POST', '/api/calls', (ctx) => {
  if (!C.flag('feature_calls')) throw err(403, 'Calling is currently disabled');
  const u = requireUser(ctx);
  C.limit(ctx, 'call-start', 30, 600e3);
  const b = ctx.body || {};
  const kind = b.kind === 'video' ? 'video' : 'audio';
  const callee = D.get('SELECT * FROM users WHERE id = ? AND is_banned = 0', U.int(b.to_user_id));
  if (!callee) throw err(404, 'User not found');
  if (callee.id === u.id) throw err(400, 'You cannot call yourself');
  if (callee.gender !== 'female') throw err(403, 'Calls can only be placed to female creators');
  const rate = C.numSetting(kind === 'video' ? 'call_video_coins_per_sec' : 'call_audio_coins_per_sec', kind === 'video' ? 25 : 10);
  const minBal = C.numSetting('min_call_balance_coins', 50);
  if (u.coins < minBal) throw err(400, `Minimum ${minBal} coins required to start a call. Please buy coins.`);
  const active = D.get("SELECT id FROM calls WHERE caller_id = ? AND status IN ('ringing','active')", u.id);
  if (active) throw err(409, 'You already have an ongoing call');
  const r = D.run("INSERT INTO calls(caller_id,callee_id,kind,rate_coins,status,created_at) VALUES (?,?,?,?, 'ringing', ?)", u.id, callee.id, kind, rate, U.nowISO());
  const id = Number(r.lastInsertRowid);
  D.notify(callee.id, `${kind === 'video' ? 'Video' : 'Audio'} call`, `${u.name} is calling you.`, 'call', `/#/call/${kind}/${id}`);
  return { call: callOut(D.get('SELECT * FROM calls WHERE id = ?', id), u) };
});

route('GET', '/api/calls/history', (ctx) => {
  const u = requireUser(ctx);
  const rows = D.all('SELECT * FROM calls WHERE caller_id = ? OR callee_id = ? ORDER BY id DESC LIMIT 50', u.id, u.id);
  return { items: rows.map((c) => callOut(c, u)) };
});

route('GET', '/api/calls/:id', (ctx) => {
  const u = requireUser(ctx);
  const call = D.get('SELECT * FROM calls WHERE id = ?', U.int(ctx.params.id));
  if (!call) throw err(404, 'Call not found');
  if (call.caller_id !== u.id && call.callee_id !== u.id) throw err(403, 'Not your call');
  return { call: callOut(call, u), coins: D.get('SELECT coins FROM users WHERE id = ?', u.id).coins };
});

route('POST', '/api/calls/:id/accept', (ctx) => {
  const u = requireUser(ctx);
  const call = D.get('SELECT * FROM calls WHERE id = ?', U.int(ctx.params.id));
  if (!call) throw err(404, 'Call not found');
  if (call.callee_id !== u.id) throw err(403, 'Only the receiver can accept');
  if (call.status !== 'ringing') return { call: callOut(call, u) };
  D.run("UPDATE calls SET status = 'active', started_at = ? WHERE id = ?", U.nowISO(), call.id);
  return { call: callOut(D.get('SELECT * FROM calls WHERE id = ?', call.id), u) };
});

route('POST', '/api/calls/:id/reject', (ctx) => {
  const u = requireUser(ctx);
  const call = D.get('SELECT * FROM calls WHERE id = ?', U.int(ctx.params.id));
  if (!call) throw err(404, 'Call not found');
  if (call.callee_id !== u.id && call.caller_id !== u.id) throw err(403, 'Not your call');
  if (call.status === 'ringing') D.run("UPDATE calls SET status = 'rejected', ended_at = ? WHERE id = ?", U.nowISO(), call.id);
  return { call: callOut(D.get('SELECT * FROM calls WHERE id = ?', call.id), u) };
});

route('POST', '/api/calls/:id/signal', (ctx) => {
  const u = requireUser(ctx);
  const call = D.get('SELECT * FROM calls WHERE id = ?', U.int(ctx.params.id));
  if (!call) throw err(404, 'Call not found');
  if (call.caller_id !== u.id && call.callee_id !== u.id) throw err(403, 'Not your call');
  const b = ctx.body || {};
  if (b.offer !== undefined) D.run('UPDATE calls SET signal_offer = ? WHERE id = ?', JSON.stringify(b.offer), call.id);
  if (b.answer !== undefined) D.run('UPDATE calls SET signal_answer = ? WHERE id = ?', JSON.stringify(b.answer), call.id);
  if (Array.isArray(b.ice)) {
    const cur = C.safeJson(call.signal_ice, []);
    const merged = cur.concat(b.ice.map((x) => ({ ...x, from: u.id }))).slice(-40);
    D.run('UPDATE calls SET signal_ice = ? WHERE id = ?', JSON.stringify(merged), call.id);
  }
  return { ok: true };
});

/* ---- server-side per-second billing, authoritative ---- */
function settleCall(call) {
  if (call.status !== 'active' || !call.started_at) return D.get('SELECT * FROM calls WHERE id = ?', call.id);
  const elapsed = Math.floor((Date.now() - Date.parse(call.started_at)) / 1000) - call.seconds;
  if (elapsed <= 0) return call;
  const commission = C.numSetting('creator_commission_pct', 30) / 100;
  return D.tx(() => {
    const fresh = D.get('SELECT * FROM calls WHERE id = ?', call.id);
    if (fresh.status !== 'active') return fresh;
    const remaining = fresh.rate_coins * elapsed;
    const payer = D.get('SELECT coins FROM users WHERE id = ?', fresh.caller_id);
    const chargeable = Math.min(Math.max(remaining, 0), payer.coins);
    const secondsCharged = fresh.rate_coins > 0 ? Math.floor(chargeable / fresh.rate_coins) : elapsed;
    const cost = chargeable;
    const earn = Math.round(cost * C.coinUsd() * 100 * (1 - commission));
    if (cost > 0) {
      D.moveCoins(fresh.caller_id, -cost, 'call_charge', 'call:' + fresh.id, { kind: fresh.kind, seconds: secondsCharged });
      if (earn > 0) D.moveEarnings(fresh.callee_id, earn, fresh.kind === 'video' ? 'call_earn_video' : 'call_earn_audio', 'call:' + fresh.id, { seconds: secondsCharged });
    }
    const outOfCoins = payer.coins - cost < fresh.rate_coins * 2;
    D.run(`UPDATE calls SET seconds = seconds + ?, coins_spent = coins_spent + ?, earnings_cents = earnings_cents + ?,
           status = ?, ended_at = ? WHERE id = ?`,
      secondsCharged, cost, earn, outOfCoins ? 'ended' : 'active', outOfCoins ? U.nowISO() : fresh.ended_at, fresh.id);
    return D.get('SELECT * FROM calls WHERE id = ?', fresh.id);
  });
}

route('POST', '/api/calls/:id/tick', (ctx) => {
  const u = requireUser(ctx);
  const call = D.get('SELECT * FROM calls WHERE id = ?', U.int(ctx.params.id));
  if (!call) throw err(404, 'Call not found');
  if (call.caller_id !== u.id && call.callee_id !== u.id) throw err(403, 'Not your call');
  const settled = settleCall(call);
  return { call: callOut(settled, u), coins: D.get('SELECT coins FROM users WHERE id = ?', u.id).coins };
});

route('POST', '/api/calls/:id/end', (ctx) => {
  const u = requireUser(ctx);
  let call = D.get('SELECT * FROM calls WHERE id = ?', U.int(ctx.params.id));
  if (!call) throw err(404, 'Call not found');
  if (call.caller_id !== u.id && call.callee_id !== u.id) throw err(403, 'Not your call');
  if (call.status === 'active') {
    call = settleCall(call);
    D.run("UPDATE calls SET status = 'ended', ended_at = ? WHERE id = ?", U.nowISO(), call.id);
    call = D.get('SELECT * FROM calls WHERE id = ?', call.id);
  }
  return { call: callOut(call, u), coins: D.get('SELECT coins FROM users WHERE id = ?', u.id).coins };
});

/* ============================== referral ============================== */
route('GET', '/api/referral', (ctx) => {
  const u = requireUser(ctx);
  const rows = D.all('SELECT r.*, u.name AS referee_name, u.created_at AS joined_at FROM referrals r JOIN users u ON u.id = r.referee_id WHERE r.referrer_id = ? ORDER BY r.id DESC LIMIT 100', u.id);
  return {
    code: u.refer_code, link: `/signup?ref=${u.refer_code}`,
    reward_coins: C.numSetting('referral_reward_coins', 0), join_bonus_coins: C.numSetting('referral_join_coins', 0),
    total_referrals: rows.length, total_coins: rows.reduce((a, r) => a + r.reward_coins, 0), items: rows,
  };
});

route('POST', '/api/referral/convert', (ctx) => {
  const u = requireUser(ctx);
  const coins = U.int((ctx.body || {}).coins, 0);
  const bal = D.get('SELECT coins FROM users WHERE id = ?', u.id).coins;
  if (coins <= 0 || coins > bal) throw err(400, 'Invalid coin amount');
  if (u.gender !== 'female') throw err(403, 'Coin to balance conversion is available for female creators');
  const cents = C.coinsToCents(coins);
  D.tx(() => {
    D.moveCoins(u.id, -coins, 'referral_convert', 'convert', {});
    D.moveEarnings(u.id, cents, 'referral_income', 'convert', {});
  });
  return { ok: true, earnings_cents: D.get('SELECT earnings_cents FROM users WHERE id = ?', u.id).earnings_cents };
});

/* ============================== premium ============================== */
route('GET', '/api/premium', (ctx) => {
  const u = ctx.user;
  return {
    plans: D.all('SELECT * FROM premium_plans WHERE is_active = 1 ORDER BY sort ASC'),
    current: u ? { plan: u.premium_plan, until: u.premium_until, active: !!(u.premium_until && u.premium_until > U.nowISO()) } : null,
    coins: u ? u.coins : 0,
  };
});

route('POST', '/api/premium/subscribe', (ctx) => {
  if (!C.flag('feature_premium')) throw err(403, 'Premium is currently disabled');
  const u = requireUser(ctx);
  const plan = D.get('SELECT * FROM premium_plans WHERE key = ? AND is_active = 1', U.str((ctx.body || {}).plan_key, 30));
  if (!plan) throw err(404, 'Plan not found');
  if (plan.price_coins <= 0) throw err(400, 'Plan price is not configured');
  if (u.coins < plan.price_coins) throw err(400, 'Not enough coins for this plan');
  const base = u.premium_until && u.premium_until > U.nowISO() ? new Date(u.premium_until) : new Date();
  const ends = new Date(base.getTime() + plan.duration_days * 864e5).toISOString();
  D.tx(() => {
    D.moveCoins(u.id, -plan.price_coins, 'premium', plan.key, { days: plan.duration_days });
    D.run('UPDATE users SET premium_plan = ?, premium_until = ? WHERE id = ?', plan.key, ends, u.id);
    D.run('INSERT INTO subscriptions(user_id,plan_key,started_at,ends_at,is_active) VALUES (?,?,?,?,1)', u.id, plan.key, U.nowISO(), ends);
  });
  D.notify(u.id, 'Premium activated', `${plan.name} plan is active until ${ends.slice(0, 10)}.`, 'premium', '/#/premium');
  return { ok: true, plan: plan.key, until: ends };
});

/* ============================== boost ============================== */
route('POST', '/api/posts/:id/boost', (ctx) => {
  const u = requireFemale(ctx);
  const post = D.get('SELECT * FROM posts WHERE id = ?', U.int(ctx.params.id));
  if (!post) throw err(404, 'Post not found');
  if (post.user_id !== u.id) throw err(403, 'You can only boost your own post');
  if (!C.flag('feature_boost')) throw err(403, 'Boost is currently disabled');
  // packages: 1 = boost_pkg1_coins/boost_pkg1_hours, 2, 3; falls back to legacy single settings
  const pkg = U.int((ctx.body || {}).package, 0);
  let cost = C.numSetting('boost_cost_coins', 100);
  let hours = C.numSetting('boost_hours', 24);
  if (pkg >= 1 && pkg <= 3) {
    cost = C.numSetting(`boost_pkg${pkg}_coins`, cost);
    hours = C.numSetting(`boost_pkg${pkg}_hours`, hours);
  }
  if (!(cost > 0) || !(hours > 0)) throw err(400, 'Boost package is not configured');
  if (u.coins < cost) throw err(400, `Boost costs ${cost} coins. Please buy coins.`);
  const ends = new Date(Date.now() + hours * 3600e3).toISOString();
  D.tx(() => {
    D.moveCoins(u.id, -cost, 'boost', 'post:' + post.id, { hours });
    D.run('INSERT INTO boosts(post_id,user_id,coins_spent,starts_at,ends_at,is_active) VALUES (?,?,?,?,?,1)', post.id, u.id, cost, U.nowISO(), ends);
  });
  return { ok: true, until: ends, cost, hours };
});
