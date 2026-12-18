# Assets & licensing

This game ships **zero downloaded models, textures, images, or audio files**.

- Every car, truck, tree, building, lamp, mountain, and coin is generated at
  runtime from Three.js primitives (`BoxGeometry`, `CylinderGeometry`,
  `ConeGeometry`) in `js/main.js` (`createCar()` and the scenery builders).
  Procedurally generated geometry is original work, so it is royalty-free by
  construction — there is nothing to attribute and no licence to violate.
- Engine/coin/crash sounds are synthesised with the WebAudio API; no samples.
- The only third-party code is [Three.js](https://threejs.org) (MIT licence),
  loaded from the jsDelivr CDN and pinned to an exact version in `index.html`.
- The favicon is an inline SVG emoji; no image assets are hosted.

## Rules for future assets

1. Prefer procedural generation first.
2. If an external asset is ever added, it must be CC0 / public domain, or a
   licence that explicitly allows commercial redistribution, and it must be
   listed in this file with: name, author, source URL, licence, and date added.
3. Never add assets ripped from commercial games (Asphalt, Need for Speed,
   etc.), brand logos, or real car manufacturer badges/trade dress.
4. Keep total asset payload small — see the performance budget in
   `DEPLOYMENT.md`.
