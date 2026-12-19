# Skyline Rush 3D — AAA Roadmap

Goal: an Asphalt Legends-class arcade racer in the browser. Built in phases,
each phase shipped live before the next starts. Honest constraint: AAA feel
comes from assets + polish + performance together; a browser game will not
match a native AAA budget, but it can get startlingly close in look and feel.

## Phase 0 — Foundation (done)
- [x] Endless mode, Race vs AI (8 racers), online PvP rooms, local Wi-Fi LAN
- [x] Garage: paint, 5-level upgrades, wallet, best score
- [x] Neon night city: wet road, bloom, rain, sparks, skid marks
- [x] Asphalt-style HUD (POS / DIST / KM/H / timer / nitro)
- [x] Real car model pipeline (GLB + meshopt, merged draw calls, spinning wheels)
- [x] Live on GitHub Pages, deploy + repair rules in DEPLOYMENT.md
- [x] Slow Roads scenic mode: winding road, rolling hills, golden-hour theme, auto-cruise
- [x] Showcase turntable menu, model loading %, ambient menu music

## Phase 1 — Visual quality
- [ ] Real GLB models for every player car + traffic variants (LOD tiers)
- [ ] HDRI environment lighting per track, real-time reflections on wet road
      (planar reflector), contact shadows, SSAO, motion blur, depth of field
- [ ] Trackside detail: crowds, banners, start gantry, animated signs,
      destructible props, puddle splashes, tyre smoke
- [ ] Car showcase garage: turntable, camera orbit, paint finishes
      (matte / metallic / chrome / wrap), rim + decal customisation
- [ ] Loading screen with progress, menu music + UI sound design

## Phase 2 — Tracks & world
- [ ] Real circuit tracks with corners (spline road), not only straight highway:
      Neon City (night), Coastal Highway (day), Mountain Pass (sunset)
- [ ] Shortcuts, ramps, jumps, barrel rolls, near-miss chains
- [ ] Dynamic weather + time of day per event
- [ ] Minimap, racing line, checkpoint gates

## Phase 3 — Gameplay depth
- [ ] Career mode: chapters, events, star ratings, rewards
- [ ] Car classes (D/C/B/A/S), ranks, blueprint unlocks, daily events
- [ ] AI personalities: aggressive blockers, rubber-banding tuned per difficulty
- [ ] Takedowns, drift mode, time trial with ghosts, elimination mode
- [ ] Controller support (gamepad), tilt steering, haptics

## Phase 4 — Multiplayer & live
- [ ] Ranked matchmaking, leagues, seasons, leaderboards
- [ ] Clubs/crews, chat, friend invites, spectating, replays
- [ ] Server-authoritative anti-cheat, cloud saves, accounts
- [ ] Events calendar, limited-time cars, battle pass

## Phase 5 — Platform
- [ ] PWA install, offline cache, asset streaming with progress
- [ ] Performance tiers: 120/60/30 fps targets, dynamic resolution
- [ ] Optional native wrapper (Capacitor) for app stores
- [ ] Analytics, crash reporting, A/B tuning of economy

## Rules that keep it AAA-feeling
1. 60 fps first — no feature ships if it breaks the frame budget on mid phones.
2. Every screen gets sound, animation, and feedback. No silent buttons.
3. Assets: licensed/CC0 only for anything commercial; document in ASSETS.md.
4. Ship small, ship live, measure, iterate.
