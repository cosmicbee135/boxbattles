import './style.css';
import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Player } from './player.js';
import { ThirdPersonCamera } from './camera.js';
import { BuildingSystem } from './building.js';

// ---------- Global tuning ----------
const FIXED_DT = 1 / 60; // physics runs at exactly 60 Hz regardless of display refresh rate
const MAX_SUBSTEPS = 5; // cap catch-up steps after a hitch so we never spiral
const ISLAND_RADIUS = 108; // grass radius (a multiple of 4 so the grid texture aligns with build cells)
const SPAWN_POINT = new THREE.Vector3(2, 0.1, 6);

const WEAPON = {
  fireInterval: 0.11, // seconds between shots (full auto)
  damage: 30, // damage per hit to build pieces
  range: 400,
  bloomPerShot: 0.22, // bloom added each shot (0..1)
  bloomRecovery: 2.2, // bloom removed per second
};

const PIECE_KEYS = { KeyZ: 'wall', KeyX: 'floor', KeyV: 'ramp', KeyB: 'roof' };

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

    window.addEventListener('mousedown', (e) => {
      if (!this.isLocked()) return;
      if (e.button === 0) this.primary = true;
      if (e.button === 2) this.secondary = true;
    });

    window.addEventListener('mouseup', (e) => {
      if (e.button === 0) this.primary = false;
      if (e.button === 2) this.secondary = false;
    });

    // Right-click must never open the browser context menu.
    window.addEventListener('contextmenu', (e) => e.preventDefault());
    // Losing window focus would otherwise leave keys "stuck" down.
    window.addEventListener('blur', () => this.reset());
  }

  isLocked() {
    return document.pointerLockElement === this.lockTarget;
  }

  isDown(code) {
    return this.down.has(code);
  }

  /** +1 forward (W), -1 back (S). */
  get moveForward() {
    return (this.isDown('KeyW') ? 1 : 0) - (this.isDown('KeyS') ? 1 : 0);
  }

  /** +1 right (D), -1 left (A). */
  get moveRight() {
    return (this.isDown('KeyD') ? 1 : 0) - (this.isDown('KeyA') ? 1 : 0);
  }

  get sprint() {
    return this.isDown('ShiftLeft') || this.isDown('ShiftRight');
  }

  get crouch() {
    return this.isDown('ControlLeft') || this.isDown('ControlRight') || this.isDown('KeyC');
  }

  /** Returns true once per key press. */
  consumePress(code) {
    if (this.pressed.has(code)) {
      this.pressed.delete(code);
      return true;
    }
    return false;
  }

  /** Called by the player's fixed step; a queued jump survives frames that run zero physics steps. */
  consumeJump() {
    if (this.jumpQueued) {
      this.jumpQueued = false;
      return true;
    }
    return false;
  }

  endFrame() {
    this.pressed.clear();
  }

  reset() {
    this.down.clear();
    this.pressed.clear();
    this.primary = false;
    this.secondary = false;
    this.jumpQueued = false;
  }
}

// =====================================================================================
// Shot effects (pooled so firing never allocates)
// =====================================================================================

