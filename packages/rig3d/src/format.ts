/**
 * `@2702rebels/rig3d/format`: rig document types (the rig embedded in a `.glb`, FORMAT.md; `robot.joints.json`
 * before 2026-12-11), value resolution and structural checks (docProblems).
 *
 * Framework-free and dependency-free. It turns joint inputs and elevator inputs into
 * one SI value per joint (resolveJointValues) and maps a robot-state value
 * onto a joint or an elevator (sourceToSI). Applying those values to glTF
 * nodes is a separate step (see docs/format.md).
 *
 * A continuous joint's value in the file and from robot code is a speed
 * (rad/s); posing needs its angle. An app keeps that angle itself and moves it
 * on each frame with spinAngle, then passes the angle as the joint's input.
 *
 * Mirrors cad-export's src/cad_export/kinematics.py; both are tested against
 * the same vectors (cad-export tests/vectors/, copied to src/test/fixtures/vectors/
 * here). Keep them in sync.
 */

export type JointType = "revolute" | "prismatic" | "continuous" | "fixed";
export type ElevatorType = "cascade" | "continuous";
export type SourceUnits = "m" | "mm" | "cm" | "in" | "ft" | "rad" | "deg" | "rot" | "rad/s" | "deg/s" | "rpm" | "rps";
export type Vec3 = [number, number, number];

export interface Source {
  key: string;
  units?: SourceUnits;
  scale?: number;
  offset?: number;
  invert?: boolean;
}

export interface Link {
  node: string;
  parent: string | null;
  joint?: string;
  display_name?: string;
}

export interface Joint {
  type: JointType;
  parent: string;
  child: string;
  axis: Vec3;
  /**
   * Lower limit, SI (m or rad; a continuous joint: its lowest speed, rad/s); null or missing = none. Data only:
   * nothing clamps a plain joint's value.
   */
  limit_min?: number | null;
  /** Upper limit, SI (m or rad; a continuous joint: its highest speed, rad/s); null or missing = none. */
  limit_max?: number | null;
  kind?: "swerve_module";
  corner?: "fl" | "fr" | "bl" | "br";
  /** Not used for a joint that is a stage of an elevator: the elevator drives it. */
  source?: Source;
  display_name?: string;
}

/**
 * An elevator: prismatic stage joints driven by one value, its total
 * extension in meters (how far the final stage has moved from the pose in the
 * CAD, relative to what carries stage 1).
 */
export interface Elevator {
  type: ElevatorType;
  /** Joint names, stage 1 (the one that rides on what carries the elevator) first. */
  stages: Array<string>;
  /** Maps a robot-state value onto the elevator's value (meters). */
  source?: Source;
  display_name?: string;
}

export interface RobotJoints {
  version: 1;
  units: { length: "m"; angle: "rad" };
  frame: "wpilib";
  root: string;
  generator?: Record<string, unknown>;
  links: Record<string, Link>;
  joints: Record<string, Joint>;
  elevators?: Record<string, Elevator>;
}

/** [limit_min, limit_max] of one stage joint, SI; null (or undefined) = no limit. */
export type StageLimit = readonly [number | null | undefined, number | null | undefined];

const TO_SI: Record<SourceUnits, number> = {
  m: 1,
  mm: 0.001,
  cm: 0.01,
  in: 0.0254,
  ft: 0.3048,
  rad: 1,
  deg: Math.PI / 180,
  rot: 2 * Math.PI,
  "rad/s": 1,
  "deg/s": Math.PI / 180,
  rpm: (2 * Math.PI) / 60,
  rps: 2 * Math.PI,
};

const TURN = 2 * Math.PI;

/**
 * A continuous joint's angle (rad) after `dt` seconds at `speed` (rad/s),
 * kept within one turn, [0, 2π), so that it never grows large enough to lose
 * precision. Not a finite step (a speed or a dt that is not a number): the
 * angle stays.
 */
export function spinAngle(angle: number, speed: number, dt: number): number {
  const next = angle + speed * dt;
  if (!Number.isFinite(next)) return angle;
  const wrapped = next % TURN;
  return wrapped < 0 ? wrapped + TURN : wrapped;
}

/** Apply a source mapping: `(invert ? -1 : 1) * toSI(raw, units) * scale + offset`. */
export function sourceToSI(raw: number, source?: Source | null): number {
  if (!source) return raw;
  let v = raw;
  if (source.units) v *= TO_SI[source.units];
  v *= source.scale ?? 1;
  if (source.invert) v = -v;
  return v + (source.offset ?? 0);
}

