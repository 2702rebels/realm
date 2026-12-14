/**
 * `@2702rebels/rig3d/react`: rigs in react-three-fiber scenes.
 *
 *   function Robot({ state }: { state: { arm: number; lift: number } }) {
 *     const { scene: cached } = useGLTF("/RattleSnake.glb"); // loading stays the app's (Draco, caching, Suspense)
 *     const { scene, rig } = useRig(cached, doc, { smoothing: 0.03 });
 *     useEffect(() => {
 *       rig.set("arm_pivot", state.arm);
 *       rig.set("elevator", state.lift);
 *     }, [rig, state]);
 *     return <primitive object={scene} />;
 *   }
 *
 * - Each useRig works on its own copy of the model (`clone`, on by default): loaders such as drei's useGLTF hand
 *   every caller the same cached scene, and two robots on one scene would move each other's nodes. A copy shares the
 *   geometry and materials, so it costs only the nodes.
 * - The rig is updated in r3f's frame loop. With `frameloop="demand"` it asks for frames only while something moves:
 *   after a `set`, while smoothing, and while a continuous joint spins.
 * - `doc` is compared by identity: keep it stable (load it once, or useMemo), or the rig is created again on every
 *   render.
 */
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";

import { createRig } from "./three";

import type * as THREE from "three";

import type { RobotJoints } from "./format";
import type { RigStateOptions } from "./state";
import type { Rig } from "./three";

export interface UseRigOptions extends RigStateOptions {
  /**
   * Pose a copy of `scene` (true, the default) or `scene` itself (false: only when this component alone uses that
   * object, and it is not cached elsewhere).
   */
  clone?: boolean;
}

export interface UseRigResult {
  /** The model to render (`<primitive object={scene} />`): the copy, or `scene` itself with `clone: false`. */
  scene: THREE.Object3D;
  /** The rig of that model. Its `set`, `setSource` and `reset` also ask r3f for a frame. */
  rig: Rig;
}

/**
 * Longest step (s) given to `rig.update`: after a pause (a hidden tab, a long idle in demand mode) a spinning joint
 * resumes instead of jumping by the whole pause.
 */
const MAX_STEP = 0.1;
/** The step of the first frame after the rig was at rest: r3f's delta then covers the idle time, not motion. */
const FIRST_STEP = 1 / 60;

/** A rig for one model in an r3f scene, updated every frame. */
export function useRig(scene: THREE.Object3D, doc: RobotJoints, options: UseRigOptions = {}): UseRigResult {
  const { clone = true, smoothing } = options;
  const invalidate = useThree((s) => s.invalidate);
  const model = useMemo(() => (clone ? scene.clone() : scene), [scene, clone]);

  const rig = useMemo<Rig>(() => {
    const inner = createRig(model, doc, smoothing === undefined ? {} : { smoothing });
    return {
      ...inner,
      reset() {
        inner.reset();
        invalidate();
      },
      set(name, value) {
        const ok = inner.set(name, value);
        if (ok) invalidate();
        return ok;
      },
      setSource(key, raw) {
        const n = inner.setSource(key, raw);
        if (n > 0) invalidate();
        return n;
      },
    };
  }, [model, doc, smoothing, invalidate]);

  const idle = useRef(true);
  useEffect(() => {
    idle.current = true;
  }, [rig]);

  useFrame((_, delta) => {
    const dt = Math.min(delta, idle.current ? FIRST_STEP : MAX_STEP);
    const changed = rig.update(dt);
    idle.current = !changed;
    if (changed) invalidate();
  });

  // A model this component does not own goes back to rest when the rig goes away.
  useEffect(() => (clone ? undefined : () => rig.reset()), [rig, clone]);

  return { rig, scene: model };
}

/**
 * Subscribe to a data source for the keys of a rig's `source` mappings, and feed what arrives to `rig.setSource`.
 *
 * `subscribe(keys, onValue)` starts a subscription for `keys` (each listed once), calls `onValue(key, raw)` for each
 * value that arrives, and returns a function that stops it. It runs again when the rig or its keys change. Values
 * that are not finite numbers are ignored.
 */
export function useRigSources(
  rig: Pick<Rig, "setSource" | "sources">,
  subscribe: (keys: ReadonlyArray<string>, onValue: (key: string, raw: unknown) => void) => (() => void) | void
): void {
  const keys = useMemo(() => [...new Set(rig.sources().map((b) => b.key))], [rig]);
  const latest = useRef(subscribe);
  useEffect(() => {
    latest.current = subscribe;
  });
  useEffect(() => {
    if (keys.length === 0) return undefined;
    const stop = latest.current(keys, (key, raw) => {
      if (typeof raw === "number" && Number.isFinite(raw)) rig.setSource(key, raw);
    });
    return stop ?? undefined;
  }, [rig, keys]);
}
