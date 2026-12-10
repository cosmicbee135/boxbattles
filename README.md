# islandshooter

A lightweight, 60fps browser-based third-person tactical builder and shooter built with **Three.js**, **Rapier3D (WebAssembly)**, and **Vite**.

## Features
- **Third-Person Controller:** Over-the-shoulder camera with collision detection, Aim Down Sights (ADS), sprinting, and crouching.
- **1:1 Grid Building System:** Snap-to-grid walls, floors, ramps, and roofs with turbo-building support.
- **Real-Time Build Editing:** Dynamic tile selection to cut doors, windows, archways, and corner edits with live physics collider reconstruction.
- **Hitscan Combat & Destructibles:** Parallax-corrected crosshair raycasting, weapon bloom, and destructible structures with critical weak-points.

## Controls
- **Move:** `W A S D`
- **Sprint / Crouch:** `Shift` / `Ctrl` (`C`)
- **Jump:** `Spacebar`
- **Weapons:** `1` (Harvesting Tool), `2` (Assault Rifle), `3` (Shotgun)
- **Aim / Fire:** `Right-Click` / `Left-Click`
- **Build Mode:** `Q` (`Z` Wall, `X` Floor, `V` Ramp, `B` Roof, `R` Rotate)
- **Edit Build:** `G` (Select tiles with `Left-Click`, reset with `Right-Click`, confirm with `G`)

## Tech Stack
- **Rendering:** Three.js
- **Physics:** `@dimforge/rapier3d-compat` (WASM)
- **Bundler & Hosting:** Vite + Cloudflare Pages

## Local Setup
```bash
npm install
npm run dev
```

## Disclaimer
This is an independent, original open-source project featuring 100% procedural geometry and custom assets. It is not affiliated with, endorsed by, or connected to any commercial game studio or existing intellectual property.
