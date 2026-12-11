import * as THREE from 'three';

const DEG2RAD = Math.PI / 180;

// Player tuning in metric units (1 unit = 1 meter).
export const PLAYER_CONFIG = {
  radius: 0.4, // Capsule radius (0.8m wide)
  standHeight: 1.8, // Full capsule height standing
  crouchHeight: 1.1, // Full capsule height crouching
  standEye: 1.6, // Eye height standing
  crouchEye: 1.0, // Eye height crouching
  walkSpeed: 5.5, // m/s
  sprintSpeed: 8.5, // m/s
  crouchSpeed: 3.0, // m/s
  gravity: -22, // m/s², deliberately stronger than Earth for a snappy arc
  jumpHeight: 1.2, // Apex height of a jump in meters
  groundAccel: 18, // Exponential approach rate toward target speed while grounded
  airAccel: 4, // Reduced air control
  coyoteTime: 0.1, // Seconds after leaving a ledge during which a jump is still allowed
  jumpBufferTime: 0.12, // Seconds a jump press is remembered before landing
  maxFallSpeed: 50, // Terminal velocity clamp
  respawnY: -15, // Falling below this height (into the sea) respawns the player
};

/**
 * Kinematic capsule player driven by Rapier's KinematicCharacterController.
 * The rigid body origin is at the player's FEET; the capsule collider is offset upward
 * so crouching only changes the collider's height/offset, never the feet position.
 */
export class Player {
  constructor(scene, world, RAPIER, spawnPoint) {
    this.world = world;
    this.RAPIER = RAPIER;
    this.spawnPoint = spawnPoint.clone();

    // Physics state (authoritative, updated at the fixed timestep).
    this.position = spawnPoint.clone(); // feet position
    this.prevPosition = spawnPoint.clone(); // feet position at the previous fixed step
    this.renderPosition = spawnPoint.clone(); // interpolated between prev and current for smooth rendering
    this.velocity = new THREE.Vector3();

    this.grounded = false;
    this.crouched = false;
    this.sprinting = false;
    this.coyoteTimer = 0;
    this.jumpBufferTimer = 0;

    // Visual state (updated at display rate).
    this.facingYaw = 0;
    this.visualHeight = PLAYER_CONFIG.standHeight;

    // Solve v = sqrt(2 * g * h) so the jump apex lands exactly at jumpHeight under our gravity.
    // sqrt(2 * 22 * 1.2) ≈ 7.27 m/s initial upward velocity.
    this.jumpVelocity = Math.sqrt(2 * Math.abs(PLAYER_CONFIG.gravity) * PLAYER_CONFIG.jumpHeight);

    // Scratch objects reused every step.
    this._desired = { x: 0, y: 0, z: 0 };
    this._ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 });

    this._createPhysics();
    this._createMesh(scene);
  }

  // ---------- Derived dimensions ----------

  get radius() {
    return PLAYER_CONFIG.radius;
  }

  /** Current full collider height (1.8 standing, 1.1 crouched). */
  get height() {
    return this.crouched ? PLAYER_CONFIG.crouchHeight : PLAYER_CONFIG.standHeight;
  }

  /** Current eye height above the feet (1.6 standing, 1.0 crouched). */
  get eyeHeight() {
    return this.crouched ? PLAYER_CONFIG.crouchEye : PLAYER_CONFIG.standEye;
  }

  /**
   * Rapier capsules are defined by the half-height of the cylindrical middle section,
   * excluding the hemispherical caps: halfHeight = (totalHeight - 2 * radius) / 2.