class ShotEffects {
  constructor(scene) {
    this.impacts = [];
    this.tracers = [];
    this.impactIndex = 0;
    this.tracerIndex = 0;

    // Impact sparks: small glowing spheres that grow and fade.
    const sparkGeometry = new THREE.SphereGeometry(0.07, 8, 6);
    for (let n = 0; n < 24; n++) {
      const material = new THREE.MeshBasicMaterial({ color: 0xffd27a, transparent: true, depthWrite: false });
      const mesh = new THREE.Mesh(sparkGeometry, material);
      mesh.visible = false;
      scene.add(mesh);
      this.impacts.push({ mesh, life: 0, maxLife: 0.25 });
    }

    // Tracers: 2-vertex lines from muzzle to impact, visible for a few frames.
    for (let n = 0; n < 12; n++) {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(6), 3));
      const material = new THREE.LineBasicMaterial({ color: 0xfff1b0, transparent: true, opacity: 0.9 });
      const line = new THREE.Line(geometry, material);
      line.frustumCulled = false; // bounds change every shot; skip culling instead of recomputing them
      line.visible = false;
      scene.add(line);
      this.tracers.push({ line, life: 0, maxLife: 0.06 });
    }
  }

  spawnImpact(point) {
    const fx = this.impacts[this.impactIndex];
    this.impactIndex = (this.impactIndex + 1) % this.impacts.length;
    fx.mesh.position.copy(point);
    fx.mesh.visible = true;
    fx.life = fx.maxLife;
  }

  spawnTracer(from, to) {
    const fx = this.tracers[this.tracerIndex];
    this.tracerIndex = (this.tracerIndex + 1) % this.tracers.length;
    const attr = fx.line.geometry.attributes.position;
    attr.setXYZ(0, from.x, from.y, from.z);
    attr.setXYZ(1, to.x, to.y, to.z);
    attr.needsUpdate = true;
    fx.line.visible = true;
    fx.life = fx.maxLife;
  }

  update(dt) {
    for (const fx of this.impacts) {
      if (fx.life <= 0) continue;
      fx.life -= dt;
      const t = Math.max(0, fx.life / fx.maxLife); // 1 -> 0 over its lifetime
      fx.mesh.material.opacity = t;
      fx.mesh.scale.setScalar(1 + (1 - t) * 1.5);
      if (fx.life <= 0) fx.mesh.visible = false;
    }
    for (const fx of this.tracers) {
      if (fx.life <= 0) continue;
      fx.life -= dt;
      fx.line.material.opacity = 0.9 * Math.max(0, fx.life / fx.maxLife);
      if (fx.life <= 0) fx.line.visible = false;
    }
  }
}

// =====================================================================================
// Environment (island, sea, trees, rocks, crates) — all primitives + procedural textures
// =====================================================================================

/** Grass texture with a light outline on its border. One texture repeat = one 4m build cell. */
function createGrassGridTexture() {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const rand = seededRandom(42);

  ctx.fillStyle = '#5d9b47';
  ctx.fillRect(0, 0, size, size);
  // Speckle noise in several greens for a grassy look.
  for (let n = 0; n < 1400; n++) {
    const g = 110 + Math.floor(rand() * 70);
    ctx.fillStyle = `rgba(${40 + Math.floor(rand() * 40)}, ${g}, ${40 + Math.floor(rand() * 30)}, 0.55)`;
    ctx.fillRect(rand() * size, rand() * size, 2 + rand() * 3, 2 + rand() * 3);
  }
  // Border stroke centered on the texture edge; with repeat wrapping both halves meet, outlining each cell.
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 3;
  ctx.strokeRect(0, 0, size, size);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.anisotropy = 8;
  return texture;
}

