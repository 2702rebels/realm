/**
 * `@2702rebels/rig3d/state`: the inputs of one robot, without a renderer.
 *
 * A rig file has two kinds of things an app drives, its controls:
 * - a joint that is not fixed and not a stage of an elevator: its value is an angle (rad) for a revolute joint, a
 *   distance (m) for a prismatic one, and a speed (rad/s) for a continuous one, which spins at that speed;
 * - an elevator: its value is its total extension (m), shared out over its stages by its type.
 *
 * The state keeps a target value per control (set by name, or from robot state through a `source` key), moves
 * toward the targets in `update(dt)` (at once, or smoothed), turns continuous joints by their speed, and gives one
 * value per joint, ready to pose (`values()`; a continuous joint's value there is its angle).
 *
 * Plain joints are not clamped to their limits (the format makes limits data only); `min` and `max` of a control are
 * there for an app that wants a slider or a clamp of its own.
 */
import {
  docProblems,
  type Elevator,
  type Joint,
  elevatorRange,
  resolveJointValues,
  type RobotJoints,
  sourceToSI,
  spinAngle,
  type Source,
  stageLimits,
} from "./format";

export type ControlKind = "elevator" | "joint";

/** One thing an app drives: a plain joint or an elevator. */
export interface Control {
  kind: ControlKind;
  name: string;
  /** SI unit of the value: m (prismatic joint, elevator), rad (revolute joint), rad/s (continuous joint). */
  unit: "m" | "rad" | "rad/s";
  /** Lowest and highest value from the file's limits (an elevator: elevatorRange); null where there is no end. */
  min: number | null;
  max: number | null;
  /** The file's robot-state mapping, if any. */
  source?: Source;
  /** The file's label, if any. */
  displayName?: string;
  /** The joint (kind "joint") or the elevator (kind "elevator") in the rig file. */
  joint?: Joint;
  elevator?: Elevator;
}

/** A control that has a `source`, by the source's key. */
export interface SourceBinding {
  key: string;
  control: Control;
}

export interface RigStateOptions {
  /**
   * Time constant (s) of the smoothing toward a new target: after `smoothing` seconds a control has covered about
   * 63% of the way, after 3 × `smoothing` 95%. 0 or absent: targets apply at once. Robot state arrives at about
   * 50 Hz, so 0.02 to 0.05 hides the steps. The steering joint of a swerve module (`kind: "swerve_module"`) is
   * smoothed the short way round (179° to -179° is a 2° turn); every other joint along the plain difference.
   */
  smoothing?: number;
}

export interface RigState {
  readonly doc: RobotJoints;
  /** Every control: plain joints first, in the file's order, then elevators. */
  readonly controls: ReadonlyArray<Control>;
  /**
   * Notes about the file that do not stop posing: sections this version does not know (they are ignored, so what
   * they describe does not move).
   */
  readonly notes: ReadonlyArray<string>;
  /** A control by name (names are unique across joints and elevators: docProblems). */
  control(name: string): Control | undefined;
  /**
   * Set the target of a control by name, SI: a plain joint's angle, distance or speed, or an elevator's total
   * extension. Returns false for a name that is no control or a value that is not a finite number (nothing changes).
   */
  set(name: string, value: number): boolean;
  /**
   * Set every control whose source has `key` from a raw robot value, through the source's mapping (units, scale,
   * invert, offset). Returns how many controls took it.
   */
  setSource(key: string, raw: number): number;
  /** The controls that have a source, one entry per control. */
  sources(): ReadonlyArray<SourceBinding>;
  /** The target of a control, SI (0 until set); undefined for no such control. */
  target(name: string): number | undefined;
  /**
   * Advance by `dt` seconds: move toward the targets (smoothing), turn continuous joints, and resolve one value per
   * joint. Returns true when those values changed since the last update (always on the first one).
   */
  update(dt: number): boolean;
  /** One value per joint, as of the last update: m or rad; a continuous joint's angle. */
  values(): Readonly<Record<string, number>>;
  /** Every target back to 0, continuous joints back to angle 0 (the pose in the CAD). Takes effect on update. */
  reset(): void;
}

/** Top-level keys of a rig file this version knows. `groups` is from an older version and ignored on purpose. */
const KNOWN_SECTIONS = new Set([
  "elevators",
  "frame",
  "generator",
  "groups",
  "joints",
  "links",
  "root",
  "units",
  "version",
]);

/** Below this a smoothed value snaps to its target (1 µm, 1 µrad), so that updates stop reporting changes. */
const SNAP = 1e-6;

