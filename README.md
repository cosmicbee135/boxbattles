# boxbattles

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
`Your changes are already saved in the working tree, but they are not committed or pushed. From the repository folder, run npm install once, then npm run dev and open the local URL Vite prints (usually http://localhost:5173). To publish the changes, run git add -A, git commit -m "Fix game setup and browser references", then git push. npm run build checks the production build.`

## Disclaimer
This is an independent, original open-source project featuring 100% procedural geometry and custom assets. It is not affiliated with, endorsed by, or connected to any commercial game studio or existing intellectual property.

How to Correctly Configure localhost:5173
1. Install Node.js (18+)
node -v
npm -v
2. Create a New Vite Project
npm create vite@latest myapp
cd myapp
npm install
3. Start the Dev Server
npm run dev
4. Customize the Port
export default {
  server: {
    port: 5173,
    strictPort: true
  }
}
https://localhost.co/5173
