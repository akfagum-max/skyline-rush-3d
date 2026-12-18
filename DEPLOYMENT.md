# Deployment & Repair Rules — Skyline Rush 3D

This file is the contract for hosting and fixing this game. **Read it before
deploying, and follow the repair rules before changing code to fix a bug.**
It covers Vercel (primary), any static host / Replit-style host (fallback),
rollback, and the performance budget that keeps the game fast.

---

## 1. What this project is (hosting facts)

- **Pure static site.** No build step, no server code, no environment
  variables, no database, no API keys. If a deploy asks for a build command
  or output directory, something is wrong — fix the settings, don't add a
  build.
- Entry point: `index.html` at the repo root. Assets are relative paths
  (`./css/style.css`, `./js/main.js`), so it works from a domain root **and**
  from a sub-path.
- External dependencies: Three.js (import map) and PeerJS (online PvP
  rooms), both pinned to exact versions in `index.html` (jsDelivr CDN).
  Never use `@latest`. The game itself must still load and play solo if
  PeerJS is unreachable — only online rooms may fail.
- `vercel.json` in the repo root is the single source of hosting config
  (clean URLs, security headers, asset caching). Change hosting behaviour
  there, not in a dashboard, so it stays in version control.

## 2. Deploying on Vercel (the rules)

### First-time setup
1. Vercel dashboard → **Add New → Project** → import this GitHub repo.
2. Framework Preset: **Other**. Build Command: **empty**. Output Directory:
   **empty** (repo root). Install Command: **empty**.
3. No environment variables. Click **Deploy**.
4. Verify the production URL loads, the menu appears, and a run starts
   (see the smoke test in §5).

### Everyday deploys
- **Production = `main` branch.** Every push/merge to `main` auto-deploys.
  Never deploy production from a random branch or a local folder upload.
- **Preview = every other branch / pull request.** Test gameplay changes on
  the preview URL before merging to `main`.
- One change per commit, with a message that says what changed and why
  (e.g. `fix: traffic spawn could block all four lanes`).
- If a deploy fails, read the build log first. For a static site, failures
  are almost always: wrong root directory, a malformed `vercel.json`, or a
  file that wasn't committed. Fix the cause; never work around it by
  deleting `vercel.json` or adding a fake build step.

### Hard rules
- Never commit secrets (`.env*` is git-ignored; the game needs none).
- Never commit `node_modules/` or `.vercel/` (both git-ignored).
- Keep `vercel.json` valid JSON — validate before pushing
  (`python3 -m json.tool vercel.json`).
- Don't add rewrites/redirects unless a page actually moves; this is a
  single-page game and `cleanUrls` already covers it.
- Custom domains: attach in Vercel → Project → Settings → Domains, and keep
  the `*.vercel.app` URL working as a fallback.

## 3. Other hosts (fallback / Replit-style)

Any static host works (GitHub Pages, Netlify, Cloudflare Pages, Replit
static hosting): serve the repo root as-is, no build command. Two gotchas:

- The host must serve `.js` as JavaScript and allow ES modules over HTTPS.
- If the game is embedded in an iframe (e.g. a Replit preview), keyboard
  input needs the frame focused — click/tap the game first. Touch controls
  work regardless.

## 4. Repair rules (fixing bugs without breaking the game)

1. **Reproduce first.** Note the exact steps, browser, device, and whether
   it happens on the production URL or only locally. Check the browser
   console for errors before touching code.
2. **Smallest fix wins.** Change the minimum code that fixes the cause.
   No drive-by refactors in a bugfix commit.
