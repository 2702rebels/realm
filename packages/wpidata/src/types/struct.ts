/** WPILib 2027 packed values. Field names follow the struct schema exactly. */

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/linalg/struct/VectorStruct.java
 */
export interface VectorStruct {
  readonly data: ReadonlyArray<number>;
}

/**
 * Elements are in wire order, row-major for WPILib 2027.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/linalg/struct/MatrixStruct.java
 */
export interface MatrixStruct {
  readonly data: ReadonlyArray<number>;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/geometry/struct/Translation2dStruct.java
 */
export interface Translation2dStruct {
  readonly x: number;
  readonly y: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/geometry/struct/Translation3dStruct.java
 */
export interface Translation3dStruct {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/geometry/struct/Twist2dStruct.java
 */
export interface Twist2dStruct {
  readonly dx: number;
  readonly dy: number;
  readonly dtheta: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/geometry/struct/Twist3dStruct.java
 */
export interface Twist3dStruct {
  readonly dx: number;
  readonly dy: number;
  readonly dz: number;
  readonly rx: number;
  readonly ry: number;
  readonly rz: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/geometry/struct/QuaternionStruct.java
 */
export interface QuaternionStruct {
  readonly w: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/geometry/struct/Rotation2dStruct.java
 */
export interface Rotation2dStruct {
  readonly value: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/geometry/struct/Rotation3dStruct.java
 */
export interface Rotation3dStruct {
  readonly q: QuaternionStruct;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/geometry/struct/Transform2dStruct.java
 */
export interface Transform2dStruct {
  readonly translation: Translation2dStruct;
  readonly rotation: Rotation2dStruct;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/geometry/struct/Transform3dStruct.java
 */
export interface Transform3dStruct {
  readonly translation: Translation3dStruct;
  readonly rotation: Rotation3dStruct;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/geometry/struct/Pose2dStruct.java
 */
export interface Pose2dStruct {
  readonly translation: Translation2dStruct;
  readonly rotation: Rotation2dStruct;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/geometry/struct/Pose3dStruct.java
 */
export interface Pose3dStruct {
  readonly translation: Translation3dStruct;
  readonly rotation: Rotation3dStruct;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/shape/struct/Ellipse2dStruct.java
 */
export interface Ellipse2dStruct {
  readonly center: Pose2dStruct;
  readonly xSemiAxis: number;
  readonly ySemiAxis: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/shape/struct/Rectangle2dStruct.java
 */
export interface Rectangle2dStruct {
  readonly center: Pose2dStruct;
  readonly xWidth: number;
  readonly yWidth: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/controller/struct/ArmFeedforwardStruct.java
 */
export interface ArmFeedforwardStruct {
  readonly ks: number;
  readonly kg: number;
  readonly kv: number;
  readonly ka: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/controller/struct/DifferentialDriveFeedforwardStruct.java
 */
export interface DifferentialDriveFeedforwardStruct {
  readonly kvLinear: number;
  readonly kaLinear: number;
  readonly kvAngular: number;
  readonly kaAngular: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/controller/struct/DifferentialDriveWheelVoltagesStruct.java
 */
export interface DifferentialDriveWheelVoltagesStruct {
  readonly left: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/controller/struct/ElevatorFeedforwardStruct.java
 */
export interface ElevatorFeedforwardStruct {
  readonly ks: number;
  readonly kg: number;
  readonly kv: number;
  readonly ka: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/controller/struct/SimpleMotorFeedforwardStruct.java
 */
export interface SimpleMotorFeedforwardStruct {
  readonly ks: number;
  readonly kv: number;
  readonly ka: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/ChassisVelocitiesStruct.java
 */
export interface ChassisVelocitiesStruct {
  readonly vx: number;
  readonly vy: number;
  readonly omega: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/ChassisAccelerationsStruct.java
 */
export interface ChassisAccelerationsStruct {
  readonly ax: number;
  readonly ay: number;
  readonly alpha: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/DifferentialDriveKinematicsStruct.java
 */
export interface DifferentialDriveKinematicsStruct {
  readonly trackwidth: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/DifferentialDriveWheelPositionsStruct.java
 */
export interface DifferentialDriveWheelPositionsStruct {
  readonly left: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/DifferentialDriveWheelVelocitiesStruct.java
 */
export interface DifferentialDriveWheelVelocitiesStruct {
  readonly left: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/DifferentialDriveWheelAccelerationsStruct.java
 */
export interface DifferentialDriveWheelAccelerationsStruct {
  readonly left: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/MecanumDriveKinematicsStruct.java
 */
export interface MecanumDriveKinematicsStruct {
  readonly front_left: Translation2dStruct;
  readonly front_right: Translation2dStruct;
  readonly rear_left: Translation2dStruct;
  readonly rear_right: Translation2dStruct;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/MecanumDriveWheelPositionsStruct.java
 */
export interface MecanumDriveWheelPositionsStruct {
  readonly front_left: number;
  readonly front_right: number;
  readonly rear_left: number;
  readonly rear_right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/MecanumDriveWheelVelocitiesStruct.java
 */
export interface MecanumDriveWheelVelocitiesStruct {
  readonly front_left: number;
  readonly front_right: number;
  readonly rear_left: number;
  readonly rear_right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/MecanumDriveWheelAccelerationsStruct.java
 */
export interface MecanumDriveWheelAccelerationsStruct {
  readonly front_left: number;
  readonly front_right: number;
  readonly rear_left: number;
  readonly rear_right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/SwerveDriveKinematicsStruct.java
 */
export interface SwerveDriveKinematicsStruct {
  readonly modules: ReadonlyArray<Translation2dStruct>;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/SwerveModulePositionStruct.java
 */
export interface SwerveModulePositionStruct {
  readonly distance: number;
  readonly angle: Rotation2dStruct;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/SwerveModuleVelocityStruct.java
 */
export interface SwerveModuleVelocityStruct {
  readonly velocity: number;
  readonly angle: Rotation2dStruct;
}

/**
 * WPILib uses the plural wire name "SwerveModuleAccelerations" for this class.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/kinematics/struct/SwerveModuleAccelerationStruct.java
 */
export interface SwerveModuleAccelerationStruct {
  readonly acceleration: number;
  readonly angle: Rotation2dStruct;
}

/** Name corresponding to the WPILib wire type. */
export type SwerveModuleAccelerationsStruct = SwerveModuleAccelerationStruct;

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/spline/struct/CubicHermiteSplineStruct.java
 */
export interface CubicHermiteSplineStruct {
  readonly xInitial: readonly [number, number];
  readonly xFinal: readonly [number, number];
  readonly yInitial: readonly [number, number];
  readonly yFinal: readonly [number, number];
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/spline/struct/QuinticHermiteSplineStruct.java
 */
export interface QuinticHermiteSplineStruct {
  readonly xInitial: readonly [number, number, number];
  readonly xFinal: readonly [number, number, number];
  readonly yInitial: readonly [number, number, number];
  readonly yFinal: readonly [number, number, number];
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/system/struct/LinearSystemStruct.java
 */
export interface LinearSystemStruct {
  readonly a: MatrixStruct;
  readonly b: MatrixStruct;
  readonly c: MatrixStruct;
  readonly d: MatrixStruct;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/system/struct/DCMotorStruct.java
 */
export interface DCMotorStruct {
  readonly nominal_voltage: number;
  readonly stall_torque: number;
  readonly stall_current: number;
  readonly free_current: number;
  readonly free_speed: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/trajectory/struct/HolonomicSampleStruct.java
 */
export interface HolonomicSampleStruct {
  readonly time: number;
  readonly pose: Pose2dStruct;
  readonly velocity: ChassisVelocitiesStruct;
  readonly acceleration: ChassisAccelerationsStruct;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/trajectory/struct/DifferentialSampleStruct.java
 */
export interface DifferentialSampleStruct {
  readonly time: number;
  readonly pose: Pose2dStruct;
  readonly velocity: ChassisVelocitiesStruct;
  readonly acceleration: ChassisAccelerationsStruct;
  readonly leftVelocity: number;
  readonly rightVelocity: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/trajectory/struct/TrapezoidProfileConstraintsStruct.java
 */
export interface TrapezoidProfileConstraintsStruct {
  readonly maxVelocity: number;
  readonly maxAcceleration: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/trajectory/struct/TrapezoidProfileStateStruct.java
 */
export interface TrapezoidProfileStateStruct {
  readonly position: number;
  readonly velocity: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/java/org/wpilib/math/trajectory/struct/ExponentialProfileStateStruct.java
 */
export interface ExponentialProfileStateStruct {
  readonly position: number;
  readonly velocity: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/fields/src/main/java/org/wpilib/fields/struct/FieldIdStruct.java
 */
export interface FieldIdStruct {
  readonly id: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/fields/src/main/java/org/wpilib/fields/struct/FieldTagStruct.java
 */
export interface FieldTagStruct {
  readonly id: number;
  readonly pose: Pose3dStruct;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpiutil/src/main/java/org/wpilib/util/ColorStruct.java
 */
export interface ColorStruct {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpiutil/src/main/java/org/wpilib/util/struct/Color8BitStruct.java
 */
export interface Color8BitStruct {
  readonly red: number;
  readonly green: number;
  readonly blue: number;
}

/**
 * As decoded by DataSink. Large op-mode hashes outside the safe integer range use decimal strings.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/hal/src/main/java/org/wpilib/hardware/hal/struct/ControlWordStruct.java
 */
export interface ControlWordStruct {
  readonly opModeHash: number | string;
  readonly robotMode: "unknown" | "autonomous" | "teleoperated" | "utility";
  readonly enabled: boolean;
  readonly eStop: boolean;
  readonly fmsAttached: boolean;
  readonly dsAttached: boolean;
}

/**
 * @deprecated WPILib 2026. New logs use ChassisVelocitiesStruct.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2026.2.1/wpimath/src/main/java/edu/wpi/first/math/kinematics/struct/ChassisSpeedsStruct.java
 */
export interface ChassisSpeedsStruct {
  readonly vx: number;
  readonly vy: number;
  readonly omega: number;
}

/**
 * @deprecated WPILib 2026. The new SwerveModuleVelocityStruct has a velocity field.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2026.2.1/wpimath/src/main/java/edu/wpi/first/math/kinematics/struct/SwerveModuleStateStruct.java
 */
export interface SwerveModuleStateStruct {
  readonly speed: number;
  readonly angle: Rotation2dStruct;
}
