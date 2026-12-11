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
  ctx.lineWidth = 8;
  ctx.strokeRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 4;
  return texture;
}

/**
 * Square-based pyramid with its base on y=0 and apex at y=height.
 * Built non-indexed so computeVertexNormals() produces flat (faceted) shading per face.
 * All triangles are wound counter-clockwise when viewed from outside.
 */
function createPyramidGeometry(size, height) {
  const h = size / 2;
  const a = [-h, 0, -h];
  const b = [h, 0, -h];
  const c = [h, 0, h];
  const d = [-h, 0, h];
  const p = [0, height, 0];

  // Four sloped sides followed by the two base triangles (normal facing -Y).
  const triangles = [d, c, p, c, b, p, b, a, p, a, d, p, a, b, c, a, c, d];
  const positions = new Float32Array(triangles.length * 3);
  triangles.forEach((v, idx) => positions.set(v, idx * 3));

  // Simple UVs: each side is a triangle across the texture; the base is a full quad.
  const uvs = new Float32Array([
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 0.5, 1,
    0, 0, 1, 0, 1, 1,
    0, 0, 1, 1, 0, 1,
  ]);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.computeVertexNormals();
  return geometry;
}

/**
 * Grid-based building system:
 * - picks a target slot from the player's eye ray + look direction
 * - shows a translucent blueprint preview (blue = valid, red = occupied/blocked)
 * - places pieces (shared geometry + material mesh, static Rapier collider), with turbo building
 * - tracks health so hitscan shots can destroy pieces
 */
export class BuildingSystem {
  constructor(scene, world, RAPIER) {
    this.scene = scene;
    this.world = world;
    this.RAPIER = RAPIER;

    // key -> piece record. Keys encode the slot, so occupancy checks are O(1).
    this.pieces = new Map();
    // Rapier collider handle -> slot key, so raycast hits can be mapped back to pieces.
    this.colliderLookup = new Map();
    // Pieces currently playing a hit "pulse" animation.
    this.pulsing = new Set();

    this.active = false;
    this.selectedType = 'wall';
    this.rotationSteps = 0; // extra 90° ramp rotations applied with R
    this.turboTimer = 0;
    this.target = null;

    // --- Shared geometries: every placed piece of a type reuses the same GPU buffers ---
    this.geometries = {
      wall: new THREE.BoxGeometry(GRID_SIZE, GRID_HEIGHT, PIECE_THICKNESS),
      floor: new THREE.BoxGeometry(GRID_SIZE, PIECE_THICKNESS, GRID_SIZE),
      ramp: new THREE.BoxGeometry(GRID_SIZE, PIECE_THICKNESS, RAMP_LENGTH),
      roof: createPyramidGeometry(GRID_SIZE, ROOF_HEIGHT),
    };

    // --- Shared materials: one procedural texture, tinted per piece type ---
    const plankTexture = createPlankTexture('#b07a45', '#5a3a1c', 1337);
    this.materials = {
      wall: new THREE.MeshStandardMaterial({ map: plankTexture, color: 0xffffff, roughness: 0.85 }),
      floor: new THREE.MeshStandardMaterial({ map: plankTexture, color: 0xe6d2b5, roughness: 0.9 }),
      ramp: new THREE.MeshStandardMaterial({ map: plankTexture, color: 0xf2dcc0, roughness: 0.9 }),
      roof: new THREE.MeshStandardMaterial({ map: plankTexture, color: 0xd99a6a, roughness: 0.85 }),
    };

    // Convex hull points for the pyramid collider (4 base corners + apex).
    const h = GRID_SIZE / 2;
    this.roofHullPoints = new Float32Array([-h, 0, -h, h, 0, -h, h, 0, h, -h, 0, h, 0, ROOF_HEIGHT, 0]);

    // --- Blueprint preview: one mesh per type sharing a single translucent material ---
    this.blueprintMaterial = new THREE.MeshBasicMaterial({
      color: BLUEPRINT_VALID_COLOR,
      transparent: true,
      opacity: 0.35,
      depthWrite: false, // don't occlude things behind the ghost
    });
    this.blueprintEdgeMaterial = new THREE.LineBasicMaterial({ color: 0x9fd8ff, transparent: true, opacity: 0.9 });
    this.previews = {};
    for (const type of PIECE_TYPES) {
      const mesh = new THREE.Mesh(this.geometries[type], this.blueprintMaterial);
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(this.geometries[type]), this.blueprintEdgeMaterial);
      mesh.add(edges);
      mesh.visible = false;
      mesh.renderOrder = 10; // draw after opaque geometry so transparency blends correctly
      scene.add(mesh);
      this.previews[type] = mesh;
    }