const isNum = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const unknownType = (type: unknown) =>
  new Error(`elevator type ${JSON.stringify(type)} is not one of cascade, continuous`);

/**
 * One value per stage (stage 1 first) for an elevator at `value`, its total
 * extension in meters. `limits`: [limit_min, limit_max] of each stage joint.
 *
 * - cascade: every stage is at value / N, kept between the largest limit_min
 *   and the smallest limit_max that are set (the elevator stops when the first
 *   stage reaches a limit).
 * - continuous: the stages move one after another, the final stage first; a
 *   stage starts when the stage after it has reached its limit_max. Every stage
 *   starts at its limit_min, else at 0 (the pose in the CAD), else at its
 *   limit_max if that is below 0. A stage without limit_max takes all the
 *   remaining travel (without limits only the final stage moves); below the
 *   start, the highest-numbered stage without limit_min takes the rest.
 *
 * Throws on a type that is not cascade or continuous, and without stages
 * (docProblems in pose.ts reports such a file before it is posed).
 */
export function distributeElevator(
  type: ElevatorType,
  value: number,
  limits: ReadonlyArray<StageLimit>
): Array<number> {
  const n = limits.length;
  if (n === 0) throw new Error("an elevator needs at least one stage");
  if (type === "cascade") {
    let t = value / n;
    const highs = limits.map(([, hi]) => hi).filter(isNum);
    const lows = limits.map(([lo]) => lo).filter(isNum);
    if (highs.length) t = Math.min(t, Math.min(...highs));
    if (lows.length) t = Math.max(t, Math.max(...lows));
    return limits.map(() => t);
  }
  if (type !== "continuous") throw unknownType(type);
  const base = limits.map(([lo, hi]) => (isNum(lo) ? lo : isNum(hi) ? Math.min(0, hi) : 0));
  const values = [...base];
  let rest = value - base.reduce((a, b) => a + b, 0);
  if (rest > 0) {
    for (let k = n - 1; k >= 0; k--) {
      const hi = limits[k]![1];
      const step = isNum(hi) ? Math.min(rest, hi - base[k]!) : rest;
      values[k]! += step;
      rest -= step;
      if (rest <= 0) break;
    }
  } else if (rest < 0) {
    // Below the start: the last stage without a limit_min takes it.
    for (let k = n - 1; k >= 0; k--) {
      if (!isNum(limits[k]![0])) {
        values[k]! += rest;
        break;
      }
    }
  }
  return values;
}

/**
 * [minimum, maximum] of an elevator's value (meters); null where it has no
 * end. cascade: N * largest limit_min, N * smallest limit_max. continuous: the
 * sum of the limit_min values if every stage has one, the sum of the limit_max
 * values if every stage has one. Throws on a type that is not cascade or
 * continuous.
 */
export function elevatorRange(type: ElevatorType, limits: ReadonlyArray<StageLimit>): [number | null, number | null] {
  const n = limits.length;
  const lows = limits.map(([lo]) => lo).filter(isNum);
  const highs = limits.map(([, hi]) => hi).filter(isNum);
  const sum = (xs: Array<number>) => xs.reduce((a, b) => a + b, 0);
  if (type === "cascade") {
    return [lows.length ? n * Math.max(...lows) : null, highs.length ? n * Math.min(...highs) : null];
  }
  if (type !== "continuous") throw unknownType(type);
  return [lows.length === n ? sum(lows) : null, highs.length === n ? sum(highs) : null];
}

/**
 * [limit_min, limit_max] of each stage joint of elevator `name`, stage 1
 * first; null where a limit is not set (null or a missing key). Throws for a
 * name that is not an elevator and for a stage that is not a joint.
 */
export function stageLimits(doc: RobotJoints, name: string): Array<[number | null, number | null]> {
  const e = doc.elevators && Object.hasOwn(doc.elevators, name) ? doc.elevators[name] : undefined;
  if (!e) throw new Error(`${JSON.stringify(name)} is not an elevator`);
  return e.stages.map((stage) => {
    const j = Object.hasOwn(doc.joints, stage) ? doc.joints[stage] : undefined;
    if (!j) throw new Error(`elevator ${JSON.stringify(name)}: stage ${JSON.stringify(stage)} is not a joint`);
    return [isNum(j.limit_min) ? j.limit_min : null, isNum(j.limit_max) ? j.limit_max : null];
  });
}

