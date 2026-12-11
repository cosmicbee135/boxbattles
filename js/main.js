import * as THREE from 'three';
import RAPIER from '@dimforge/rapier3d-compat';
import { Player } from './player.js';
import { ThirdPersonCamera } from './camera.js';
import { BuildingSystem } from './building.js';
import { Health } from './health.js';
import { Inventory } from './inventory.js';

const FIXED_DT = 1 / 60;
const SPAWN_POINT = new THREE.Vector3(2, 0.1, 6);

class Input {
  constructor(lockTarget) {
    this.lockTarget = lockTarget;
    this.down = new Set();
    this.pressed = new Set();
    this.primary = false;
    this.secondary = false;
    this.jumpQueued = false;
    this.wheelSteps = 0;

    window.addEventListener('wheel', (event) => {
      if (this.isLocked() && event.deltaY !== 0) this.wheelSteps += Math.sign(event.deltaY);
    }, { passive: true });

    window.addEventListener('keydown', (event) => {
      if (!this.isLocked()) return;
      if (event.code === 'Space' || event.ctrlKey || event.code.startsWith('Arrow')) event.preventDefault();
      if (!event.repeat) {
        this.pressed.add(event.code);
        if (event.code === 'Space') this.jumpQueued = true;
      }
      this.down.add(event.code);
    });

    window.addEventListener('keyup', (event) => this.down.delete(event.code));

    window.addEventListener('mousedown', (event) => {
      if (!this.isLocked()) return;
      if (event.button === 0) this.primary = true;
      if (event.button === 2) this.secondary = true;
    });

    window.addEventListener('mouseup', (event) => {
      if (event.button === 0) this.primary = false;
      if (event.button === 2) this.secondary = false;
    });

    window.addEventListener('contextmenu', (event) => event.preventDefault());
  }

  isLocked() {
    return document.pointerLockElement === this.lockTarget;
  }

  beginFrame() {
    this.pressed.clear();
  }

  consumeJump() {
    if (!this.jumpQueued) return false;
    this.jumpQueued = false;
    return true;
  }

  consumePressed(code) {
    const pressed = this.pressed.has(code);
    if (pressed) this.pressed.delete(code);
    return pressed;
  }

  reset() {
    this.down.clear();
    this.pressed.clear();
    this.primary = false;
    this.secondary = false;
    this.jumpQueued = false;
    this.wheelSteps = 0;
  }

  get moveForward() {
    return (this.down.has('KeyW') ? 1 : 0) - (this.down.has('KeyS') ? 1 : 0);
  }

  get moveRight() {
    return (this.down.has('KeyD') ? 1 : 0) - (this.down.has('KeyA') ? 1 : 0);
  }

  get crouch() {
    return this.down.has('KeyC') || this.down.has('ControlLeft') || this.down.has('ControlRight');
  }

  get sprint() {
    return this.down.has('ShiftLeft') || this.down.has('ShiftRight');
  }
}