    // Scratch objects reused every frame.
    this._ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
    this._dir = new THREE.Vector3();
    this._eye = new THREE.Vector3();
    this._aim = new THREE.Vector3();
    this._euler = new THREE.Euler(0, 0, 0, 'YXZ');
    this._yAxis = new THREE.Vector3(0, 1, 0);
    // A single reusable target object describing the currently selected build slot.
    this._target = {
      type: 'wall',
      key: '',
      position: new THREE.Vector3(),
      quaternion: new THREE.Quaternion(),
      baseY: 0,
      rampDirX: 0,
      rampDirZ: -1,
      blocked: false,
      lift: null,
    };
  }

  // ---------- Public state controls ----------

  setActive(active) {
    this.active = active;
    if (!active) {
      for (const type of PIECE_TYPES) this.previews[type].visible = false;
      this.target = null;
    }
  }

  selectType(type) {
    if (PIECE_TYPES.includes(type)) this.selectedType = type;
  }

  /** R key: add another 90° to the ramp's orientation (wraps after 4 presses). */
  rotate() {
    this.rotationSteps = (this.rotationSteps + 1) % 4;
  }

  get rotationDegrees() {
    return this.rotationSteps * 90;
  }

  // ---------- Per-frame update ----------

  /**
   * @param {number} dt - frame delta
   * @param {THREE.Camera} camera - used for look direction
   * @param {Player} player - used for eye position, feet position, and own-collider exclusion
   * @param {boolean} primaryHeld - Left-Click held (turbo building)
   */
  update(dt, camera, player, primaryHeld) {
    this._updatePulses(dt);
    this.turboTimer -= dt;

    if (!this.active) return;

    const target = this._computeTarget(camera, player);
    this.target = target;

    // Show only the preview for the selected piece type, positioned at the snapped slot.
    for (const type of PIECE_TYPES) this.previews[type].visible = type === target.type;
    const preview = this.previews[target.type];
    preview.position.copy(target.position);
    preview.quaternion.copy(target.quaternion);

    // A slot is valid if no piece already occupies it and the piece would not cut through the player.
    const valid = !this.pieces.has(target.key) && !target.blocked;
    this.blueprintMaterial.color.setHex(valid ? BLUEPRINT_VALID_COLOR : BLUEPRINT_BLOCKED_COLOR);

    // Turbo building: while held, place into each new empty slot the crosshair sweeps across,
    // rate-limited by TURBO_INTERVAL so a single click places exactly one piece.
    if (primaryHeld && valid && this.turboTimer <= 0) {
      this._place(target, player);
      this.turboTimer = TURBO_INTERVAL;
    }
  }

  // ---------- Target selection (grid snapping) ----------

  _computeTarget(camera, player) {
    const S = GRID_SIZE;
    const H = GRID_HEIGHT;
    const t = this._target;
    const feet = player.position;

    // 1) Ray from the player's EYE along the camera's look direction.
    //    Using the eye (not the camera) means looking down targets the ground in front of the player,
    //    not the ground behind them where the third-person camera sits.
    camera.getWorldDirection(this._dir);
    this._eye.set(feet.x, feet.y + player.eyeHeight, feet.z);
    this._ray.origin.x = this._eye.x;
    this._ray.origin.y = this._eye.y;
    this._ray.origin.z = this._eye.z;
    this._ray.dir.x = this._dir.x;
    this._ray.dir.y = this._dir.y;
    this._ray.dir.z = this._dir.z;
    const hit = this.world.castRay(this._ray, BUILD_REACH, true, undefined, undefined, player.collider);

    // 2) Aim point: the hit point pulled 5cm back toward the player (so it lands in the cell on
    //    OUR side of the surface), or the end of the reach ray when looking at open air.
    const dist = hit ? Math.max(0, (hit.timeOfImpact ?? hit.toi) - 0.05) : BUILD_REACH;
    this._aim.copy(this._eye).addScaledVector(this._dir, dist);

    // 3) Clamp horizontal distance from the player so builds stay within reach.
    const dx = this._aim.x - feet.x;
    const dz = this._aim.z - feet.z;
    const hd = Math.hypot(dx, dz);
    if (hd > MAX_HORIZONTAL_REACH) {
      const scale = MAX_HORIZONTAL_REACH / hd;
      this._aim.x = feet.x + dx * scale;
      this._aim.z = feet.z + dz * scale;
    }

    // 4) Vertical level: the grid layer containing the aim point, limited to one layer below
    //    and two above the player's own layer, and never below the ground layer (j = 0).
    const playerLevel = Math.floor((feet.y + 0.2) / H);
    let j = Math.floor(this._aim.y / H);
    j = Math.max(Math.max(0, playerLevel - 1), Math.min(playerLevel + 2, j));
    const baseY = j * H;

    // 5) Horizontal cell snapping: Math.floor(pos / gridSize) * gridSize gives the cell's min corner.
    const cellMinX = Math.floor(this._aim.x / S) * S;
    const cellMinZ = Math.floor(this._aim.z / S) * S;
    const i = Math.round(cellMinX / S); // integer cell indices used in slot keys
    const k = Math.round(cellMinZ / S);
    const centerX = cellMinX + S / 2;
    const centerZ = cellMinZ + S / 2;

    t.type = this.selectedType;
    t.baseY = baseY;
    t.blocked = false;
    t.lift = null;
    t.quaternion.identity();

    switch (t.type) {
      case 'wall': {
        // Walls live on cell EDGES. Choose the edge axis from the dominant horizontal look axis:
        // looking mostly along ±Z => wall spans X (lies on a z = n*S line), and vice versa.
        const facingZ = Math.abs(this._dir.z) >= Math.abs(this._dir.x);
        if (facingZ) {
          // Nearest grid line to the aim point...
          let line = Math.round(this._aim.z / S);
          // ...pushed forward until it is in FRONT of the player with enough clearance for the capsule.
          if (this._dir.z < 0) {
            while (line * S > feet.z - WALL_CLEARANCE) line -= 1;
          } else {
            while (line * S < feet.z + WALL_CLEARANCE) line += 1;
          }
          t.position.set(centerX, baseY + H / 2, line * S);
          t.key = `wx:${i}:${j}:${line}`;
        } else {
          let line = Math.round(this._aim.x / S);
          if (this._dir.x < 0) {
            while (line * S > feet.x - WALL_CLEARANCE) line -= 1;
          } else {
            while (line * S < feet.x + WALL_CLEARANCE) line += 1;
          }
          t.position.set(line * S, baseY + H / 2, centerZ);
          // Rotate the 4m-wide box 90° so it spans the Z axis instead of X.
          t.quaternion.setFromAxisAngle(this._yAxis, Math.PI / 2);
          t.key = `wz:${line}:${j}:${k}`;
        }
        break;
      }

      case 'floor': {
        // Floors sit on the bottom plane of the target cell (y = j * 3), which doubles as the
        // ceiling of the cell below.
        t.position.set(centerX, baseY, centerZ);
        t.key = `f:${i}:${j}:${k}`;
        break;
      }

      case 'ramp': {
        // Snap the camera yaw to the nearest 90° so the ramp rises AWAY from the player,
        // then add the user's manual R rotations on top.
        const lookYaw = Math.atan2(-this._dir.x, -this._dir.z);
        const steps = (((Math.round(lookYaw / (Math.PI / 2)) + this.rotationSteps) % 4) + 4) % 4;
        const yaw = steps * (Math.PI / 2);
        // Euler 'YXZ' applies the X tilt first, then the Y yaw. Tilting a Z-length slab by +angle
        // around X raises its -Z end, so after the yaw the high end points along (-sin yaw, 0, -cos yaw).
        this._euler.set(RAMP_ANGLE, yaw, 0, 'YXZ');
        t.quaternion.setFromEuler(this._euler);
        // Slab center sits at mid-height of the cell so its ends touch the cell's floor and ceiling.
        t.position.set(centerX, baseY + H / 2, centerZ);
        t.rampDirX = -Math.sin(yaw);
        t.rampDirZ = -Math.cos(yaw);
        t.key = `r:${i}:${j}:${k}`;
        break;
      }

      case 'roof': {
        // Pyramid base rests on the cell's bottom plane; apex is 1.5m above it.
        t.position.set(centerX, baseY, centerZ);
        t.key = `p:${i}:${j}:${k}`;
        break;
      }

      default:
        break;
    }

    // Floors, ramps and roofs can be built under or through the player. If the surface would end
    // up inside the body, either lift the player on top (small overlap) or block placement (large).
    if (t.type !== 'wall') this._resolvePlayerOverlap(t, player);

    return t;
  }

  /** Top surface height of a horizontal piece at world (x, z), clamped to the piece footprint. */
  _surfaceHeightAt(t, x, z) {
    const half = GRID_SIZE / 2;
    const lx = THREE.MathUtils.clamp(x - t.position.x, -half, half);
    const lz = THREE.MathUtils.clamp(z - t.position.z, -half, half);
    switch (t.type) {
      case 'floor':
        return t.position.y + HALF_T;
      case 'ramp': {
        // Distance along the rising direction in [-2, 2]; height grows 0.75m per meter (3/4 slope).
        // The slab's top face is offset from its centerline by halfThickness / cos(angle).
        const along = lx * t.rampDirX + lz * t.rampDirZ;
        return t.baseY + GRID_HEIGHT / 2 + along * (RAMP_RISE / RAMP_RUN) + HALF_T / Math.cos(RAMP_ANGLE);
      }
      case 'roof': {
        // Pyramid height falls linearly from the apex to the edges (Chebyshev distance from center).
        const edge = Math.max(Math.abs(lx), Math.abs(lz)) / half;
        return t.baseY + ROOF_HEIGHT * (1 - edge);
      }
      default:
        return t.baseY;
    }
  }

  _resolvePlayerOverlap(t, player) {
    const feet = player.position;
    const margin = GRID_SIZE / 2 + player.radius * 0.8;
    // Is the player's capsule over this piece's 4x4 footprint?
    const over = Math.abs(feet.x - t.position.x) < margin && Math.abs(feet.z - t.position.z) < margin;
    if (!over) return;

    const surface = this._surfaceHeightAt(t, feet.x, feet.z);
    const bodyTop = feet.y + player.height;
    // Only care if the surface would sit between the feet and the top of the head.
    if (surface > feet.y - 0.05 && surface < bodyTop) {
      if (surface - feet.y <= 1.2) {
        t.lift = surface + 0.03; // step the player up onto the new piece
      } else {
        t.blocked = true; // too high to step onto: it would slice through the torso
      }
    }
  }

  // ---------- Placement & removal ----------

  _createColliderDesc(type) {
    const { RAPIER } = this;
    switch (type) {
      case 'wall':
        return RAPIER.ColliderDesc.cuboid(GRID_SIZE / 2, GRID_HEIGHT / 2, HALF_T);
      case 'floor':
        return RAPIER.ColliderDesc.cuboid(GRID_SIZE / 2, HALF_T, GRID_SIZE / 2);
      case 'ramp':
        return RAPIER.ColliderDesc.cuboid(GRID_SIZE / 2, HALF_T, RAMP_LENGTH / 2);
      case 'roof': {
        // Exact pyramid via convex hull; fall back to a low box if hull computation ever fails.
        const hull = RAPIER.ColliderDesc.convexHull(this.roofHullPoints);
        return hull ?? RAPIER.ColliderDesc.cuboid(GRID_SIZE / 2, ROOF_HEIGHT / 4, GRID_SIZE / 2);
      }
      default:
        return RAPIER.ColliderDesc.cuboid(0.5, 0.5, 0.5);
    }
  }

  _place(t, player) {
    // Visual: a new Mesh object, but sharing the type's geometry and material (cheap to create).
    const mesh = new THREE.Mesh(this.geometries[t.type], this.materials[t.type]);
    mesh.position.copy(t.position);
    mesh.quaternion.copy(t.quaternion);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);

    // Physics: a parentless collider is static (fixed) in Rapier. Translation/rotation are world-space.
    const q = t.quaternion;
    const desc = this._createColliderDesc(t.type)
      .setTranslation(t.position.x, t.position.y, t.position.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
      .setFriction(0.8);
    const collider = this.world.createCollider(desc);

    const piece = {
      key: t.key,
      type: t.type,
      mesh,
      collider,
      health: PIECE_HEALTH[t.type],
      pulse: 0,
    };
    this.pieces.set(t.key, piece);
    this.colliderLookup.set(collider.handle, t.key);

    // If built underneath the player, place them on top of it.
    if (t.lift !== null) player.liftTo(t.lift);
  }

  /**
   * Apply hitscan damage to the build piece owning this collider.
   * @returns {boolean} true if the collider belonged to a build piece
   */
  damage(collider, amount) {
    if (!collider) return false;
    const key = this.colliderLookup.get(collider.handle);
    if (key === undefined) return false;
    const piece = this.pieces.get(key);
    if (!piece) return false;

    piece.health -= amount;
    if (piece.health <= 0) {
      this._remove(piece);
    } else {
      // Trigger a short squash "pulse" for hit feedback (materials are shared, so no per-piece tint).
      piece.pulse = 1;
      this.pulsing.add(piece);
    }
    return true;
  }

  _remove(piece) {
    this.scene.remove(piece.mesh);
    // Geometry/material are shared, so they are NOT disposed here.
    this.world.removeCollider(piece.collider, true);
    this.colliderLookup.delete(piece.collider.handle);
    this.pieces.delete(piece.key);
    this.pulsing.delete(piece);
  }

  _updatePulses(dt) {
    for (const piece of this.pulsing) {
      piece.pulse -= dt * 6;
      if (piece.pulse <= 0) {
        piece.pulse = 0;
        piece.mesh.scale.setScalar(1);
        this.pulsing.delete(piece);
      } else {
        piece.mesh.scale.setScalar(1 - 0.04 * piece.pulse);
      }
    }
  }
}