function createEnvironment(scene, world) {
  const rand = seededRandom(20261210);

  // --- Sea: a large flat plane below ground level (visual only; falling in triggers respawn) ---
  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(1400, 1400),
    new THREE.MeshStandardMaterial({ color: 0x2a8fbf, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.92 })
  );
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -0.9;
  sea.receiveShadow = true;
  scene.add(sea);

  // --- Island body: sand cylinder whose top sits exactly at y = 0 ---
  const sand = new THREE.Mesh(
    new THREE.CylinderGeometry(ISLAND_RADIUS + 4, ISLAND_RADIUS + 10, 3, 72),
    new THREE.MeshStandardMaterial({ color: 0xe3cf98, roughness: 0.95 })
  );
  sand.position.y = -1.5;
  sand.receiveShadow = true;
  scene.add(sand);

  // --- Grass disc with grid texture. CircleGeometry UVs span its bounding square (-R..R), so a repeat
  //     of (2R / 4) puts one texture tile in every 4m cell, aligned with the build grid lines.
  const grassTexture = createGrassGridTexture();
  const repeats = (ISLAND_RADIUS * 2) / 4;
  grassTexture.repeat.set(repeats, repeats);
  const grass = new THREE.Mesh(
    new THREE.CircleGeometry(ISLAND_RADIUS, 96),
    new THREE.MeshStandardMaterial({
      map: grassTexture,
      roughness: 0.95,
      polygonOffset: true, // pull the disc toward the camera in depth to avoid z-fighting with the sand top
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    })
  );
  grass.rotation.x = -Math.PI / 2;
  grass.position.y = 0.002;
  grass.receiveShadow = true;
  scene.add(grass);

  // Ground collider: a static cylinder matching the sand body, top surface at y = 0.
  world.createCollider(
    RAPIER.ColliderDesc.cylinder(1.5, ISLAND_RADIUS + 4).setTranslation(0, -1.5, 0).setFriction(0.8)
  );

  // Picks a random point in an annulus so nothing spawns on top of the player start area.
  const randomPoint = (minR, maxR) => {
    const angle = rand() * Math.PI * 2;
    const r = minR + rand() * (maxR - minR);
    return { x: Math.cos(angle) * r, z: Math.sin(angle) * r };
  };

  // --- Trees: cylinder trunk (with collider) + low-poly cone canopy (visual only) ---
  const trunkGeometry = new THREE.CylinderGeometry(0.25, 0.35, 3, 8);
  const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x6b4a2b, roughness: 0.9 });
  const leafGeometry = new THREE.ConeGeometry(1.8, 4.5, 8);
  const leafMaterial = new THREE.MeshStandardMaterial({ color: 0x2f7a3b, roughness: 0.8, flatShading: true });
  for (let n = 0; n < 28; n++) {
    const p = randomPoint(18, ISLAND_RADIUS - 8);
    const s = 0.8 + rand() * 0.6;

    const trunk = new THREE.Mesh(trunkGeometry, trunkMaterial);
    trunk.position.set(p.x, 1.5 * s, p.z);
    trunk.scale.setScalar(s);
    trunk.castShadow = true;
    trunk.receiveShadow = true;

    const leaves = new THREE.Mesh(leafGeometry, leafMaterial);
    leaves.position.set(p.x, 3 * s + 2.25 * s - 0.4, p.z);
    leaves.scale.setScalar(s);
    leaves.rotation.y = rand() * Math.PI;
    leaves.castShadow = true;

    scene.add(trunk, leaves);
    world.createCollider(RAPIER.ColliderDesc.cylinder(1.5 * s, 0.3 * s).setTranslation(p.x, 1.5 * s, p.z));
  }

  // --- Rocks: flat-shaded dodecahedrons with matching convex-hull colliders ---
  const rockGeometry = new THREE.DodecahedronGeometry(1, 0);
  const rockMaterial = new THREE.MeshStandardMaterial({ color: 0x8a8d91, roughness: 0.95, flatShading: true });
  const rockVertices = rockGeometry.attributes.position.array;
  for (let n = 0; n < 18; n++) {
    const p = randomPoint(14, ISLAND_RADIUS - 6);
    const sx = 0.8 + rand() * 1.6;
    const sy = 0.6 + rand() * 1.2;
    const sz = 0.8 + rand() * 1.6;

    const rock = new THREE.Mesh(rockGeometry, rockMaterial);
    rock.position.set(p.x, sy * 0.4, p.z); // partially buried
    rock.scale.set(sx, sy, sz);
    rock.rotation.y = rand() * Math.PI * 2;
    rock.castShadow = true;
    rock.receiveShadow = true;
    scene.add(rock);

    // Scale the template vertices into a hull point cloud; rotation/translation go on the collider.
    const points = new Float32Array(rockVertices.length);
    for (let v = 0; v < rockVertices.length; v += 3) {
      points[v] = rockVertices[v] * sx;
      points[v + 1] = rockVertices[v + 1] * sy;
      points[v + 2] = rockVertices[v + 2] * sz;
    }
    const hullDesc = RAPIER.ColliderDesc.convexHull(points);
    if (hullDesc) {
      const q = rock.quaternion;
      hullDesc.setTranslation(rock.position.x, rock.position.y, rock.position.z).setRotation({ x: q.x, y: q.y, z: q.z, w: q.w });
      world.createCollider(hullDesc);
    }
  }

  // --- Crates near spawn: handy for testing camera collision and cover ---
  const crateGeometry = new THREE.BoxGeometry(1.6, 1.6, 1.6);
  const crateMaterial = new THREE.MeshStandardMaterial({ color: 0x9c6b3c, roughness: 0.85 });
  const cratePositions = [
    [-6, 0.8, 2],
    [-6, 0.8, 4],
    [-6, 2.4, 3],
    [10, 0.8, -6],
    [12, 0.8, -6],
    [-2, 0.8, -12],
  ];
  for (const [x, y, z] of cratePositions) {
    const crate = new THREE.Mesh(crateGeometry, crateMaterial);
    crate.position.set(x, y, z);
    crate.castShadow = true;
    crate.receiveShadow = true;
    scene.add(crate);
    world.createCollider(RAPIER.ColliderDesc.cuboid(0.8, 0.8, 0.8).setTranslation(x, y, z));
  }

  // --- Clouds: flattened white boxes high above (visual only) ---
  const cloudGeometry = new THREE.BoxGeometry(1, 1, 1);
  const cloudMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, transparent: true, opacity: 0.9 });
  for (let n = 0; n < 14; n++) {
    const p = randomPoint(20, 220);
    const cloud = new THREE.Mesh(cloudGeometry, cloudMaterial);
    cloud.position.set(p.x, 55 + rand() * 25, p.z);
    cloud.scale.set(14 + rand() * 20, 3 + rand() * 3, 8 + rand() * 12);
    scene.add(cloud);
  }
}

