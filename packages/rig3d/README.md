# 🤖 2702 Rebels — rig3d

Animates articulated robot models in three.js scenes. A robot is one `<name>.glb` with its rig embedded in it (see
[FORMAT.md, "The embedded rig"](./FORMAT.md#the-embedded-rig)), and that one file is what an app loads. A rig kept as a
separate `<name>.rig.json` while authoring is not looked for: embed it first (`embedRig`, below). A rig is bound to one
loaded model, so a scene can hold any number of robots.

This package owns the **rig file format** (version 1). Our exporter, cad-export, writes it, and any other exporter can
too:

- [FORMAT.md](./FORMAT.md): what a valid rig file and its `.glb` are, field by field, with a complete minimal example
  and the rules a JSON schema cannot express.
- [schema/rig.schema.json](./schema/rig.schema.json): the JSON Schema (draft 2020-12), also importable as
  `@2702rebels/rig3d/rig.schema.json`.
- `docProblems(doc)` from `@2702rebels/rig3d/format`: the checks rig3d runs before it poses a file.

| Import                              | Contents                                                                                                                                    | Needs                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- |
| `@2702rebels/rig3d/three`           | `createRig` (one robot in a scene), `rigOf` (the rig embedded in a loaded model), `createPoser`, `findNode`, `findRootNode`, `isLinkExtras` | `three` (peer)                                 |
| `@2702rebels/rig3d/loader`          | `loadRobot`: one `.glb` and the rig embedded in it                                                                                          | `three` (peer; uses its `GLTFLoader`)          |
| `@2702rebels/rig3d/glb`             | `extractRig`, `embedRig`: read and write the rig inside `.glb` bytes; `embeddedRig`, `withEmbeddedRig` for glTF JSON                        | nothing                                        |
| `@2702rebels/rig3d/react`           | `useRig`, `useRigSources`: rigs in react-three-fiber scenes                                                                                 | `react`, `@react-three/fiber` (optional peers) |
| `@2702rebels/rig3d/state`           | `createRigState`: a robot's controls, sources, smoothing and spin, without a renderer                                                       | nothing                                        |
| `@2702rebels/rig3d/format`          | Rig file types, `docProblems`, `resolveJointValues`, `distributeElevator`, `elevatorRange`, `stageLimits`, `sourceToSI`, `spinAngle`        | nothing                                        |
| `@2702rebels/rig3d/rig.schema.json` | The JSON Schema of the rig file                                                                                                             | nothing                                        |

```ts
import { loadRobot } from "@2702rebels/rig3d/loader";
import { createRig } from "@2702rebels/rig3d/three";

// One file: the model and the rig embedded in it. Pass { loader } for Draco/Meshopt/KTX2.
const { scene: model, doc } = await loadRobot("RattleSnake.glb");
if (!doc) throw new Error("RattleSnake.glb has no rig");
scene.add(model);

const rig = createRig(model, doc, { smoothing: 0.03 }); // throws for a rig file that cannot be posed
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

## React (react-three-fiber)

`useRig(scene, doc, options)` makes a rig for one model in an r3f scene and updates it in r3f's frame loop. Loading
stays the app's (drei's `useGLTF`, Draco, Suspense):

```tsx
import { useGLTF } from "@react-three/drei";
import { useRig } from "@2702rebels/rig3d/react";

function Robot({ doc, arm, lift }: { doc: RobotJoints; arm: number; lift: number }) {
  const { scene: loaded } = useGLTF("/RattleSnake.glb");
  const { scene, rig } = useRig(loaded, doc, { smoothing: 0.03 });
  useEffect(() => {
    rig.set("arm_pivot", arm);
    rig.set("elevator", lift);
  }, [rig, arm, lift]);
  return <primitive object={scene} />;
}
```

- **One copy per robot.** `useGLTF` gives every caller the same cached scene, so `useRig` poses a copy of it (geometry
  and materials shared). Two `<Robot>`s of one model move independently. `clone: false` poses the given scene itself and
  puts it back at rest on unmount.
- **`frameloop="demand"` works.** `set`, `setSource` and `reset` ask r3f for a frame, and so does every frame in which
  something still moves (smoothing, a spinning joint). A robot at rest costs no frames.
- **Keep `doc` stable** (load it once, or `useMemo`): a new object makes a new rig.

`useRigSources(rig, subscribe)` connects a rig's `source` keys to a data source. `subscribe(keys, onValue)` starts a
subscription and returns its stop function; the hook feeds each number to `rig.setSource`. With `@2702rebels/ntcore`,
whose client reports all values through one callback, route them by topic name:

```ts
const listeners = new Set<(key: string, raw: unknown) => void>();
const client = new NT4Client("10.27.2.2", "dashboard", {
  onDataReceived: (topic, value) => listeners.forEach((l) => l(topic.name, value)),
});
client.connect();

const subscribeNT = (keys: ReadonlyArray<string>, onValue: (key: string, raw: unknown) => void) => {
  const subscription = client.subscribe(keys, {});
  listeners.add(onValue);
  return () => {
    listeners.delete(onValue);
    client.unsubscribe(subscription);
  };
};

// in a component:
useRigSources(rig, subscribeNT);
```

**Loading one file with drei.** `rigOf(gltf)` returns the rig embedded in a model that `useGLTF` loaded, always the same
object, so it can go to `useRig` as is. A model may have no rig, so pose it in a component that renders only when there
is one:

```tsx
import { useGLTF } from "@react-three/drei";
import type { RobotJoints } from "@2702rebels/rig3d/format";
import { useRig } from "@2702rebels/rig3d/react";
import { rigOf } from "@2702rebels/rig3d/three";

function RobotModel({ url }: { url: string }) {
  const gltf = useGLTF(url);
  const doc = rigOf(gltf);
  return doc ? (
    <RiggedRobot
      loaded={gltf.scene}
      doc={doc}
    />
  ) : (
    <primitive object={gltf.scene} />
  );
}

function RiggedRobot({ loaded, doc }: { loaded: THREE.Object3D; doc: RobotJoints }) {
  const { scene } = useRig(loaded, doc);
  return <primitive object={scene} />;
}
```

**Unknown sections** of a rig file (from a newer exporter) are ignored and listed in `rig.notes`.

## Embedding a rig in a model

`@2702rebels/rig3d/glb` reads and writes the rig inside `.glb` bytes without parsing any meshes, in the browser or in
Node. Neither checks the rig: use `docProblems` for that. This is how a rig kept as `<name>.rig.json` while authoring
(for example, from cad-export's `--noembed`) gets into the model that apps load:

```ts
import { embedRig, extractRig } from "@2702rebels/rig3d/glb";

const glb = fs.readFileSync("RattleSnake.glb");
const doc = JSON.parse(fs.readFileSync("RattleSnake.rig.json", "utf8"));
fs.writeFileSync("RattleSnake.glb", embedRig(glb, doc)); // embedRig(glb, null) takes it out again
extractRig(fs.readFileSync("RattleSnake.glb")); // the rig, or undefined
```
