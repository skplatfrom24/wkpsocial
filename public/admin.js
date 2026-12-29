'use strict';
/* SKP Admin Panel — /admin6126 (plain ES2019, no build step) */
(function () {
  const root = document.getElementById('adm-root');
  const modalHost = document.getElementById('adm-modal');
  const S = { admin: null, modules: null, nav: 'dashboard' };

  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = (c) => '$' + (Number(c || 0) / 100).toFixed(2);
  const taka = (m) => '৳' + (Number(m || 0) / 100).toFixed(2);

  let toastTimer = null;
  function toast(msg, bad) {
    let el = document.querySelector('.adm-toast');
    if (!el) { el = document.createElement('div'); document.body.appendChild(el); }
    el.className = 'adm-toast' + (bad ? ' bad' : '');
    el.textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.remove(); }, 4200);
  }

  async function api(url, method, body) {
    const opts = { method: method || 'GET', credentials: 'same-origin', headers: {} };
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    const res = await fetch(url, opts);
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const err = new Error((data && data.error) || ('Request failed (' + res.status + ')'));
      err.status = res.status;
      return Promise.reject(err);
    }
    return data;
  }

  /* ============================== shared UI helpers ============================== */
  function cell(r, k) {
    const v = r[k];
    if (v === null || v === undefined || v === '') return '<span class="adm-muted">—</span>';
    if (typeof v === 'object') return esc(JSON.stringify(v).slice(0, 180));
    if (k.endsWith('_cents')) return esc(money(v)) + ' <span class="adm-muted">(' + esc(v) + ')</span>';
    if (k.endsWith('_minor')) return esc(taka(v)) + ' <span class="adm-muted">(' + esc(v) + ')</span>';
    if (k === 'created_at' || k.endsWith('_at') || k === 'last_login' || k === 'joined_at') return esc(String(v).replace('T', ' ').slice(0, 16));
    if (k === 'is_active' || k === 'is_banned' || k === 'converted' || k === 'is_read') return tag(String(v) === '1' || v === true ? 'yes' : 'no', String(v) === '1' || v === true ? 'ok' : '');
    if (k === 'status' || k === 'kyc_status') return tag(String(v), statusTone(String(v)));
    return esc(String(v));
  }
  function tag(text, tone) { return '<span class="adm-tag ' + (tone || '') + '">' + esc(text) + '</span>'; }
  function statusTone(v) {
    if (['approved', 'paid', 'published', 'delivered', 'accepted', 'active', 'live', 'resolved', 'answered', 'confirmed'].includes(v)) return 'ok';
    if (['pending', 'placed', 'packed', 'shipped', 'ringing', 'hidden', 'open', 'dismissed', 'rejected'].includes(v)) return 'warn';
    if (['banned', 'removed', 'cancelled', 'failed', 'rejected'].includes(v)) return 'bad';
    return 'info';
  }
  function autoCols(rows) {
    const skip = /^(password_hash|signal_offer|signal_answer|signal_ice|meta|body|description)$/;
    const keys = Object.keys(rows[0] || {}).filter((k) => !skip.test(k)).slice(0, 9);
    return keys.map((k) => ({ key: k }));
  }
  function tableHtml(rows, cols, actionFn, actionLabel) {
    if (!rows || !rows.length) return '<div class="adm-empty">No records yet</div>';
    const list = (cols && cols.length) ? cols : autoCols(rows);
    let h = '<div class="adm-tablewrap"><table class="adm"><thead><tr>';
    h += list.map((c) => '<th>' + esc(c.label || c.key.replace(/_/g, ' ')) + '</th>').join('');
    if (actionFn) h += '<th>' + esc(actionLabel || 'Actions') + '</th>';
    h += '</tr></thead><tbody>';
    for (const r of rows) {
      h += '<tr>' + list.map((c) => '<td>' + (c.render ? c.render(r) : cell(r, c.key)) + '</td>').join('');
      if (actionFn) h += '<td>' + actionFn(r) + '</td>';
      h += '</tr>';
    }
    return h + '</tbody></table></div>';
  }
  function bindActs(scopeEl, actions) {
    scopeEl.querySelectorAll('[data-act]').forEach((b) => {
      b.addEventListener('click', (ev) => {
        ev.preventDefault();
        const fn = actions[b.dataset.act];
        if (fn) fn(b.dataset.id, b);
      });
    });
  }
  function closeModal() { modalHost.innerHTML = ''; }

  /* generic form modal: fields = [{k,label,type,value,options,placeholder}] */
  function formModal(title, fields, submitLabel) {
    return new Promise((resolve) => {
      const html = fields.map((f) => {
        const val = f.value === undefined || f.value === null ? '' : f.value;
        let input;
        if (f.type === 'textarea') input = '<textarea name="' + esc(f.k) + '" placeholder="' + esc(f.placeholder || '') + '">' + esc(val) + '</textarea>';
        else if (f.type === 'select') input = '<select name="' + esc(f.k) + '">' + (f.options || []).map((o) => {
          const ov = typeof o === 'object' ? o.value : o; const ol = typeof o === 'object' ? o.label : o;
          return '<option value="' + esc(ov) + '"' + (String(ov) === String(val) ? ' selected' : '') + '>' + esc(ol) + '</option>';
        }).join('') + '</select>';
        else if (f.type === 'bool') input = '<select name="' + esc(f.k) + '"><option value="1"' + (String(val) === '1' || val === true ? ' selected' : '') + '>Yes</option><option value="0"' + (String(val) === '0' || val === false ? ' selected' : '') + '>No</option></select>';
        else input = '<input name="' + esc(f.k) + '" type="' + (f.type === 'number' ? 'number' : 'text') + '" step="any" value="' + esc(val) + '" placeholder="' + esc(f.placeholder || '') + '">';
        return '<label class="adm-field">' + esc(f.label || f.k) + input + (f.hint ? '<span class="adm-muted" style="font-weight:500">' + esc(f.hint) + '</span>' : '') + '</label>';
      }).join('');
      modalHost.innerHTML = '<div class="adm-modal"><div class="adm-modal-card"><h3>' + esc(title) + '</h3>' +
        '<form id="adm-mform"><div class="adm-formgrid">' + html + '</div>' +
        '<div class="adm-row" style="margin-top:16px;justify-content:flex-end">' +
        '<button type="button" class="adm-btn ghost" id="adm-mcancel">Cancel</button>' +
        '<button type="submit" class="adm-btn primary">' + esc(submitLabel || 'Save') + '</button></div></form></div></div>';
      modalHost.querySelector('#adm-mcancel').addEventListener('click', () => { closeModal(); resolve(null); });
      modalHost.querySelector('#adm-mform').addEventListener('submit', (ev) => {
        ev.preventDefault();
        const fd = new FormData(ev.target);
        const out = {};
        fields.forEach((f) => {
          const raw = fd.get(f.k);
          if (f.type === 'number') out[f.k] = raw === '' || raw === null ? undefined : Number(raw);
          else if (f.type === 'bool') out[f.k] = Number(raw);
          else out[f.k] = raw === null ? '' : String(raw);
        });
        closeModal();
        resolve(out);
      });
    });
  }
  function confirmModal(title, message, okLabel) {
    return new Promise((resolve) => {
      modalHost.innerHTML = '<div class="adm-modal"><div class="adm-modal-card"><h3>' + esc(title) + '</h3><p style="font-size:13.5px;color:#4b3a6b">' + esc(message) + '</p>' +
        '<div class="adm-row" style="justify-content:flex-end;margin-top:14px"><button class="adm-btn ghost" id="adm-ccancel">Cancel</button><button class="adm-btn bad" id="adm-cok">' + esc(okLabel || 'Confirm') + '</button></div></div></div>';
      modalHost.querySelector('#adm-ccancel').addEventListener('click', () => { closeModal(); resolve(false); });
      modalHost.querySelector('#adm-cok').addEventListener('click', () => { closeModal(); resolve(true); });
    });
  }
  function loading(el) { el.innerHTML = '<div class="adm-empty">Loading…</div>'; }
  function fail(el, e) {
    el.innerHTML = '<div class="adm-card"><div class="adm-empty">' + (e.status === 403 ? '🔒 Your admin role does not include permission for this module.' : esc(e.message)) + '</div></div>';
  }

  /* ============================== AUTH ============================== */
  function renderLogin(msg) {
    root.innerHTML = '<div class="adm-login"><div class="adm-login-card">' +
      '<img id="adm-login-logo" alt="SKP" style="display:none;max-height:54px;margin-bottom:8px">' +
      '<div class="adm-logo" id="adm-login-mark">SKP</div>' +
      '<h1>SKP Admin</h1><p class="sub">Shahin Khan Platform — secure control panel</p>' +
      '<form id="adm-login-form" style="display:flex;flex-direction:column;gap:12px">' +
      '<label class="adm-field">Username / Login ID<input name="username" autocomplete="username" required placeholder="Admin login ID"></label>' +
      '<label class="adm-field">Password<input name="password" type="password" autocomplete="current-password" required placeholder="Password"></label>' +
      (msg ? '<div style="font-size:12.5px;color:#b91c1c;font-weight:600">' + esc(msg) + '</div>' : '') +
      '<button class="adm-btn primary" type="submit" style="justify-content:center;padding:11px">Sign in securely</button>' +
      '</form><p class="sub" style="margin:16px 0 0;font-size:11.5px">Protected area · all sign-in attempts are audited.</p></div></div>';
    const form = root.querySelector('#adm-login-form');
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const btn = form.querySelector('button'); btn.disabled = true; btn.textContent = 'Signing in…';
      try {
        const fd = new FormData(form);
        const data = await api('/api/admin/login', 'POST', { username: String(fd.get('username') || '').trim(), password: String(fd.get('password') || '') });
        S.admin = data.admin; S.modules = data.modules;
        if (S.admin && S.admin.must_change_password) renderChangePassword(false);
        else renderApp();
      } catch (e) { renderLogin(e.message); }
    });
    // optional logo from public config
    fetch('/api/config').then((r) => r.json()).then((c) => {
      const logo = c && c.app && (c.app.login_logo_url || c.app.logo_url);
      if (!logo) return;
      const img = root.querySelector('#adm-login-logo');
      if (!img) return;
      img.onload = () => { img.style.display = 'block'; const mk = root.querySelector('#adm-login-mark'); if (mk) mk.style.display = 'none'; };
      img.src = logo;
    }).catch(() => {});
  }

  function renderChangePassword(forced) {
    root.innerHTML = '<div class="adm-login"><div class="adm-login-card">' +
      '<div class="adm-logo">SKP</div><h1>Change Password</h1>' +
      '<p class="sub">' + (forced === false ? 'For security, set a new password before using the admin panel.' : 'Set a new admin password.') + '</p>' +
      '<form id="adm-pw-form" style="display:flex;flex-direction:column;gap:12px">' +
      '<label class="adm-field">Current password<input name="current_password" type="password" autocomplete="current-password" required></label>' +
      '<label class="adm-field">New password<input name="new_password" type="password" autocomplete="new-password" required minlength="8" placeholder="Min 8 chars, letters + numbers"></label>' +
      '<label class="adm-field">Confirm new password<input name="confirm" type="password" autocomplete="new-password" required minlength="8"></label>' +
      '<div id="adm-pw-err" style="font-size:12.5px;color:#b91c1c;font-weight:600;display:none"></div>' +
      '<button class="adm-btn primary" type="submit" style="justify-content:center;padding:11px">Save new password</button>' +
      '</form></div></div>';
    const form = root.querySelector('#adm-pw-form');
    form.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(form);
      const errBox = root.querySelector('#adm-pw-err');
      const np = String(fd.get('new_password') || ''); const np2 = String(fd.get('confirm') || '');
      if (np !== np2) { errBox.textContent = 'New passwords do not match'; errBox.style.display = 'block'; return; }
      const btn = form.querySelector('button'); btn.disabled = true; btn.textContent = 'Saving…';
      try {
        await api('/api/admin/password', 'POST', { current_password: String(fd.get('current_password') || ''), new_password: np });
        if (S.admin) S.admin.must_change_password = false;
        renderApp();
        toast('Password updated');
      } catch (e) {
        errBox.textContent = e.message; errBox.style.display = 'block';
        btn.disabled = false; btn.textContent = 'Save new password';
      }
    });
  }

  /* ============================== SHELL ============================== */
  const GROUPS = ['Overview', 'People', 'Money', 'Content', 'Growth', 'Commerce', 'Support', 'System'];
  const PANELS = [];
  function def(key, group, title, icon, render) { PANELS.push({ key: key, group: group, title: title, icon: icon, render: render }); }

  function renderApp() {
    let navHtml = '';
    GROUPS.forEach((g) => {
      const items = PANELS.filter((p) => p.group === g);
      if (!items.length) return;
      navHtml += '<div class="grp">' + esc(g) + '</div>';
      items.forEach((p) => { navHtml += '<button data-nav="' + p.key + '"><span>' + p.icon + '</span>' + esc(p.title) + '</button>'; });
    });
    root.innerHTML = '<div class="adm-shell">' +
      '<aside class="adm-side" id="adm-side"><div class="adm-brand"><div class="adm-logo" style="width:42px;height:42px;border-radius:13px;font-size:15px">SKP</div><div><b>SKP Admin</b><small>Shahin Khan Platform</small></div></div>' +
      '<nav class="adm-nav" id="adm-nav">' + navHtml + '</nav>' +
      '<div class="adm-side-foot"><div>' + esc(S.admin.username) + '<br><span style="opacity:.7">' + esc(S.admin.role) + '</span></div>' +
      '<div class="adm-row"><button class="adm-btn sm" id="adm-pw-btn" style="background:rgba(255,255,255,.14);color:#fff">Change password</button>' +
      '<button class="adm-btn sm" id="adm-logout" style="background:rgba(255,255,255,.14);color:#fff">Logout</button></div></div></aside>' +
      '<div class="adm-main"><header class="adm-top"><button class="adm-burger" id="adm-burger">☰</button><h2 id="adm-title">Dashboard</h2>' +
      '<span class="pill">' + esc(S.admin.username) + ' · ' + esc(S.admin.role) + '</span></header>' +
      '<div class="adm-body" id="adm-body"></div></div></div>';
    root.querySelector('#adm-logout').addEventListener('click', async () => {
      try { await api('/api/admin/logout', 'POST', {}); } catch (e) {}
      S.admin = null; renderLogin();
    });
    root.querySelector('#adm-pw-btn').addEventListener('click', () => { closeModal(); renderChangePassword(true); });
    const side = root.querySelector('#adm-side');
    root.querySelector('#adm-burger').addEventListener('click', () => side.classList.toggle('open'));
    root.querySelector('#adm-nav').addEventListener('click', (ev) => {
      const b = ev.target.closest('[data-nav]');
      if (!b) return;
      S.nav = b.dataset.nav;
      side.classList.remove('open');
      openPanel();
    });
    openPanel();
  }

  function openPanel() {
    const p = PANELS.find((x) => x.key === S.nav) || PANELS[0];
    root.querySelectorAll('#adm-nav button').forEach((b) => b.classList.toggle('on', b.dataset.nav === p.key));
    root.querySelector('#adm-title').textContent = p.icon + ' ' + p.title;
    const el = root.querySelector('#adm-body');
    closeModal();
    loading(el);
    Promise.resolve().then(() => p.render(el)).catch((e) => fail(el, e));
  }
  function refresh() { openPanel(); }

  /* ============================== readable column sets ============================== */
  const COLS = {
    transactions: [{ key: 'id', label: '#' }, { key: 'user_id' }, { key: 'user_name' }, { key: 'type' }, { key: 'currency' }, { key: 'amount' }, { key: 'note' }, { key: 'created_at' }],
    calls: [{ key: 'id', label: '#' }, { key: 'caller_name' }, { key: 'callee_name' }, { key: 'kind' }, { key: 'rate_coins' }, { key: 'seconds' }, { key: 'coins_spent' }, { key: 'earnings_cents' }, { key: 'status' }, { key: 'created_at' }],
    gifts: [{ key: 'id', label: '#' }, { key: 'sender_name' }, { key: 'receiver_name' }, { key: 'gift_name' }, { key: 'qty' }, { key: 'coins' }, { key: 'payout_cents' }, { key: 'converted' }, { key: 'source' }, { key: 'created_at' }],
    video_views: [{ key: 'id', label: '#' }, { key: 'post_id' }, { key: 'type' }, { key: 'viewer_name' }, { key: 'earned_cents' }, { key: 'created_at' }],
    live: [{ key: 'id', label: '#' }, { key: 'host_name' }, { key: 'title' }, { key: 'status' }, { key: 'viewers' }, { key: 'coins_earned' }, { key: 'started_at' }, { key: 'ended_at' }],
    game_plays: [{ key: 'id', label: '#' }, { key: 'user_name' }, { key: 'game_key' }, { key: 'stake_coins' }, { key: 'win_coins' }, { key: 'result' }, { key: 'created_at' }],
    boosts: [{ key: 'id', label: '#' }, { key: 'user_name' }, { key: 'post_id' }, { key: 'post_type' }, { key: 'coins_spent' }, { key: 'ends_at' }, { key: 'is_active' }],
    referrals: [{ key: 'id', label: '#' }, { key: 'referrer_name' }, { key: 'referee_name' }, { key: 'reward_coins' }, { key: 'joined_at' }],
    subscriptions: [{ key: 'id', label: '#' }, { key: 'user_name' }, { key: 'plan_key' }, { key: 'started_at' }, { key: 'ends_at' }, { key: 'is_active' }],
    audit: [{ key: 'id', label: '#' }, { key: 'actor' }, { key: 'action' }, { key: 'target_type' }, { key: 'target_id' }, { key: 'created_at' }],
    notifications: [{ key: 'id', label: '#' }, { key: 'user_name' }, { key: 'title' }, { key: 'body' }, { key: 'type' }, { key: 'is_read' }, { key: 'created_at' }],
    orders: [{ key: 'id', label: '#' }, { key: 'user_name' }, { key: 'total_minor', label: 'Total (BDT)' }, { key: 'payment_method' }, { key: 'status' }, { key: 'address' }, { key: 'created_at' }],
    tickets: [{ key: 'id', label: '#' }, { key: 'user_name' }, { key: 'subject' }, { key: 'message' }, { key: 'status' }, { key: 'reply' }, { key: 'created_at' }],
    reports: [{ key: 'id', label: '#' }, { key: 'reporter_name' }, { key: 'target_type' }, { key: 'target_id' }, { key: 'reason' }, { key: 'status' }, { key: 'created_at' }],
    deposits: [{ key: 'id', label: '#' }, { key: 'user_id' }, { key: 'user_name' }, { key: 'method' }, { key: 'currency' }, { key: 'amount_minor', label: 'Amount' }, { key: 'coins' }, { key: 'trx_id' }, { key: 'status' }, { key: 'created_at' }],
    withdrawals: [{ key: 'id', label: '#' }, { key: 'user_id' }, { key: 'user_name' }, { key: 'amount_cents', label: 'Amount' }, { key: 'fee_cents', label: 'Fee' }, { key: 'net_cents', label: 'Net' }, { key: 'method' }, { key: 'account' }, { key: 'status' }, { key: 'created_at' }],
    kyc: [{ key: 'id', label: '#' }, { key: 'user_name' }, { key: 'user_id' }, { key: 'nid_front', label: 'NID front' }, { key: 'status' }, { key: 'note' }, { key: 'created_at' }],
    posts: [{ key: 'id', label: '#' }, { key: 'author_name' }, { key: 'author_gender', label: 'Gender' }, { key: 'type' }, { key: 'body' }, { key: 'status' }, { key: 'likes_count' }, { key: 'views_count' }, { key: 'created_at' }],
    users: [{ key: 'id', label: '#' }, { key: 'name' }, { key: 'gender' }, { key: 'email' }, { key: 'phone' }, { key: 'level' }, { key: 'coins' }, { key: 'earnings_cents' }, { key: 'kyc_status' }, { key: 'is_banned', label: 'banned' }, { key: 'online' }, { key: 'created_at' }]
  };

  function imgLink(url, label) {
    if (!url) return '<span class="adm-muted">—</span>';
    const u = String(url);
    if (!/^(\/media\/|https:\/\/)/.test(u)) return esc(u);
    return '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(label || 'view') + '</a>';
  }

  /* ============================== simple list panel ============================== */
  function listPanel(apiPath, cols) {
    return async function (el) {
      el.innerHTML = '<div class="adm-card"><div id="adm-lb"><div class="adm-empty">Loading…</div></div></div>';
      const box = el.querySelector('#adm-lb');
      try {
        const data = await api('/api/admin/' + apiPath);
        box.innerHTML = tableHtml(data.items || [], cols);
      } catch (e) { if (e.status === 403) throw e; box.innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>'; }
    };
  }

  /* ============================== DASHBOARD ============================== */
  async function renderDashboard(el) {
    const d = await api('/api/admin/stats');
    const u = d.users || {}, c = d.content || {}, f = d.finance || {}, m = d.moderation || {}, cm = d.commerce || {};
    const stat = (k, v, n) => '<div class="adm-stat"><div class="k">' + esc(k) + '</div><div class="v">' + esc(v) + '</div>' + (n ? '<div class="n">' + esc(n) + '</div>' : '') + '</div>';
    el.innerHTML =
      '<div class="adm-card"><h3>Users</h3><div class="adm-grid">' +
      stat('Total users', u.total || 0, 'Male ' + (u.male || 0) + ' · Female ' + (u.female || 0)) +
      stat('Online now', u.online || 0, 'Banned: ' + (u.banned || 0)) +
      stat('Posts', c.posts || 0, 'Reels ' + (c.reels || 0) + ' · Hidden ' + (c.hidden || 0)) +
      stat('Live now', c.live || 0) + '</div></div>' +
      '<div class="adm-card"><h3>Finance</h3><div class="adm-grid">' +
      stat('Coins in circulation', f.coins_circulating || 0) +
      stat('Creator balances', money(f.earnings_pending_cents), 'Pending withdraw ' + money(f.pending_withdraw_cents)) +
      stat('Pending deposits', f.pending_deposits || 0, (f.pending_deposit_coins || 0) + ' coins awaiting approval') +
      stat('Pending withdrawals', f.pending_withdrawals || 0, 'Paid total ' + money(f.paid_withdraw_cents)) +
      stat('Deposits total', f.deposits_total || 0) + '</div></div>' +
      '<div class="adm-card"><h3>Moderation & Commerce</h3><div class="adm-grid">' +
      stat('KYC pending', m.kyc_pending || 0) + stat('Open reports', m.reports_open || 0) +
      stat('Open tickets', m.tickets_open || 0) + stat('Calls total', m.calls_total || 0) +
      stat('Products', cm.products || 0) + stat('Orders', cm.orders || 0, 'Placed ' + (cm.orders_placed || 0) + ' · Pending deposits ' + (f.pending_deposits || 0)) + '</div></div>' +
      '<div class="adm-card"><h3>Recent users</h3>' + tableHtml(d.recent_users || [], COLS.users.slice(0, 9)) + '</div>' +
      '<div class="adm-card"><h3>Recent deposits</h3>' + tableHtml(d.recent_deposits || [], COLS.deposits) + '</div>' +
      '<div class="adm-row">' +
      '<button class="adm-btn" data-act="go" data-id="users">👥 Manage users</button>' +
      '<button class="adm-btn" data-act="go" data-id="deposits">💳 Deposits</button>' +
      '<button class="adm-btn" data-act="go" data-id="withdrawals">🏦 Withdrawals</button>' +
      '<button class="adm-btn" data-act="go" data-id="kyc">🪪 KYC</button>' +
      '<button class="adm-btn" data-act="go" data-id="settings">⚙️ Settings</button></div>';
    bindActs(el, { go: (id) => { S.nav = id; openPanel(); } });
  }

  /* ============================== USERS ============================== */
  async function openUserModal(id) {
    let d;
    try { d = await api('/api/admin/users/' + id); } catch (e) { toast(e.message, true); return; }
    const u = d.user || {};
    const kv = (k, v) => '<b>' + esc(k) + '</b><span>' + (v === null || v === undefined || v === '' ? '—' : esc(String(v))) + '</span>';
    modalHost.innerHTML = '<div class="adm-modal"><div class="adm-modal-card"><h3>👤 ' + esc(u.name || ('User #' + id)) + '</h3>' +
      '<div class="adm-kv">' + kv('ID', u.id) + kv('Gender', u.gender) + kv('Email', u.email) + kv('Phone', u.phone) + kv('Coins', u.coins) +
      kv('Earnings', money(u.earnings_cents)) + kv('KYC', u.kyc_status) + kv('Level', u.level) + kv('Premium', (u.premium_plan || '—') + (u.premium_until ? ' until ' + String(u.premium_until).slice(0, 10) : '')) +
      kv('Referral code', u.refer_code) + kv('Banned', String(u.is_banned) === '1' ? 'YES' : 'No') + kv('Joined', u.created_at) + '</div>' +
      '<div class="adm-row" style="margin-top:12px">' +
      '<button class="adm-btn sm" data-uact="coins">± Coins</button>' +
      '<button class="adm-btn sm" data-uact="level">Set level</button>' +
      '<button class="adm-btn sm" data-uact="kyc">Set KYC</button>' +
      '<button class="adm-btn sm ' + (String(u.is_banned) === '1' ? 'ok' : 'bad') + '" data-uact="ban">' + (String(u.is_banned) === '1' ? 'Unban user' : 'Ban user') + '</button>' +
      '<button class="adm-btn ghost sm" data-uact="close">Close</button></div>' +
      '<h3 style="margin-top:16px;font-size:14px">Transactions</h3>' + tableHtml(d.transactions || [], COLS.transactions) +
      '<h3 style="margin-top:14px;font-size:14px">Posts</h3>' + tableHtml(d.posts || [], [{ key: 'id', label: '#' }, { key: 'type' }, { key: 'body' }, { key: 'status' }, { key: 'created_at' }]) +
      '<h3 style="margin-top:14px;font-size:14px">KYC submissions</h3>' + tableHtml(d.kyc || [], [{ key: 'id', label: '#' }, { key: 'status' }, { key: 'note' }, { key: 'created_at' }]) +
      '</div></div>';
    modalHost.querySelectorAll('[data-uact]').forEach((b) => {
      b.addEventListener('click', async () => {
        const act = b.dataset.uact;
        if (act === 'close') return closeModal();
        try {
          if (act === 'ban') {
            const willBan = String(u.is_banned) !== '1';
            if (!(await confirmModal(willBan ? 'Ban user' : 'Unban user', (willBan ? 'Ban ' : 'Unban ') + (u.name || 'this user') + '?', willBan ? 'Ban' : 'Unban'))) return openUserModal(id);
            await api('/api/admin/users/' + id, 'PATCH', { is_banned: willBan ? 1 : 0 });
            toast(willBan ? 'User banned' : 'User unbanned'); refresh(); return openUserModal(id);
          }
          if (act === 'level') {
            const v = await formModal('Set user level', [{ k: 'level', label: 'Level (1–99)', type: 'number', value: u.level || 1 }], 'Update');
            if (!v) return openUserModal(id);
            await api('/api/admin/users/' + id, 'PATCH', { level: v.level });
            toast('Level updated'); refresh(); return openUserModal(id);
          }
          if (act === 'kyc') {
            const v = await formModal('Set KYC status', [{ k: 'kyc_status', label: 'KYC status', type: 'select', value: u.kyc_status || 'none', options: ['none', 'pending', 'approved', 'rejected'] }], 'Update');
            if (!v) return openUserModal(id);
            await api('/api/admin/users/' + id, 'PATCH', { kyc_status: v.kyc_status });
            toast('KYC status updated'); refresh(); return openUserModal(id);
          }
          if (act === 'coins') {
            const v = await formModal('Adjust coins for ' + (u.name || 'user'), [
              { k: 'delta', label: 'Coins (+ add / − deduct)', type: 'number', value: 0, hint: 'Current balance: ' + (u.coins || 0) + ' coins' },
              { k: 'note', label: 'Reason / note', type: 'text', value: '' }
            ], 'Apply');
            if (!v) return openUserModal(id);
            const res = await api('/api/admin/users/' + id + '/coins', 'POST', { delta: v.delta, note: v.note });
            toast('Coins updated — new balance: ' + res.coins); refresh(); return openUserModal(id);
          }
        } catch (e) { toast(e.message, true); }
      });
    });
  }

  async function renderUsers(el) {
    const st = { q: '', gender: '', kyc: '' };
    async function load() {
      const qs = [];
      if (st.q) qs.push('q=' + encodeURIComponent(st.q));
      if (st.gender) qs.push('gender=' + st.gender);
      if (st.kyc) qs.push('kyc=' + st.kyc);
      const data = await api('/api/admin/users' + (qs.length ? '?' + qs.join('&') : ''));
      const rows = data.items || [];
      const box = el.querySelector('#adm-users-body');
      box.innerHTML = '<div class="adm-muted" style="margin-bottom:8px">' + esc(rows.length) + ' user(s) shown</div>' +
        tableHtml(rows, COLS.users, (r) => '<button class="adm-btn sm primary" data-act="view" data-id="' + esc(r.id) + '">View / Manage</button>');
      bindActs(box, { view: (id) => openUserModal(id) });
    }
    el.innerHTML = '<div class="adm-card"><h3>Users</h3><div class="adm-toolbar">' +
      '<input id="u-q" placeholder="Search name / email / phone / id">' +
      '<select id="u-g"><option value="">All genders</option><option value="female">Female</option><option value="male">Male</option></select>' +
      '<select id="u-k"><option value="">Any KYC</option><option value="none">No KYC</option><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option></select>' +
      '<button class="adm-btn primary" id="u-go">Search</button></div><div id="adm-users-body"><div class="adm-empty">Loading…</div></div></div>';
    const go = () => { st.q = el.querySelector('#u-q').value.trim(); st.gender = el.querySelector('#u-g').value; st.kyc = el.querySelector('#u-k').value; load().catch((e) => { el.querySelector('#adm-users-body').innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>'; }); };
    el.querySelector('#u-go').addEventListener('click', go);
    el.querySelector('#u-q').addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); go(); } });
    await load();
  }

  /* ============================== KYC ============================== */
  async function renderKyc(el) {
    const st = { status: 'pending' };
    async function load() {
      const data = await api('/api/admin/kyc' + (st.status ? '?status=' + st.status : ''));
      const box = el.querySelector('#adm-kyc-body');
      const rows = data.items || [];
      const cols = [
        { key: 'id', label: '#' }, { key: 'user_id' }, { key: 'user_name' }, { key: 'status' },
        { key: 'nid_front', label: 'NID front', render: (r) => imgLink(r.nid_front, 'NID front') },
        { key: 'nid_back', label: 'NID back', render: (r) => imgLink(r.nid_back, 'NID back') },
        { key: 'face_front', label: 'Face front', render: (r) => imgLink(r.face_front, 'Face front') },
        { key: 'face_left', label: 'Face left', render: (r) => imgLink(r.face_left, 'Face left') },
        { key: 'face_right', label: 'Face right', render: (r) => imgLink(r.face_right, 'Face right') },
        { key: 'created_at' }
      ];
      box.innerHTML = tableHtml(rows, cols, (r) => r.status === 'pending'
        ? '<div class="adm-row"><button class="adm-btn sm ok" data-act="approve" data-id="' + esc(r.id) + '">Approve</button><button class="adm-btn sm bad" data-act="reject" data-id="' + esc(r.id) + '">Reject</button></div>'
        : '<span class="adm-muted">' + esc(r.note || 'Reviewed') + '</span>');
      bindActs(box, {
        approve: async (id) => {
          const v = await formModal('Approve KYC #' + id, [{ k: 'note', label: 'Note (optional)', type: 'text', value: '' }], 'Approve');
          if (!v) return;
          try { await api('/api/admin/kyc/' + id + '/approve', 'POST', { note: v.note }); toast('KYC approved'); load(); } catch (e) { toast(e.message, true); }
        },
        reject: async (id) => {
          const v = await formModal('Reject KYC #' + id, [{ k: 'note', label: 'Reason for rejection', type: 'textarea', value: '' }], 'Reject');
          if (!v) return;
          try { await api('/api/admin/kyc/' + id + '/reject', 'POST', { note: v.note }); toast('KYC rejected'); load(); } catch (e) { toast(e.message, true); }
        }
      });
    }
    el.innerHTML = '<div class="adm-card"><h3>KYC Verification Requests</h3><div class="adm-toolbar">' +
      '<select id="kyc-st"><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="">All</option></select>' +
      '<button class="adm-btn primary" id="kyc-go">Load</button></div><div id="adm-kyc-body"><div class="adm-empty">Loading…</div></div></div>';
    const go = () => { st.status = el.querySelector('#kyc-st').value; load().catch((e) => { el.querySelector('#adm-kyc-body').innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>'; }); };
    el.querySelector('#kyc-go').addEventListener('click', go);
    el.querySelector('#kyc-st').addEventListener('change', go);
    await load();
  }

  /* ============================== DEPOSITS ============================== */
  async function renderDeposits(el) {
    const st = { status: 'pending' };
    async function load() {
      const data = await api('/api/admin/deposits' + (st.status ? '?status=' + st.status : ''));
      const box = el.querySelector('#adm-dep-body');
      const cols = COLS.deposits.concat([{ key: 'slip_url', label: 'Payment slip', render: (r) => imgLink(r.slip_url, 'View slip') }, { key: 'note' }]);
      box.innerHTML = tableHtml(data.items || [], cols, (r) => r.status === 'pending'
        ? '<div class="adm-row"><button class="adm-btn sm ok" data-act="approve" data-id="' + esc(r.id) + '">Approve</button><button class="adm-btn sm bad" data-act="reject" data-id="' + esc(r.id) + '">Reject</button></div>'
        : '<span class="adm-muted">' + esc(r.note || 'Reviewed') + '</span>');
      bindActs(box, {
        approve: async (id) => {
          const row = (data.items || []).find((x) => String(x.id) === String(id)) || {};
          const v = await formModal('Approve deposit #' + id, [
            { k: 'coins', label: 'Coins to credit', type: 'number', value: row.coins || 0 },
            { k: 'note', label: 'Note (optional)', type: 'text', value: '' }
          ], 'Approve & credit coins');
          if (!v) return;
          try { await api('/api/admin/deposits/' + id + '/approve', 'POST', { coins: v.coins, note: v.note }); toast('Deposit approved — coins credited'); load(); } catch (e) { toast(e.message, true); }
        },
        reject: async (id) => {
          const v = await formModal('Reject deposit #' + id, [{ k: 'note', label: 'Reason', type: 'text', value: '' }], 'Reject');
          if (!v) return;
          try { await api('/api/admin/deposits/' + id + '/reject', 'POST', { note: v.note }); toast('Deposit rejected'); load(); } catch (e) { toast(e.message, true); }
        }
      });
    }
    el.innerHTML = '<div class="adm-card"><h3>Coin Deposit Requests</h3><div class="adm-toolbar">' +
      '<select id="dep-st"><option value="pending">Pending</option><option value="approved">Approved</option><option value="rejected">Rejected</option><option value="">All</option></select>' +
      '<button class="adm-btn primary" id="dep-go">Load</button>' +
      '<span class="adm-muted">Coins are only added after your approval.</span></div><div id="adm-dep-body"><div class="adm-empty">Loading…</div></div></div>';
    const go = () => { st.status = el.querySelector('#dep-st').value; load().catch((e) => { el.querySelector('#adm-dep-body').innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>'; }); };
    el.querySelector('#dep-go').addEventListener('click', go);
    el.querySelector('#dep-st').addEventListener('change', go);
    await load();
  }

  /* ============================== WITHDRAWALS ============================== */
  async function renderWithdrawals(el) {
    const st = { status: 'pending' };
    async function load() {
      const data = await api('/api/admin/withdrawals' + (st.status ? '?status=' + st.status : ''));
      const box = el.querySelector('#adm-wd-body');
      const cols = COLS.withdrawals.concat([{ key: 'payout_amount_minor', label: 'Payout (local)' }, { key: 'note' }]);
      box.innerHTML = tableHtml(data.items || [], cols, (r) => {
        if (r.status === 'pending') return '<div class="adm-row"><button class="adm-btn sm" data-act="approve" data-id="' + esc(r.id) + '">Approve</button><button class="adm-btn sm bad" data-act="reject" data-id="' + esc(r.id) + '">Reject</button></div>';
        if (r.status === 'approved') return '<div class="adm-row"><button class="adm-btn sm ok" data-act="paid" data-id="' + esc(r.id) + '">Mark as paid</button><button class="adm-btn sm bad" data-act="reject" data-id="' + esc(r.id) + '">Reject</button></div>';
        return '<span class="adm-muted">' + esc(r.note || 'Done') + '</span>';
      });
      const doAct = async (id, action) => {
        const labels = { approve: ['Approve withdrawal #', 'Approve'], paid: ['Mark withdrawal #', 'Mark as paid'], reject: ['Reject withdrawal #', 'Reject & refund'] };
        const v = await formModal(labels[action][0] + id, [{ k: 'note', label: 'Note / reference', type: 'text', value: '' }], labels[action][1]);
        if (!v) return;
        try { await api('/api/admin/withdrawals/' + id + '/' + action, 'POST', { note: v.note }); toast('Withdrawal ' + action); load(); } catch (e) { toast(e.message, true); }
      };
      bindActs(box, {
        approve: (id) => doAct(id, 'approve'), paid: (id) => doAct(id, 'paid'), reject: (id) => doAct(id, 'reject')
      });
    }
    el.innerHTML = '<div class="adm-card"><h3>Creator Withdrawals</h3><div class="adm-toolbar">' +
      '<select id="wd-st"><option value="pending">Pending</option><option value="approved">Approved</option><option value="paid">Paid</option><option value="rejected">Rejected</option><option value="">All</option></select>' +
      '<button class="adm-btn primary" id="wd-go">Load</button>' +
      '<span class="adm-muted">Rejecting returns the held amount to the creator balance.</span></div><div id="adm-wd-body"><div class="adm-empty">Loading…</div></div></div>';
    const go = () => { st.status = el.querySelector('#wd-st').value; load().catch((e) => { el.querySelector('#adm-wd-body').innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>'; }); };
    el.querySelector('#wd-go').addEventListener('click', go);
    el.querySelector('#wd-st').addEventListener('change', go);
    await load();
  }

  /* ============================== POSTS / REELS ============================== */
  async function renderPosts(el) {
    const st = { type: '', status: '' };
    async function load() {
      const qs = [];
      if (st.type) qs.push('type=' + st.type);
      if (st.status) qs.push('status=' + st.status);
      const data = await api('/api/admin/posts' + (qs.length ? '?' + qs.join('&') : ''));
      const box = el.querySelector('#adm-posts-body');
      const cols = [
        { key: 'id', label: '#' }, { key: 'author_name' }, { key: 'author_gender', label: 'Gender' }, { key: 'type' },
        { key: 'body', label: 'Caption', render: (r) => esc(String(r.body || '').slice(0, 90)) },
        { key: 'media', label: 'Media', render: (r) => { const m = Array.isArray(r.media) ? r.media : []; return m.length ? m.map((u) => imgLink(u, String(u).endsWith('.mp4') || String(u).endsWith('.webm') ? 'video' : 'photo')).join(' · ') : '<span class="adm-muted">—</span>'; } },
        { key: 'status' }, { key: 'likes_count' }, { key: 'views_count' }, { key: 'created_at' }
      ];
      box.innerHTML = tableHtml(data.items || [], cols, (r) =>
        '<div class="adm-row">' +
        (r.status !== 'published' ? '<button class="adm-btn sm ok" data-act="publish" data-id="' + esc(r.id) + '">Publish</button>' : '') +
        (r.status !== 'hidden' ? '<button class="adm-btn sm" data-act="hide" data-id="' + esc(r.id) + '">Hide</button>' : '') +
        (r.status !== 'removed' ? '<button class="adm-btn sm bad" data-act="remove" data-id="' + esc(r.id) + '">Remove</button>' : '') +
        '<button class="adm-btn sm ghost" data-act="del" data-id="' + esc(r.id) + '">Delete</button></div>');
      bindActs(box, {
        publish: async (id) => { try { await api('/api/admin/posts/' + id + '/moderate', 'POST', { status: 'published' }); toast('Post published'); load(); } catch (e) { toast(e.message, true); } },
        hide: async (id) => { try { await api('/api/admin/posts/' + id + '/moderate', 'POST', { status: 'hidden' }); toast('Post hidden'); load(); } catch (e) { toast(e.message, true); } },
        remove: async (id) => { try { await api('/api/admin/posts/' + id + '/moderate', 'POST', { status: 'removed' }); toast('Post removed'); load(); } catch (e) { toast(e.message, true); } },
        del: async (id) => {
          if (!(await confirmModal('Delete post permanently', 'This deletes the post and its likes. Continue?', 'Delete'))) return;
          try { await api('/api/admin/posts/' + id, 'DELETE'); toast('Post deleted'); load(); } catch (e) { toast(e.message, true); }
        }
      });
    }
    el.innerHTML = '<div class="adm-card"><h3>Posts & Reels Moderation</h3><div class="adm-toolbar">' +
      '<select id="p-t"><option value="">All types</option><option value="text">Text</option><option value="photo">Photo</option><option value="video">Video</option><option value="reel">Reel</option></select>' +
      '<select id="p-s"><option value="">Any status</option><option value="published">Published</option><option value="hidden">Hidden</option><option value="removed">Removed</option></select>' +
      '<button class="adm-btn primary" id="p-go">Load</button></div><div id="adm-posts-body"><div class="adm-empty">Loading…</div></div></div>';
    const go = () => { st.type = el.querySelector('#p-t').value; st.status = el.querySelector('#p-s').value; load().catch((e) => { el.querySelector('#adm-posts-body').innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>'; }); };
    el.querySelector('#p-go').addEventListener('click', go);
    el.querySelector('#p-t').addEventListener('change', go);
    el.querySelector('#p-s').addEventListener('change', go);
    await load();
  }

  /* ============================== ORDERS ============================== */
  async function renderOrders(el) {
    const st = { status: '' };
    const ORDER_ST = ['placed', 'confirmed', 'packed', 'shipped', 'delivered', 'cancelled'];
    async function load() {
      const data = await api('/api/admin/orders' + (st.status ? '?status=' + st.status : ''));
      const box = el.querySelector('#adm-orders-body');
      box.innerHTML = tableHtml(data.items || [], COLS.orders, (r) =>
        '<select data-ost="' + esc(r.id) + '" style="border:1px solid #e2d5f5;border-radius:8px;padding:5px 8px;font-size:12px">' +
        ORDER_ST.map((s) => '<option value="' + s + '"' + (s === r.status ? ' selected' : '') + '>' + s + '</option>').join('') + '</select>');
      box.querySelectorAll('[data-ost]').forEach((sel) => {
        sel.addEventListener('change', async () => {
          try { await api('/api/admin/orders/' + sel.dataset.ost + '/status', 'POST', { status: sel.value }); toast('Order #' + sel.dataset.ost + ' → ' + sel.value); }
          catch (e) { toast(e.message, true); load(); }
        });
      });
    }
    el.innerHTML = '<div class="adm-card"><h3>Shopping Orders</h3><div class="adm-toolbar">' +
      '<select id="ord-st"><option value="">All statuses</option>' + ORDER_ST.map((s) => '<option value="' + s + '">' + s + '</option>').join('') + '</select>' +
      '<button class="adm-btn primary" id="ord-go">Load</button></div><div id="adm-orders-body"><div class="adm-empty">Loading…</div></div></div>';
    const go = () => { st.status = el.querySelector('#ord-st').value; load().catch((e) => { el.querySelector('#adm-orders-body').innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>'; }); };
    el.querySelector('#ord-go').addEventListener('click', go);
    el.querySelector('#ord-st').addEventListener('change', go);
    await load();
  }

  /* ============================== REPORTS ============================== */
  async function renderReports(el) {
    async function load() {
      const data = await api('/api/admin/reports');
      const box = el.querySelector('#adm-rep-body');
      box.innerHTML = tableHtml(data.items || [], COLS.reports.concat([{ key: 'note' }]), (r) => r.status === 'open'
        ? '<div class="adm-row"><button class="adm-btn sm ok" data-act="resolve" data-id="' + esc(r.id) + '">Resolve</button><button class="adm-btn sm ghost" data-act="dismiss" data-id="' + esc(r.id) + '">Dismiss</button></div>'
        : '<span class="adm-muted">Closed</span>');
      const done = async (id, status) => {
        const v = await formModal((status === 'resolved' ? 'Resolve' : 'Dismiss') + ' report #' + id, [{ k: 'note', label: 'Moderator note', type: 'text', value: '' }], 'Save');
        if (!v) return;
        try { await api('/api/admin/reports/' + id + '/resolve', 'POST', { status: status, note: v.note }); toast('Report ' + status); load(); } catch (e) { toast(e.message, true); }
      };
      bindActs(box, { resolve: (id) => done(id, 'resolved'), dismiss: (id) => done(id, 'dismissed') });
    }
    el.innerHTML = '<div class="adm-card"><h3>User Reports</h3><div id="adm-rep-body"><div class="adm-empty">Loading…</div></div></div>';
    await load().catch((e) => { el.innerHTML = '<div class="adm-card"><div class="adm-empty">' + esc(e.message) + '</div></div>'; });
  }

  /* ============================== TICKETS ============================== */
  async function renderTickets(el) {
    async function load() {
      const data = await api('/api/admin/tickets');
      const box = el.querySelector('#adm-tk-body');
      box.innerHTML = tableHtml(data.items || [], COLS.tickets, (r) => '<button class="adm-btn sm primary" data-act="reply" data-id="' + esc(r.id) + '">Reply</button>');
      bindActs(box, {
        reply: async (id) => {
          const row = (data.items || []).find((x) => String(x.id) === String(id)) || {};
          const v = await formModal('Reply to ticket #' + id + ' — ' + (row.subject || ''), [{ k: 'reply', label: 'Reply message', type: 'textarea', value: '' }], 'Send reply');
          if (!v) return;
          try { await api('/api/admin/tickets/' + id + '/reply', 'POST', { reply: v.reply }); toast('Reply sent'); load(); } catch (e) { toast(e.message, true); }
        }
      });
    }
    el.innerHTML = '<div class="adm-card"><h3>Support Tickets</h3><div id="adm-tk-body"><div class="adm-empty">Loading…</div></div></div>';
    await load().catch((e) => { el.innerHTML = '<div class="adm-card"><div class="adm-empty">' + esc(e.message) + '</div></div>'; });
  }

  /* ============================== NOTIFICATIONS ============================== */
  async function renderNotifications(el) {
    el.innerHTML = '<div class="adm-card"><h3>Broadcast Notification</h3>' +
      '<form id="adm-notif-form" class="adm-formgrid">' +
      '<label class="adm-field">Title<input name="title" required></label>' +
      '<label class="adm-field">Message<textarea name="body"></textarea></label>' +
      '<label class="adm-field">Audience<select name="gender"><option value="">All users</option><option value="female">Female only</option><option value="male">Male only</option></select></label>' +
      '<label class="adm-field">Link (optional)<input name="link" placeholder="/#/wallet"></label>' +
      '<div style="display:flex;align-items:flex-end"><button class="adm-btn primary" type="submit">Send to users</button></div></form></div>' +
      '<div class="adm-card"><h3>Recent notifications</h3><div id="adm-nt-body"><div class="adm-empty">Loading…</div></div></div>';
    el.querySelector('#adm-notif-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      try {
        const res = await api('/api/admin/notify', 'POST', { title: String(fd.get('title') || ''), body: String(fd.get('body') || ''), gender: String(fd.get('gender') || ''), link: String(fd.get('link') || '') });
        toast('Notification sent to ' + res.sent + ' user(s)'); loadList();
      } catch (e) { toast(e.message, true); }
    });
    async function loadList() {
      const data = await api('/api/admin/notifications');
      el.querySelector('#adm-nt-body').innerHTML = tableHtml(data.items || [], COLS.notifications);
    }
    await loadList();
  }

  /* ============================== PREMIUM (two lists) ============================== */
  async function renderPremium(el) {
    el.innerHTML = '<div class="adm-card"><h3>Premium Plans</h3><div id="adm-pp-body"><div class="adm-empty">Loading…</div></div></div>' +
      '<div class="adm-card"><h3>Subscriptions</h3><div id="adm-ps-body"><div class="adm-empty">Loading…</div></div></div>';
    try {
      const rs = await Promise.all([api('/api/admin/premium-plans'), api('/api/admin/subscriptions')]);
      el.querySelector('#adm-pp-body').innerHTML = tableHtml(rs[0].items || []) + '<div class="adm-row" style="margin-top:10px"><button class="adm-btn primary" id="adm-pp-manage">Manage plans</button></div>';
      el.querySelector('#adm-ps-body').innerHTML = tableHtml(rs[1].items || [], COLS.subscriptions);
      el.querySelector('#adm-pp-manage').addEventListener('click', () => { S.nav = 'premium_plans'; openPanel(); });
    } catch (e) {
      el.querySelector('#adm-pp-body').innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>';
      el.querySelector('#adm-ps-body').innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>';
    }
  }

  /* ============================== GENERIC CRUD ============================== */
  const CRUD = {
    banners: {
      title: 'Home Banners', api: 'banners',
      fields: [
        { k: 'title', label: 'Title', type: 'text' }, { k: 'subtitle', label: 'Subtitle', type: 'text' },
        { k: 'image_url', label: 'Image URL', type: 'text' }, { k: 'link', label: 'Tap link', type: 'text' },
        { k: 'position', label: 'Position', type: 'text', placeholder: 'home_top' },
        { k: 'sort', label: 'Sort', type: 'number', value: 0 },
        { k: 'is_active', label: 'Active', type: 'bool', value: 1 },
        { k: 'starts_at', label: 'Starts at (ISO, optional)', type: 'text' }, { k: 'ends_at', label: 'Ends at (ISO, optional)', type: 'text' }
      ]
    },
    ads: {
      title: 'Advertisements', api: 'ads',
      fields: [
        { k: 'title', label: 'Title', type: 'text' }, { k: 'body', label: 'Body', type: 'textarea' },
        { k: 'advertiser', label: 'Advertiser', type: 'text' }, { k: 'image_url', label: 'Image URL', type: 'text' },
        { k: 'link', label: 'Link', type: 'text' },
        { k: 'placement', label: 'Placement', type: 'select', value: 'feed', options: ['feed', 'reels', 'shopping', 'banner'] },
        { k: 'target_gender', label: 'Target audience', type: 'select', value: 'all', options: ['all', 'male', 'female'] },
        { k: 'country', label: 'Country', type: 'text', placeholder: 'all' },
        { k: 'budget_coins', label: 'Budget (coins, 0 = unlimited)', type: 'number', value: 0 },
        { k: 'is_active', label: 'Active', type: 'bool', value: 1 },
        { k: 'starts_at', label: 'Starts at (ISO)', type: 'text' }, { k: 'ends_at', label: 'Ends at (ISO)', type: 'text' }
      ]
    },
    campaigns: {
      title: 'Campaigns', api: 'campaigns',
      fields: [
        { k: 'name', label: 'Campaign name', type: 'text' }, { k: 'type', label: 'Type', type: 'text', placeholder: 'welcome / install / coin_bonus' },
        { k: 'bonus_coins', label: 'Bonus coins', type: 'number', value: 0 },
        { k: 'is_active', label: 'Active', type: 'bool', value: 1 },
        { k: 'starts_at', label: 'Starts at (ISO)', type: 'text' }, { k: 'ends_at', label: 'Ends at (ISO)', type: 'text' },
        { k: 'note', label: 'Note', type: 'text' }
      ]
    },
    products: {
      title: 'Shopping Products', api: 'products',
      fields: [
        { k: 'title', label: 'Product title', type: 'text' }, { k: 'description', label: 'Description', type: 'textarea' },
        { k: 'category', label: 'Category', type: 'select', value: 'women_fashion', options: [{ value: 'women_fashion', label: 'Women Fashion' }, { value: 'kids_fashion', label: 'Kids Fashion' }, { value: 'electronics', label: 'Electronics' }, { value: 'home_kitchen', label: 'Home & Kitchen' }, { value: 'beauty_care', label: 'Beauty & Care' }, { value: 'more', label: 'More' }] },
        { k: 'price_minor', label: 'Price (BDT minor units ×100)', type: 'number', value: 0 },
        { k: 'old_price_minor', label: 'Old price (minor units)', type: 'number', value: 0 },
        { k: 'currency', label: 'Currency', type: 'text', value: 'BDT' },
        { k: 'stock', label: 'Stock', type: 'number', value: 10 },
        { k: 'image_url', label: 'Image URL', type: 'text' },
        { k: 'rating', label: 'Rating (0–5)', type: 'number', value: 4.5 },
        { k: 'is_active', label: 'Active', type: 'bool', value: 1 }
      ]
    },
    'premium-plans': {
      title: 'Premium Plans', api: 'premium-plans', keyField: 'key',
      fields: [
        { k: 'key', label: 'Plan key', type: 'text', placeholder: 'silver / weekly' },
        { k: 'name', label: 'Plan name', type: 'text' }, { k: 'price_coins', label: 'Price (coins)', type: 'number', value: 0 },
        { k: 'price_cents', label: 'Price (cents)', type: 'number', value: 0 }, { k: 'duration_days', label: 'Duration (days)', type: 'number', value: 30 },
        { k: 'benefits', label: 'Benefits', type: 'textarea' }, { k: 'is_active', label: 'Active', type: 'bool', value: 1 }, { k: 'sort', label: 'Sort', type: 'number', value: 0 }
      ]
    },
    'gift-catalog': {
      title: 'Gift Catalog', api: 'gift-catalog', keyField: 'key',
      fields: [
        { k: 'key', label: 'Gift key', type: 'text', placeholder: 'rose' }, { k: 'name', label: 'Gift name', type: 'text' },
        { k: 'emoji', label: 'Emoji / icon', type: 'text', placeholder: '🌹' }, { k: 'coins', label: 'Price (coins)', type: 'number', value: 10 },
        { k: 'payout_cents', label: 'Creator payout (cents)', type: 'number', value: 7 }, { k: 'is_active', label: 'Active', type: 'bool', value: 1 }
      ]
    },
    currencies: {
      title: 'Currencies & Rates', api: 'currencies', keyField: 'code',
      fields: [
        { k: 'code', label: 'Currency code', type: 'text', placeholder: 'BDT' }, { k: 'name', label: 'Name', type: 'text' },
        { k: 'symbol', label: 'Symbol', type: 'text', placeholder: '৳' }, { k: 'bdt_rate', label: 'Rate in BDT (1 unit = ? BDT)', type: 'number', value: 1 },
        { k: 'is_active', label: 'Active', type: 'bool', value: 1 }
      ]
    }
  };

  function crudPanel(cfg) {
    return async function (el) {
      const idKey = cfg.keyField || 'id';
      el.innerHTML = '<div class="adm-card"><h3>' + esc(cfg.title) + '</h3><div class="adm-toolbar"><button class="adm-btn primary" id="adm-crud-add">+ Add new</button></div><div id="adm-crud-body"><div class="adm-empty">Loading…</div></div></div>';
      const box = el.querySelector('#adm-crud-body');
      let rows = [];
      async function load() {
        const data = await api('/api/admin/' + cfg.api);
        rows = data.items || [];
        box.innerHTML = tableHtml(rows, null, (r) =>
          '<div class="adm-row"><button class="adm-btn sm" data-act="edit" data-id="' + esc(r[idKey]) + '">Edit</button>' +
          '<button class="adm-btn sm ghost" data-act="del" data-id="' + esc(r[idKey]) + '">Delete</button></div>');
        bindActs(box, {
          edit: (id) => openForm(rows.find((r) => String(r[idKey]) === String(id)) || {}),
          del: async (id) => {
            if (!(await confirmModal('Delete ' + cfg.api + ' #' + id, 'This cannot be undone. Continue?', 'Delete'))) return;
            try { await api('/api/admin/' + cfg.api + '/' + encodeURIComponent(id), 'DELETE'); toast('Deleted'); load(); } catch (e) { toast(e.message, true); }
          }
        });
      }
      async function openForm(row) {
        const editing = row && row[idKey] !== undefined;
        const fields = cfg.fields.map((f) => Object.assign({}, f, { value: editing ? row[f.k] : (f.value !== undefined ? f.value : '') }));
        const v = await formModal((editing ? 'Edit ' : 'Add ') + cfg.title, fields, editing ? 'Update' : 'Create');
        if (!v) return;
        const payload = {};
        Object.keys(v).forEach((k) => {
          if (v[k] === undefined) return;
          if (editing && idKey === 'key' ? k === 'key' : false) return;
          payload[k] = v[k];
        });
        try {
          if (editing) {
            await api('/api/admin/' + cfg.api + '/' + encodeURIComponent(row[idKey]), 'PATCH', payload);
            toast('Updated');
          } else {
            await api('/api/admin/' + cfg.api, 'POST', payload);
            toast('Created');
          }
          load();
        } catch (e) { toast(e.message, true); }
      }
      el.querySelector('#adm-crud-add').addEventListener('click', () => openForm(null));
      await load();
    };
  }

  /* ============================== ROLES & ADMINS ============================== */
  async function renderRolesAdmins(el) {
    el.innerHTML = '<div class="adm-card"><h3>Admin Roles</h3><div id="adm-roles-body"><div class="adm-empty">Loading…</div></div>' +
      '<form id="adm-role-form" class="adm-formgrid" style="margin-top:12px">' +
      '<label class="adm-field">Role key (a-z, _)<input name="name" required placeholder="finance_admin"></label>' +
      '<label class="adm-field">Label<input name="label" placeholder="Finance Admin"></label>' +
      '<label class="adm-field">Modules (comma separated, or *)<input name="modules" placeholder="dashboard,deposits,withdrawals"></label>' +
      '<div style="display:flex;align-items:flex-end"><button class="adm-btn primary" type="submit">Save role</button></div></form></div>' +
      '<div class="adm-card"><h3>Admin Users</h3><div id="adm-admins-body"><div class="adm-empty">Loading…</div></div>' +
      '<form id="adm-admin-form" class="adm-formgrid" style="margin-top:12px">' +
      '<label class="adm-field">Username<input name="username" required minlength="4"></label>' +
      '<label class="adm-field">Password (min 8)<input name="password" type="password" required minlength="8"></label>' +
      '<label class="adm-field">Role key<input name="role" value="support_admin"></label>' +
      '<div style="display:flex;align-items:flex-end"><button class="adm-btn primary" type="submit">Create admin</button></div></form></div>';
    async function load() {
      try {
        const rs = await Promise.all([api('/api/admin/roles'), api('/api/admin/admins')]);
        el.querySelector('#adm-roles-body').innerHTML = tableHtml(rs[0].items || [], [{ key: 'name' }, { key: 'label' }, { key: 'modules' }, { key: 'created_at' }]);
        const ab = el.querySelector('#adm-admins-body');
        ab.innerHTML = tableHtml(rs[1].items || [], [{ key: 'id', label: '#' }, { key: 'username' }, { key: 'role' }, { key: 'is_active' }, { key: 'must_change_password' }, { key: 'last_login' }, { key: 'created_at' }], (r) =>
          '<div class="adm-row">' +
          '<button class="adm-btn sm" data-act="toggle" data-id="' + esc(r.id) + '">' + (String(r.is_active) === '1' ? 'Deactivate' : 'Activate') + '</button>' +
          '<button class="adm-btn sm ghost" data-act="pw" data-id="' + esc(r.id) + '">Reset password</button></div>');
        bindActs(ab, {
          toggle: async (id) => {
            const row = (rs[1].items || []).find((x) => String(x.id) === String(id)); const nowActive = String(row.is_active) === '1';
            try { await api('/api/admin/admins/' + id, 'PATCH', { is_active: nowActive ? 0 : 1 }); toast(nowActive ? 'Admin deactivated' : 'Admin activated'); load(); } catch (e) { toast(e.message, true); }
          },
          pw: async (id) => {
            const v = await formModal('Reset admin password', [{ k: 'new_password', label: 'New password (min 8)', type: 'text', value: '' }], 'Reset');
            if (!v) return;
            try { await api('/api/admin/admins/' + id, 'PATCH', { new_password: v.new_password }); toast('Password reset — admin must change it on next login'); load(); } catch (e) { toast(e.message, true); }
          }
        });
      } catch (e) {
        el.querySelector('#adm-roles-body').innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>';
        el.querySelector('#adm-admins-body').innerHTML = '<div class="adm-empty">' + esc(e.message) + '</div>';
      }
    }
    el.querySelector('#adm-role-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      const mods = String(fd.get('modules') || '').split(',').map((s) => s.trim()).filter(Boolean);
      try { await api('/api/admin/roles', 'POST', { name: String(fd.get('name') || '').trim(), label: String(fd.get('label') || '').trim(), modules: mods.length ? mods : ['dashboard'] }); toast('Role saved'); load(); ev.target.reset(); } catch (e) { toast(e.message, true); }
    });
    el.querySelector('#adm-admin-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      try { await api('/api/admin/admins', 'POST', { username: String(fd.get('username') || '').trim(), password: String(fd.get('password') || ''), role: String(fd.get('role') || 'support_admin').trim() }); toast('Admin created'); load(); ev.target.reset(); } catch (e) { toast(e.message, true); }
    });
    await load();
  }

  /* ============================== SETTINGS ============================== */
  const EDITABLE_RE = /^(app_|tagline|footer_text|terms_html|privacy_html|logo_url|login_logo_url|signup_logo_url|home_logo_url|favicon_url|theme_|feature_|perm_|install_|welcome_|referral_|call_|coin_|usd_|min_|withdraw_|creator_|commission_|video_|gift_|boost_|maintenance_|real_money|support_|default_|android_)/;
  const SECRET_RE = /(secret|password|token|private_key|smtp_pass)/i;
  const BOOL_RE = /^(feature_|perm_|maintenance_mode$|real_money_games$|install_bonus_enabled$|.*_enabled$)/;
  const NUM_RE = /^(call_|coin_|usd_|min_|welcome_|referral_|install_bonus|creator_|commission_|video_|gift_|withdraw_|boost_)/;
  const LONG_RE = /(_html$|^footer_text$|^install_popup_text$|^tagline$)/;
  const SECTIONS = [
    ['Branding & Text', /^(app_|tagline|footer_text|terms_html|privacy_html|logo_url|login_logo_url|signup_logo_url|home_logo_url|favicon_url|android_|support_)/],
    ['Theme & Defaults', /^(theme_|default_)/],
    ['Features & Permissions', /^(feature_|perm_|maintenance_|real_money)/],
    ['Money, Calls & Rates', /^(coin_|usd_|call_|min_|withdraw_|creator_|commission_|video_|gift_)/],
    ['Boost & Reactions', /^(boost_|reaction_|comment_)/],
    ['Content Detection & Bans', /^(content_)/],
    ['Bonuses & Referral', /^(welcome_|referral_|install_)/]
  ];

  async function renderSettings(el) {
    const data = await api('/api/admin/settings');
    const s = data.settings || {};
    const keys = Object.keys(s).filter((k) => EDITABLE_RE.test(k) && !SECRET_RE.test(k)).sort();
    const used = new Set();
    let html = '<div class="adm-card"><h3>App Settings</h3><p class="adm-muted" style="margin:0 0 12px">Changes take effect immediately across the app. Theme colors, logo, texts, features, rates and bonuses are all controlled here without code changes.</p><form id="adm-settings-form">';
    SECTIONS.forEach(([label, rx]) => {
      const ks = keys.filter((k) => rx.test(k) && !used.has(k));
      ks.forEach((k) => used.add(k));
      if (!ks.length) return;
      html += '<h3 style="margin:16px 0 8px;font-size:14px">' + esc(label) + '</h3><div class="adm-formgrid">';
      ks.forEach((k) => {
        const v = String(s[k] == null ? '' : s[k]);
        let input;
        if (BOOL_RE.test(k) && (v === '1' || v === '0')) {
          input = '<select name="' + esc(k) + '"><option value="1"' + (v === '1' ? ' selected' : '') + '>Enabled</option><option value="0"' + (v === '0' ? ' selected' : '') + '>Disabled</option></select>';
        } else if (LONG_RE.test(k)) {
          input = '<textarea name="' + esc(k) + '" style="min-height:96px">' + esc(v) + '</textarea>';
        } else if (NUM_RE.test(k) && /^-?\d+(\.\d+)?$/.test(v)) {
          input = '<input name="' + esc(k) + '" type="number" step="any" value="' + esc(v) + '">';
        } else {
          input = '<input name="' + esc(k) + '" type="text" value="' + esc(v) + '">';
        }
        html += '<label class="adm-field">' + esc(k) + input + '</label>';
      });
      html += '</div>';
    });
    const rest = keys.filter((k) => !used.has(k));
    if (rest.length) {
      html += '<h3 style="margin:16px 0 8px;font-size:14px">Other</h3><div class="adm-formgrid">';
      rest.forEach((k) => { html += '<label class="adm-field">' + esc(k) + '<input name="' + esc(k) + '" type="text" value="' + esc(String(s[k] == null ? '' : s[k])) + '"></label>'; });
      html += '</div>';
    }
    html += '<div class="adm-row" style="margin-top:16px"><button class="adm-btn primary" type="submit">Save settings</button><button class="adm-btn ghost" type="button" id="adm-settings-reload">Reset form</button></div></form></div>';
    el.innerHTML = html;
    el.querySelector('#adm-settings-reload').addEventListener('click', () => renderSettings(el));
    el.querySelector('#adm-settings-form').addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      const payload = {};
      keys.forEach((k) => { const nv = String(fd.get(k) == null ? '' : fd.get(k)); if (nv !== String(s[k] == null ? '' : s[k])) payload[k] = nv; });
      if (!Object.keys(payload).length) { toast('No changes to save'); return; }
      try {
        const res = await api('/api/admin/settings', 'POST', payload);
        toast('Saved ' + (res.changed || Object.keys(payload)).length + ' setting(s)');
        renderSettings(el);
      } catch (e) { toast(e.message, true); }
    });
  }

  /* ============================== API STATUS ============================== */
  async function renderApi(el) {
    const d = await api('/api/admin/api-status');
    const items = d.items || [];
    el.innerHTML = '<div class="adm-card"><h3>API & Integration Status</h3>' +
      '<div class="adm-tablewrap"><table class="adm"><thead><tr><th>Integration</th><th>Environment variable</th><th>Status</th></tr></thead><tbody>' +
      items.map((it) => '<tr><td>' + esc(it.label || it.key) + '</td><td><code>' + esc(it.key) + '</code></td><td>' + (it.configured ? tag('Configured', 'ok') : tag('Not configured', 'warn')) + '</td></tr>').join('') +
      '</tbody></table></div>' +
      '<p class="adm-muted" style="margin-top:12px">Environment variables are managed in AppJet Settings → Environment variables. Values are never shown in the admin panel.</p></div>' +
      (d.mode ? '<div class="adm-card"><h3>Operating modes</h3><div class="adm-kv">' + Object.keys(d.mode).map((k) => '<b>' + esc(k) + '</b><span>' + esc(typeof d.mode[k] === 'object' ? JSON.stringify(d.mode[k]) : d.mode[k]) + '</span>').join('') + '</div></div>' : '');
  }

  /* ============================== BACKUP ============================== */
  async function renderBackup(el) {
    el.innerHTML = '<div class="adm-card"><h3>Backup & Restore</h3>' +
      '<p class="adm-muted" style="margin-top:0">Download a JSON backup of core tables (settings, plans, currencies, gifts, banners, products, users without password hashes, and more). Restoring overwrites settings/plans/currencies/gifts/banners/products; user data stays untouched.</p>' +
      '<div class="adm-row"><button class="adm-btn primary" id="adm-bk-dl">⬇ Download backup (JSON)</button>' +
      '<label class="adm-btn ghost" style="cursor:pointer">Restore from backup file<input type="file" id="adm-bk-file" accept="application/json,.json" style="display:none"></label></div>' +
      '<p class="adm-muted" id="adm-bk-msg"></p></div>';
    el.querySelector('#adm-bk-dl').addEventListener('click', async () => {
      try {
        const dump = await api('/api/admin/backup');
        const blob = new Blob([JSON.stringify(dump, null, 2)], { type: 'application/json' });
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = 'skp-backup-' + new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-') + '.json';
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 4000);
        toast('Backup downloaded');
      } catch (e) { toast(e.message, true); }
    });
    el.querySelector('#adm-bk-file').addEventListener('change', async (ev) => {
      const file = ev.target.files && ev.target.files[0];
      if (!file) return;
      const msg = el.querySelector('#adm-bk-msg');
      try {
        const text = await file.text();
        const dump = JSON.parse(text);
        if (!dump || !dump.tables) throw new Error('Invalid backup file');
        if (!(await confirmModal('Restore backup', 'This will overwrite settings, premium plans, currencies, gift catalog, banners and products from the file. Continue?', 'Restore'))) return;
        const res = await api('/api/admin/backup', 'POST', { action: 'restore', dump: dump });
        msg.textContent = (res.note || 'Restore complete') + (res.restored !== undefined ? ' (' + res.restored + ' rows)' : '');
        toast('Backup restored');
      } catch (e) { msg.textContent = e.message; toast(e.message, true); }
      ev.target.value = '';
    });
  }

  /* ============================== REGISTER PANELS ============================== */
  def('dashboard', 'Overview', 'Dashboard', '📊', renderDashboard);
  def('users', 'People', 'Users & Permissions', '👥', renderUsers);
  def('kyc', 'People', 'KYC Verification', '🪪', renderKyc);
  def('deposits', 'Money', 'Deposits', '💳', renderDeposits);
  def('withdrawals', 'Money', 'Withdrawals', '🏦', renderWithdrawals);
  def('ledger', 'Money', 'Transaction Ledger', '📒', listPanel('transactions', COLS.transactions));
  def('calls', 'Money', 'Calls & Billing', '📞', listPanel('calls', COLS.calls));
  def('gifts', 'Money', 'Gifts', '🎁', listPanel('gifts', COLS.gifts));
  def('currencies', 'Money', 'Currencies & Rates', '💱', crudPanel(CRUD.currencies));
  def('posts', 'Content', 'Posts & Reels', '🖼️', renderPosts);
  def('video_views', 'Content', 'Video Views', '🎬', listPanel('video_views', COLS.video_views));
  def('live', 'Content', 'Live Streams', '📡', listPanel('live', COLS.live));
  def('games', 'Content', 'Gaming', '🎮', listPanel('game_plays', COLS.game_plays));
  def('banners', 'Growth', 'Home Banners', '🎏', crudPanel(CRUD.banners));
  def('ads', 'Growth', 'Advertisements', '📣', crudPanel(CRUD.ads));
  def('campaigns', 'Growth', 'Campaigns', '🚀', crudPanel(CRUD.campaigns));
  def('boosts', 'Growth', 'Creator Boosts', '⚡', listPanel('boosts', COLS.boosts));
  def('referrals', 'Growth', 'Referrals', '🤝', listPanel('referrals', COLS.referrals));
  def('premium', 'Growth', 'Premium & Subscriptions', '⭐', renderPremium);
  def('premium_plans', 'Growth', 'Premium Plans', '💎', crudPanel(CRUD['premium-plans']));
  def('gift_catalog', 'Growth', 'Gift Catalog', '🎀', crudPanel(CRUD['gift-catalog']));
  def('products', 'Commerce', 'Products', '🛍️', crudPanel(CRUD.products));
  def('orders', 'Commerce', 'Orders', '📦', renderOrders);
  def('reports', 'Support', 'Reports & Moderation', '🚩', renderReports);
  def('tickets', 'Support', 'Support Tickets', '🎫', renderTickets);
  def('notifications', 'Support', 'Notifications', '🔔', renderNotifications);
  def('settings', 'System', 'App Settings', '⚙️', renderSettings);
  def('api', 'System', 'API Status', '🔌', renderApi);
  def('roles', 'System', 'Roles & Admins', '🛡️', renderRolesAdmins);
  def('audit', 'System', 'Audit Logs', '🧾', listPanel('audit-logs', COLS.audit));
  def('backup', 'System', 'Backup & Restore', '💾', renderBackup);

  /* ============================== BOOT ============================== */
  (async function boot() {
    loading({ set innerHTML(v) { root.innerHTML = '<div class="adm-login"><div class="adm-login-card"><div class="adm-empty">Checking session…</div></div></div>'; } });
    try {
      const me = await api('/api/admin/me');
      S.admin = me.admin; S.modules = me.modules;
      if (S.admin.must_change_password) renderChangePassword(false);
      else renderApp();
    } catch (e) { renderLogin(); }
  })();
})();