async function init() {
  await RAPIER.init();

  const app = document.getElementById('app');
  const overlay = document.getElementById('overlay');
  const playButton = document.getElementById('play-button');

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x87b7d3);
  scene.fog = new THREE.Fog(0x87b7d3, 70, 190);

  const camera = new THREE.PerspectiveCamera(75, innerWidth / innerHeight, 0.05, 500);
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  app.appendChild(renderer.domElement);

  scene.add(new THREE.HemisphereLight(0xd8efff, 0x2d4a2d, 2.2));
  const sun = new THREE.DirectionalLight(0xfff3d4, 2.8);
  sun.position.set(45, 80, 25);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -120;
  sun.shadow.camera.right = 120;
  sun.shadow.camera.top = 120;
  sun.shadow.camera.bottom = -120;
  scene.add(sun);

  const sea = new THREE.Mesh(
    new THREE.PlaneGeometry(500, 500),
    new THREE.MeshStandardMaterial({ color: 0x1d78a8, roughness: 0.25, metalness: 0.05 })
  );
  sea.rotation.x = -Math.PI / 2;
  sea.position.y = -0.45;
  scene.add(sea);

  const island = new THREE.Mesh(
    new THREE.CylinderGeometry(108, 108, 3, 64),
    new THREE.MeshStandardMaterial({ color: 0x668b42, roughness: 0.95 })
  );
  island.position.y = -1.5;
  island.receiveShadow = true;
  scene.add(island);

  const world = new RAPIER.World({ x: 0, y: -22, z: 0 });
  const islandBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed());
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(108, 1.5, 108).setTranslation(0, -1.5, 0),
    islandBody
  );

  const input = new Input(renderer.domElement);
  const player = new Player(scene, world, RAPIER, SPAWN_POINT);
  const cameraRig = new ThirdPersonCamera(camera, renderer.domElement, world, RAPIER);
  cameraRig.setExcludedCollider(player.collider);
  const building = new BuildingSystem(scene, world, RAPIER);
  const health = new Health();
  const inventory = new Inventory();

  let mode = 'combat';
  let accumulator = 0;
  let lastTime = performance.now();
  let fireTimer = 0;

  const modeLabel = document.getElementById('mode-label');
  const buildBar = document.getElementById('build-bar');
  const buildSlots = Array.from(document.querySelectorAll('#build-bar .slot'));
  const rotateLabel = document.getElementById('rotate-label');

  function setMode(nextMode) {
    mode = nextMode;
    building.setActive(mode === 'build');
    if (mode === 'build') inventory.cancelActions();
    modeLabel.textContent = mode === 'build' ? 'BUILD' : 'COMBAT';
    modeLabel.classList.toggle('build', mode === 'build');
    buildBar.classList.toggle('active-mode', mode === 'build');
    rotateLabel.classList.toggle('visible', mode === 'build');
  }

  function refreshBuildHud() {
    for (const slot of buildSlots) slot.classList.toggle('active', slot.dataset.type === building.selectedType);
    rotateLabel.textContent = `Ramp +${building.rotationDegrees}°`;
  }
  refreshBuildHud();

  playButton.disabled = false;
  playButton.textContent = 'Click to Play';
  overlay.addEventListener('click', () => renderer.domElement.requestPointerLock());

  document.addEventListener('pointerlockchange', () => {
    const locked = document.pointerLockElement === renderer.domElement;
    overlay.classList.toggle('hidden', locked);
    if (!locked) {
      input.reset();
      playButton.textContent = 'Click to Resume';
    }
  });

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight);
  });

  function fire() {
    if (mode !== 'combat') return;
    const def = inventory.currentDef;
    if (!def || def.kind !== 'gun' || inventory.reloading) return;
    if (inventory.currentEntry.mag <= 0) return;

    inventory.consumeRound();
    fireTimer = def.fireInterval;

    const direction = new THREE.Vector3();
    camera.getWorldDirection(direction);
    const origin = new THREE.Vector3();
    player.getMuzzlePosition(origin, cameraRig.yaw);
    const ray = new RAPIER.Ray(
      { x: origin.x, y: origin.y, z: origin.z },
      { x: direction.x, y: direction.y, z: direction.z }
    );
    const hit = world.castRay(ray, def.range, true, undefined, undefined, player.collider);
    if (hit) {
      const handle = hit.colliderHandle ?? hit.collider?.handle;
      if (handle !== undefined) building.damage(handle, def.damage);
    }
  }

  function animate(now) {
    const frameDt = Math.min((now - lastTime) / 1000, 0.1);
    lastTime = now;
    let accumulator = frameDt;

    fireTimer = Math.max(0, fireTimer - frameDt);

    if (input.consumePressed('KeyQ')) setMode(mode === 'combat' ? 'build' : 'combat');
    if (input.consumePressed('KeyZ')) building.selectType('wall');
    if (input.consumePressed('KeyX')) building.selectType('floor');
    if (input.consumePressed('KeyV')) building.selectType('ramp');
    if (input.consumePressed('KeyB')) building.selectType('roof');
    if (input.consumePressed('KeyR')) {
      if (mode === 'build') building.rotate();
      else inventory.startReload();
    }

    for (let i = 0; i < 6; i++) {
      if (input.consumePressed(`Digit${i + 1}`)) inventory.select(i);
    }

    if (input.wheelSteps !== 0) {
      inventory.cycle(Math.sign(input.wheelSteps));
      input.wheelSteps = 0;
    }

    while (accumulator >= FIXED_DT) {
      player.fixedUpdate(FIXED_DT, input, cameraRig.yaw, { aiming: input.secondary });
      world.step();
      accumulator -= FIXED_DT;
    }

    const landingSpeed = player.consumeLandingSpeed();
    if (landingSpeed > 15) {
      health.damage((landingSpeed - 15) * 9, { bypassShield: true });
    }
    if (player.consumeFellOut()) {
      health.reset();
      setMode('combat');
    }

    inventory.update(frameDt, health);
    if (input.primary && fireTimer <= 0) fire();
    if (mode === 'build') building.update(frameDt, camera, player, input.primary);
    else refreshBuildHud();

    const currentDef = inventory.currentDef;
    player.setHeldItem(currentDef ? currentDef.held : 'pickaxe');

    const alpha = Math.min(1, accumulator / FIXED_DT);
    player.updateVisual(frameDt, alpha, cameraRig.yaw, input.secondary || mode === 'build');
    cameraRig.update(frameDt, player.renderPosition, {
      aiming: input.secondary,
      sprinting: player.sprinting,
      crouched: player.crouched,
    });

    health.update(frameDt);
    if (health.isDead) {
      player.teleport(SPAWN_POINT);
      health.reset();
      setMode('combat');
    }

    renderer.render(scene, camera);
    input.beginFrame();
    requestAnimationFrame(animate);
  }

  requestAnimationFrame(animate);
}

init().catch((error) => {
  console.error('Failed to start BoxBattles:', error);
  const playButton = document.getElementById('play-button');
  playButton.disabled = true;
  playButton.textContent = 'Unable to load game';
});
