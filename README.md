# Merge Gems

A cozy browser-based gem-merging idle puzzle game. Open crates, discover real-world gemstones, merge matching gems, and grow a little crystal sanctuary.

## Run locally
Serve this folder with any static HTTP server and open it in a modern browser. JavaScript modules may be blocked when opening index.html directly using file://.

With Python installed:

    python -m http.server 8000

Then visit http://localhost:8000.

## Development
- Native HTML, CSS, and JavaScript modules.
- No build step or third-party runtime dependencies.
- Main entry: src/js/main.js.
- Design: docs/GAME_DESIGN.md.
- Roadmap: docs/ROADMAP.md.

Progress is stored in browser local storage. Clearing site data or switching browsers/devices can separate or remove the save. Export/import is planned.

Status: early playable prototype — under active development.