/**
 * Compute an SI value (m or rad) for every joint.
 *
 * A fixed joint is always 0. A joint that is a stage of an elevator gets its
 * value from the elevator (distributeElevator; its own input is ignored); an
 * elevator without an input is at 0. Every other joint is its input, or 0
 * (the pose in the CAD) without one, unchanged: a plain joint's limits are
 * data only, so an app that wants to keep it in a range does that itself.
 * Inputs for names that are not joints (or not elevators) are left out.
 *
 * Throws on a malformed elevator (unknown type, no stages, a stage that is
 * not a joint): check a file you did not write first (docProblems in pose.ts).
 */
export function resolveJointValues(
  doc: RobotJoints,
  jointInputs: Record<string, number> = {},
  elevatorInputs: Record<string, number> = {}
): Record<string, number> {
  // Own keys only: a joint or an elevator may be named "constructor" or "toString".
  const input = (inputs: Record<string, number>, name: string): number =>
    Object.prototype.hasOwnProperty.call(inputs, name) ? (inputs[name] ?? 0) : 0;
  const values: Record<string, number> = {};
  for (const [name, j] of Object.entries(doc.joints)) {
    values[name] = j.type === "fixed" ? 0 : input(jointInputs, name);
  }
  for (const [name, e] of Object.entries(doc.elevators ?? {})) {
    const stageValues = distributeElevator(e.type, input(elevatorInputs, name), stageLimits(doc, name));
    e.stages.forEach((stage, i) => (values[stage] = stageValues[i]!));
  }
  return values;
}

/**
 * Light structural checks on a rig document (FORMAT.md, section 3), so a viewer can say
 * "schema mismatch" instead of crashing. Not a full schema validation: keys the
 * format does not have (such as `limits` or `groups` from an older version) are
 * not reported. An elevator is checked as far as posing needs it: an unknown
 * type, fewer than 2 stages, or a stage that is not a joint would make
 * resolveJointValues throw.
 */
export function docProblems(doc: unknown): Array<string> {
  const out: Array<string> = [];
  if (typeof doc !== "object" || doc === null) return ["the rig file is not an object"];
  const d = doc as Partial<RobotJoints>;
  if (d.version !== 1) out.push(`unsupported format version ${JSON.stringify(d.version)} (viewer supports 1)`);
  if (typeof d.links !== "object" || d.links === null) out.push("missing 'links'");
  if (typeof d.joints !== "object" || d.joints === null) out.push("missing 'joints'");
  if (out.length) return out;
  if (d.units && (d.units.length !== "m" || d.units.angle !== "rad")) out.push("units must be m / rad");
  if (!d.root || !d.links![d.root]) out.push(`root link ${JSON.stringify(d.root)} is not in links`);
  for (const [name, j] of Object.entries(d.joints!)) {
    if (typeof j !== "object" || j === null || Array.isArray(j)) {
      out.push(`joint "${name}" is not an object`);
      continue;
    }
    if (!["revolute", "prismatic", "continuous", "fixed"].includes(j.type))
      out.push(`joint "${name}": unknown type ${JSON.stringify(j.type)}`);
    if (!Array.isArray(j.axis) || j.axis.length !== 3) out.push(`joint "${name}": axis must be [x, y, z]`);
    if (!d.links![j.child]) out.push(`joint "${name}": child link "${j.child}" is not in links`);
  }
  const elevators: unknown = d.elevators;
  if (elevators === undefined || elevators === null) return out;
  if (typeof elevators !== "object" || Array.isArray(elevators)) {
    out.push("'elevators' must be an object of elevators by name");
    return out;
  }
  for (const [name, e] of Object.entries(elevators as Record<string, unknown>)) {
    if (typeof e !== "object" || e === null || Array.isArray(e)) {
      out.push(`elevator "${name}" is not an object`);
      continue;
    }
    if (Object.hasOwn(d.joints!, name)) {
      out.push(`elevator "${name}" has the name of a joint: joint and elevator names must be distinct`);
    }
    const { type, stages } = e as { type?: unknown; stages?: unknown };
    if (type !== "cascade" && type !== "continuous") {
      out.push(`elevator "${name}": unknown type ${JSON.stringify(type)} (cascade or continuous)`);
    }
    if (!Array.isArray(stages) || stages.length < 2) {
      out.push(`elevator "${name}": stages must list at least 2 joints, stage 1 first`);
      continue;
    }
    for (const s of stages) {
      if (typeof s !== "string" || !Object.hasOwn(d.joints!, s)) {
        out.push(`elevator "${name}": stage ${JSON.stringify(s)} is not in joints`);
      }
    }
  }
  return out;
}
