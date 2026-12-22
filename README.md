# SKP — Shahin Khan Platform

SKP is a self-contained social, creator-earning, shopping, gaming, chat, calling and entertainment platform.
Website + installable PWA (Android Chrome "Add to home screen") built with Node.js and SQLite (no external runtime dependencies).

- Brand colours: purple (`#2D0A4E`) and pink (`#E6007E`)
- Default country: Bangladesh · default currency: BDT · default language: English
- Male and Female users get different home pages, navigation and permissions
  - Male: can view/like/follow/gift/message female creators, buy coins, call, play games, chat. **No post creation, no shopping.**
  - Female: can create text/photo/video/reel posts, see dashboard & earnings, withdraw (after KYC), shop, go live.
- No stories, no share button on posts, no comments.

## Run locally

```bash
npm start          # http://localhost:3000
npm test           # end-to-end smoke test (38 checks) using a temporary data dir + port
```

Requires Node.js >= 24 (uses the built-in `node:sqlite` module — zero npm dependencies).

## Configuration (Settings → Environment variables)

| Variable | Required | Purpose |
| --- | --- | --- |
| `SKP_ADMIN_USERNAME` | yes | Bootstrap Super Admin login ID (created once on first start) |
| `SKP_ADMIN_PASSWORD` | yes | Bootstrap Super Admin password (hashed in DB, must be changed on first login) |

`PORT` is provided by the platform. Without the two admin variables the app still runs, but admin login stays disabled (`/admin6126` shows a configuration notice) — no default credentials are stored in source.

## Admin panel

- URL: `/admin6126` (e.g. `https://<your-app-url>/admin6126`)
- Login uses the username/password from the environment variables above (or the credentials the Super Admin set later).
- First login forces a password change. Sessions are HttpOnly cookies, login is rate-limited and every admin action is written to the audit log.
- Role-based modules (10 roles, 50 modules): dashboard, users, permissions, KYC, wallets, deposits, withdrawals, ledger, calls, gifts, posts/reels, ads & campaigns, boost, live, gaming, shopping/products/orders, currencies, payment methods, banners, branding, theme, menus, pages, notifications, support tickets, reports, fraud, API config, storage, roles, audit logs, backup/restore, system settings/maintenance.
- Backups: `GET /api/admin/backup` exports settings/plans/currencies/gifts/banners/products (no password hashes); `POST /api/admin/backup {action:"restore", dump}` restores only those safe tables.

## Data & storage

- SQLite database + uploaded media live under `DATA_DIR` (default `./data`, overridable by env).
- Tables include users, profiles, roles/permissions, posts, reels, media, likes, follows, messages, conversations, calls, gifts, wallets, deposits, withdrawals, transactions (ledger), creator earnings, video views, boosts, ads, campaigns, referrals, premium plans, live streams, games, products, orders, KYC, notifications, reports, admins, audit logs, app settings.
- Wallet/earnings are server-authoritative: coins and earnings only change through backend ledger movements (`moveCoins` / `moveEarnings`), never from client input.
- KYC documents are stored as private media (`/media/<name>` returns 403 unless the owner or an admin is logged in).

## Integrations status (honest)

- **Payments (bKash/Nagad/Rocket/Bank/Visa/Mastercard/PayPal)**: manual flow only. User submits amount + transaction ID (and optional slip), coins are credited **only after admin approval**. No live payment gateway is connected.
- **Audio/Video calls**: in-app call sessions with server-side per-second coin deduction, creator earnings, call history and reconciliation are implemented in the app (signalling/state via the app API). No third-party TURN/WebRTC media server is integrated, so live peer-to-peer audio/video media transport between devices is not provided.
- **Live streaming**: stream sessions with viewers, live gifts and creator earnings are implemented; no external RTMP/HLS media server is connected, so real video broadcast is not provided.
- **PWA install**: real manifest, service worker, icons and Android Chrome install prompt (`beforeinstallprompt`) are provided. Install bonus is only credited via a verified `appinstalled` event call, not on click.
- **Email/SMS OTP, Google login**: not connected (no provider credentials). Login uses email or phone + password with hashed passwords and secure sessions.
- **Shopping / Gaming**: fully functional in-app (products, cart, order, admin stock/order status; coin-staked games — entertainment only, `real_money_games` flag stays off = no real-money gambling).
- **Flutter/Android native build**: not part of this web repository; the PWA is the installable Android experience.

## Test coverage

`tests/smoke.test.js` starts the real server on an ephemeral port and walks the full flow:
health/config/PWA/admin route → female & male signup (+referral), login, male post blocked, photo post, video reel, feeds, like/follow, edit → admin login, forced password change, dashboard, coin top-up, withdraw blocked without KYC, manual deposit (coins only after approve), gift send → convert once, KYC upload with private docs, admin KYC approve, withdraw → approve → paid, chat + contact-info blocking, audio call billing, shopping male-blocked + female cart/order, game play, live start/join/gift/end, notifications, all admin reporting endpoints + backup export/restore, logout.
