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

| Import                              | Contents                                                                                                                             | Needs                                          |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `@2702rebels/rig3d/three`           | `createRig` (one robot in a scene), `createPoser`, `findNode`, `findRootNode`, `isLinkExtras`                                        | `three` (peer)                                 |
| `@2702rebels/rig3d/react`           | `useRig`, `useRigSources`: rigs in react-three-fiber scenes                                                                          | `react`, `@react-three/fiber` (optional peers) |
| `@2702rebels/rig3d/state`           | `createRigState`: a robot's controls, sources, smoothing and spin, without a renderer                                                | nothing                                        |
| `@2702rebels/rig3d/format`          | Rig file types, `docProblems`, `resolveJointValues`, `distributeElevator`, `elevatorRange`, `stageLimits`, `sourceToSI`, `spinAngle` | nothing                                        |
| `@2702rebels/rig3d/rig.schema.json` | The JSON Schema of the rig file                                                                                                      | nothing                                        |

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

**Unknown sections** of a rig file (from a newer exporter) are ignored and listed in `rig.notes`.