// =====================================================================================
// Boot
// =====================================================================================

async function start() {
  const overlay = document.getElementById('overlay');
  const playButton = document.getElementById('play-button');

  // Rapier ships as WebAssembly; the compat build embeds it as base64, but it must be initialized
  // asynchronously before any Rapier class can be used.
  await RAPIER.init();

  // Gravity here only affects dynamic bodies; the kinematic player integrates its own -22 m/s².
  const world = new RAPIER.World({ x: 0, y: -22, z: 0 });
  world.timestep = FIXED_DT;

  // ---------- Renderer ----------
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2)); // cap DPR for fill-rate on hi-DPI screens
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  document.getElementById('app').appendChild(renderer.domElement);

  // ---------- Scene ----------
  const scene = new THREE.Scene();
  const skyColor = new THREE.Color(0x8ecdf0);
  scene.background = skyColor;
  scene.fog = new THREE.Fog(skyColor, 90, 280);

  const camera = new THREE.PerspectiveCamera(75, window.innerWidth / window.innerHeight, 0.05, 700);

  // Soft sky/ground ambient plus a shadow-casting sun.
  scene.add(new THREE.HemisphereLight(0xcfe9ff, 0x5a7a3a, 0.9));
  const sun = new THREE.DirectionalLight(0xfff2dd, 2.2);
  const sunOffset = new THREE.Vector3(30, 50, 20); // sun direction relative to the player
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  // Tight orthographic shadow frustum that follows the player keeps shadows sharp and cheap.
  sun.shadow.camera.left = -45;
  sun.shadow.camera.right = 45;
  sun.shadow.camera.top = 45;
  sun.shadow.camera.bottom = -45;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 160;
  sun.shadow.bias = -0.0005;
  sun.shadow.normalBias = 0.02;
  scene.add(sun, sun.target);

  createEnvironment(scene, world);

  // ---------- Game systems ----------
  const input = new Input(renderer.domElement);
  const player = new Player(scene, world, RAPIER, SPAWN_POINT);
  const camRig = new ThirdPersonCamera(camera, renderer.domElement, world, RAPIER);
  camRig.setExcludedCollider(player.collider);
  const building = new BuildingSystem(scene, world, RAPIER);
  const effects = new ShotEffects(scene);

  // Run one physics step so the query pipeline knows about every static collider before the first raycast.
  world.step();

  // ---------- HUD references ----------
  const hud = {
    crosshair: document.getElementById('crosshair'),
    modeLabel: document.getElementById('mode-label'),
    buildBar: document.getElementById('build-bar'),
    slots: Array.from(document.querySelectorAll('#build-bar .slot')),
    rotateLabel: document.getElementById('rotate-label'),
    fps: document.getElementById('fps'),
  };

  // ---------- Mode state machine: 'combat' <-> 'build' ----------
  let mode = 'combat';
  function setMode(next) {
    mode = next;
    building.setActive(mode === 'build');
    hud.modeLabel.textContent = mode === 'build' ? 'BUILD' : 'COMBAT';
    hud.modeLabel.classList.toggle('build', mode === 'build');
    hud.crosshair.classList.toggle('build-mode', mode === 'build');
    hud.buildBar.classList.toggle('visible', mode === 'build');
    hud.rotateLabel.classList.toggle('visible', mode === 'build');
  }

  function refreshBuildHud() {
    for (const slot of hud.slots) slot.classList.toggle('active', slot.dataset.type === building.selectedType);
    hud.rotateLabel.textContent = `Ramp rotation: +${building.rotationDegrees}°  (R)`;
  }
  refreshBuildHud();

  // ---------- Pointer lock ----------
  playButton.disabled = false;
  playButton.textContent = 'Click to Play';
  overlay.addEventListener('click', () => {
    renderer.domElement.requestPointerLock();
  });
  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === renderer.domElement;
    overlay.classList.toggle('hidden', locked);
    if (!locked) {
      input.reset(); // drop held keys/buttons so the player doesn't keep running while paused
      playButton.textContent = 'Click to Resume';
    }
  });
  document.addEventListener('pointerlockerror', () => {
    // Browsers rate-limit re-locking right after Esc; the user can simply click again.
    playButton.textContent = 'Click again to Resume';
  });

  // ---------- Resize ----------
  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // ---------- Combat (hitscan with parallax correction) ----------
  const weaponState = { cooldown: 0, bloom: 0, faceTimer: 0, hitFlash: 0 };
  const shotRay = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: 1 });
  const shotDir = new THREE.Vector3();
  const camRight = new THREE.Vector3();
  const camUp = new THREE.Vector3();
  const aimPoint = new THREE.Vector3();
  const muzzle = new THREE.Vector3();
  const impactPoint = new THREE.Vector3();

  function castShot(origin, dir, maxDist) {
    shotRay.origin.x = origin.x;
    shotRay.origin.y = origin.y;
    shotRay.origin.z = origin.z;
    shotRay.dir.x = dir.x;
    shotRay.dir.y = dir.y;
    shotRay.dir.z = dir.z;
    const hit = world.castRay(shotRay, maxDist, true, undefined, undefined, player.collider);
    if (!hit) return null;
    // Normalize across Rapier versions (toi -> timeOfImpact, colliderHandle -> collider).
    const toi = hit.timeOfImpact ?? hit.toi;
    const collider = hit.collider ?? world.getCollider(hit.colliderHandle);
    return { toi, collider };
  }

  function fire() {
    // 1) Camera ray direction with random bloom spread inside a cone.
    camera.getWorldDirection(shotDir);
    camRight.set(1, 0, 0).applyQuaternion(camera.quaternion);
    camUp.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const adsFactor = camRig.aimBlend;
    const spreadDeg = THREE.MathUtils.lerp(1.0, 0.25, adsFactor) + weaponState.bloom * THREE.MathUtils.lerp(3.5, 1.0, adsFactor);
    const spreadRad = THREE.MathUtils.degToRad(spreadDeg);
    // sqrt() gives a uniform distribution over the cone's disc instead of clustering at the center.
    const r = Math.tan(spreadRad) * Math.sqrt(Math.random());
    const phi = Math.random() * Math.PI * 2;
    shotDir.addScaledVector(camRight, Math.cos(phi) * r).addScaledVector(camUp, Math.sin(phi) * r).normalize();

    // 2) Find what the crosshair is actually pointing at from the camera.
    const camHit = castShot(camera.position, shotDir, WEAPON.range);
    aimPoint.copy(camera.position).addScaledVector(shotDir, camHit ? camHit.toi : WEAPON.range);

    // 3) Parallax correction: the bullet really travels from the gun muzzle to that aim point.
    //    If something sits between the muzzle and the aim point (e.g. a wall right beside the player
    //    that the over-the-shoulder camera can see past), the bullet hits that obstacle instead.
    player.getMuzzlePosition(muzzle, camRig.yaw);
    const toAim = aimPoint.clone().sub(muzzle);
    const aimDist = toAim.length();
    toAim.divideScalar(aimDist);
    const muzzleHit = castShot(muzzle, toAim, aimDist + 0.05);

    let hitCollider = null;
    if (muzzleHit) {
      impactPoint.copy(muzzle).addScaledVector(toAim, muzzleHit.toi);
      hitCollider = muzzleHit.collider;
    } else if (camHit) {
      impactPoint.copy(aimPoint);
      hitCollider = camHit.collider;
    } else {
      impactPoint.copy(aimPoint);
    }

    effects.spawnTracer(muzzle, impactPoint);
    if (hitCollider) {
      effects.spawnImpact(impactPoint);
      if (building.damage(hitCollider, WEAPON.damage)) weaponState.hitFlash = 0.08;
    }

    // Each shot widens bloom; it recovers over time in updateCombat().
    weaponState.bloom = Math.min(1, weaponState.bloom + WEAPON.bloomPerShot);
    weaponState.faceTimer = 0.4; // keep the character facing the aim direction briefly after firing
  }

  function updateCombat(dt, locked) {
    weaponState.cooldown -= dt;
    weaponState.faceTimer -= dt;
    weaponState.hitFlash -= dt;
    weaponState.bloom = Math.max(0, weaponState.bloom - WEAPON.bloomRecovery * dt);

    if (mode === 'combat' && locked && input.primary && weaponState.cooldown <= 0) {
      fire();
      weaponState.cooldown = WEAPON.fireInterval;
    }

    // Crosshair spread in pixels mirrors the bloom; tighter while aiming.
    const spreadPx = THREE.MathUtils.lerp(6, 3, camRig.aimBlend) + weaponState.bloom * THREE.MathUtils.lerp(18, 6, camRig.aimBlend);
    hud.crosshair.style.setProperty('--spread', `${spreadPx.toFixed(1)}px`);
    hud.crosshair.classList.toggle('hit', weaponState.hitFlash > 0);
  }

  // ---------- Main loop ----------
  const clock = new THREE.Clock();
  let accumulator = 0;
  let fpsFrames = 0;
  let fpsTime = 0;

  function frame() {
    requestAnimationFrame(frame);

    // Clamp large deltas (tab switches, breakpoints) so physics doesn't try to simulate seconds at once.
    const dt = Math.min(clock.getDelta(), 0.1);
    const locked = input.isLocked();

    // --- Discrete inputs: mode toggle, piece selection, rotation ---
    if (input.consumePress('KeyQ')) setMode(mode === 'build' ? 'combat' : 'build');
    for (const code in PIECE_KEYS) {
      if (input.consumePress(code)) {
        building.selectType(PIECE_KEYS[code]);
        if (mode !== 'build') setMode('build'); // selecting a piece jumps straight into Build Mode
        refreshBuildHud();
      }
    }
    if (input.consumePress('KeyR') && mode === 'build') {
      building.rotate();
      refreshBuildHud();
    }

    const aiming = locked && input.secondary;

    // --- Fixed-timestep physics: accumulate real time and consume it in exact 1/60s steps ---
    accumulator += dt;
    let steps = 0;
    while (accumulator >= FIXED_DT && steps < MAX_SUBSTEPS) {
      player.fixedUpdate(FIXED_DT, input, camRig.yaw, { aiming }); // sets the kinematic target
      world.step(); // Rapier moves the body, updates colliders and the query pipeline
      accumulator -= FIXED_DT;
      steps++;
    }
    // If we hit the substep cap, drop the backlog rather than falling further behind.
    if (steps === MAX_SUBSTEPS) accumulator = 0;

    // Interpolation factor: how far we are between the last physics state and the next one.
    const alpha = accumulator / FIXED_DT;

    // --- Visual updates (display rate) ---
    const lockFacing = aiming || mode === 'build' || weaponState.faceTimer > 0;
    player.updateVisual(dt, alpha, camRig.yaw, lockFacing);
    camRig.update(dt, player.renderPosition, {
      aiming,
      sprinting: player.sprinting,
      crouched: player.crouched,
    });
    // Hide the character if a wall has pushed the camera right up against it.
    player.setVisible(camRig.distanceToPivot > 0.9);

    // Building uses the freshly updated camera so the blueprint matches what's on screen this frame.
    building.update(dt, camera, player, locked && input.primary && mode === 'build');
    updateCombat(dt, locked);
    effects.update(dt);

    // Keep the shadow-casting sun centered on the player.
    sun.position.copy(player.renderPosition).add(sunOffset);
    sun.target.position.copy(player.renderPosition);
    sun.target.updateMatrixWorld();

    renderer.render(scene, camera);

    // FPS readout refreshed twice a second.
    fpsFrames++;
    fpsTime += dt;
    if (fpsTime >= 0.5) {
      hud.fps.textContent = `${Math.round(fpsFrames / fpsTime)} FPS · ${building.pieces.size} builds`;
      fpsFrames = 0;
      fpsTime = 0;
    }

    input.endFrame();
  }

  setMode('combat');
  requestAnimationFrame(frame);
}

start().catch((err) => {
  console.error(err);
  const button = document.getElementById('play-button');
  button.textContent = 'Failed to start (see console)';
  button.disabled = true;
});
