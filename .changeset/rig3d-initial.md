---
"@2702rebels/rig3d": minor
---

New package: animates articulated robot models (one `.glb` with the rig embedded in it) in three.js scenes, one rig per
model, so a scene can hold several robots.

- `@2702rebels/rig3d/three`: `createRig(scene, doc)` binds a rig file to a loaded model. Controls (plain joints and
  elevators) are set by name in SI units, or from raw robot values through the file's `source` mappings, and
  `update(dt)` poses the model, returning whether anything moved. Also `createPoser`, the link node lookup, and
  `rigOf(gltf)`, the rig embedded in a model loaded by three.js or drei's `useGLTF`.
- `@2702rebels/rig3d/loader`: `loadRobot(source, { loader })` loads a model from a URL or bytes and reads the rig
  embedded in it. Nothing beside the model is looked for.
- `@2702rebels/rig3d/glb`: `extractRig` and `embedRig` read and write the rig embedded in `.glb` bytes (the glTF
  extension `REBELS_rig3d`, listed in `extensionsUsed` only), `embeddedRig` and `withEmbeddedRig` do the same on glTF
  JSON. `embedRig` is how a rig kept as `<name>.rig.json` while authoring gets into the model apps load.
- `@2702rebels/rig3d/state`: the same controls without a renderer. Continuous joints spin at their speed, and optional
  smoothing turns swerve modules the short way round.
- `@2702rebels/rig3d/react`: `useRig` and `useRigSources` for react-three-fiber. Each robot gets its own copy of the
  model, and with `frameloop="demand"` frames are requested only while something moves.
- `@2702rebels/rig3d/format`: rig file types, value resolution (elevators, sources), and `docProblems`.
- The rig file format (version 1) is now owned and documented here: `FORMAT.md` and `schema/rig.schema.json`
  (`@2702rebels/rig3d/rig.schema.json`), for anyone writing an exporter. Joint and elevator names must be distinct.

The posing code and its tests come from the cad-export viewer.
