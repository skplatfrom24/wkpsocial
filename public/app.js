'use strict';
/* SKP user SPA — plain ES2019, no build step */
(function () {
  const root = document.getElementById('root');
  const modalHost = document.getElementById('modal-root');
  const S = { cfg: null, me: null, tab: 'login', installEvent: null, hideInstall: false, reels: [] };

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const usd = (cents) => '$' + (Number(cents || 0) / 100).toFixed(2);
  const num = (n) => Number(n || 0).toLocaleString('en-US');
  const qs = (sel, el) => (el || document).querySelector(sel);
  const qsa = (sel, el) => Array.from((el || document).querySelectorAll(sel));

  /* ---------------------------------------------------------------- api */
  async function api(path, opts) {
    opts = opts || {};
    const init = { method: opts.method || 'GET', credentials: 'same-origin', headers: {} };
    if (opts.body !== undefined) {
      init.headers['content-type'] = 'application/json';
      init.body = JSON.stringify(opts.body);
    }
    const res = await fetch(path, init);
    let data = {};
    try { data = await res.json(); } catch (e) {}
    if (!res.ok) {
      if (res.status === 401 && !path.startsWith('/api/auth')) { S.me = null; renderAuth(); }
      const e = new Error(data.error || 'Something went wrong (' + res.status + ')');
      e.status = res.status; e.data = data;
      throw e;
    }
    return data;
  }
  function upload(file, kind, onProgress) {
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/upload?kind=' + encodeURIComponent(kind));
      xhr.withCredentials = true;
      xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');
      xhr.upload.onprogress = (e) => { if (onProgress && e.lengthComputable) onProgress(Math.round((e.loaded / e.total) * 100)); };
      xhr.onload = () => {
        let d = {}; try { d = JSON.parse(xhr.responseText); } catch (e) {}
        if (xhr.status >= 200 && xhr.status < 300) resolve(d); else reject(new Error(d.error || 'Upload failed'));
      };
      xhr.onerror = () => reject(new Error('Upload failed — check your connection'));
      xhr.send(file);
    });
  }

  /* -------------------------------------------------------------- toast */
  function toast(msg, bad) {
    let host = qs('.toast-host');
    if (!host) { host = document.createElement('div'); host.className = 'toast-host'; document.body.appendChild(host); }
    const el = document.createElement('div');
    el.className = 'toast' + (bad ? ' bad' : '');
    el.textContent = msg;
    host.appendChild(el);
    setTimeout(() => el.classList.add('out'), 2600);
    setTimeout(() => el.remove(), 3100);
  }
  function sheet(html) {
    modalHost.innerHTML = '<div class="sheet-backdrop" data-close="1"></div><div class="sheet" role="dialog" aria-modal="true">' + html + '</div>';
    document.body.classList.add('locked');
  }
  function closeSheet() { modalHost.innerHTML = ''; document.body.classList.remove('locked'); }
  modalHost.addEventListener('click', (e) => { if (e.target.dataset.close) closeSheet(); });

  const go = (hash) => { if (location.hash === hash) render(); else location.hash = hash; };

  /* =========================================================== AUTH =========================================================== */
  function renderAuth() {
    closeSheet();
    const ref = (new URLSearchParams((location.hash || '').split('?')[1] || '')).get('ref') || '';
    const app = (S.cfg && S.cfg.app) || { name: 'SKP', full_name: 'Shahin Khan Platform', tagline: '' };
    const isSignup = S.tab === 'signup';
    root.innerHTML = `
      <div class="auth-wrap">
        <div class="auth-card">
          <div class="auth-logo">${app.logo_url ? `<img src="${esc(app.logo_url)}" alt="SKP" class="auth-logo-img">` : esc(app.name)}</div>
          <div class="auth-sub">${esc(app.full_name || '')}</div>
          <div class="auth-tag">${esc(app.tagline || '')}</div>
          <div class="seg auth-seg">
            <button class="${!isSignup ? 'on' : ''}" data-act="auth-tab" data-v="login">Login</button>
            <button class="${isSignup ? 'on' : ''}" data-act="auth-tab" data-v="signup">Sign up</button>
          </div>
          ${isSignup ? signupForm(ref) : loginForm()}
          <div class="auth-legal">By continuing you agree to our <a href="#/page/terms">Terms</a> &amp; <a href="#/page/privacy">Privacy Policy</a>.</div>
        </div>
      </div>`;
  }
  function loginForm() {
    return `<form class="auth-form" id="login-form">
      <label class="field"><span>Email or phone</span><input class="input" id="l-id" autocomplete="username" required></label>
      <label class="field"><span>Password</span><input class="input" id="l-pw" type="password" autocomplete="current-password" required></label>
      <button class="btn-primary" type="submit">Login</button>
      <div class="auth-row"><button type="button" class="link" data-act="auth-forgot">Forgot password?</button></div>
    </form>`;
  }
  function signupForm(ref) {
    return `<form class="auth-form" id="signup-form">
      <label class="field"><span>Full name</span><input class="input" id="s-name" autocomplete="name" required maxlength="60"></label>
      <label class="field"><span>Email or phone</span><input class="input" id="s-id" autocomplete="email" required></label>
      <div class="field"><span>I am</span>
        <div class="gender-row">
          <label class="gender-pill"><input type="radio" name="g" value="female" checked><span>👩 Female</span></label>
          <label class="gender-pill"><input type="radio" name="g" value="male"><span>👨 Male</span></label>
        </div>
      </div>
      <label class="field"><span>Password</span><input class="input" id="s-pw" type="password" autocomplete="new-password" required minlength="6"></label>
      <label class="field"><span>Confirm password</span><input class="input" id="s-pw2" type="password" autocomplete="new-password" required minlength="6"></label>
      <label class="field"><span>Referral code (optional)</span><input class="input" id="s-ref" value="${esc(ref)}" maxlength="20"></label>
      <button class="btn-primary" type="submit">Create account</button>
    </form>`;
  }
  document.addEventListener('submit', async (e) => {
    const f = e.target;
    if (f.id === 'login-form') {
      e.preventDefault();
      try {
        await api('/api/auth/login', { method: 'POST', body: { identifier: qs('#l-id').value.trim(), password: qs('#l-pw').value } });
        await boot(true);
      } catch (err) { toast(err.message, true); }
    } else if (f.id === 'signup-form') {
      e.preventDefault();
      const pw = qs('#s-pw').value, pw2 = qs('#s-pw2').value;
      if (pw !== pw2) return toast('Passwords do not match', true);
      const id = qs('#s-id').value.trim();
      const gender = (f.querySelector('input[name=g]:checked') || {}).value || 'female';
      try {
        await api('/api/auth/signup', { method: 'POST', body: {
          name: qs('#s-name').value.trim(), email: id, password: pw, confirm: pw2,
          gender, refer_code: qs('#s-ref').value.trim(), identifier: id,
          terms: true, // the form states "By continuing you agree to our Terms & Privacy Policy"
        } });
        toast('Welcome to SKP!');
        await boot(true);
      } catch (err) { toast(err.message, true); }
    }
  });

  /* ========================================================== SHELL ========================================================== */
  const NAV_FOR = (gender) => {
    const items = [{ id: 'home', label: 'Home', ic: '🏠', hash: '#/home' }];
    if (gender === 'female' && S.cfg.features.shopping) items.push({ id: 'shop', label: 'Shopping', ic: '🛍️', hash: '#/shop' });
    if (gender !== 'female' && S.cfg.features.chat) items.push({ id: 'chats', label: 'Message', ic: '💬', hash: '#/chats' });
    if (S.cfg.features.gaming) items.push({ id: 'games', label: 'Gaming', ic: '🎮', hash: '#/games' });
    if (S.cfg.features.reels) items.push({ id: 'reels', label: 'Reels', ic: '🎬', hash: '#/reels' });
    items.push({ id: 'profile', label: 'Profile', ic: '👤', hash: '#/profile' });
    return items;
  };
  function shell(inner, active, opts) {
    opts = opts || {};
    const m = S.me;
    const nav = NAV_FOR(m.gender).map((n) =>
      `<a class="nav-item ${active === n.id ? 'on' : ''}" href="${n.hash}"><span class="ni">${n.ic}</span><span>${esc(n.label)}</span></a>`).join('');
    root.innerHTML = `
      <header class="topbar">
        <a class="brand" href="#/home">${S.cfg.app.home_logo_url ? `<img src="${esc(S.cfg.app.home_logo_url)}" class="brand-img" alt="SKP">` : esc(S.cfg.app.name)}</a>
        <div class="top-right">
          <button class="coin-chip" data-go="#/wallet" title="Coins"><span>🪙</span> ${num(m.coins)}</button>
          <button class="icon-btn" data-act="open-search" aria-label="Search">🔍</button>
          <button class="icon-btn" data-go="#/chats" aria-label="Messenger">💬</button>
          <button class="icon-btn" data-go="#/notifications" aria-label="Notifications">🔔</button>
          <button class="icon-btn" data-go="#/settings" aria-label="Menu">☰</button>
        </div>
      </header>
      <main class="page ${opts.flush ? 'flush' : ''}">${inner}</main>
      <nav class="bottom-nav" aria-label="Main navigation">${nav}</nav>`;
    if (opts.focus) {
      const first = qs(opts.focus);
      if (first) first.focus();
    }
  }

  /* ============================================================ HOME ============================================================ */
  function emptyNote(text, icon) { return `<div class="empty"><div class="empty-ic">${icon || '✨'}</div><p>${esc(text)}</p></div>`; }
  const REACTIONS = [['like', '❤️', 'Like'], ['love', '😍', 'Love'], ['haha', '😂', 'Haha'], ['wow', '😮', 'Wow'], ['sad', '😢', 'Sad'], ['angry', '😡', 'Angry']];
  const RX_ICON = {}; REACTIONS.forEach((r) => { RX_ICON[r[0]] = r[1]; });
  function rxSummary(p) {
    const rx = p.reactions || {};
    return REACTIONS.filter((r) => rx[r[0]] > 0).map((r) => `${r[1]} ${num(rx[r[0]])}`).join(' · ');
  }
  function postCard(p, ctx) {
    const media = (p.media || []);
    const imgs = media.filter((mm) => mm.kind !== 'video');
    const videos = media.filter((mm) => mm.kind === 'video');
    const a = p.author || {};
    const av = a.avatar_url ? `<img class="avatar" src="${esc(a.avatar_url)}" alt="">` : `<div class="avatar ph">${esc((a.name || '?').slice(0, 1))}</div>`;
    return `<article class="post" data-post="${p.id}">
      <div class="post-head">
        <a class="post-who" href="#/u/${a.id}">${av}
          <div><div class="pname">${esc(a.name || 'SKP Creator')} ${levelBadge(a.level)}</div>
            <div class="pmeta">${esc((p.created_at || '').slice(0, 10))}${p.sponsored ? ' · <span class="tag">Sponsored</span>' : ''}${p.boosted ? ' · <span class="tag">Boosted</span>' : ''}</div></div>
        </a>
        ${ctx && ctx.own ? `<button class="icon-btn sm" data-act="post-menu" data-id="${p.id}">⋯</button>` : ''}
      </div>
      ${p.body ? `<div class="post-body">${esc(p.body)}</div>` : ''}
      ${(p.feeling || p.location_tag || p.tagged) ? `<div class="post-meta">${p.feeling ? `— feeling ${esc(p.feeling)}` : ''}${p.location_tag ? ` 📍 ${esc(p.location_tag)}` : ''}${p.tagged ? ` 👥 with ${esc(p.tagged)}` : ''}</div>` : ''}
      ${imgs.length ? `<div class="post-media g${Math.min(imgs.length, 4)}">${imgs.slice(0, 6).map((mm) => `<img src="${esc(mm.url)}" loading="lazy" alt="Post photo">`).join('')}</div>` : ''}
      ${videos.length ? videos.slice(0, 2).map((mm) => `<video class="post-video" src="${esc(mm.url)}" controls playsinline preload="metadata"></video>`).join('') : ''}
      ${rxSummary(p) ? `<div class="rx-sum" data-rxsum="${p.id}">${rxSummary(p)}</div>` : ''}
      <div class="post-actions">
        <button class="act ${p.my_reaction ? 'on' : ''}" data-act="like" data-id="${p.id}">${p.my_reaction ? RX_ICON[p.my_reaction] : '🤍'} <span>${num(p.likes)}</span></button>
        <button class="act" data-act="react-pick" data-id="${p.id}" title="Choose reaction">😊+</button>
        <button class="act" data-act="comments-open" data-id="${p.id}">💬 <span>${num(p.comments_count || 0)}</span></button>
        <button class="act" data-act="gift-open" data-to="${a.id}" data-src="post">🎁 Gift</button>
        ${a.id && a.id !== S.me.id ? `<button class="act" data-act="msg-open" data-to="${a.id}">💬 Message</button>` : ''}
        <span class="act muted">👁 ${num(p.views)}</span>
      </div>
      ${a.gender === 'female' && a.id !== S.me.id && S.cfg.features.calls ? `<div class="post-call"><button class="chip" data-act="call-open" data-to="${a.id}" data-kind="audio">📞 Audio</button><button class="chip" data-act="call-open" data-to="${a.id}" data-kind="video">🎥 Video</button></div>` : ''}
    </article>`;
  }
  const levelBadge = (lvl) => lvl ? `<span class="level" title="Level ${lvl}">Lv ${lvl}</span>` : '';

  async function loadHome() {
    const isFemale = S.me.gender === 'female';
    const [pop, feed] = await Promise.all([api('/api/popular'), api('/api/feed?kind=home')]);
    const cards = [];
    if (isFemale) {
      cards.push(`<button class="pcard create" data-act="composer-open" data-kind="post"><div class="pcard-av create-plus">＋</div><span>Create Post</span></button>`);
      cards.push(`<button class="pcard create reel" data-act="composer-open" data-kind="reel"><div class="pcard-av create-plus">🎬</div><span>Upload Reel</span></button>`);
    }
    pop.users.filter((u) => u.gender === 'female').slice(0, 6).forEach((u) => {
      cards.push(`<a class="pcard" href="#/u/${u.id}">
        <span class="pcard-avwrap"><span class="pcard-av">${u.avatar_url ? `<img src="${esc(u.avatar_url)}" alt="">` : esc(u.name.slice(0, 1))}</span>${u.online ? '<span class="dot-on"></span>' : ''}</span>
        <span class="pcard-name">${esc(u.name.split(' ')[0])}</span>${levelBadge(u.level)}</a>`);
    });
    const banner = (S.cfg.banners || [])[0];
    const feedHtml = feed.items.map((p) => postCard(p, { own: p.user_id === S.me.id })).join('');
    const html = `
      <section class="block home-actions">
        <div class="rail scroll-x" id="home-actions-rail">${cards.join('')}</div>
      </section>
      ${banner ? `<a class="banner" href="${esc(banner.link_url || '#/home')}" data-act="ad-click" data-id="${banner.id}"><img src="${esc(banner.image_url)}" alt=""><span class="banner-t">${esc(banner.title || '')}</span></a>` : ''}
      ${(feed.ads || []).map((ad) => `<div class="card ad"><div class="ad-tag">Sponsored</div><h4>${esc(ad.title || '')}</h4>${ad.image_url ? `<img class="ad-img" src="${esc(ad.image_url)}" alt="">` : ''}<p>${esc(ad.body || '')}</p><button class="btn-ghost sm" data-act="ad-cta" data-id="${ad.id}" data-url="${esc(ad.cta_url || '')}">${esc(ad.cta_label || 'Learn more')}</button></div>`).join('')}
      <section class="block">
        <div class="block-head"><h3>${isFemale ? 'Creator Feed' : 'Creator Posts'}</h3></div>
        ${feedHtml || emptyNote(isFemale ? 'No posts yet — create the first one!' : 'No creator posts yet. Check back soon!', '📝')}
      </section>`;
    shell(html, 'home');
    qsa('.post').forEach((el) => { api('/api/posts/' + el.dataset.post + '/view', { method: 'POST' }).catch(() => {}); });
  }

  /* ========================================================= COMPOSER ========================================================= */
  let composerState = null;
  function openComposer(kind) {
    if (S.me.gender !== 'female') return toast('Only female creators can create posts', true);
    composerState = { kind: kind === 'reel' ? 'reel' : 'text', files: [], urls: [], body: '', progress: 0, busy: false, meta: { location: null, tag: null, feeling: null } };
    sheet(composerHtml());
    renderComposerBody();
  }
  function composerHtml() {
    return `<div class="sheet-head"><h3>Create post</h3><button class="icon-btn" data-close="1">✕</button></div>
      <div class="sheet-body">
        <div class="comp-top">
          ${S.me.avatar_url ? `<img class="avatar" src="${esc(S.me.avatar_url)}" alt="">` : `<div class="avatar ph">${esc(S.me.name.slice(0, 1))}</div>`}
          <div><b>${esc(S.me.name)}</b>
            <select class="input sm" id="comp-audience" aria-label="Privacy"><option value="public">🌍 Public</option><option value="followers">👥 Followers</option><option value="private">🔒 Only Me</option></select></div>
        </div>
        <label class="field"><span id="comp-caption-label">What's on your mind?</span>
          <textarea class="input" id="comp-body" rows="5" maxlength="3000" placeholder="Write a caption…"></textarea></label>
        <div id="comp-meta"></div>
        <div id="comp-attach"></div>
        <div id="comp-progress"></div>
        <div class="comp-icons">
          <button data-act="comp-tab" data-v="photo">📷<span>Photo</span></button>
          <button data-act="comp-tab" data-v="video">🎥<span>Video</span></button>
          <button data-act="comp-tab" data-v="live">🔴<span>Live</span></button>
          <button data-act="comp-meta-open" data-m="location">📍<span>Location</span></button>
          <button data-act="comp-meta-open" data-m="tag">👥<span>Tag</span></button>
          <button data-act="comp-meta-open" data-m="feeling">😊<span>Feeling</span></button>
          <button data-act="comp-tab" data-v="reel">🎬<span>Reel</span></button>
        </div>
        <div class="sheet-actions"><button class="btn-ghost" data-close="1">Cancel</button><button class="btn-primary" data-act="comp-publish" id="comp-publish">Publish Post</button></div>
      </div>`;
  }
  function renderComposerMeta() {
    const m = composerState.meta; const box = qs('#comp-meta'); if (!box) return;
    let h = '';
    if (m.location !== null) h += `<label class="field"><span>📍 Location</span><input class="input" id="comp-loc" maxlength="120" placeholder="e.g. Dhaka, Bangladesh" value="${esc(m.location || '')}"></label>`;
    if (m.tag !== null) h += `<label class="field"><span>👥 Tag people</span><input class="input" id="comp-tag" maxlength="300" placeholder="@riha, @nusrat" value="${esc(m.tag || '')}"></label>`;
    if (m.feeling !== null) h += `<label class="field"><span>😊 Feeling</span><select class="input" id="comp-feeling">${['', 'happy', 'loved', 'sad', 'excited', 'blessed', 'relaxed', 'angry'].map((v) => `<option value="${v}"${m.feeling === v ? ' selected' : ''}>${v ? v[0].toUpperCase() + v.slice(1) : '— select —'}</option>`).join('')}</select></label>`;
    box.innerHTML = h;
    const b = (id, key, ev) => { const el = qs('#' + id); if (el) el.addEventListener(ev || 'input', () => { m[key] = el.value; }); };
    b('comp-loc', 'location'); b('comp-tag', 'tag'); b('comp-feeling', 'feeling', 'change');
  }
  function renderComposerBody() {
    const st = composerState;
    qsa('.comp-icons [data-act="comp-tab"]').forEach((b) => b.classList.toggle('on', b.dataset.v === st.kind));
    const box = qs('#comp-attach');
    const capLabel = qs('#comp-caption-label');
    const pub = qs('#comp-publish');
    pub.textContent = st.kind === 'reel' ? 'Publish Reel' : 'Publish Post';
    renderComposerMeta();
    if (st.kind === 'text' || st.kind === 'post') { capLabel.textContent = "What's on your mind?"; box.innerHTML = ''; return; }
    if (st.kind === 'photo') {
      capLabel.textContent = 'Caption';
      box.innerHTML = `<input type="file" id="comp-file" accept="image/jpeg,image/png,image/webp,image/gif" multiple hidden>
        <button class="btn-ghost" data-act="comp-pick">📷 Select photos</button>
        <div class="preview-grid">${st.urls.map((u, i) => `<span class="prev"><img src="${esc(u)}" alt=""><button data-act="comp-remove" data-i="${i}" class="prev-x">✕</button></span>`).join('')}</div>`;
      qs('#comp-file').addEventListener('change', (e) => handleFiles(e.target.files, 'image'));
    } else {
      capLabel.textContent = st.kind === 'reel' ? 'Caption + #hashtags' : 'Caption';
      box.innerHTML = `<input type="file" id="comp-file" accept="video/mp4,video/webm,video/quicktime,video/3gpp" hidden>
        <button class="btn-ghost" data-act="comp-pick">🎬 Select video</button>
        <div class="preview-grid">${st.urls.map((u, i) => `<span class="prev"><video src="${esc(u)}" muted playsinline controls></video><button data-act="comp-remove" data-i="${i}" class="prev-x">✕</button></span>`).join('')}</div>`;
      qs('#comp-file').addEventListener('change', (e) => handleFiles(e.target.files, 'video'));
    }
  }
  async function handleFiles(fileList, kind) {
    const files = Array.from(fileList || []);
    const maxCount = kind === 'video' ? 1 : 6;
    if (!files.length) return;
    for (const f of files.slice(0, maxCount)) {
      try {
        const prog = (p) => { composerState.progress = p; qs('#comp-progress').innerHTML = `<div class="bar"><i style="width:${p}%"></i></div><div class="muted">Uploading… ${p}%</div>`; };
        const d = await upload(f, kind === 'video' ? 'video' : 'image', prog);
        composerState.urls.push(d.url);
      } catch (err) { toast(err.message, true); }
    }
    qs('#comp-progress').innerHTML = '';
    renderComposerBody();
  }
  async function publishPost() {
    const st = composerState;
    const body = (qs('#comp-body') || {}).value.trim() || '';
    const hashtags = (body.match(/#[\w\u0980-\u09FF]+/g) || []).join(' ');
    if (st.kind === 'reel' && !st.urls.length) return toast('Select a vertical video for your reel', true);
    if ((st.kind === 'photo' || st.kind === 'video') && !st.urls.length) return toast('Select media first', true);
    if (!body && !st.urls.length) return toast('Write something or add media', true);
    const type = st.kind === 'reel' ? 'reel' : (st.urls.length ? st.kind : 'post');
    st.busy = true; qs('#comp-publish').textContent = 'Publishing…';
    try {
      const media = st.urls.map((url) => ({ url, kind: (st.kind === 'photo') ? 'image' : (st.kind === 'reel' ? 'video' : st.kind === 'video' ? 'video' : 'image') }));
      const pick = (id) => (qs('#' + id) ? qs('#' + id).value.trim() : '');
      await api('/api/posts', { method: 'POST', body: { type: st.kind === 'text' ? 'post' : type, body, media, hashtags, audience: pick('comp-audience') || 'public', feeling: pick('comp-feeling') === '— select —' ? '' : pick('comp-feeling'), location_tag: pick('comp-loc'), tagged: pick('comp-tag') } });
      closeSheet();
      toast(st.kind === 'reel' ? 'Reel published!' : 'Post published!');
      go('#/home');
      if (location.hash === '#/home') render();
    } catch (err) { toast(err.message, true); st.busy = false; qs('#comp-publish').textContent = st.kind === 'reel' ? 'Publish Reel' : 'Publish Post'; }
  }

  /* ============================================================ REELS ============================================================ */
  let reelFilter = 'for_you', reelIdx = 0;
  async function loadReels() {
    if (!S.cfg.features.reels) { shell(emptyNote('Reels are currently disabled by the admin.', '🎬'), 'reels'); return; }
    const feed = await api('/api/feed?kind=reels&filter=' + encodeURIComponent(reelFilter));
    S.reels = feed.items || [];
    reelIdx = 0;
    const tabs = [['for_you', 'For You'], ['trending', 'Trending'], ['popular', 'Popular'], ['following', 'Following']]
      .map(([k, l]) => `<button class="${reelFilter === k ? 'on' : ''}" data-act="reel-filter" data-v="${k}">${l}</button>`).join('');
    const html = `<div class="reels-page">
      <div class="reel-tabs seg">${tabs}</div>
      <div class="reel-track" id="reel-track">${S.reels.map(reelHtml).join('') || emptyNote('No reels yet.', '🎬')}</div>
    </div>`;
    shell(html, 'reels', { flush: true });
    const track = qs('#reel-track');
    qsa('.reel').forEach((el, i) => {
      if (i !== 0) return; const v = el.querySelector('video'); if (v) { v.muted = true; v.play().catch(() => {}); }
      api('/api/posts/' + el.dataset.post + '/view', { method: 'POST' }).catch(() => {});
    });
    if (track) {
      const obs = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          const v = en.target.querySelector('video');
          if (en.isIntersecting && en.intersectionRatio > 0.6) {
            if (v) { v.muted = true; v.play().catch(() => {}); }
            api('/api/posts/' + en.target.dataset.post + '/view', { method: 'POST' }).catch(() => {});
          } else if (v) v.pause();
        });
      }, { threshold: [0.2, 0.6, 0.9] });
      qsa('.reel').forEach((r) => obs.observe(r));
    }
  }
  function reelHtml(p) {
    const a = p.author || {};
    const vid = (p.media || []).find((m) => m.kind === 'video') || (p.media || [])[0];
    return `<section class="reel" data-post="${p.id}">
      ${vid ? `<video class="reel-video" src="${esc(vid.url)}" loop playsinline autoplay muted poster="${esc(vid.poster || '')}"></video>` : '<div class="reel-video ph"></div>'}
      <div class="reel-side">
        <button class="rbtn ${p.liked ? 'on' : ''}" data-act="like" data-id="${p.id}"><span>${p.liked ? '❤️' : '🤍'}</span><small>${num(p.likes)}</small></button>
        <button class="rbtn" data-act="gift-open" data-to="${a.id}" data-src="reel"><span>🎁</span><small>Gift</small></button>
        <div class="rbtn muted"><span>👁</span><small>${num(p.views)}</small></div>
        ${a.id !== S.me.id ? `<button class="rbtn" data-act="msg-open" data-to="${a.id}"><span>💬</span><small>Message</small></button>` : ''}
      </div>
      <div class="reel-meta">
        <a href="#/u/${a.id}" class="reel-creator">${a.avatar_url ? `<img class="avatar sm" src="${esc(a.avatar_url)}" alt="">` : `<span class="avatar sm ph">${esc((a.name || '?')[0])}</span>`} ${esc(a.name || 'Creator')} ${levelBadge(a.level)}</a>
        ${p.body ? `<div class="reel-cap">${esc(p.body)}</div>` : ''}
      </div>
    </section>`;
  }

  /* ========================================================== PROFILE ========================================================== */
  async function loadProfile(id) {
    const target = id ? await api('/api/users/' + id) : await api('/api/auth/me');
    const u = target.user || target;
    const isSelf = u.id === S.me.id;
    const isFemale = u.gender === 'female';
    const feed = await api('/api/feed?kind=home&limit=50').catch(() => ({ items: [] }));
    const posts = (feed.items || []).filter((p) => p.user_id === u.id);
    const cover = u.cover_url ? `<div class="cover" style="background-image:url('${esc(u.cover_url)}')">${isSelf ? '<button class="chip on-cover" data-act="pick-cover">Change Cover</button>' : ''}</div>` : `<div class="cover ph"><span>${esc(S.cfg.app.name)}</span>${isSelf ? '<button class="chip on-cover" data-act="pick-cover">Add Cover Photo</button>' : ''}</div>`;
    const avatar = u.avatar_url
      ? `<img class="profile-av" src="${esc(u.avatar_url)}" alt="">`
      : `<div class="profile-av ph">${esc(u.name.slice(0, 1))}</div>`;
    const selfMenu = isFemale ? `
        <div class="split-3">
          <a class="tile" href="#/dashboard"><b>📊</b><span>My Dashboard</span></a>
          <a class="tile" href="#/wallet"><b>🪙</b><span>Buy Coins</span></a>
          <a class="tile" href="#/withdraw"><b>🏦</b><span>Withdraw</span></a>
          <a class="tile" href="#/gifts"><b>🎁</b><span>My Gifts</span></a>
          <a class="tile" href="#/earnings"><b>📈</b><span>Earnings History</span></a>
          <a class="tile" href="#/kyc"><b>🪪</b><span>KYC ${kycChip(u.kyc_status)}</span></a>
          <a class="tile" href="#/premium"><b>⭐</b><span>Premium</span></a>
          <a class="tile" href="#/referral"><b>🤝</b><span>Referral</span></a>
          <a class="tile" href="#/settings"><b>⚙️</b><span>Settings</span></a>
        </div>` : `
        <div class="split-3">
          <a class="tile" href="#/wallet"><b>🪙</b><span>Buy Coins</span></a>
          <a class="tile" href="#/premium"><b>⭐</b><span>Premium</span></a>
          <a class="tile" href="#/settings"><b>⚙️</b><span>Settings</span></a>
          <a class="tile" href="#/support"><b>🆘</b><span>Help &amp; Support</span></a>
          <a class="tile" href="#/orders"><b>📦</b><span>My Orders</span></a>
          <a class="tile" href="#/calls"><b>📞</b><span>Call History</span></a>
        </div>`;
    const maleFields = !isFemale ? `<div class="info-grid">
        ${u.location ? `<div><small>Location</small><span>${esc(u.location)}</span></div>` : ''}
        ${u.education ? `<div><small>Education</small><span>${esc(u.education)}</span></div>` : ''}
        ${u.qualification ? `<div><small>Qualification</small><span>${esc(u.qualification)}</span></div>` : ''}
        ${u.occupation ? `<div><small>Occupation</small><span>${esc(u.occupation)}</span></div>` : ''}
      </div>` : '';
    const html = `
      ${cover}
      <div class="profile-head">
        <div class="av-wrap">${avatar}${isSelf ? `<label class="av-cam" title="Change profile picture"><input type="file" id="avatar-input" accept="image/*" hidden>📷</label>` : ''}</div>
        <div class="profile-main">
          <h2>${esc(u.name)} ${isFemale ? levelBadge(u.level) : ''} ${u.online ? '<span class="online-dot" title="Online"></span>' : ''}</h2>
          <div class="pmeta">ID #${u.id}${u.premium_plan ? ` · <span class="tag">${esc(u.premium_plan)}</span>` : ''}</div>
          ${u.bio ? `<p class="bio">${esc(u.bio)}</p>` : ''}
        </div>
      </div>
      ${isSelf ? maleFields : ''}
      <div class="stats-row">
        <div><b>${num(u.posts)}</b><small>Posts</small></div>
        <div><b>${num(u.followers)}</b><small>Followers</small></div>
        <div><b>${num(u.following)}</b><small>Following</small></div>
        ${isFemale ? `<div><b>${num(u.likes)}</b><small>Likes</small></div>` : ''}
      </div>
      ${isSelf ? `<div class="profile-actions"><button class="btn-ghost" data-act="edit-profile">✏️ Edit Profile</button><button class="btn-ghost" data-act="logout">Logout</button></div>${selfMenu}` : `
        <div class="profile-actions">
          <button class="btn-primary" data-act="follow" data-id="${u.id}">${u.isfollowing ? 'Following' : '+ Follow'}</button>
          <button class="btn-ghost" data-act="msg-open" data-to="${u.id}">💬 Message</button>
          ${isFemale ? `<button class="btn-ghost" data-act="gift-open" data-to="${u.id}" data-src="profile">🎁 Gift</button>` : ''}
        </div>
        ${isFemale && S.cfg.features.calls ? `<div class="profile-actions"><button class="btn-ghost" data-act="call-open" data-to="${u.id}" data-kind="audio">📞 Audio Call</button><button class="btn-ghost" data-act="call-open" data-to="${u.id}" data-kind="video">🎥 Video Call</button></div>` : ''}
      `}
      <section class="block"><div class="block-head"><h3>${isSelf ? 'My Posts' : 'Posts'}</h3></div>
        ${posts.map((p) => postCard(p, { own: isSelf })).join('') || emptyNote('No posts to show yet.', '📭')}</section>`;
    shell(html, isSelf ? 'profile' : 'home');
    const ai = qs('#avatar-input');
    if (ai) ai.addEventListener('change', () => setAvatar(ai.files[0]));
  }
  const kycChip = (st) => st === 'approved' ? '✅' : st === 'pending' ? '⏳' : '';
  async function setAvatar(file) {
    if (!file) return;
    try {
      const d = await upload(file, 'image');
      await api('/api/me/avatar', { method: 'POST', body: { url: d.url } });
      await refreshMe();
      toast('Profile picture updated');
      render();
    } catch (err) { toast(err.message, true); }
  }

  async function refreshMe() {
    const d = await api('/api/auth/me');
    S.me = d.user;
  }

  /* ============================================================ WALLET ============================================================ */
  async function loadWallet() {
    const [w, txs] = await Promise.all([api('/api/wallet'), api('/api/wallet/transactions')]);
    const curOpts = (S.cfg.currencies || []).map((c) => `<option value="${esc(c.code)}" ${c.code === S.cfg.app.default_currency ? 'selected' : ''}>${esc(c.code)}</option>`).join('');
    const pkg = (S.cfg.packages || []).map((p) => `<button class="chip" data-act="pkg" data-usd="${p.amount}" data-coins="${p.coins}">${esc(p.label || usd(p.amount * 100))} · ${num(p.coins)} 🪙</button>`).join('');
    const html = `
      <div class="wallet-hero card">
        <small>Coin balance</small>
        <div class="wallet-big">🪙 ${num(w.coins)}</div>
        <div class="muted">≈ ${usd(w.coins * S.cfg.rates.coin_usd * 100)} · 1 USD = ${num(S.cfg.rates.coins_per_usd)} coins</div>
        ${S.me.gender === 'female' ? `<div class="wallet-sub">Available earnings: <b>${usd(w.earnings_cents)}</b> · <a class="link" href="#/withdraw">Withdraw →</a></div>` : ''}
      </div>
      <section class="block">
        <div class="block-head"><h3>Buy Coins</h3></div>
        <div class="card">
          <div class="chips">${pkg}</div>
          <label class="field"><span>Amount (<span id="dep-cur">${esc(S.cfg.app.default_currency)}</span>)</span><input class="input" id="dep-amount" type="number" min="1" step="1" inputmode="decimal" placeholder="e.g. 500"></label>
          <label class="field"><span>Currency</span><select class="input" id="dep-currency">${curOpts}</select></label>
          <label class="field"><span>Payment method</span>
            <select class="input" id="dep-method">
              <option value="bkash">bKash (manual — admin approval)</option>
              <option value="nagad">Nagad (manual — admin approval)</option>
              <option value="rocket">Rocket (manual — admin approval)</option>
              <option value="bank">Bank transfer (manual — admin approval)</option>
              <option value="visa">Visa card</option>
              <option value="mastercard">Mastercard</option>
              <option value="paypal">PayPal</option>
            </select></label>
          <label class="field"><span>Transaction ID / reference</span><input class="input" id="dep-trx" maxlength="60" placeholder="TrxID from your payment app"></label>
          <label class="field"><span>Payment slip (optional)</span><input class="input" id="dep-slip" type="file" accept="image/png,image/jpeg,application/pdf"></label>
          <div id="dep-info" class="muted"></div>
          <button class="btn-primary" data-act="deposit">Submit deposit</button>
        </div>
      </section>
      <section class="block"><div class="block-head"><h3>Recent transactions</h3></div>
        <div class="card list">${(txs.items || []).map((t) => `<div class="lrow"><div><b>${esc(t.kind)}</b><small>${esc((t.created_at || '').slice(0, 16).replace('T', ' '))}</small></div><span class="${t.amount < 0 ? 'neg' : 'pos'}">${t.amount > 0 ? '+' : ''}${num(t.amount)} 🪙</span></div>`).join('') || emptyNote('No transactions yet.', '🪙')}</div>
      </section>`;
    shell(html, 'profile');
  }
  async function submitDeposit() {
    const amount = Number(qs('#dep-amount').value);
    const currency = qs('#dep-currency').value;
    const method = qs('#dep-method').value;
    const trx = qs('#dep-trx').value.trim();
    const slipInput = qs('#dep-slip');
    if (!amount || amount <= 0) return toast('Enter an amount', true);
    let slip_url;
    try {
      if (slipInput.files && slipInput.files[0]) {
        const d = await upload(slipInput.files[0], 'doc'); slip_url = d.url;
      }
      const r = await api('/api/wallet/deposit', { method: 'POST', body: { method, currency, amount, trx_id: trx, slip_url } });
      toast(`Deposit submitted — ${num(r.coins)} coins pending admin approval`);
      loadWallet();
    } catch (err) { toast(err.message, true); }
  }

  /* ============================================================ EARNINGS ============================================================ */
  async function loadDashboard() {
    const e = await api('/api/earnings');
    const stat = (label, cents, ic) => `<div class="stat"><small>${esc(label)}</small><b>${usd(cents)}</b><i>${ic}</i></div>`;
    const html = `
      <div class="card dash-hero"><small>Available Dollar Balance</small><div class="wallet-big">${usd(e.available_cents)}</div><div class="muted">Total earnings ${usd(e.total_earnings_cents)}</div></div>
      <div class="split">
        ${stat('Total Withdrawn', e.total_withdrawn_cents, '🏦')}
        ${stat('Pending Withdrawals', e.pending_withdraw_cents, '⏳')}
        ${stat('Gift Income', e.gift_income_cents, '🎁')}
        ${stat('Audio Call Income', e.audio_income_cents, '📞')}
        ${stat('Video Call Income', e.video_income_cents, '🎥')}
        ${stat('Video View Income', e.view_income_cents, '👁')}
        ${stat('Live Gift Income', e.live_income_cents, '📡')}
        ${stat('Referral Income', e.referral_income_cents, '🤝')}
        ${stat('Bonus Income', e.bonus_income_cents, '🎉')}
      </div>
      <div class="profile-actions"><a class="btn-primary" href="#/withdraw">Withdraw</a><a class="btn-ghost" href="#/gifts">My Gifts</a><a class="btn-ghost" href="#/earnings">Earnings History</a></div>`;
    shell(html, 'profile');
  }
  async function loadEarnings() {
    const e = await api('/api/earnings');
    const html = `
      <div class="card"><h3>Earnings History</h3><div class="muted">KYC status: <b>${esc(e.kyc_status || 'not_submitted')}</b> ${kycChip(e.kyc_status)}</div></div>
      <div class="card list">${(e.recent || []).map((r) => `<div class="lrow"><div><b>${esc(r.reason || r.kind || '')}</b><small>${esc((r.created_at || '').slice(0, 16).replace('T', ' '))}</small></div><span class="${r.delta_cents < 0 ? 'neg' : 'pos'}">${r.delta_cents > 0 ? '+' : ''}${usd(r.delta_cents)}</span></div>`).join('') || emptyNote('No earnings yet.', '📈')}</div>`;
    shell(html, 'profile');
  }
  async function loadWithdraw() {
    const [w, list] = await Promise.all([api('/api/wallet'), api('/api/wallet/withdrawals')]);
    const blocked = S.me.kyc_status !== 'approved';
    const html = `
      <div class="card"><h3>Withdraw</h3><div class="muted">Available: <b>${usd(w.earnings_cents)}</b> · Fee ${w.rates.withdraw_fee_pct}% · Min ${usd(w.rates.min_withdraw_cents)} · 1 USD = ${w.rates.usd_bdt} BDT</div>
        ${blocked ? `<div class="notice">KYC must be approved before withdrawing. <a class="link" href="#/kyc">Complete KYC →</a></div>` : ''}
        <label class="field"><span>Amount (USD)</span><input class="input" id="wd-amount" type="number" min="1" step="0.01" placeholder="e.g. 10.00"></label>
        <label class="field"><span>Currency</span><select class="input" id="wd-currency">${(S.cfg.currencies || []).map((c) => `<option value="${esc(c.code)}">${esc(c.code)}</option>`).join('')}</select></label>
        <label class="field"><span>Payout method</span><select class="input" id="wd-method"><option value="bkash">bKash</option><option value="nagad">Nagad</option><option value="rocket">Rocket</option><option value="bank">Bank</option><option value="paypal">PayPal</option></select></label>
        <label class="field"><span>Payout account (number / email / bank details)</span><input class="input" id="wd-account" maxlength="120"></label>
        <button class="btn-primary" data-act="withdraw" ${blocked ? 'disabled' : ''}>Submit withdrawal request</button>
      </div>
      <section class="block"><div class="block-head"><h3>Withdrawal requests</h3></div>
        <div class="card list">${(list.items || []).map((r) => `<div class="lrow"><div><b>${usd(r.net_cents)} net</b><small>${esc(r.method)} · ${esc(r.account)} · ${esc((r.created_at || '').slice(0, 10))}</small></div><span class="tag st-${esc(r.status)}">${esc(r.status)}</span></div>`).join('') || emptyNote('No withdrawals yet.', '🏦')}</div></section>`;
    shell(html, 'profile');
  }
  async function submitWithdraw() {
    try {
      const r = await api('/api/wallet/withdraw', { method: 'POST', body: {
        amount: Number(qs('#wd-amount').value), currency: qs('#wd-currency').value,
        method: qs('#wd-method').value, account: qs('#wd-account').value.trim() } });
      toast(`Withdrawal ${usd(r.withdrawal.amount_cents)} submitted — pending approval`);
      loadWithdraw();
    } catch (err) { toast(err.message, true); }
  }
  async function loadGifts() {
    const d = await api('/api/gifts/received');
    const html = `<div class="card"><h3>My Gifts</h3><div class="muted">Gift income: <b>${usd(d.total_cents || 0)}</b></div></div>
      <div class="gift-grid">${(d.items || []).map((g) => `<div class="gift-card">
        <div class="g-emoji">${esc(g.emoji)}</div><div class="g-name">${esc(g.gift_name)}</div>
        <div class="muted">${esc(g.sender_name || 'Someone')} · ×${g.qty}</div>
        <div class="g-val">${usd(g.payout_cents * g.qty)}</div>
        ${g.converted ? '<span class="tag st-approved">Converted</span>' : `<button class="btn-primary sm" data-act="convert-gift" data-id="${g.id}">Convert</button>`}
      </div>`).join('') || emptyNote('No gifts received yet.', '🎁')}
      </div>`;
    shell(html, 'profile');
  }

  /* ============================================================== KYC ============================================================== */
  async function loadKyc() {
    const d = await api('/api/kyc');
    const frames = [['nid_front', 'NID / Passport Front'], ['nid_back', 'NID Back'], ['face_front', 'Face — Front (liveness)'], ['face_left', 'Face — Left'], ['face_right', 'Face — Right']];
    const html = `<div class="card"><h3>KYC &amp; Face Verification</h3>
        <div class="muted">Status: <b>${esc(d.status || 'not_submitted')}</b> ${kycChip(d.status)}</div>
        <p class="muted">Documents are stored privately and only reviewed by the KYC admin. Required before withdrawing earnings.</p></div>
      <div class="card">
        <div class="grid-3">${frames.map(([k, label]) => `<label class="kyc-frame"><span>${label}</span><input type="file" accept="image/*" capture="user" data-kyc="${k}" id="kyc-${k}" hidden><span class="kyc-prev" id="prev-${k}">📷 Tap to capture / choose</span></label>`).join('')}</div>
        <button class="btn-primary" data-act="kyc-submit">Submit for verification</button>
      </div>
      <div class="card list">${(d.documents || []).map((r) => `<div class="lrow"><b>${esc((r.created_at || '').slice(0, 10))}</b><span class="tag st-${esc(r.status)}">${esc(r.status)}</span></div>`).join('')}</div>`;
    shell(html, 'profile');
    qsa('[data-kyc]').forEach((inp) => inp.addEventListener('change', async () => {
      if (!inp.files[0]) return;
      const box = qs('#prev-' + inp.dataset.kyc);
      box.textContent = 'Uploading…';
      try { const u = await upload(inp.files[0], 'image'); box.innerHTML = `<img src="${esc(u.url)}" alt="">`; box.dataset.url = u.url; }
      catch (err) { box.textContent = 'Upload failed'; toast(err.message, true); }
    }));
  }
  async function submitKyc() {
    const body = {};
    for (const k of ['nid_front', 'nid_back', 'face_front', 'face_left', 'face_right']) {
      const box = qs('#prev-' + k);
      if (!box || !box.dataset.url) return toast('Upload all 5 verification photos', true);
      body[k] = box.dataset.url;
    }
    try { await api('/api/kyc', { method: 'POST', body }); toast('KYC submitted — under review'); loadKyc(); }
    catch (err) { toast(err.message, true); }
  }

  /* ============================================================= CHAT ============================================================= */
  async function loadChats() {
    const d = await api('/api/chat/conversations');
    const items = d.items || [];
    const html = `<div class="block-head"><h3>Messenger</h3><a class="link" href="#/discover">New chat</a></div>
      <div class="chips"><span class="chip on">All (${d.counts.all})</span><span class="chip">Requests (${d.counts.requests})</span></div>
      <div class="card list">${items.map((c) => `<a class="lrow conv" href="#/chat/${c.other.id}">
        <span class="cav">${c.other.avatar_url ? `<img class="avatar" src="${esc(c.other.avatar_url)}" alt="">` : `<span class="avatar ph">${esc(c.other.name.slice(0, 1))}</span>`}${c.other.online ? '<span class="dot-on"></span>' : ''}</span>
        <div class="conv-main"><b>${esc(c.other.name)}</b><small>${esc(c.last_message || (c.status === 'pending' ? 'Message request — accept to chat' : 'Say hello 👋'))}</small></div>
        ${c.unread ? `<span class="unread">${c.unread}</span>` : ''}
        ${c.status === 'pending' && c.other.id < S.me.id ? `<button class="btn-primary sm" data-act="accept-conv" data-id="${c.id}">Accept</button>` : ''}
      </a>`).join('') || emptyNote('No conversations yet. Find creators to message.', '💬')}</div>`;
    shell(html, 'home');
  }
  let chatPoll = null;
  let chatRefuseUntil = 0;
  async function loadChat(userId) {
    const d = await api('/api/chat/messages/' + userId);
    const o = d.other;
    const html = `<div class="chat-page">
      <div class="chat-head">
        <button class="icon-btn" data-act="back">←</button>
        <a class="chat-who" href="#/u/${o.id}">${o.avatar_url ? `<img class="avatar sm" src="${esc(o.avatar_url)}" alt="">` : `<span class="avatar sm ph">${esc(o.name.slice(0, 1))}</span>`}<span>${esc(o.name)}</span>${o.online ? '<span class="online-dot"></span>' : ''}</a>
        <button class="icon-btn" data-act="gift-open" data-to="${o.id}" data-src="chat">🎁</button>
        ${o.gender === 'female' && S.cfg.features.calls ? `<button class="icon-btn" data-act="call-open" data-to="${o.id}" data-kind="audio">📞</button><button class="icon-btn" data-act="call-open" data-to="${o.id}" data-kind="video">🎥</button>` : ''}
      </div>
      <div class="chat-body" id="chat-body">${(d.items || []).map(bubbleHtml).join('') || emptyNote('Start the conversation.', '👋')}</div>
      <form class="chat-input" id="chat-form">
        ${(d.conversation && d.conversation.status === 'pending') ? '<div class="muted">Request pending — you can send one message.</div>' : ''}
        <label class="icon-btn" title="Attach photo"><input type="file" id="chat-file" accept="image/*,video/mp4" hidden>📎</label>
        <input class="input" id="chat-text" placeholder="Write a message…" autocomplete="off" maxlength="1000">
        <button class="btn-primary sm" type="submit">Send</button>
      </form>
    </div>`;
    shell(html, 'home', { flush: true });
    const body = qs('#chat-body'); if (body) body.scrollTop = body.scrollHeight;
    qs('#chat-file').addEventListener('change', async (e) => {
      const f = e.target.files[0]; if (!f) return;
      try { const kind = f.type.startsWith('video') ? 'video' : 'image'; const u = await upload(f, kind); sendMessage(userId, '', u.url, kind); }
      catch (err) { toast(err.message, true); }
    });
    qs('#chat-form').addEventListener('submit', (e) => {
      e.preventDefault();
      const t = qs('#chat-text').value.trim(); if (!t) return;
      qs('#chat-text').value = '';
      sendMessage(userId, t);
    });
    if (chatPoll) clearInterval(chatPoll);
    let lastCount = (d.items || []).length;
    chatPoll = setInterval(async () => {
      if (location.hash !== '#/chat/' + userId) { clearInterval(chatPoll); chatPoll = null; return; }
      try {
        const n = await api('/api/chat/messages/' + userId);
        if ((n.items || []).length !== lastCount) {
          lastCount = n.items.length;
          const b = qs('#chat-body'); if (b) { b.innerHTML = n.items.map(bubbleHtml).join(''); b.scrollTop = b.scrollHeight; }
        }
      } catch (e) {}
    }, 3000);
  }
  function bubbleHtml(m) {
    const mine = m.sender_id === S.me.id;
    return `<div class="bub-row ${mine ? 'me' : 'them'}">
      ${m.kind === 'gift' ? `<div class="bub gift"><span class="g-emoji">${esc(m.gift_emoji || '🎁')}</span> ${esc(m.gift_name || 'Gift')} ×${esc(m.gift_qty || 1)}</div>`
        : m.media_url ? `<div class="bub"><${m.kind === 'video' ? `video src="${esc(m.media_url)}" controls playsinline` : `img src="${esc(m.media_url)}" alt=""`} class="bub-media"></div>`
        : m.kind === 'call' ? `<div class="bub call">${esc(m.body || 'Call')}</div>`
        : `<div class="bub">${esc(m.body || '')}</div>`}
      <small>${esc((m.created_at || '').slice(11, 16))}</small>
    </div>`;
  }
  async function sendMessage(userId, body, media_url, kind) {
    try {
      await api('/api/chat/messages/' + userId, { method: 'POST', body: { body, media_url, kind: kind || 'text' } });
      const b = qs('#chat-body');
      const n = await api('/api/chat/messages/' + userId);
      if (b) { b.innerHTML = n.items.map(bubbleHtml).join(''); b.scrollTop = b.scrollHeight; }
    } catch (err) { toast(err.message, true); }
  }
  async function openChatWith(userId) {
    try {
      await api('/api/chat/start', { method: 'POST', body: { user_id: Number(userId) } });
      go('#/chat/' + userId);
    } catch (err) { toast(err.message, true); }
  }

  /* ============================================================ GIFTS UI ============================================================ */
  function openGiftSheet(toId, source) {
    const gs = S.cfg.gifts || [];
    sheet(`<div class="sheet-head"><h3>Send a Gift</h3><button class="icon-btn" data-close="1">✕</button></div>
      <div class="sheet-body">
        <div class="gift-grid">${gs.map((g) => `<button class="gift-card" data-act="gift-send" data-key="${esc(g.key)}" data-to="${toId}" data-src="${esc(source)}">
          <div class="g-emoji">${esc(g.emoji)}</div><div class="g-name">${esc(g.name)}</div><div class="g-val">${num(g.coins)} 🪙</div></button>`).join('')}</div>
        <div class="muted">Your balance: ${num(S.me.coins)} coins · <a class="link" href="#/wallet" data-close="1">Buy coins</a></div>
      </div>`);
  }
  async function sendGift(key, toId, source) {
    try {
      const r = await api('/api/gifts/send', { method: 'POST', body: { gift_key: key, to_user_id: Number(toId), qty: 1, source: source || 'profile' } });
      S.me.coins = r.coins_left;
      closeSheet();
      toast(`Gift sent! ${num(r.coins_left)} coins left`);
      render();
    } catch (err) { toast(err.message, true); }
  }

  /* ============================================================ CALLS ============================================================ */
  let callState = null;
  async function startCall(toId, kind) {
    if (!S.cfg.features.calls) return toast('Calling is disabled', true);
    try {
      const r = await api('/api/calls', { method: 'POST', body: { to_user_id: Number(toId), kind } });
      await openCallScreen(r.call);
    } catch (err) { toast(err.message, true); }
  }
  async function openCallScreen(call) {
    callState = { call, stream: null, timer: null };
    modalHost.innerHTML = `<div class="call-screen">
      <div class="call-top"><div class="call-name">${esc(call.kind === 'video' ? 'Video' : 'Audio')} call · ${esc(call.other_name || 'Creator')}</div><div class="call-status" id="call-status">Ringing…</div></div>
      <div class="call-media"><video id="rem-video" autoplay playsinline hidden></video><video id="loc-video" autoplay playsinline muted hidden></video></div>
      <div class="call-bottom"><div class="call-rate">${call.rate_coins} coins / sec</div><button class="btn-danger" data-act="call-end">End call</button></div>
    </div>`;
    document.body.classList.add('locked');
    try {
      if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
        callState.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: call.kind === 'video' });
        const lv = qs('#loc-video'); if (lv && call.kind === 'video') { lv.srcObject = callState.stream; lv.hidden = false; }
      }
    } catch (e) { toast('Microphone/camera permission not granted', true); }
    const rv = qs('#rem-video'); if (rv && call.kind === 'video' && callState.stream) rv.srcObject = callState.stream;
    callState.timer = setInterval(async () => {
      try {
        const d = await api('/api/calls/' + call.id);
        S.me.coins = d.coins;
        const st = qs('#call-status'); if (st) st.textContent = d.call.status + ' · ' + d.call.billed_sec + 's';
        if (d.call.status === 'ended' || d.call.status === 'rejected') endCallLocal('Call ended');
        else if (d.call.status === 'active') { try { await api('/api/calls/' + call.id + '/tick', { method: 'POST' }); } catch (e) { endCallLocal(e.message); } }
      } catch (e) {}
    }, 1000);
  }
  function endCallLocal(msg) {
    if (callState) {
      if (callState.timer) clearInterval(callState.timer);
      if (callState.stream) callState.stream.getTracks().forEach((t) => t.stop());
      callState = null;
    }
    modalHost.innerHTML = ''; document.body.classList.remove('locked');
    if (msg) toast(msg);
    render();
  }
  async function endCall() {
    if (callState) { try { await api('/api/calls/' + callState.call.id + '/end', { method: 'POST' }); } catch (e) {} }
    endCallLocal('Call ended');
  }
  async function loadCallHistory() {
    const d = await api('/api/calls/history');
    const html = `<div class="card"><h3>Call History</h3></div><div class="card list">${(d.items || []).map((c) => `<div class="lrow"><div><b>${esc(c.kind === 'video' ? '🎥 Video' : '📞 Audio')} · ${esc(c.other_name || '')}</b><small>${esc((c.created_at || '').slice(0, 16).replace('T', ' '))} · ${c.billed_sec}s</small></div><span class="${c.coins_spent ? 'neg' : 'pos'}">${c.coins_spent ? '-' + num(c.coins_spent) + ' 🪙' : '+' + usd(c.payout_cents)}</span></div>`).join('') || emptyNote('No calls yet.', '📞')}</div>`;
    shell(html, 'profile');
  }

  /* ============================================================ SHOPPING ============================================================ */
  let shopCat = '';
  async function loadShop(cat) {
    if (S.me.gender !== 'female' || !S.cfg.features.shopping) { shell(emptyNote('Shopping is available for female users only.', '🛍️'), 'profile'); return; }
    if (cat !== undefined) shopCat = cat;
    const [prods, cart] = await Promise.all([api('/api/shop/products' + (shopCat ? '?category=' + encodeURIComponent(shopCat) : '')), api('/api/shop/cart')]);
    const cats = (prods.categories || []).map((c) => `<button class="cat ${shopCat === c.key ? 'on' : ''}" data-act="shop-cat" data-v="${esc(c.key)}"><span class="cat-ic">${esc(c.emoji)}</span>${esc(c.label)}</button>`).join('');
    const html = `
      <div class="shop-hero"><h2>SKP <b>Shop</b></h2><p>Fashion, beauty, electronics &amp; more</p></div>
      <div class="rail scroll-x cats"><button class="cat ${!shopCat ? 'on' : ''}" data-act="shop-cat" data-v=""><span class="cat-ic">✨</span>All</button>${cats}</div>
      <div class="block-head"><h3>Products</h3><button class="chip" data-act="cart-open">🛒 Cart (${cart.count})</button></div>
      <div class="prod-grid">${(prods.items || []).map((p) => `<div class="prod">
        <div class="prod-img">${p.image_url ? `<img src="${esc(p.image_url)}" alt="" loading="lazy">` : '🛍️'}</div>
        <div class="prod-name">${esc(p.name)}</div>
        <div class="prod-price">৳${(p.price_minor / 100).toFixed(0)}</div>
        <button class="btn-primary sm" data-act="cart-add" data-id="${p.id}" ${p.stock <= 0 ? 'disabled' : ''}>${p.stock <= 0 ? 'Out of stock' : 'Add to cart'}</button>
      </div>`).join('') || emptyNote('No products in this category yet.', '🛍️')}</div>`;
    shell(html, 'shop');
  }
  async function openCart() {
    try {
      const c = await api('/api/shop/cart');
      sheet(`<div class="sheet-head"><h3>Your Cart</h3><button class="icon-btn" data-close="1">✕</button></div>
        <div class="sheet-body">
          <div class="card list">${(c.items || []).map((i) => `<div class="lrow"><div><b>${esc(i.name)}</b><small>×${i.qty} · ৳${(i.price_minor / 100).toFixed(0)}</small></div>
            <button class="icon-btn sm" data-act="cart-remove" data-id="${i.id}">✕</button></div>`).join('') || emptyNote('Cart is empty', '🛒')}</div>
          ${c.items.length ? `<div class="muted">Subtotal: <b>৳${(c.subtotal_minor / 100).toFixed(2)}</b></div>
          <label class="field"><span>Delivery name</span><input class="input" id="ord-name"></label>
          <label class="field"><span>Phone</span><input class="input" id="ord-phone"></label>
          <label class="field"><span>Delivery address</span><textarea class="input" id="ord-address" rows="2"></textarea></label>
          <label class="field"><span>Payment</span><select class="input" id="ord-method"><option value="cod">Cash on delivery</option><option value="bkash">bKash</option><option value="coins">Pay with coins</option></select></label>
          <button class="btn-primary" data-act="order-place">Place order</button>` : ''}
        </div>`);
    } catch (err) { toast(err.message, true); }
  }
  async function loadOrders() {
    const d = await api('/api/shop/orders');
    const html = `<div class="card"><h3>My Orders</h3></div><div class="card list">${(d.items || []).map((o) => `<div class="lrow"><div><b>Order #${o.id}</b><small>${esc((o.created_at || '').slice(0, 10))} · ${esc(o.status)}</small></div><span>৳${(o.total_minor / 100).toFixed(0)}</span></div>`).join('') || emptyNote('No orders yet.', '📦')}</div>`;
    shell(html, 'profile');
  }

  /* ============================================================= GAMING ============================================================= */
  async function loadGames() {
    if (!S.cfg.features.gaming) { shell(emptyNote('Gaming is disabled.', '🎮'), 'games'); return; }
    const d = await api('/api/games');
    const hist = await api('/api/games/history').catch(() => ({ items: [] }));
    const html = `
      ${S.cfg.features.real_money_games ? '' : `<div class="notice">Coin play only — coins cannot be converted to cash. Cash-value betting requires a legal licence and is disabled.</div>`}
      <div class="block-head"><h3>Games</h3><span class="chip">🪙 ${num(S.me.coins)}</span></div>
      <div class="game-grid">${(d.items || []).map((g) => `<button class="game-tile" data-act="game-open" data-key="${esc(g.key)}">
        <span class="game-ic">${esc(g.emoji || '🎮')}</span><b>${esc(g.name)}</b><small>${num(g.min_coins)} – ${num(g.max_coins)} coins</small></button>`).join('')}</div>
      <section class="block"><div class="block-head"><h3>Recent plays</h3></div>
        <div class="card list">${(hist.items || []).map((p) => `<div class="lrow"><div><b>${esc(p.game_key)} · ${esc(p.result.outcome || '')}</b><small>${esc((p.created_at || '').slice(0, 16).replace('T', ' '))}</small></div><span class="${p.result.net < 0 ? 'neg' : 'pos'}">${p.result.net > 0 ? '+' : ''}${num(p.result.net)} 🪙</span></div>`).join('') || emptyNote('No plays yet.', '🎲')}</div></section>`;
    shell(html, 'games');
  }
  function openGame(key) {
    const g = (gamesCache.find((x) => x.key === key)) || { name: key, min_coins: 10, max_coins: 100 };
    sheet(`<div class="sheet-head"><h3>${esc(g.emoji || '🎮')} ${esc(g.name)}</h3><button class="icon-btn" data-close="1">✕</button></div>
      <div class="sheet-body">
        <label class="field"><span>Bet (coins)</span><input class="input" id="bet" type="number" min="${g.min_coins}" max="${g.max_coins}" value="${g.min_coins}"></label>
        <div id="game-result" class="game-result"></div>
        <button class="btn-primary" data-act="game-play" data-key="${esc(key)}">Play</button>
        <div class="muted">Balance: ${num(S.me.coins)} 🪙</div>
      </div>`);
  }
  let gamesCache = [];
  async function playGame(key) {
    const bet = Number(qs('#bet').value);
    try {
      const r = await api('/api/games/play', { method: 'POST', body: { game_key: key, bet } });
      S.me.coins = r.coins;
      const res = qs('#game-result');
      if (res) res.innerHTML = `<div class="result ${r.result.net >= 0 ? 'win' : 'lose'}">${esc(r.result.outcome || (r.result.win ? 'You won!' : 'Try again'))}<small>${r.result.net >= 0 ? '+' : ''}${num(r.result.net)} 🪙</small></div>`;
      toast(r.result.net >= 0 ? 'You won!' : 'Better luck next time');
      const bal = qs('.chip.on') ; render();
    } catch (err) { toast(err.message, true); }
  }

  /* ============================================================== LIVE ============================================================== */
  async function loadLive() {
    const d = await api('/api/live');
    const html = `<div class="block-head"><h3>Live Streams</h3>${S.me.gender === 'female' ? '<button class="btn-primary sm" data-act="live-start">Go Live</button>' : ''}</div>
      <div class="card list">${(d.items || []).map((l) => `<a class="lrow" href="#/live/${l.id}"><div><b>🔴 ${esc(l.title || 'Live now')}</b><small>${esc(l.creator_name || '')} · 👁 ${num(l.viewers)}</small></div><span class="tag">Join</span></a>`).join('') || emptyNote('No live streams right now.', '📡')}</div>`;
    shell(html, 'home');
  }
  async function startLive(title) {
    try {
      await api('/api/live/start', { method: 'POST', body: { title: title || 'Live on SKP' } });
      toast('You are live!'); loadLive();
    } catch (err) { toast(err.message, true); }
  }
  async function viewLive(id) {
    const d = await api('/api/live/' + id);
    const l = d.stream;
    const html = `<div class="live-box">
        <div class="live-video"><div class="live-ph">🔴 LIVE<div class="call-name">${esc(l.title || '')}</div><div class="muted">Viewers ${num(l.viewers)}</div></div></div>
        ${l.user_id === S.me.id ? '<button class="btn-danger" data-act="live-end" data-id="' + l.id + '">End stream</button>' : `<button class="btn-primary" data-act="live-gift" data-id="${l.id}">🎁 Send gift</button>`}
      </div>
      <div class="card list">${(d.items || []).map((m) => `<div class="lrow"><b>${esc(m.sender_name || 'Someone')}</b><span>${esc(m.gift_name || '')} ×${m.qty}</span></div>`).join('')}</div>`;
    shell(html, 'home');
  }

  /* ============================================================ MISC PAGES ============================================================ */
  async function loadNotifications() {
    const d = await api('/api/notifications');
    await api('/api/notifications/read', { method: 'POST', body: {} }).catch(() => {});
    const html = `<div class="block-head"><h3>Notifications</h3></div>
      <div class="card list">${(d.items || []).map((n) => `<a class="lrow ${n.read_at ? '' : 'unread-row'}" href="${esc(n.link || '#/home')}"><div><b>${esc(n.title)}</b><small>${esc(n.body || '')}</small></div><small>${esc((n.created_at || '').slice(5, 16).replace('T', ' '))}</small></a>`).join('') || emptyNote('Nothing new right now.', '🔔')}</div>`;
    shell(html, 'home');
  }
  let discoverGender = 'female', discoverQ = '';
  async function loadDiscover() {
    const d = await api('/api/users?gender=' + discoverGender + (discoverQ ? '&q=' + encodeURIComponent(discoverQ) : ''));
    const html = `<div class="block-head"><h3>User Discovery</h3></div>
      <div class="seg"><button class="${discoverGender === 'female' ? 'on' : ''}" data-act="disc-g" data-v="female">Female Creators</button><button class="${discoverGender === 'male' ? 'on' : ''}" data-act="disc-g" data-v="male">Male Users</button></div>
      <input class="input search-in" id="disc-q" placeholder="Search by name or ID…" value="${esc(discoverQ)}">
      <div class="card list">${(d.items || []).map((u) => `<a class="lrow conv" href="#/u/${u.id}"><span class="cav">${u.avatar_url ? `<img class="avatar" src="${esc(u.avatar_url)}" alt="">` : `<span class="avatar ph">${esc(u.name.slice(0, 1))}</span>`}${u.online ? '<span class="dot-on"></span>' : ''}</span>
        <div class="conv-main"><b>${esc(u.name)} ${u.gender === 'female' ? levelBadge(u.level) : ''}</b><small>ID #${u.id} · ${num(u.followers)} followers</small></div><span class="chip">View</span></a>`).join('') || emptyNote('No users found.', '🔍')}</div>`;
    shell(html, 'home', { focus: '#disc-q' });
    const qi = qs('#disc-q');
    if (qi) qi.addEventListener('keydown', (e) => { if (e.key === 'Enter') { discoverQ = qi.value.trim(); loadDiscover(); } });
  }
  async function openSearchSheet() {
    sheet(`<div class="sheet-head"><h3>Search SKP</h3><button class="icon-btn" data-close="1">✕</button></div>
      <div class="sheet-body">
        <input class="input" id="search-q" placeholder="Search creators, posts, products…">
        <div id="search-res"></div>
      </div>`);
    const inp = qs('#search-q'); inp.focus();
    let t;
    inp.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(async () => {
        const q = inp.value.trim(); if (q.length < 2) { qs('#search-res').innerHTML = ''; return; }
        try {
          const d = await api('/api/search?q=' + encodeURIComponent(q));
          qs('#search-res').innerHTML = `
            ${(d.users || []).length ? `<h4>Users</h4>${d.users.map((u) => `<a class="lrow" data-close="1" href="#/u/${u.id}"><b>${esc(u.name)}</b></a>`).join('')}` : ''}
            ${(d.posts || []).length ? `<h4>Posts</h4>${d.posts.map((p) => `<a class="lrow" data-close="1" href="#/u/${p.user_id}"><b>${esc((p.body || '').slice(0, 60))}</b></a>`).join('')}` : ''}
            ${(d.products || []).length ? `<h4>Products</h4>${d.products.map((p) => `<div class="lrow"><b>${esc(p.name)}</b></div>`).join('')}` : ''}`;
        } catch (e) {}
      }, 300);
    });
  }
  async function loadPremium() {
    const d = await api('/api/premium');
    const html = `<div class="card"><h3>Premium Membership</h3><div class="muted">Current plan: <b>${esc(S.me.premium_plan || 'Standard (free)')}</b></div></div>
      <div class="split">${(d.plans || []).map((p) => `<div class="card plan"><b>${esc(p.name)}</b><div class="plan-price">${num(p.price_coins)} 🪙</div><small>${esc(p.duration_days)} days${p.badge ? ' · ' + esc(p.badge) : ''}</small><p class="muted">${esc(p.perks || '')}</p><button class="btn-primary sm" data-act="premium-buy" data-key="${esc(p.key)}">Choose ${esc(p.name)}</button></div>`).join('')}</div>`;
    shell(html, 'profile');
  }
  async function loadReferral() {
    const d = await api('/api/referral');
    const link = location.origin + d.link;
    const html = `<div class="card"><h3>Referral &amp; Rewards</h3>
        <div class="muted">Your code</div><div class="wallet-big">${esc(d.code)}</div>
        <div class="input copy-box" id="ref-link">${esc(link)}</div>
        <button class="btn-primary" data-act="copy-ref">Copy link</button>
        <div class="muted">Reward per referral: ${num(d.reward_coins)} coins · Join bonus ${num(d.join_bonus_coins)} coins</div></div>
      <div class="card list">${(d.items || []).map((r) => `<div class="lrow"><b>${esc(r.referee_name)}</b><span>+${num(r.reward_coins)} 🪙</span></div>`).join('') || emptyNote('No referrals yet. Share your link!', '🤝')}</div>`;
    shell(html, 'profile');
  }
  async function loadSettings() {
    const f = S.cfg.features;
    const html = `<div class="card"><h3>Settings</h3><div class="muted">${esc(S.me.name)} · ID #${S.me.id} · ${esc(S.me.email || S.me.phone || '')}</div>
        <div class="profile-actions"><a class="btn-ghost" href="#/profile">Edit profile</a><a class="btn-ghost" href="#/support">Help &amp; Support</a><a class="btn-ghost" href="#/page/terms">Terms</a><a class="btn-ghost" href="#/page/privacy">Privacy Policy</a></div>
        <button class="btn-ghost" data-act="logout">Logout</button></div>
      <div class="card"><h4>Modules</h4>
        <div class="list">${[['Chat', f.chat], ['Reels', f.reels], ['Shopping', f.shopping], ['Gaming', f.gaming], ['Calls', f.calls], ['Live', f.live], ['Premium', f.premium]].map(([n, on]) => `<div class="lrow"><span>${n}</span><span class="tag ${on ? 'st-approved' : 'st-rejected'}">${on ? 'enabled' : 'disabled'}</span></div>`).join('')}</div></div>
      <div class="card"><h4>Install SKP</h4><div class="muted">Add SKP to your home screen for the full installable app experience.</div><button class="btn-primary" data-act="install-now">Install app</button></div>`;
    shell(html, 'profile');
  }
  function loadStaticPage(which) {
    const app = S.cfg.app;
    const body = which === 'terms' ? app.terms_html : app.privacy_html;
    shell(`<div class="card"><h3>${which === 'terms' ? 'Terms & Conditions' : 'Privacy Policy'}</h3><div class="prose">${body || '<p>Not published yet.</p>'}</div></div>`, 'profile');
  }

  /* ============================================================ INSTALL PWA ============================================================ */
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); S.installEvent = e; });
  function isStandalone() {
    return (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || window.navigator.standalone === true;
  }
  function maybeInstallPopup() {
    if (isStandalone() || S.hideInstall || localStorage.getItem('skp_install_prompt') === '1') return;
    if (S.installScheduled) return;
    try {
      if (sessionStorage.getItem('skp_install_seen') === '1') return;
      sessionStorage.setItem('skp_install_seen', '1');
    } catch (e) {}
    S.installScheduled = true;
    setTimeout(showInstallPopup, 1200);
  }
  function showInstallPopup() {
    if (isStandalone()) return;
    let left = 4;
    modalHost.innerHTML = `<div class="sheet-backdrop" data-close="1"></div><div class="install-pop" role="dialog">
      <div class="ip-logo">${S.cfg.app.logo_url ? `<img src="${esc(S.cfg.app.logo_url)}" alt="">` : 'SKP'}</div>
      <h3>${esc(S.cfg.app.install_popup_title || 'Install SKP App')}</h3>
      <p>${esc(S.cfg.app.install_popup_text || 'Faster, full-screen and works offline.')}</p>
      <ul class="ip-list"><li>⚡ Instant access from your home screen</li><li>🔔 Notifications &amp; updates</li><li>📶 Works with weak network</li></ul>
      <button class="btn-primary" id="ip-install" data-act="install-now" disabled>Install Now (${left})</button>
      <button class="link" data-act="ip-close">Not now</button>
    </div>`;
    const btn = qs('#ip-install');
    const t = setInterval(() => { left -= 1; if (btn) btn.textContent = left > 0 ? `Install Now (${left})` : 'Install Now'; if (left <= 0 && btn) { clearInterval(t); btn.disabled = false; } }, 1000);
    document.body.classList.add('locked');
    window.__ipTimer = t;
  }
  async function doInstall() {
    localStorage.setItem('skp_install_prompt', '1');
    closeSheet();
    if (S.installEvent) {
      S.installEvent.prompt();
      const choice = await S.installEvent.userChoice.catch(() => null);
      S.installEvent = null;
      if (choice && choice.outcome === 'accepted') {
        try { const r = await api('/api/pwa/installed', { method: 'POST', body: { installed: true, standalone: isStandalone() } }); if (r.bonus_coins) toast(`Install bonus: +${num(r.bonus_coins)} coins!`); await refreshMe(); } catch (e) {}
      }
    } else {
      toast('Open Chrome menu → "Add to Home screen" to install SKP');
    }
  }
  window.addEventListener('appinstalled', async () => {
    localStorage.setItem('skp_install_prompt', '1');
    try { await api('/api/pwa/installed', { method: 'POST', body: { installed: true, standalone: true } }); } catch (e) {}
  });

  function startLiveSheet() {
    if (S.me.gender !== 'female') return toast('Only female creators can go live', true);
    if (!S.cfg.features.live) return toast('Live streaming is currently disabled', true);
    sheet(`<div class="sheet-head"><h3>Go Live</h3><button class="icon-btn" data-close="1">✕</button></div>
      <div class="sheet-body"><label class="field"><span>Live title</span><input class="input" id="live-title" maxlength="80" placeholder="Friday night chat"></label>
      <div class="sheet-actions"><button class="btn-ghost" data-close="1">Cancel</button><button class="btn-primary" data-act="live-start">Start Live</button></div></div>`);
  }
  async function applyReaction(id, rx) {
    try {
      const r = await api('/api/posts/' + id + '/like', { method: 'POST', body: { reaction: rx } });
      qsa('[data-act=like][data-id="' + id + '"]').forEach((b) => {
        b.classList.toggle('on', r.liked);
        b.innerHTML = (r.liked ? RX_ICON[r.reaction] : '🤍') + ' <span>' + num(r.likes) + '</span>';
      });
      // refresh reaction breakdown + post object cache
      try {
        const d = await api('/api/feed?kind=home&limit=50');
        const p = (d.items || []).find((x) => x.id === Number(id));
        const sum = qs('[data-rxsum="' + id + '"]');
        if (p && sum) sum.textContent = rxSummary(p);
      } catch (e2) {}
      if (r.liked) toast(r.charged ? `Reacted ${RX_ICON[r.reaction]} (−${r.charged} coin)` : `Reacted ${RX_ICON[r.reaction]}`);
    } catch (e) { toast(e.message, true); }
  }
  async function openComments(id) {
    sheet(`<div class="sheet-head"><h3>Comments</h3><button class="icon-btn" data-close="1">✕</button></div>
      <div class="sheet-body"><div id="cm-list" class="cm-list"><div class="muted">Loading…</div></div>
      <div class="cm-input"><input class="input" id="cm-body" maxlength="1000" placeholder="Write a comment…"><button class="btn-primary sm" data-act="comment-send" data-id="${id}">Send</button></div></div>`);
    await loadComments(id);
  }
  async function loadComments(id) {
    try {
      const d = await api('/api/posts/' + id + '/comments');
      const box = qs('#cm-list'); if (!box) return;
      box.innerHTML = d.items.length ? d.items.map((c) => `<div class="cm-row">${c.author.avatar_url ? `<img class="avatar sm" src="${esc(c.author.avatar_url)}" alt="">` : `<div class="avatar ph sm">${esc((c.author.name || '?').slice(0, 1))}</div>`}<div><b>${esc(c.author.name)}</b><div class="cm-b">${esc(c.body)}</div></div></div>`).join('') : '<div class="muted">No comments yet. Be the first!</div>';
    } catch (e) { const box = qs('#cm-list'); if (box) box.innerHTML = `<div class="muted">${esc(e.message)}</div>`; }
  }

  /* ============================================================ ACTIONS ============================================================ */
  const actions = {
    'auth-tab': (el) => { S.tab = el.dataset.v; renderAuth(); },
    'auth-forgot': () => {
      sheet(`<div class="sheet-head"><h3>Reset password</h3><button class="icon-btn" data-close="1">✕</button></div>
        <div class="sheet-body"><p class="muted">Enter your email or phone and the system will issue a reset code (shown by the admin in the reset queue).</p>
          <input class="input" id="fp-id" placeholder="Email or phone"><button class="btn-primary" data-act="fp-send">Send reset code</button></div>`);
    },
    'fp-send': async () => {
      try { const r = await api('/api/auth/forgot', { method: 'POST', body: { identifier: qs('#fp-id').value.trim() } });
        closeSheet(); toast(r.dev_token ? `Reset token: ${r.dev_token}` : 'Reset instructions sent'); }
      catch (e) { toast(e.message, true); }
    },
    'composer-open': (el) => openComposer(el && el.dataset ? el.dataset.kind : null),
    'comp-tab': (el) => {
      const v = el.dataset.v;
      if (v === 'live') { closeSheet(); return startLiveSheet(); }
      if (composerState.kind !== 'text' && composerState.kind !== v) composerState.urls = [];
      composerState.kind = v;
      renderComposerBody();
    },
    'comp-meta-open': (el) => {
      const m = el.dataset.m;
      composerState.meta[m] = composerState.meta[m] === null ? '' : null;
      el.classList.toggle('on', composerState.meta[m] !== null);
      renderComposerMeta();
      if (composerState.meta[m] !== null) { const f = qs('#comp-' + (m === 'feeling' ? 'feeling' : m === 'location' ? 'loc' : 'tag')); if (f) f.focus(); }
    },
    'comp-pick': () => { const f = qs('#comp-file'); if (f) f.click(); },
    'comp-remove': (el) => { composerState.urls.splice(Number(el.dataset.i), 1); renderComposerBody(); },
    'comp-publish': () => { if (!composerState.busy) publishPost(); },
    'post-menu': (el) => {
      const id = el.dataset.id;
      const pk = S.cfg.boost_packages || [];
      sheet(`<div class="sheet-head"><h3>Post options</h3><button class="icon-btn" data-close="1">✕</button></div>
        <div class="sheet-body"><button class="btn-ghost" data-act="post-edit" data-id="${id}">Edit caption</button>
        <div class="boost-pkgs"><b>🚀 Boost this post</b>${pk.map((b) => `<button class="btn-ghost" data-act="post-boost" data-id="${id}" data-pkg="${b.package}">${b.coins} coins — ${b.hours} hour${b.hours > 1 ? 's' : ''}</button>`).join('')}</div>
        <button class="btn-ghost" data-act="post-delete" data-id="${id}">Delete post</button></div>`);
    },
    'post-edit': async (el) => {
      const body = window.prompt('New caption');
      if (body === null) return;
      try { await api('/api/posts/' + el.dataset.id, { method: 'PATCH', body: { body } }); closeSheet(); toast('Post updated'); render(); }
      catch (e) { toast(e.message, true); }
    },
    'post-boost': async (el) => {
      try {
        const r = await api('/api/posts/' + el.dataset.id + '/boost', { method: 'POST', body: { package: Number(el.dataset.pkg || 0) } });
        closeSheet(); toast(`Post boosted for ${r.hours} hour${r.hours > 1 ? 's' : ''} (−${r.cost} coins)`); render();
      } catch (e) { toast(e.message, true); }
    },
    'react-pick': (el) => {
      const id = el.dataset.id;
      sheet(`<div class="sheet-head"><h3>React</h3><button class="icon-btn" data-close="1">✕</button></div>
        <div class="sheet-body"><div class="rx-bar">${REACTIONS.map((r) => `<button class="rx-btn" data-act="react-send" data-id="${id}" data-r="${r[0]}" title="${r[2]}">${r[1]}</button>`).join('')}</div></div>`);
    },
    'react-send': (el) => { closeSheet(); applyReaction(el.dataset.id, el.dataset.r); },
    'comments-open': (el) => openComments(el.dataset.id),
    'comment-send': async (el) => {
      const id = el.dataset.id; const inp = qs('#cm-body'); const body = (inp && inp.value.trim()) || '';
      if (!body) return toast('Write a comment', true);
      try {
        const r = await api('/api/posts/' + id + '/comments', { method: 'POST', body: { body } });
        inp.value = '';
        qsa('[data-act="comments-open"][data-id="' + id + '"] span').forEach((sp) => { sp.textContent = num(r.comments_count); });
        await loadComments(id);
      } catch (e) { toast(e.message, true); }
    },
    'post-delete': async (el) => {
      if (!window.confirm('Delete this post?')) return;
      try { await api('/api/posts/' + el.dataset.id, { method: 'DELETE' }); closeSheet(); toast('Post deleted'); render(); }
      catch (e) { toast(e.message, true); }
    },
    like: (el) => applyReaction(el.dataset.id, 'like'),
    'gift-open': (el) => openGiftSheet(el.dataset.to, el.dataset.src),
    'gift-send': (el) => sendGift(el.dataset.key, el.dataset.to, el.dataset.src),
    'msg-open': (el) => openChatWith(el.dataset.to),
    'call-open': (el) => startCall(el.dataset.to, el.dataset.kind),
    'call-end': () => endCall(),
    'back': () => history.back(),
    'follow': async (el) => {
      try { const r = await api('/api/users/' + el.dataset.id + '/follow', { method: 'POST' }); el.textContent = r.following ? 'Following' : '+ Follow'; }
      catch (e) { toast(e.message, true); }
    },
    'edit-profile': () => {
      const m = S.me;
      sheet(`<div class="sheet-head"><h3>Edit Profile</h3><button class="icon-btn" data-close="1">✕</button></div>
        <div class="sheet-body">
          <label class="field"><span>Name</span><input class="input" id="ep-name" value="${esc(m.name)}" maxlength="60"></label>
          <label class="field"><span>Bio</span><textarea class="input" id="ep-bio" rows="2" maxlength="300">${esc(m.bio || '')}</textarea></label>
          ${m.gender === 'male' ? `
          <label class="field"><span>Location</span><input class="input" id="ep-location" value="${esc(m.location || '')}"></label>
          <label class="field"><span>Education</span><input class="input" id="ep-education" value="${esc(m.education || '')}"></label>
          <label class="field"><span>Qualification</span><input class="input" id="ep-qualification" value="${esc(m.qualification || '')}"></label>
          <label class="field"><span>Occupation</span><input class="input" id="ep-occupation" value="${esc(m.occupation || '')}"></label>` : ''}
          <button class="btn-primary" data-act="ep-save">Save</button>
        </div>`);
    },
    'ep-save': async () => {
      const body = { name: qs('#ep-name').value.trim(), bio: qs('#ep-bio').value.trim() };
      ['location', 'education', 'qualification', 'occupation'].forEach((k) => { const el = qs('#ep-' + k); if (el) body[k] = el.value.trim(); });
      try { await api('/api/me', { method: 'PATCH', body }); await refreshMe(); closeSheet(); toast('Profile saved'); render(); }
      catch (e) { toast(e.message, true); }
    },
    'pick-cover': () => {
      const f = document.createElement('input'); f.type = 'file'; f.accept = 'image/*';
      f.onchange = async () => {
        if (!f.files[0]) return;
        try { const u = await upload(f.files[0], 'image'); await api('/api/me/cover', { method: 'POST', body: { url: u.url } }); await refreshMe(); toast('Cover updated'); render(); }
        catch (e) { toast(e.message, true); }
      };
      f.click();
    },
    logout: async () => {
      await api('/api/auth/logout', { method: 'POST' }).catch(() => {});
      S.me = null; go('#/home'); renderAuth();
    },
    deposit: () => submitDeposit(),
    withdraw: () => submitWithdraw(),
    pkg: (el) => {
      const cur = qs('#dep-currency').value; const c = (S.cfg.currencies || []).find((x) => x.code === cur) || { rate: 1, bdt_rate: 1 };
      qs('#dep-amount').value = el.dataset.usd;
    },
    'convert-gift': async (el) => {
      try { const r = await api('/api/gifts/' + el.dataset.id + '/convert', { method: 'POST' }); toast(`Converted — balance ${usd(r.earnings_cents)}`); loadGifts(); }
      catch (e) { toast(e.message, true); }
    },
    'kyc-submit': () => submitKyc(),
    'accept-conv': async (el) => {
      try { await api('/api/chat/conversations/' + el.dataset.id + '/accept', { method: 'POST' }); toast('Request accepted'); loadChats(); }
      catch (e) { toast(e.message, true); }
    },
    'shop-cat': (el) => loadShop(el.dataset.v),
    'cart-add': async (el) => {
      try { await api('/api/shop/cart', { method: 'POST', body: { product_id: Number(el.dataset.id), qty: 1 } }); toast('Added to cart'); loadShop(shopCat); }
      catch (e) { toast(e.message, true); }
    },
    'cart-remove': async (el) => {
      try { await api('/api/shop/cart/' + el.dataset.id, { method: 'DELETE' }); openCart(); }
      catch (e) { toast(e.message, true); }
    },
    'cart-open': () => openCart(),
    'order-place': async () => {
      const body = { name: qs('#ord-name').value.trim(), phone: qs('#ord-phone').value.trim(), address: qs('#ord-address').value.trim(), method: qs('#ord-method').value };
      try { const r = await api('/api/shop/orders', { method: 'POST', body }); closeSheet(); toast('Order placed! #' + r.id); loadOrders(); }
      catch (e) { toast(e.message, true); }
    },
    'game-open': (el) => openGame(el.dataset.key),
    'game-play': (el) => playGame(el.dataset.key),
    'live-start': () => { const t = (qs('#live-title') && qs('#live-title').value.trim()) || 'Live on SKP'; closeSheet(); startLive(t); },
    'live-end': async (el) => {
      try { await api('/api/live/' + el.dataset.id + '/end', { method: 'POST' }); toast('Stream ended'); loadLive(); }
      catch (e) { toast(e.message, true); }
    },
    'live-gift': (el) => openGiftSheet(S.me.id, 'live'),
    'premium-buy': async (el) => {
      try { await api('/api/premium/subscribe', { method: 'POST', body: { plan_key: el.dataset.key } }); await refreshMe(); toast('Premium activated!'); loadPremium(); }
      catch (e) { toast(e.message, true); }
    },
    'copy-ref': () => {
      const t = qs('#ref-link').textContent;
      navigator.clipboard.writeText(t).then(() => toast('Referral link copied'), () => toast(t));
    },
    'open-search': () => openSearchSheet(),
    'disc-g': (el) => { discoverGender = el.dataset.v; loadDiscover(); },
    'ad-click': (el) => { api('/api/ads/' + el.dataset.id + '/click', { method: 'POST' }).catch(() => {}); },
    'ad-cta': (el) => { api('/api/ads/' + el.dataset.id + '/click', { method: 'POST' }).catch(() => {}); if (el.dataset.url) window.open(el.dataset.url, '_blank', 'noopener'); },
    'install-now': () => doInstall(),
    'ip-close': () => { if (window.__ipTimer) clearInterval(window.__ipTimer); closeSheet(); },
    'reel-filter': (el) => { reelFilter = el.dataset.v; loadReels(); },
  };
  document.addEventListener('click', (e) => {
    const goEl = e.target.closest('[data-go]');
    if (goEl) { e.preventDefault(); go(goEl.dataset.go); return; }
    const el = e.target.closest('[data-act]');
    if (el && actions[el.dataset.act]) { e.preventDefault(); actions[el.dataset.act](el, e); }
  });
  document.addEventListener('click', (e) => {
    const t = e.target;
    if (t && t.classList && t.classList.contains('sheet-backdrop')) { if (window.__ipTimer) clearInterval(window.__ipTimer); closeSheet(); }
  });

  /* ============================================================ ROUTER ============================================================ */
  async function render() {
    const hash = (location.hash || '#/home').replace(/^#/, '');
    const parts = hash.split('?')[0].split('/').filter(Boolean);
    const name = parts[0] || 'home';
    if (!S.me && !['page', 'home'].includes(name)) { renderAuth(); return; }
    if (!S.me && name === 'home') { renderAuth(); return; }
    try {
      switch (name) {
        case 'home': await loadHome(); break;
        case 'reels': await loadReels(); break;
        case 'shop': await loadShop(); break;
        case 'games':
          if (!gamesCache.length) gamesCache = (await api('/api/games')).items || [];
          await loadGames(); break;
        case 'profile': await loadProfile(null); break;
        case 'u': await loadProfile(parts[1]); break;
        case 'wallet': await loadWallet(); break;
        case 'dashboard': await loadDashboard(); break;
        case 'earnings': await loadEarnings(); break;
        case 'withdraw': await loadWithdraw(); break;
        case 'gifts': await loadGifts(); break;
        case 'kyc': await loadKyc(); break;
        case 'chats': await loadChats(); break;
        case 'chat': await loadChat(parts[1]); break;
        case 'notifications': await loadNotifications(); break;
        case 'discover': await loadDiscover(); break;
        case 'premium': await loadPremium(); break;
        case 'referral': await loadReferral(); break;
        case 'settings': await loadSettings(); break;
        case 'orders': await loadOrders(); break;
        case 'calls': await loadCallHistory(); break;
        case 'live': if (parts[1]) await viewLive(parts[1]); else await loadLive(); break;
        case 'support': await loadSupport(); break;
        case 'page': loadStaticPage(parts[1] === 'privacy' ? 'privacy' : 'terms'); break;
        default: await loadHome();
      }
    } catch (err) {
      if (err.status !== 401) shell(emptyNote(err.message || 'Could not load this page', '⚠️'), 'home');
    }
  }
  async function loadSupport() {
    const d = await api('/api/support');
    const html = `<div class="card"><h3>Help &amp; Support</h3>
        <label class="field"><span>Subject</span><input class="input" id="sup-subject" maxlength="120"></label>
        <label class="field"><span>Describe your issue</span><textarea class="input" id="sup-body" rows="4" maxlength="2000"></textarea></label>
        <button class="btn-primary" data-act="support-send">Submit ticket</button></div>
      <div class="card list">${(d.items || []).map((t) => `<div class="lrow"><div><b>${esc(t.subject)}</b><small>${esc((t.created_at || '').slice(0, 10))}</small></div><span class="tag st-${esc(t.status)}">${esc(t.status)}</span></div>`).join('') || emptyNote('No tickets yet.', '🆘')}</div>`;
    shell(html, 'profile');
  }
  actions['support-send'] = async () => {
    try { await api('/api/support', { method: 'POST', body: { subject: qs('#sup-subject').value.trim(), body: qs('#sup-body').value.trim() } }); toast('Ticket submitted'); loadSupport(); }
    catch (e) { toast(e.message, true); }
  };

  window.addEventListener('hashchange', render);

  /* ============================================================== BOOT ============================================================== */
  async function boot(silent) {
    try { S.cfg = await api('/api/config'); } catch (e) { root.innerHTML = '<div class="empty"><p>SKP is starting…</p></div>'; return; }
    applyTheme();
    try { const d = await api('/api/auth/me'); S.me = d.user; } catch (e) { S.me = null; }
    if (!S.me) { renderAuth(); maybeInstallPopup(); return; }
    maybeInstallPopup();
    render();
  }
  function applyTheme() {
    const a = S.cfg.app;
    const st = document.documentElement.style;
    if (a.theme_primary) st.setProperty('--pink', a.theme_primary);
    if (a.theme_secondary) st.setProperty('--purple', a.theme_secondary);
    if (a.theme_bg) st.setProperty('--bg', a.theme_bg);
    document.title = a.name + (a.full_name ? ' — ' + a.full_name : '');
  }
  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
  }
  boot();
})();
