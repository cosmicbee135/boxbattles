<link rel="stylesheet" href="./css/style.css">
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Player } from './player.js';
import { ThirdPersonCamera } from './camera.js';
import { BuildingSystem } from './building.js';
import { Health } from './health.js';
import { Inventory, SLOT_COUNT } from './inventory.js';

// ---------- Global tuning ----------
const FIXED_DT = 1 / 60; // physics runs at exactly 60 Hz regardless of display refresh rate
const MAX_SUBSTEPS = 5; // cap catch-up steps after a hitch so we never spiral
const ISLAND_RADIUS = 108; // grass radius (a multiple of 4 so the grid texture aligns with build cells)
const SPAWN_POINT = new THREE.Vector3(2, 0.1, 6);

const BLOOM_RECOVERY = 2.2; // bloom removed per second (bloom ranges 0..1)

// Fall damage: landing faster than the safe speed hurts, scaled per extra m/s, and ignores shields.
// With -22 m/s² gravity: 15 m/s ≈ a 5.1m drop is free, a 9m drop (3 floors) ≈ 44 damage,
// and anything above ~15m is lethal from full health.
const FALL_SAFE_SPEED = 15;
const FALL_DAMAGE_PER_MS = 9;
const ELIMINATION_BANNER_TIME = 2.5;

const PIECE_KEYS = { KeyZ: 'wall', KeyX: 'floor', KeyV: 'ramp', KeyB: 'roof' };
// Digit1 = harvesting tool (index 0), Digit2..Digit6 = inventory slots 1..5.
const SLOT_KEYS = ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6'];

/** Deterministic PRNG so the island layout is the same on every load. */
function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

// =====================================================================================
// Input
// =====================================================================================

/**
 * Keyboard + mouse state. Held keys are polled; single presses are queued as "edges"
 * and consumed once per frame so toggles (Q, R, Z...) fire exactly once.
 */
class Input {
  constructor(lockTarget) {
    this.lockTarget = lockTarget;
    this.down = new Set(); // currently held key codes
    this.pressed = new Set(); // keys pressed since the last frame
    this.primary = false; // Left mouse held
    this.secondary = false; // Right mouse held
    this.jumpQueued = false; // consumed by the physics step (may span frames with no physics step)
    this.wheelSteps = 0; // accumulated scroll notches (+1 down / -1 up) since last frame

    // Mouse wheel cycles inventory slots; one event = one notch regardless of scroll distance.
    window.addEventListener(
      'wheel',
      (e) => {
        if (!this.isLocked() || e.deltaY === 0) return;
        this.wheelSteps += Math.sign(e.deltaY);
      },
      { passive: true }
    );

    window.addEventListener('keydown', (e) => {
      if (!this.isLocked()) return;
      // Stop the page from scrolling (Space/arrows) and block Ctrl shortcuts where browsers allow it.
      if (e.code === 'Space' || e.ctrlKey || e.code.startsWith('Arrow')) e.preventDefault();
      if (!e.repeat) {
        this.pressed.add(e.code);
        if (e.code === 'Space') this.jumpQueued = true;
      }
      this.down.add(e.code);
    });

    window.addEventListener('keyup', (e) => {
      this.down.delete(e.code);
    });
