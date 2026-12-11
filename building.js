import * as THREE from 'three';

// ---------- Grid metrics (1 unit = 1 meter) ----------
export const GRID_SIZE = 4.0; // cell width and depth
export const GRID_HEIGHT = 3.0; // cell height
export const PIECE_THICKNESS = 0.15; // wall/floor/ramp slab thickness
const HALF_T = PIECE_THICKNESS / 2;

// Ramp rises one cell height (3m) over one cell depth (4m): atan(3/4) ≈ 36.87°.
const RAMP_RISE = GRID_HEIGHT;
const RAMP_RUN = GRID_SIZE;
const RAMP_ANGLE = Math.atan2(RAMP_RISE, RAMP_RUN);
const RAMP_LENGTH = Math.hypot(RAMP_RISE, RAMP_RUN); // 5m slab length (3-4-5 triangle)

const ROOF_HEIGHT = 1.5; // pyramid peak height

const BUILD_REACH = 8; // max ray length from the player's eye when picking a build target
const MAX_HORIZONTAL_REACH = 6; // clamp so builds never appear too far from the player
const TURBO_INTERVAL = 0.07; // seconds between placements while holding Left-Click
const WALL_CLEARANCE = 0.5; // a wall line must be at least this far in front of the player's feet

export const PIECE_TYPES = ['wall', 'floor', 'ramp', 'roof'];
const PIECE_HEALTH = { wall: 150, floor: 140, ramp: 140, roof: 140 };

const BLUEPRINT_VALID_COLOR = 0x3fa9ff;
const BLUEPRINT_BLOCKED_COLOR = 0xff4a4a;

/** Small deterministic PRNG (LCG) so procedural textures look identical every load. */
function seededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * Procedural wood-plank texture drawn on a canvas (no image files needed).
 * Horizontal planks with tone variation, grain streaks, seams, butt joints and a frame border.
 */
function createPlankTexture(baseColor, seamColor, seed) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rand = seededRandom(seed);

  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, size, size);

  const plankCount = 4;
  const plankHeight = size / plankCount;
  for (let p = 0; p < plankCount; p++) {
    const y = p * plankHeight;

    // Slightly darken each plank by a random amount so they read as separate boards.
    ctx.fillStyle = `rgba(0, 0, 0, ${0.04 + rand() * 0.12})`;
    ctx.fillRect(0, y, size, plankHeight);

    // Wavy grain streaks drawn with bezier curves.
    for (let g = 0; g < 18; g++) {
      ctx.strokeStyle = `rgba(60, 30, 10, ${0.05 + rand() * 0.12})`;
      ctx.lineWidth = 1 + rand() * 1.5;
      const gy = y + rand() * plankHeight;
      ctx.beginPath();
      ctx.moveTo(0, gy);
      ctx.bezierCurveTo(
        size * 0.33,
        gy + (rand() - 0.5) * 6,
        size * 0.66,
        gy + (rand() - 0.5) * 6,
        size,
        gy + (rand() - 0.5) * 4
      );
      ctx.stroke();
    }

    // Seam line between planks and one vertical butt joint per plank.
    ctx.fillStyle = seamColor;
    ctx.fillRect(0, y, size, 3);
    ctx.fillRect(Math.floor(rand() * (size - 3)), y, 3, plankHeight);
  }

  // Thick frame border so piece edges are visible even when pieces are adjacent.
  ctx.strokeStyle = seamColor;