/**
 * An angle difference wrapped into [-π, π): the short way round. Smoothing uses it for the steering joint of a swerve
 * module (`kind: "swerve_module"`), whose angle robot code reports wrapped (179° then -179° is a 2° turn). Other
 * joints smooth along the plain difference, because a turret or an arm that goes from 10° to 350° really does sweep
 * the long way.
 *
 * Future: a per-joint `wrap_behavior` in the rig file (e.g. "shortest" / "linear") could say this for any joint, so
 * that it no longer depends on `kind`. See FORMAT.md, "Planned".
 */
function shortestTurn(d: number): number {
  const turn = 2 * Math.PI;
  return ((((d + Math.PI) % turn) + turn) % turn) - Math.PI;
}

/**
 * The state of one robot's controls. Throws with docProblems' messages for a file that cannot be posed (wrong
 * version, missing sections, malformed joints or elevators).
 */
export function createRigState(doc: RobotJoints, options: RigStateOptions = {}): RigState {
  const problems = docProblems(doc);
  if (problems.length) throw new Error(`rig file cannot be posed:\n${problems.join("\n")}`);
  const smoothing = Math.max(0, options.smoothing ?? 0);

  const notes = Object.keys(doc)
    .filter((k) => !KNOWN_SECTIONS.has(k))
    .map((k) => `rig file section "${k}" is not known to this version of rig3d: it is ignored`);

  const stageJoints = new Set(Object.values(doc.elevators ?? {}).flatMap((e) => e.stages));
  const controls: Array<Control> = [];
  for (const [name, joint] of Object.entries(doc.joints)) {
    if (joint.type === "fixed" || stageJoints.has(name)) continue;
    controls.push({
      kind: "joint",
      name,
      unit: joint.type === "prismatic" ? "m" : joint.type === "continuous" ? "rad/s" : "rad",
      min: typeof joint.limit_min === "number" ? joint.limit_min : null,
      max: typeof joint.limit_max === "number" ? joint.limit_max : null,
      ...(joint.source ? { source: joint.source } : {}),
      ...(joint.display_name ? { displayName: joint.display_name } : {}),
      joint,
    });
  }
  for (const [name, elevator] of Object.entries(doc.elevators ?? {})) {
    const [min, max] = elevatorRange(elevator.type, stageLimits(doc, name));
    controls.push({
      kind: "elevator",
      name,
      unit: "m",
      min,
      max,
      ...(elevator.source ? { source: elevator.source } : {}),
      ...(elevator.display_name ? { displayName: elevator.display_name } : {}),
      elevator,
    });
  }

  const byName = new Map(controls.map((c) => [c.name, c] as const));
  const bindings: Array<SourceBinding> = controls.flatMap((c) => (c.source ? [{ control: c, key: c.source.key }] : []));

  const targets = new Map<string, number>();
  const current = new Map<string, number>();
  const angles = new Map<string, number>();
  let last: Record<string, number> | null = null;

  const set = (name: string, value: number): boolean => {
    if (!Number.isFinite(value) || !byName.has(name)) return false;
    targets.set(name, value);
    return true;
  };

  return {
    control: (name) => byName.get(name),
    controls,
    doc,
    notes,
    reset() {
      targets.clear();
      current.clear();
      angles.clear();
    },
    set,
    setSource(key, raw) {
      let n = 0;
      for (const b of bindings) {
        if (b.key === key && set(b.control.name, sourceToSI(raw, b.control.source))) n++;
      }
      return n;
    },
    sources: () => bindings,
    target: (name) => (byName.has(name) ? (targets.get(name) ?? 0) : undefined),
    update(dt) {
      const step = Number.isFinite(dt) && dt > 0 ? dt : 0;
      const follow = smoothing > 0 ? 1 - Math.exp(-step / smoothing) : 1;
      const jointInputs: Record<string, number> = {};
      const elevatorInputs: Record<string, number> = {};
      for (const c of controls) {
        const target = targets.get(c.name) ?? 0;
        let v = current.get(c.name) ?? 0;
        const gap = c.joint?.kind === "swerve_module" ? shortestTurn(target - v) : target - v;
        v += gap * follow;
        if (Math.abs(gap) * (1 - follow) < SNAP) v = target;
        current.set(c.name, v);
        if (c.kind === "elevator") {
          elevatorInputs[c.name] = v;
        } else if (c.unit === "rad/s") {
          const angle = spinAngle(angles.get(c.name) ?? 0, v, step);
          angles.set(c.name, angle);
          jointInputs[c.name] = angle;
        } else {
          jointInputs[c.name] = v;
        }
      }
      const next = resolveJointValues(doc, jointInputs, elevatorInputs);
      const changed = last === null || Object.keys(next).some((j) => next[j] !== last![j]);
      last = next;
      return changed;
    },
    values: () => last ?? resolveJointValues(doc),
  };
}
