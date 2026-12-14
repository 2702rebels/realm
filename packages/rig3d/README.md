# 🤖 2702 Rebels — rig3d

Animates robot models exported by cad-export (`<name>.glb` + `<name>.rig.json`) in three.js scenes. A rig is bound to
one loaded model, so a scene can hold any number of robots.

This package owns the rig file format (version 1) as apps consume it: its types, value resolution and checks.

| Import                     | Contents                                                                                                                             | Needs          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | -------------- |
| `@2702rebels/rig3d/format` | Rig file types, `docProblems`, `resolveJointValues`, `distributeElevator`, `elevatorRange`, `stageLimits`, `sourceToSI`, `spinAngle` | nothing        |
| `@2702rebels/rig3d/three`  | `createPoser`, `findNode`, `findRootNode`, `isLinkExtras`                                                                            | `three` (peer) |

```ts
import { docProblems, type RobotJoints } from "@2702rebels/rig3d/format";
import { createPoser } from "@2702rebels/rig3d/three";

const doc = (await (await fetch("RattleSnake.rig.json")).json()) as RobotJoints;
const problems = docProblems(doc);
if (problems.length) throw new Error(problems.join("\n"));

const gltf = await new GLTFLoader().loadAsync("RattleSnake.glb");
scene.add(gltf.scene);

const poser = createPoser(gltf.scene, doc);
poser.pose({ arm_pivot: 1.0 }, { elevator: 0.7 }); // joint values (rad / m), elevator values (total extension, m)
```

Values are SI: metres, radians, and radians per second for a continuous joint's speed (`spinAngle` turns that into the
angle to pose). Every call poses from the rest transforms, so calls never accumulate.
