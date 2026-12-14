# 🤖 2702 Rebels — rig3d

Animates articulated robot models (`<name>.glb` + `<name>.rig.json`) in three.js scenes. A rig is bound to one loaded
model, so a scene can hold any number of robots.

This package owns the **rig file format** (version 1). Our exporter, cad-export, writes it, and any other exporter can
too:

- [FORMAT.md](./FORMAT.md): what a valid rig file and its `.glb` are, field by field, with a complete minimal example
  and the rules a JSON schema cannot express.
- [schema/rig.schema.json](./schema/rig.schema.json): the JSON Schema (draft 2020-12), also importable as
  `@2702rebels/rig3d/rig.schema.json`.
- `docProblems(doc)` from `@2702rebels/rig3d/format`: the checks rig3d runs before it poses a file.

| Import                              | Contents                                                                                                                             | Needs          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| `@2702rebels/rig3d/three`           | `createRig` (one robot in a scene), `createPoser`, `findNode`, `findRootNode`, `isLinkExtras`                                        | `three` (peer) |
| `@2702rebels/rig3d/state`           | `createRigState`: a robot's controls, sources, smoothing and spin, without a renderer                                                | nothing        |
| `@2702rebels/rig3d/format`          | Rig file types, `docProblems`, `resolveJointValues`, `distributeElevator`, `elevatorRange`, `stageLimits`, `sourceToSI`, `spinAngle` | nothing        |
| `@2702rebels/rig3d/rig.schema.json` | The JSON Schema of the rig file                                                                                                      | nothing        |

```ts
import { createRig } from "@2702rebels/rig3d/three";

const doc = await (await fetch("RattleSnake.rig.json")).json();
const gltf = await new GLTFLoader().loadAsync("RattleSnake.glb");
scene.add(gltf.scene);

const rig = createRig(gltf.scene, doc, { smoothing: 0.03 }); // throws for a rig file that cannot be posed
if (rig.problems.length) console.warn(rig.problems.join("\n")); // e.g. a link node missing from the model

rig.set("arm_pivot", 1.0); // a plain joint (rad, m; a continuous joint: rad/s) or an elevator (total extension, m)
rig.setSource("/Robot/Elevator/height", 30); // a raw robot value, through the file's `source` mapping

// each frame:
if (rig.update(dt)) renderer.render(scene, camera); // true when the pose changed
```

**Controls** are what an app drives: every joint that is not fixed and not a stage of an elevator, and every elevator.
`rig.controls` lists them with their unit, range (`min`/`max` from the file's limits, `null` for no end), source and
label, which is enough to build sliders. `set(name, value)` takes either kind: joint and elevator names must be
distinct, and a rig file where an elevator has a joint's name is refused (`docProblems`).

**Robot state.** `rig.sources()` lists the controls whose rig file has a `source`, by key: subscribe to those keys
(NetworkTables topics with `@2702rebels/ntcore`, or rows of a log) and pass each raw value to `rig.setSource(key, raw)`.

**Several robots.** A rig touches only the link nodes under its own root and keeps no shared state: create one per
model. Copies of one model can share its geometry (`gltf.scene.clone()`); each gets its own rig.

**Values** are SI: metres, radians, and radians per second for a continuous joint, which `update(dt)` turns by its
speed. Plain joints are not clamped to their limits. Every pose is computed from the rest transforms, so nothing
accumulates.

**Smoothing** (`smoothing`, a time constant in seconds) eases each control toward a new value. The steering joint of a
swerve module (`kind: "swerve_module"`) eases the short way round, because robot code reports it wrapped: 179° to -179°
is a 2° turn. Every other joint eases along the plain difference, so a turret going from 10° to 350° sweeps the long
way, as it does on the robot. (A per-joint `wrap_behavior` field may replace the `kind` rule later: see FORMAT.md,
"Planned".)

**Unknown sections** of a rig file (from a newer exporter) are ignored and listed in `rig.notes`.
