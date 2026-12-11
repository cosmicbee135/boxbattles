
  // ---------- Game systems ----------
  const input = new Input(renderer.domElement);
  const player = new Player(scene, world, RAPIER, SPAWN_POINT);
  const camRig = new ThirdPersonCamera(camera, renderer.domElement, world, RAPIER);
  camRig.setExcludedCollider(player.collider);
  const building = new BuildingSystem(scene, world, RAPIER);
  const effects = new ShotEffects(scene);
  const health = new Health({ maxHealth: 100, maxShield: 100, startHealth: 100, startShield: 50 });
  const inventory = new Inventory();

  // Run one physics step so the query pipeline knows about every static collider before the first raycast.
  world.step();

  // ---------- HUD references ----------
  const hud = {
    crosshair: document.getElementById('crosshair'),
    modeLabel: document.getElementById('mode-label'),
    buildBar: document.getElementById('build-bar'),
    buildSlots: Array.from(document.querySelectorAll('#build-bar .slot')),
    rotateLabel: document.getElementById('rotate-label'),
    fps: document.getElementById('fps'),
    actionBar: document.getElementById('action-bar'),
    actionLabel: document.querySelector('#action-bar .action-label'),
    actionFill: document.querySelector('#action-bar .action-fill'),
    eliminated: document.getElementById('eliminated'),
    elimReason: document.querySelector('#eliminated .elim-reason'),
  };

  // ---------- Mode state machine: 'combat' <-> 'build' ----------
  let mode = 'combat';
  function setMode(next) {
    mode = next;
    building.setActive(mode === 'build');
    // Entering build mode puts the item away, which cancels any reload or heal in progress.
    if (mode === 'build') inventory.cancelActions();
    hud.modeLabel.textContent = mode === 'build' ? 'BUILD' : 'COMBAT';
    hud.modeLabel.classList.toggle('build', mode === 'build');
    // The build bar is always visible above the inventory; it is only highlighted in build mode.
    hud.buildBar.classList.toggle('active-mode', mode === 'build');
    hud.rotateLabel.classList.toggle('visible', mode === 'build');
  }

  function refreshBuildHud() {
    for (const slot of hud.buildSlots) slot.classList.toggle('active', slot.dataset.type === building.selectedType);
    hud.rotateLabel.textContent = `Ramp +${building.rotationDegrees}°`;
  }
  refreshBuildHud();

  // ---------- Elimination / respawn ----------
  let eliminationTimer = 0;
  function eliminate(reason) {
    hud.elimReason.textContent = reason;
    hud.eliminated.classList.add('visible');
    eliminationTimer = ELIMINATION_BANNER_TIME;
    player.teleport(SPAWN_POINT);
    health.reset();
    inventory.cancelActions();
    weaponState.bloom = 0;
    setMode('combat');
  }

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
