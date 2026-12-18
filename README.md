# 🏎️ Skyline Rush 3D

A complete, lightweight 3D endless car game for the browser — Slow Roads
calm meets Asphalt-style speed. Dodge traffic, collect coins, chain
near-misses, and burn nitro on an endless highway.

**No build step. No downloads. No copyrighted models.** Open `index.html`
through any static server and drive.

## Play

| Action | Keyboard | Touch |
|---|---|---|
| Accelerate | `W` / `↑` | ▲ button |
| Brake | `S` / `↓` | ▼ button |
| Steer | `A` `D` / `←` `→` | ◀ ▶ buttons |
| Nitro | `Shift` / `Space` | N₂O button |
| Pause | `P` / `Esc` | ⏸ button |

Features: 3 selectable cars with different handling, traffic + trucks,
coin lines, near-miss bonuses, nitro meter, health/crash system, score +
persistent best score, synthesised engine sound, sunset city highway with
lit buildings, billboards, lamps and mountains, and a scenic menu background.

## Game modes

- **♾️ Endless** — traffic, coins, near-miss chains, survive as long as you can.
- **🏁 Race vs AI** — 8 racers, countdown start, live position (P1–P8),
  3 km sprint, podium rewards.
- **🌐 Online PvP rooms** — tap *Create online room*, share the 6-letter
  code, friends tap *Join room*. Peer-to-peer (WebRTC via PeerJS), so it
  works straight from the static Vercel deploy with no game server.
  The host starts the race; up to 8 racers. Note: this is friendly
  peer-to-peer racing (host relays positions), not ranked/anti-cheat
  matchmaking like a commercial title.
- **📶 Local Wi-Fi (LAN) rooms** — same room-code flow with zero internet:
  one computer on the Wi-Fi runs the tiny server in `server/`
  (`cd server && npm install && npm start`), it prints an address like
  `ws://192.168.1.10:8080`, everyone enters that + the room code.

## Garage

Coins you earn bank into your wallet. Spend them on 5-level upgrades
(top speed, acceleration, nitro, handling) and pick a paint colour.
Everything saves in the browser (`localStorage`) — per device, no account.

## About the graphics

The look is Asphalt-*style* arcade — sunset city, clearcoat paint,
headlight beams, underglow, nitro flames/particles, speed FOV kick —
built entirely from procedural geometry so it stays royalty-free and
fast on phones. It will not literally match Asphalt Legends' AAA
licensed-car models and textures; that's the trade for a free,
~60 KB, no-download browser game. See `ASSETS.md`.

## Run locally

ES modules + import maps need HTTP (not `file://`):

```bash
# any one of these, from the repo root:
python3 -m http.server 8000
npx serve .
```

Then open <http://localhost:8000>.

## Deploy

See **[DEPLOYMENT.md](./DEPLOYMENT.md)** — it contains the Vercel rules,
the repair/troubleshooting playbook, and the performance budget that every
change must respect.

## Optimisation (why it runs on weak phones)

- **Procedural everything** — cars/props are generated from shared
  geometries; the whole game is ~35 KB of code, zero asset downloads.
- **InstancedMesh scenery** — dashes, trees, buildings and lamps are one
  draw call each, recycled by distance instead of created/destroyed.
- **Object pools** — traffic (14) and coins (26) are reused; no per-frame
  allocation in the hot loop.
- **Shared materials** — a material cache keyed by colour/roughness/metalness.
- **Capped pixel ratio** (≤1.75) with **auto quality scaling**: if FPS drops,
  resolution steps down; if there's headroom, it steps back up.
- **One 1024px shadow map**, tight shadow camera, fog-limited view distance
  (190 units), far plane 260.
- **Throttled HUD** DOM writes (~12 Hz), delta-time clamped physics,
  auto-pause when the tab is hidden.

## Project layout

```
index.html      page shell, HUD, menus, lobby, import map (pinned Three.js)
css/style.css   all styling, touch controls, responsive HUD
js/main.js      the whole game: world, cars, physics, audio, UI, PvP/LAN netcode
server/         optional local Wi-Fi room server (Node + ws)
vercel.json     static hosting headers + caching
DEPLOYMENT.md   Vercel deployment + repair rules (read before changing)
ASSETS.md       royalty-free asset policy
```

## Licence

MIT — see [LICENSE](./LICENSE). Three.js is MIT-licensed by its authors.
All in-game models are original procedural geometry (see ASSETS.md).
