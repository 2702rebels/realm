/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/wpimath.proto
 */
export interface VectorProto {
  readonly rows: ReadonlyArray<number>;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/wpimath.proto
 */
export interface MatrixProto {
  readonly num_rows: number;
  readonly num_cols: number;
  readonly data: ReadonlyArray<number>;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry2d.proto
 */
export interface Translation2dProto {
  readonly x: number;
  readonly y: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry3d.proto
 */
export interface Translation3dProto {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry2d.proto
 */
export interface Twist2dProto {
  readonly dx: number;
  readonly dy: number;
  readonly dtheta: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry3d.proto
 */
export interface Twist3dProto {
  readonly dx: number;
  readonly dy: number;
  readonly dz: number;
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry3d.proto
 */
export interface QuaternionProto {
  readonly w: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry2d.proto
 */
export interface Rotation2dProto {
  readonly value: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry3d.proto
 */
export interface Rotation3dProto {
  readonly q: QuaternionProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry2d.proto
 */
export interface Transform2dProto {
  readonly translation: Translation2dProto;
  readonly rotation: Rotation2dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry3d.proto
 */
export interface Transform3dProto {
  readonly translation: Translation3dProto;
  readonly rotation: Rotation3dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry2d.proto
 */
export interface Pose2dProto {
  readonly translation: Translation2dProto;
  readonly rotation: Rotation2dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry3d.proto
 */
export interface Pose3dProto {
  readonly translation: Translation3dProto;
  readonly rotation: Rotation3dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry2d.proto
 */
export interface Ellipse2dProto {
  readonly center: Pose2dProto;
  readonly xSemiAxis: number;
  readonly ySemiAxis: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/geometry2d.proto
 */
export interface Rectangle2dProto {
  readonly center: Pose2dProto;
  readonly xWidth: number;
  readonly yWidth: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/controller.proto
 */
export interface ArmFeedforwardProto {
  readonly ks: number;
  readonly kg: number;
  readonly kv: number;
  readonly ka: number;
  readonly dt: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/controller.proto
 */
export interface DifferentialDriveFeedforwardProto {
  readonly kv_linear: number;
  readonly ka_linear: number;
  readonly kv_angular: number;
  readonly ka_angular: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/controller.proto
 */
export interface DifferentialDriveWheelVoltagesProto {
  readonly left: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/controller.proto
 */
export interface ElevatorFeedforwardProto {
  readonly ks: number;
  readonly kg: number;
  readonly kv: number;
  readonly ka: number;
  readonly dt: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/controller.proto
 */
export interface SimpleMotorFeedforwardProto {
  readonly ks: number;
  readonly kv: number;
  readonly ka: number;
  readonly dt: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/kinematics.proto
 */
export interface ChassisSpeedsProto {
  readonly vx: number;
  readonly vy: number;
  readonly omega: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/kinematics.proto
 */
export interface DifferentialDriveKinematicsProto {
  readonly track_width: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/kinematics.proto
 */
export interface DifferentialDriveWheelPositionsProto {
  readonly left: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/kinematics.proto
 */
export interface DifferentialDriveWheelSpeedsProto {
  readonly left: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/kinematics.proto
 */
export interface MecanumDriveKinematicsProto {
  readonly front_left: Translation2dProto;
  readonly front_right: Translation2dProto;
  readonly rear_left: Translation2dProto;
  readonly rear_right: Translation2dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/kinematics.proto
 */
export interface MecanumDriveMotorVoltagesProto {
  readonly front_left: number;
  readonly front_right: number;
  readonly rear_left: number;
  readonly rear_right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/kinematics.proto
 */
export interface MecanumDriveWheelPositionsProto {
  readonly front_left: number;
  readonly front_right: number;
  readonly rear_left: number;
  readonly rear_right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/kinematics.proto
 */
export interface MecanumDriveWheelSpeedsProto {
  readonly front_left: number;
  readonly front_right: number;
  readonly rear_left: number;
  readonly rear_right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/kinematics.proto
 */
export interface SwerveDriveKinematicsProto {
  readonly modules: ReadonlyArray<Translation2dProto>;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/kinematics.proto
 */
export interface SwerveModulePositionProto {
  readonly distance: number;
  readonly angle: Rotation2dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/kinematics.proto
 */
export interface SwerveModuleStateProto {
  readonly speed: number;
  readonly angle: Rotation2dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/spline.proto
 */
export interface CubicHermiteSplineProto {
  readonly x_initial: readonly [number, number];
  readonly x_final: readonly [number, number];
  readonly y_initial: readonly [number, number];
  readonly y_final: readonly [number, number];
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/spline.proto
 */
export interface QuinticHermiteSplineProto {
  readonly x_initial: readonly [number, number, number];
  readonly x_final: readonly [number, number, number];
  readonly y_initial: readonly [number, number, number];
  readonly y_final: readonly [number, number, number];
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/system.proto
 */
export interface LinearSystemProto {
  readonly num_states: number;
  readonly num_inputs: number;
  readonly num_outputs: number;
  readonly a: MatrixProto;
  readonly b: MatrixProto;
  readonly c: MatrixProto;
  readonly d: MatrixProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/plant.proto
 */
export interface DCMotorProto {
  readonly nominal_voltage: number;
  readonly stall_torque: number;
  readonly stall_current: number;
  readonly free_current: number;
  readonly free_speed: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/trajectory.proto
 */
export interface TrajectoryStateProto {
  readonly time: number;
  readonly velocity: number;
  readonly acceleration: number;
  readonly pose: Pose2dProto;
  readonly curvature: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/main/wpimath/src/main/proto/trajectory.proto
 */
export interface TrajectoryProto {
  readonly states: ReadonlyArray<TrajectoryStateProto>;
}
