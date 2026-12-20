/** WPILib 2027 protobuf values. Generated descriptors supply the JSON field names used by protobufjs. */

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/wpimath.proto
 */
export interface VectorProto {
  readonly rows: ReadonlyArray<number>;
}

/**
 * Elements are in wire order, row-major for WPILib 2027.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/wpimath.proto
 */
export interface MatrixProto {
  readonly numRows: number;
  readonly numCols: number;
  readonly data: ReadonlyArray<number>;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/geometry2d.proto
 */
export interface Translation2dProto {
  readonly x: number;
  readonly y: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/geometry3d.proto
 */
export interface Translation3dProto {
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/geometry2d.proto
 */
export interface Twist2dProto {
  readonly dx: number;
  readonly dy: number;
  readonly dtheta: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/geometry3d.proto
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
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/geometry3d.proto
 */
export interface QuaternionProto {
  readonly w: number;
  readonly x: number;
  readonly y: number;
  readonly z: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/geometry2d.proto
 */
export interface Rotation2dProto {
  readonly value: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/geometry3d.proto
 */
export interface Rotation3dProto {
  readonly q: QuaternionProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/geometry2d.proto
 */
export interface Transform2dProto {
  readonly translation: Translation2dProto;
  readonly rotation: Rotation2dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/geometry3d.proto
 */
export interface Transform3dProto {
  readonly translation: Translation3dProto;
  readonly rotation: Rotation3dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/geometry2d.proto
 */
export interface Pose2dProto {
  readonly translation: Translation2dProto;
  readonly rotation: Rotation2dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/geometry3d.proto
 */
export interface Pose3dProto {
  readonly translation: Translation3dProto;
  readonly rotation: Rotation3dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/shape.proto
 */
export interface Ellipse2dProto {
  readonly center: Pose2dProto;
  readonly xSemiAxis: number;
  readonly ySemiAxis: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/shape.proto
 */
export interface Rectangle2dProto {
  readonly center: Pose2dProto;
  readonly xWidth: number;
  readonly yWidth: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/controller.proto
 */
export interface ArmFeedforwardProto {
  readonly ks: number;
  readonly kg: number;
  readonly kv: number;
  readonly ka: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/controller.proto
 */
export interface DifferentialDriveFeedforwardProto {
  readonly kvLinear: number;
  readonly kaLinear: number;
  readonly kvAngular: number;
  readonly kaAngular: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/controller.proto
 */
export interface DifferentialDriveWheelVoltagesProto {
  readonly left: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/controller.proto
 */
export interface ElevatorFeedforwardProto {
  readonly ks: number;
  readonly kg: number;
  readonly kv: number;
  readonly ka: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/controller.proto
 */
export interface SimpleMotorFeedforwardProto {
  readonly ks: number;
  readonly kv: number;
  readonly ka: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface ChassisVelocitiesProto {
  readonly vx: number;
  readonly vy: number;
  readonly omega: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface ChassisAccelerationsProto {
  readonly ax: number;
  readonly ay: number;
  readonly alpha: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface DifferentialDriveKinematicsProto {
  readonly trackwidth: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface DifferentialDriveWheelPositionsProto {
  readonly left: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface DifferentialDriveWheelVelocitiesProto {
  readonly left: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface DifferentialDriveWheelAccelerationsProto {
  readonly left: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface MecanumDriveKinematicsProto {
  readonly frontLeft: Translation2dProto;
  readonly frontRight: Translation2dProto;
  readonly rearLeft: Translation2dProto;
  readonly rearRight: Translation2dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface MecanumDriveWheelPositionsProto {
  readonly frontLeft: number;
  readonly frontRight: number;
  readonly rearLeft: number;
  readonly rearRight: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface MecanumDriveWheelVelocitiesProto {
  readonly frontLeft: number;
  readonly frontRight: number;
  readonly rearLeft: number;
  readonly rearRight: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface MecanumDriveWheelAccelerationsProto {
  readonly frontLeft: number;
  readonly frontRight: number;
  readonly rearLeft: number;
  readonly rearRight: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface SwerveDriveKinematicsProto {
  readonly modules: ReadonlyArray<Translation2dProto>;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface SwerveModulePositionProto {
  readonly distance: number;
  readonly angle: Rotation2dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface SwerveModuleVelocityProto {
  readonly velocity: number;
  readonly angle: Rotation2dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/kinematics.proto
 */
export interface SwerveModuleAccelerationProto {
  readonly acceleration: number;
  readonly angle: Rotation2dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/spline.proto
 */
export interface CubicHermiteSplineProto {
  readonly xInitial: readonly [number, number];
  readonly xFinal: readonly [number, number];
  readonly yInitial: readonly [number, number];
  readonly yFinal: readonly [number, number];
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/spline.proto
 */
export interface QuinticHermiteSplineProto {
  readonly xInitial: readonly [number, number, number];
  readonly xFinal: readonly [number, number, number];
  readonly yInitial: readonly [number, number, number];
  readonly yFinal: readonly [number, number, number];
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/system.proto
 */
export interface LinearSystemProto {
  readonly numStates: number;
  readonly numInputs: number;
  readonly numOutputs: number;
  readonly a: MatrixProto;
  readonly b: MatrixProto;
  readonly c: MatrixProto;
  readonly d: MatrixProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/system.proto
 */
export interface DCMotorProto {
  readonly nominalVoltage: number;
  readonly stallTorque: number;
  readonly stallCurrent: number;
  readonly freeCurrent: number;
  readonly freeSpeed: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/trajectory.proto
 */
export interface HolonomicSampleProto {
  readonly time: number;
  readonly pose: Pose2dProto;
  readonly velocities: ChassisVelocitiesProto;
  readonly accelerations: ChassisAccelerationsProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/trajectory.proto
 */
export interface DifferentialSampleProto {
  readonly time: number;
  readonly pose: Pose2dProto;
  readonly velocities: ChassisVelocitiesProto;
  readonly accelerations: ChassisAccelerationsProto;
  readonly leftVelocity: number;
  readonly rightVelocity: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/trajectory.proto
 */
export interface HolonomicTrajectoryProto {
  readonly samples: ReadonlyArray<HolonomicSampleProto>;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/wpimath/src/main/proto/wpi/math/protobuf/trajectory.proto
 */
export interface DifferentialTrajectoryProto {
  readonly samples: ReadonlyArray<DifferentialSampleProto>;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/fields/src/main/proto/wpi/fields/protobuf/fields.proto
 */
export interface FieldIdProto {
  readonly id: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/fields/src/main/proto/wpi/fields/protobuf/fields.proto
 */
export interface FieldTagProto {
  readonly id: number;
  readonly pose: Pose3dProto;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/fields/src/main/proto/wpi/fields/protobuf/fields.proto
 */
export interface FieldImageProto {
  readonly path: string;
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/fields/src/main/proto/wpi/fields/protobuf/fields.proto
 */
export interface FieldDimensionsProto {
  readonly length: number;
  readonly width: number;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/fields/src/main/proto/wpi/fields/protobuf/fields.proto
 */
export interface FieldProto {
  readonly name: string;
  readonly season: string;
  readonly game: string;
  readonly fieldDimensions: FieldDimensionsProto;
  readonly program: string;
  readonly image?: FieldImageProto;
  readonly tags: ReadonlyArray<FieldTagProto>;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/commandsv3/src/main/proto/protobuf_commands.proto
 */
export interface MechanismProto {
  readonly name: string;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/commandsv3/src/main/proto/protobuf_commands.proto
 */
export interface CommandProto {
  readonly id: number;
  readonly parentId?: number;
  readonly name: string;
  readonly priority: number;
  readonly requirements: ReadonlyArray<MechanismProto>;
  readonly lastTimeMs?: number;
  readonly totalTimeMs?: number;
  readonly isDefaultCommand?: boolean;
}

/**
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2027.1-1.0-beta/commandsv3/src/main/proto/protobuf_commands.proto
 */
export interface SchedulerProto {
  readonly queuedCommands: ReadonlyArray<CommandProto>;
  readonly runningCommands: ReadonlyArray<CommandProto>;
  readonly lastTimeMs: number;
}

/**
 * @deprecated Legacy message for earlier recordings.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2026.2.1/wpimath/src/main/proto/kinematics.proto
 */
export interface ChassisSpeedsProto {
  readonly vx: number;
  readonly vy: number;
  readonly omega: number;
}

/**
 * @deprecated Legacy message for earlier recordings.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2026.2.1/wpimath/src/main/proto/kinematics.proto
 */
export interface DifferentialDriveWheelSpeedsProto {
  readonly left: number;
  readonly right: number;
}

/**
 * @deprecated Legacy message for earlier recordings.
 */
export interface MecanumDriveMotorVoltagesProto {
  readonly front_left: number;
  readonly front_right: number;
  readonly rear_left: number;
  readonly rear_right: number;
}

/**
 * @deprecated Legacy message for earlier recordings.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2026.2.1/wpimath/src/main/proto/kinematics.proto
 */
export interface MecanumDriveWheelSpeedsProto {
  readonly front_left: number;
  readonly front_right: number;
  readonly rear_left: number;
  readonly rear_right: number;
}

/**
 * @deprecated Legacy message for earlier recordings.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2026.2.1/wpimath/src/main/proto/kinematics.proto
 */
export interface SwerveModuleStateProto {
  readonly speed: number;
  readonly angle: Rotation2dProto;
}

/**
 * @deprecated Legacy message for earlier recordings.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2026.2.1/wpimath/src/main/proto/trajectory.proto
 */
export interface TrajectoryStateProto {
  readonly time: number;
  readonly velocity: number;
  readonly acceleration: number;
  readonly pose: Pose2dProto;
  readonly curvature: number;
}

/**
 * @deprecated Legacy message for earlier recordings.
 * @see https://github.com/wpilibsuite/allwpilib/blob/v2026.2.1/wpimath/src/main/proto/trajectory.proto
 */
export interface TrajectoryProto {
  readonly states: ReadonlyArray<TrajectoryStateProto>;
}
