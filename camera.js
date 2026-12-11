import * as THREE from 'three';

const DEG2RAD = Math.PI / 180;

// All camera tuning lives here so it is easy to tweak or extend later.
export const CAMERA_CONFIG = {
  // Hip-fire over-the-shoulder offsets, measured from the player's feet in camera-local space.
  hip: { side: 1.1, height: 1.8, distance: 3.8 },
  // Aim-down-sights offsets: closer, slightly lower, tighter to the shoulder.
  ads: { side: 0.8, height: 1.65, distance: 1.8 },
  // Crouching lowers the eye from 1.6m to 1.0m, so the camera pivot drops by the same 0.6m.
  crouchDrop: 0.6,
  fovBase: 75,
  fovAds: 50,
  fovSprint: 82,
  pitchLimit: 80 * DEG2RAD, // Pitch clamped to [-80°, +80°]
  sensitivity: 0.0022, // Radians of rotation per pixel of mouse movement
  adsSensitivityScale: 0.6, // Slower look while aiming for precision
  collisionPadding: 0.2, // Keep the camera this far in front of any surface it would clip
  minDistance: 0.15, // Never pull the camera closer than this to the pivot
  blendSpeed: 12, // Exponential smoothing rate for ADS/crouch offset blending
  fovSpeed: 10, // Exponential smoothing rate for FOV changes
  recoverSpeed: 6, // How fast the camera eases back out after an obstruction clears
};

/**
 * Third-person over-the-shoulder camera rig.
 * - Pointer-lock mouse look (yaw/pitch)
 * - Smooth hip <-> ADS blending of offset and FOV
 * - Sprint FOV widening
 * - Rapier raycast collision so the camera never clips through terrain or builds
 */
export class ThirdPersonCamera {
  constructor(camera, domElement, world, RAPIER) {
    this.camera = camera;
    this.domElement = domElement;
    this.world = world;
    this.RAPIER = RAPIER;

    // Yaw = rotation around world Y. yaw 0 looks down -Z (Three.js convention).
    this.yaw = 0;
    // Pitch = rotation around camera-local X. Positive pitch looks up.
    this.pitch = -0.1;

    // 0 = hip, 1 = fully aimed. Smoothed every frame toward the target state.
    this.aimBlend = 0;
    // 0 = standing, 1 = fully crouched. Smoothed so the camera does not pop.
    this.crouchBlend = 0;

    // Current (possibly collision-shortened) distance from pivot to camera.
    this.currentLength = CAMERA_CONFIG.hip.distance;
    // Exposed so the game can hide the player mesh when the camera is pushed inside it.
    this.distanceToPivot = this.currentLength;

    // The player's own collider must be ignored by the collision ray.
    this.excludedCollider = null;

    // Pre-allocated scratch objects (avoid per-frame garbage collection).
    this.pivot = new THREE.Vector3();
    this._offset = new THREE.Vector3();
    this._direction = new THREE.Vector3();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ'); // YXZ: yaw first, then pitch, no roll
    this._quaternion = new THREE.Quaternion();
    this._ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });

    this._onMouseMove = this._onMouseMove.bind(this);
    document.addEventListener('mousemove', this._onMouseMove);
  }

  /** Tell the camera which collider belongs to the player so rays skip it. */
  setExcludedCollider(collider) {
    this.excludedCollider = collider;
  }

  /** Mouse look: only active while the pointer is locked to the game canvas. */
  _onMouseMove(event) {
