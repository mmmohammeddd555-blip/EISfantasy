# RIVALS — School Fantasy League

A responsive fantasy-football website with a dark competitive-game UI, player cards, player market, fixtures, leaderboard, squad builder, administrator tools, login, and password recovery.

## Requirements
- Node.js 20+
- A persistent disk for `data/` and `public/uploads/`
- SMTP credentials for real password-reset emails

## Run locally
1. Extract this folder.
2. Open a terminal inside it and run `npm install`.
3. Copy `.env.example` to `.env`.
4. Set a long random `SESSION_SECRET`, `ADMIN_EMAIL`, and a strong `ADMIN_PASSWORD`.
5. Run `npm start`.
6. Open `http://localhost:3000`.

The first administrator is created from `ADMIN_EMAIL` and `ADMIN_PASSWORD` when the database is first initialized. Sign in using the normal Log in button; the Admin link appears for the administrator account.

## Deploy online (Render example)
1. Push this folder to a private GitHub repository.
2. Create a **Web Service** on Render and connect the repository.
3. Build command: `npm install`
4. Start command: `npm start`
5. Add environment variables from `.env.example`. Use a long, random `SESSION_SECRET`, set `NODE_ENV=production`, `BASE_URL` to your HTTPS website address, and set the admin credentials.
6. Attach a **persistent disk** mounted at `/opt/render/project/src/data` and another persistent disk (or the same disk mounted at `/opt/render/project/src`) that preserves `public/uploads/`. SQLite data and uploaded player photos must persist across deploys.
7. Configure SMTP_HOST, SMTP_PORT, SMTP_SECURE, SMTP_USER, SMTP_PASS, and MAIL_FROM. Without SMTP, password-reset emails cannot be delivered. In production, the app does not reveal reset links in the browser or API response.

For production, use HTTPS, protect the admin credentials, and keep backups of the database and uploaded images. Do not commit `.env`, the SQLite database, or private data to GitHub.

## Security notes
- Passwords are hashed with bcrypt (12 rounds); they are never stored as readable text.
- Login and password-reset endpoints are rate-limited.
- Session cookies are HttpOnly, SameSite=Lax, and Secure in production.
- Sessions are stored in SQLite rather than Express's in-memory default.
- Password-reset tokens are random, stored as SHA-256 hashes, expire after 30 minutes, and are single-use.
- Security headers are enabled; API writes reject cross-origin Origin headers.
- Player image uploads are limited to JPG/PNG/WEBP and 3 MB.
- The reset-request response is generic so it does not reveal whether an email exists.

## Fantasy rules currently configured
- 15-player squad, 100-credit budget.
- Maximums: 2 goalkeepers, 5 defenders, 5 midfielders, 3 forwards.
- First 11 players added to the squad are considered starters.
- Points: appearance +2, goal +5, assist +3, clean sheet +4, goalkeeper save +1, yellow card -1, red card -3.
- This is a school-league starting ruleset, not an official Premier League ruleset. Adjust it to match your school's competition.

## Current admin workflow
- Add players with a player image, price, position, school team, rarity and stats.
- Edit players to change Gold / Icon / Legendary card style and update stats/photos.
- Publish fixtures and record scores.
- The leaderboard updates from fantasy squad player statistics.

## Important next upgrades for a real school competition
- Add school-approved email verification and an age-appropriate privacy notice.
- Restrict registration to school email domains or invite codes.
- Add transfer deadlines, a transfer allowance, formations, automatic substitutions, gameweeks, and captain/vice-captain multipliers if your league needs them.
- Add per-player match-stat entry to the admin result form; the current version supports editing aggregate player stats in the player editor.
- Have a trusted adult/school IT administrator review deployment, privacy, account recovery and data retention before students use it.
