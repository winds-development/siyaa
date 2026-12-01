# Music Bot (Lavalink / Shoukaku) — Render ready

1. Upload all these files to a GitHub repo (package.json must be at the repo root).
2. Render -> New -> Blueprint (or Web Service: build `npm install`, start `node index.js`).
3. In Render -> Environment add `TOKEN` = your bot token.
4. Discord Developer Portal -> Bot -> enable **Message Content Intent**.
5. Add UptimeRobot (HTTP monitor) on your Render URL every 5 min so the free service never sleeps.

Prefix: `.`  — send `.help` for all commands.
24/7: join a voice channel and send `.247`.

Optional env var: `SUPPORT_URL` adds the "Support" button under `.help`.

Lavalink: the bot tries several free public v4 nodes automatically (edit DEFAULT_NODES in index.js to change).
