/** Small rig files shared by the test suites. */
import type { ElevatorType, Joint, RobotJoints } from "../format";

/** The doc of makeElevatorScene (three.test.ts): an elevator "elevator" over three stage joints with limits 0.3, 0.3 and 0.2 m. */
export function elevatorDoc(type: ElevatorType): RobotJoints {
  const stage = (parent: string, child: string, max: number): Joint => ({
    type: "prismatic",
    parent,
    child,
    axis: [0, 0, 1],
    limit_min: 0,
    limit_max: max,
  });
  return {
    version: 1,
    units: { length: "m", angle: "rad" },
    frame: "wpilib",
    root: "base",
    links: {
      base: { node: "base", parent: null },
      stage1: { node: "stage1", parent: "base", joint: "elevator_stage1" },
      stage2: { node: "stage2", parent: "stage1", joint: "elevator_stage2" },
      carriage: { node: "carriage", parent: "stage2", joint: "elevator_stage3" },
    },
    joints: {
      elevator_stage1: stage("base", "stage1", 0.3),
      elevator_stage2: stage("stage1", "stage2", 0.3),
      elevator_stage3: stage("stage2", "carriage", 0.2),
    },
    elevators: { elevator: { type, stages: ["elevator_stage1", "elevator_stage2", "elevator_stage3"] } },
  };
}

export function makeDoc(): RobotJoints {
  return {
    version: 1,
    units: { length: "m", angle: "rad" },
    frame: "wpilib",
    root: "base",
    links: {
      base: { node: "base", parent: null },
      arm: { node: "arm", parent: "base", joint: "arm_pivot" },
      slider: { node: "slider", parent: "base", joint: "slide" },
      bracket: { node: "bracket", parent: "base", joint: "bracket_mount" },
    },
    joints: {
      arm_pivot: { type: "revolute", parent: "base", child: "arm", axis: [0, 0, 1] },
      slide: { type: "prismatic", parent: "base", child: "slider", axis: [0, 1, 0] },
      bracket_mount: { type: "fixed", parent: "base", child: "bracket", axis: [0, 0, 1] },
    },
  };
}
