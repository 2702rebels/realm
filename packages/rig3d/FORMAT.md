# The rig file format, version 1

A robot for rig3d is one file, `<name>.glb`: a glTF 2.0 model with its rig embedded in it
([The embedded rig](#the-embedded-rig)). That file is what apps load.

| Part      | What it is                                                                                                                                                |
| --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The model | glTF 2.0 binary: the meshes, and a node tree with **one node per link** whose origin sits on its joint (section 2)                                        |
| The rig   | A JSON document: links, joints, elevators, and optional robot-state mappings (section 3). JSON Schema: [schema/rig.schema.json](./schema/rig.schema.json) |

The rig may also be kept as a file of its own, `<name>.rig.json`, while authoring: an exporter may write one for editing
by hand or for its own tools. rig3d does not look for such a file. It must be embedded in the model before an app uses
the model; `embedRig` from `@2702rebels/rig3d/glb` does that.

This document is the contract for anyone writing an exporter. A model that follows it loads and poses in every app that
uses rig3d. cad-export (SolidWorks) is one such exporter; nothing here depends on it.

The words **must** and **should** are requirements; everything else is explanation. Section 6 lists how to check your
output.

Contents: [1. Units and frames](#1-units-and-frames) · [2. The `.glb`](#2-the-glb) · [3. The rig file](#3-the-rig-file)
· [4. Rules the schema cannot check](#4-rules-the-schema-cannot-check) ·
[5. How a model is posed](#5-how-a-model-is-posed) · [6. Checking an exporter](#6-checking-an-exporter) ·
[7. A complete minimal example](#7-a-complete-minimal-example) ·
[8. Versions and compatibility](#8-versions-and-compatibility) · [9. Planned](#9-planned)

---

## 1. Units and frames

- **Lengths in metres, angles in radians**, everywhere in the model and the rig. A continuous joint's speed is in
  radians per second.
- **Robot frame = the WPILib convention:** X forward, Y left, Z up, origin on the floor at the centre of the robot.
- **glTF is Y-up.** The `.glb` must wrap the robot in one **root node** that turns the robot frame into glTF's: a
  rotation of −90° about X, quaternion `[-0.7071068, 0, 0, 0.7071068]` (x, y, z, w), and no translation. Every node
  below it is in robot (Z-up) coordinates. Placed in a Y-up scene, the robot then stands upright facing +X.
- **Positive motion** follows the right-hand rule about the joint axis: counterclockwise looking down the axis toward
  its origin, or translation toward +axis.

## 2. The `.glb`

### Required

1. **glTF 2.0**, binary (`.glb`). Any meshes, materials and extensions a three.js `GLTFLoader` reads. An extension the
   file depends on (such as `KHR_draco_mesh_compression`) must be listed in `extensionsRequired`, and the app must
   configure its loader for it.
2. **One root node**, the only node of the scene, carrying the rotation of section 1.
3. **One node per link**, the **link node**, named exactly as the rig file's `links.<link>.node` says.
   - The names in `links.*.node` must each name a different node.
   - The root link's node may be the root node itself, or a child of it.
4. **A link node's rest transform is its joint's frame.** For a link moved by a joint, the node's origin is the joint's
   pivot (a point on its axis), and the joint's `axis` is expressed in the node's own local frame. "Rest" is the pose in
   which every joint value is 0; the file is stored in that pose.
5. **A link node is a descendant of its parent link's node**, so that moving a parent carries its children. Nodes in
   between are allowed (for example, nodes that mirror the CAD's sub-assemblies), as long as **no joint moves them**.
6. **A link's geometry hangs below its link node** and not below another link's node, so that it moves with its link
   only. The meshes may sit on any nodes there, with any transforms.

rig3d writes only the `position` and `quaternion` of link nodes, always from the rest transform. It never changes a
node's scale, nor any other node.

### Strongly recommended: `extras`

glTF loaders change node names. three.js's `GLTFLoader` replaces spaces with `_`, removes `. : / [ ]`, and renumbers
duplicates (`Arm`, `Arm_1`, …), so a name can stop matching `links.*.node`, or match a different node. three.js keeps
the original name in `userData.name`, and rig3d matches against that. If several nodes share the name, rig3d prefers the
one whose extras mark it as a link node; otherwise it takes the first one it finds. To make lookups unambiguous, an
exporter should write these `extras` (three.js puts them in `userData`):

| Node      | `extras`                                                                                                                |
| --------- | ----------------------------------------------------------------------------------------------------------------------- |
| root node | `{ "cad_export": { "format_version": 1 } }` (rig3d's `findRootNode` finds it by this; without it, by the name `robot`)  |
| link node | `{ "cad_export": { "link": "<link name>", "joint": "<joint name>" } }` (no `joint` on the root link), and **no `role`** |
| mesh node | `{ "cad_export": { "role": "visual", "link": "<link name>" } }`                                                         |
| other     | a node that is neither (a grouping node) should have a `role` too, e.g. `{ "role": "assembly", "link": "<link name>" }` |

The key is called `cad_export` for historical reasons. Other exporters use it too, so that one rule finds every file.

### Should avoid

- **Mirrored link frames** (a rest transform with a negative determinant). rig3d poses them correctly, but other tools
  may not. Prefer a right-handed joint frame that gives the same motion.
- **Scale on link nodes.** Keep link nodes rigid (scale 1).

### The embedded rig

The rig is stored **inside the model**, so that a robot is one portable file that still opens in any glTF viewer. The
rules:

1. **Where.** The rig is the glTF JSON's top-level `extensions["REBELS_rig3d"]`. Its value is the rig file document
   itself (section 3), exactly the object that a `<name>.rig.json` would hold, with its own `version`. The schema and
   the rules of section 4 apply to it unchanged.
2. **Listed as used, never as required.** `"REBELS_rig3d"` must be in `extensionsUsed` and must not be in
   `extensionsRequired`, so that loaders that do not know it still show the model.
3. **`.glb` and `.gltf` alike.** In a `.glb` it is in the JSON chunk; in a `.gltf`, in the JSON file.
4. **Apps read the rig from the model.** Nothing beside the model is looked for. A model without an embedded rig loads,
   but has no rig.
5. **A rig file beside a model is a copy.** A `<name>.rig.json` kept beside a model that has a rig inside is a copy that
   apps ignore.
6. **Removing it** deletes the key, and drops `extensions` and `extensionsUsed` if that leaves them empty (glTF does not
   allow an empty `extensionsUsed`). Other extensions and their entries are left alone.
7. **GLB layout.** After the JSON chunk changes, it is padded with spaces (`0x20`) to a multiple of 4 bytes, the
   header's total length is updated, and the BIN chunk's bytes stay as they were.

The top of a glTF JSON with an embedded rig (the JSON chunk of a `.glb`, or a `.gltf` file):

```jsonc
{
  "asset": { "version": "2.0" },
  "extensionsUsed": ["REBELS_rig3d"], // and any other extensions the file uses; never in extensionsRequired
  "extensions": {
    "REBELS_rig3d": {
      // the whole rig document of section 3
      "version": 1,
      "units": { "length": "m", "angle": "rad" },
      "frame": "wpilib",
      "root": "base",
      "links": { "base": { "node": "base", "parent": null } },
      "joints": {},
    },
  },
  "scene": 0,
  // scenes, nodes, meshes, buffers… as usual
}
```

rig3d reads and writes it with `@2702rebels/rig3d/glb` (`extractRig`, `embedRig`, `embeddedRig`, `withEmbeddedRig`),
`rigOf(gltf)` from `@2702rebels/rig3d/three` for a model loaded by three.js, and `loadRobot` from
`@2702rebels/rig3d/loader`, which loads a model and the rig inside it.

## 3. The rig file

The rig document, embedded in the model (section 2) or kept as `<name>.rig.json` while authoring. UTF-8 JSON. The names
of links, joints and elevators are `lower_snake_case`: they match `^[a-z][a-z0-9_]*$`. Node names (`links.*.node`) can
be anything.

### Top level

| Field       | Required | Value                                                                                                 |
| ----------- | -------- | ----------------------------------------------------------------------------------------------------- |
| `version`   | yes      | `1`                                                                                                   |
| `units`     | yes      | `{ "length": "m", "angle": "rad" }`                                                                   |
| `frame`     | yes      | `"wpilib"`                                                                                            |
| `root`      | yes      | The root link's name                                                                                  |
| `links`     | yes      | Links by name (at least one)                                                                          |
| `joints`    | yes      | Joints by name (may be `{}`)                                                                          |
| `elevators` | no       | Elevators by name                                                                                     |
| `generator` | no       | Where the file came from, for the record: `tool`, `tool_version`, `cad_file`, … Apps read none of it. |
| `$schema`   | no       | A path or URL to the schema, for editors                                                              |

No other top-level fields are allowed in version 1.

### `links.<name>`

| Field          | Required         | Value                                               |
| -------------- | ---------------- | --------------------------------------------------- |
| `node`         | yes              | The link node's name in the `.glb` (section 2)      |
| `parent`       | yes              | The parent link's name, or `null` for the root link |
| `joint`        | all but the root | The joint that moves this link                      |
| `display_name` | no               | A label for people                                  |

### `joints.<name>`

Each joint moves exactly one link (`child`) relative to another (`parent`).

| Field                    | Required    | Value                                                                                                                                                                                                                                                                                                   |
| ------------------------ | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`                   | yes         | `revolute` (rotation; value = angle, rad), `prismatic` (slide; value = distance, m), `continuous` (rotation driven by a speed; value = rad/s), `fixed` (no motion)                                                                                                                                      |
| `parent`, `child`        | yes         | Link names                                                                                                                                                                                                                                                                                              |
| `axis`                   | yes         | `[x, y, z]`, the motion axis in the child link node's local frame at rest. Need not be unit length; must not be zero. Usually `[0, 0, 1]`                                                                                                                                                               |
| `limit_min`, `limit_max` | no          | The ends of the joint's travel measured from rest (m or rad; for a continuous joint its lowest and highest speed, rad/s), or `null` for no end. **Data only:** apps may use them for sliders; nothing clamps a value to them, except that elevators share out their value by the limits of their stages |
| `kind`                   | no          | `"swerve_module"` on the steering joint of a swerve module. The joint must then be `revolute` and have a `corner`. Its angle is treated as wrapped: smoothing takes the short way round (179° to −179° is a 2° turn)                                                                                    |
| `corner`                 | with `kind` | `fl`, `fr`, `bl` or `br`                                                                                                                                                                                                                                                                                |
| `source`                 | no          | A robot-state mapping (below). Not allowed on an elevator's stage                                                                                                                                                                                                                                       |
| `display_name`           | no          | A label for people                                                                                                                                                                                                                                                                                      |

### `elevators.<name>`

An elevator is two or more prismatic joints, its **stages**, driven by **one value**: its total extension in metres,
that is, how far the final stage has moved from rest, measured from whatever carries stage 1.

| Field          | Required | Value                                                                                                                                         |
| -------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `type`         | yes      | `cascade` or `continuous`: how the value is shared out (section 5)                                                                            |
| `stages`       | yes      | Joint names, **stage 1 first**. Stage 1 rides on what carries the elevator, stage 2 rides on stage 1, and so on; the last one is the carriage |
| `source`       | no       | A robot-state mapping for the elevator's value (m)                                                                                            |
| `display_name` | no       | A label for people                                                                                                                            |

### `source`

A hint telling apps where a value comes from on the robot (for example a NetworkTables topic) and how to convert it to
SI. Apps may ignore it and wire their own inputs.

| Field    | Default                              | Value                                                                                  |
| -------- | ------------------------------------ | -------------------------------------------------------------------------------------- |
| `key`    | (required)                           | A robot-state key, e.g. `/Robot/Arm/angle`                                             |
| `units`  | the joint's SI unit (an elevator: m) | The raw value's unit: `m mm cm in ft rad deg rot`, or the speeds `rad/s deg/s rpm rps` |
| `scale`  | `1`                                  | Multiplier, after the unit conversion                                                  |
| `invert` | `false`                              | Negate, after scaling                                                                  |
| `offset` | `0`                                  | Added last, in SI (m, rad, or rad/s)                                                   |

`value = (invert ? -1 : 1) × toSI(raw, units) × scale + offset`. Several controls may share a key.

## 4. Rules the schema cannot check

A valid file must also satisfy the rules below. The column on the right says which of them rig3d's `docProblems` checks,
and so refuses to pose; a file that breaks an unchecked rule may load but move wrongly.

| Rule                                                                                                                                                  |         `docProblems`          |
| ----------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------: |
| `version` is `1`; `links` and `joints` are present                                                                                                    |               ✔                |
| `root` names a link, and that link has `parent: null`; it is the only one                                                                             |           root only            |
| Every joint's `child` names a link                                                                                                                    |               ✔                |
| Every joint's `parent` names a link, and is the `parent` of its `child` link; that link's `joint` names the joint back                                |               –                |
| Every link but the root has exactly one joint, and the links form one tree (no cycles)                                                                |               –                |
| Every joint's `axis` has three numbers and is not zero                                                                                                | ✔ (posing reports a zero axis) |
| `limit_min` < `limit_max` where both are numbers                                                                                                      |               –                |
| An elevator has a known `type`, and at least 2 stages that are all joints                                                                             |               ✔                |
| Every stage is a `prismatic` joint; stage _k_'s `parent` is stage *k*−1's `child`; no joint is a stage of two elevators; no stage has a `source`      |               –                |
| **Names are distinct across joints and elevators**: no elevator has the name of any joint (stages included). Apps set both by name, in one name space |               ✔                |
| A link name may equal a joint or elevator name (a link is commonly named after its joint)                                                             |            allowed             |
| Every `links.*.node` names a node of the `.glb` that meets section 2                                                                                  |    at load: `rig.problems`     |

## 5. How a model is posed

This is what rig3d does; another implementation must do the same to animate the files alike.

1. **Inputs.** An app sets a value for each control, that is, each joint that is not fixed and not a stage of an
   elevator, plus each elevator. Anything not set is 0 (rest).
2. **Elevators to stages.** Each elevator's value is shared out over its stages, using the stages' limits:
   - **cascade:** every stage is at _value ÷ number of stages_. That share is kept between the largest `limit_min` and
     the smallest `limit_max` that are set: the elevator stops when its first stage reaches a limit.
   - **continuous:** the stages move one after another, **the final stage first**. A stage starts moving once the stage
     after it has reached its `limit_max`. Every stage starts at its `limit_min` (or 0 if it has none, or at its
     `limit_max` if it has no `limit_min` and that is below 0). Above the top, nothing moves further. Below the start,
     the highest-numbered stage without a `limit_min` takes the rest. A stage without a `limit_max` takes all remaining
     travel, so **without limits only the final stage moves**.
   - The value's range is, for cascade, _N × largest `limit_min`_ to _N × smallest `limit_max`_; for continuous, the sum
     of the `limit_min` values to the sum of the `limit_max` values. A side has no end when a limit it needs is missing.
   - Example: two stages, each limited to 0 to 0.508 m. At 0.762 m, a cascade elevator has both stages at 0.381; a
     continuous one has stage 2 at its top (0.508) and stage 1 at 0.254.
3. **Continuous joints.** The value is a speed; the joint's angle advances by `speed × dt` each frame, starting at 0.
4. **Apply each joint** to its child link node, from the **rest** transform (`R` = rest rotation, `p` = rest position,
   `a` = the unit axis):
   - revolute and continuous: `quaternion = R × axisAngle(a, angle)`
   - prismatic: `position = p + R.rotate(a) × value`
   - fixed: rest Never add onto the current transform: posing twice with the same values gives the same pose.

Plain joints are **not** clamped to their limits.

## 6. Checking an exporter

1. **Schema.** Validate every rig against [schema/rig.schema.json](./schema/rig.schema.json) (JSON Schema draft
   2020-12). For a rig inside a model, take it out first with `extractRig` from `@2702rebels/rig3d/glb`. For example,
   with ajv-cli on a rig kept as a file:

   ```sh
   npx ajv-cli@5 validate --spec=draft2020 -s node_modules/@2702rebels/rig3d/schema/rig.schema.json -d MyRobot.rig.json
   ```

2. **The rules of section 4.** `docProblems(doc)` from `@2702rebels/rig3d/format` returns an empty list for a file rig3d
   will pose, and otherwise one message per problem.
3. **The model.** Load the `.glb` with `loadRobot` from `@2702rebels/rig3d/loader`, which reads the rig embedded in it;
   a missing rig (`doc` undefined) means the exporter did not embed it (section 2, "The embedded rig"). Then create a
   rig. `createRig` throws on a bad rig file, and `rig.problems` lists any link node it could not find. Then move each
   control and look:

   ```ts
   import { loadRobot } from "@2702rebels/rig3d/loader";
   import { createRig } from "@2702rebels/rig3d/three";

   const { scene, doc } = await loadRobot("MyRobot.glb");
   if (!doc) throw new Error("MyRobot.glb has no rig");
   const rig = createRig(scene, doc);
   console.assert(rig.problems.length === 0, rig.problems.join("\n"));
   for (const c of rig.controls) console.log(c.kind, c.name, c.unit, c.min, c.max);
   ```

   Each joint should move only its own subtree, turning about (or sliding along) the axis you meant. A joint that turns
   about the wrong point usually means the link node's origin is not on the pivot (section 2, rule 4).

## 7. A complete minimal example

A swerve-style base with one steering module, a two-stage elevator, an arm on the carriage, and a roller on the arm.

The `.glb`'s node tree (the meshes are left out; each link node holds its link's meshes as children):

```
robot                ← root node: rotation [-0.7071068, 0, 0, 0.7071068]; extras { cad_export: { format_version: 1 } }
└─ base              ← link base (the root link); extras { cad_export: { link: "base" } }
   ├─ module_fl      ← link module_fl at the steering axis, 0.25 m forward and 0.25 m left
   ├─ stage1         ← link stage1 at the elevator's foot
   │  └─ carriage    ← link carriage
   │     └─ arm      ← link arm at the arm's pivot, its local Y along the pivot axis
   │        └─ roller  ← link roller at the roller's axle, its local X along the axle
   └─ …meshes of base
```

The rig document (what goes in `extensions["REBELS_rig3d"]`):

```json
{
  "version": 1,
  "units": { "length": "m", "angle": "rad" },
  "frame": "wpilib",
  "root": "base",
  "generator": { "tool": "my-exporter", "tool_version": "1.0.0" },
  "links": {
    "base": { "node": "base", "parent": null },
    "module_fl": { "node": "module_fl", "parent": "base", "joint": "azimuth_fl" },
    "stage1": { "node": "stage1", "parent": "base", "joint": "elevator_stage1" },
    "carriage": { "node": "carriage", "parent": "stage1", "joint": "elevator_carriage" },
    "arm": { "node": "arm", "parent": "carriage", "joint": "arm_pivot" },
    "roller": { "node": "roller", "parent": "arm", "joint": "intake_roller" }
  },
  "joints": {
    "azimuth_fl": {
      "type": "revolute",
      "parent": "base",
      "child": "module_fl",
      "axis": [0, 0, 1],
      "limit_min": null,
      "limit_max": null,
      "kind": "swerve_module",
      "corner": "fl",
      "source": { "key": "/Robot/Drive/FL/steerAngle", "units": "deg" }
    },
    "elevator_stage1": {
      "type": "prismatic",
      "parent": "base",
      "child": "stage1",
      "axis": [0, 0, 1],
      "limit_min": 0,
      "limit_max": 0.5
    },
    "elevator_carriage": {
      "type": "prismatic",
      "parent": "stage1",
      "child": "carriage",
      "axis": [0, 0, 1],
      "limit_min": 0,
      "limit_max": 0.45
    },
    "arm_pivot": {
      "type": "revolute",
      "parent": "carriage",
      "child": "arm",
      "axis": [0, 1, 0],
      "limit_min": -0.5,
      "limit_max": 2.1,
      "source": { "key": "/Robot/Arm/angle", "units": "deg" },
      "display_name": "Arm"
    },
    "intake_roller": {
      "type": "continuous",
      "parent": "arm",
      "child": "roller",
      "axis": [1, 0, 0],
      "limit_min": -600,
      "limit_max": 600,
      "source": { "key": "/Robot/Intake/speed", "units": "rpm" }
    }
  },
  "elevators": {
    "elevator": {
      "type": "continuous",
      "stages": ["elevator_stage1", "elevator_carriage"],
      "source": { "key": "/Robot/Elevator/height", "units": "in" },
      "display_name": "Elevator"
    }
  }
}
```

Its controls are `azimuth_fl`, `arm_pivot`, `intake_roller` and `elevator`. `elevator` runs from 0 to 0.95 m, with the
carriage moving first.

## 8. Versions and compatibility

- `version` is 1. A change that would make a valid version 1 file invalid, or pose it differently, raises the version.
- Adding an optional field or section is allowed within version 1, and is made **here first** (this document, the schema
  and rig3d together), then in exporters. The schema forbids fields it does not list, so an exporter must not invent
  fields of its own. Keep tool-specific data in `generator`, or in the `.glb`'s `extras`.
- rig3d tolerates top-level sections it does not know, so that an older app can still open a newer file: it ignores them
  and lists them in `rig.notes`. Whatever such a section describes does not move.

## 9. Planned

Not part of version 1 yet; recorded so that exporters can plan for them.

- **`wrap_behavior` on joints:** say per joint whether its angle is wrapped (smooth along the shortest turn, e.g.
  `"shortest"`) or not (`"linear"`). It would replace today's rule that only `kind: "swerve_module"` joints are treated
  as wrapped, and would let any joint, such as a turret without hard stops, opt in.
- **Four-bar linkages:** a section beside `elevators` that drives a closed loop of links from one input angle, with the
  link lengths as parameters. The `.glb`'s tree cannot hold a loop, so the exporter will also have to say where the loop
  is cut.