3. **Respect the architecture** (it's why the game is fast):
   - No new per-frame allocations in `update()` / `animate()` — reuse pools,
     `dummy`, and cached materials.
   - Scenery stays `InstancedMesh`; traffic/coins stay pooled. Don't create
     or destroy meshes during gameplay.
   - New models must be procedural (see `ASSETS.md`). No external model,
     texture, or audio downloads without updating `ASSETS.md` first.
   - HUD DOM writes stay throttled; don't update the DOM every frame.
4. **Common failures & first checks:**
   | Symptom | Likely cause | First check |
   |---|---|---|
   | Blank page, "Loading engine…" stuck | CDN blocked / import map error | Console network errors; Three.js version pin in `index.html` |
   | Game loads but car won't move | Keyboard focus / iframe | Click the canvas; test touch buttons |
   | Stutter on a phone | Pixel ratio too high | Quality = Auto or Low; check auto-scaling is stepping down |
   | Traffic wall with no gap | Spawn lane logic | `spawnTraffic()` must always leave ≥1 lane free |
   | Score/best reset | `localStorage` cleared or private mode | Expected behaviour; best score is per-browser |
   | 404 on `js/main.js` after deploy | Wrong root directory / uncommitted file | Vercel root = repo root; `git status` clean |
   | Works locally, broken on Vercel | Case-sensitive paths | File names are lowercase; imports must match exactly |
5. **Verify before merging:** run the smoke test (§5) on a preview deploy
   or local server, on desktop **and** a narrow/mobile viewport.
6. **Rollback beats hotfix panic.** If production breaks: Vercel →
   Deployments → previous good deployment → **Promote to Production**
   (instant), then fix forward on a branch. Never force-push `main` to
   "undo" — revert with a normal commit so history stays honest.

## 5. Smoke test (run after every deploy)

- [ ] Menu loads with scenic background, no console errors.
- [ ] All 3 cars selectable; preview car changes colour.
- [ ] Start → car accelerates, steers, brakes; speedometer moves.
- [ ] Nitro drains/refills; flames show; FOV widens.
- [ ] Traffic spawns with at least one free lane; near-miss gives +150.
- [ ] Coins collect (+50); crash reduces health and speed; 0 health ends run.
- [ ] Pause/resume/restart/menu all work; best score persists after reload.
- [ ] Mobile viewport: touch buttons steer/gas/brake/nitro; HUD readable.
- [ ] Quality Low still playable; Auto doesn't oscillate visibly.

## 6. Performance budget (do not regress)

- Total repo payload served to the browser: **< 100 KB** of our own code
  (excluding the Three.js CDN file).
- Draw calls: keep **< 120** in gameplay (instancing + pools make this easy;
  check with `renderer.info.render.calls` in the console if unsure).
- Pixel ratio cap **1.75** (Auto/High), **1.0** (Low). One shadow map,
  **1024×1024** max.
- Target: **60 FPS** on a mid-range phone, never below 30 with Auto quality.
- Any feature that can't fit this budget needs an explicit decision recorded
  in this file before it ships.

## 7. Multiplayer rules (online rooms + local Wi-Fi)

### How it works (and why Vercel is still enough)
- **Online PvP rooms are peer-to-peer** (WebRTC data channels via the
  PeerJS CDN, pinned in `index.html`). The room creator's browser is the
  host/relay; guests join with the 6-letter code. No game server runs on
  Vercel, so the static deployment rules in §2 are unchanged.
- **LAN rooms** use the WebSocket server in `server/` on one player's
  computer on the same Wi-Fi. It is never deployed to Vercel.
- Netcode budget: each racer sends position state at **10 Hz**
  (`distance`, `x`, `speed`, `finished` — a few dozen bytes). Don't raise
  the rate or add per-frame sends; interpolation is the receiver's job.
- Trust model: friendly racing. Clients report their own position, so
  there is no anti-cheat or ranked matchmaking. Don't market it as such.

### Running a LAN race (local Wi-Fi)
1. On one computer connected to the Wi-Fi: `cd server && npm install && npm start`.
2. The server prints the address, e.g. `ws://192.168.1.10:8080`.
3. Host opens the game → *Local Wi-Fi* → enters that address →
   *Create LAN room* → shares the 6-letter code.
4. Friends on the **same Wi-Fi** enter the same address + code →
   *Join LAN room*. Host taps *Start race*.
5. If players can't connect: same Wi-Fi network (not mobile data / guest
   network with client isolation), firewall allows Node on port 8080,
   address uses the computer's LAN IP (not `localhost` on phones).

### Multiplayer repair checks
| Symptom | Likely cause | First check |
|---|---|---|
| "PeerJS CDN unreachable" | No internet / CDN blocked | Online rooms need internet; use LAN mode offline |
| Join hangs, room not found | Wrong code or host left lobby | Host must stay in lobby; codes are 6 letters |
| Racers frozen/jumpy | Weak Wi-Fi, host on mobile data | Host on stable Wi-Fi; state is 10 Hz by design |
| LAN join fails instantly | Wrong IP / firewall / different network | §7 LAN steps; try the printed address exactly |
| Race starts for host only | Guest tab asleep/backgrounded | Keep game tab in foreground during countdown |
