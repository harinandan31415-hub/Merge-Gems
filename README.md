# Merge Gems

A cozy browser-based gem-merging idle puzzle game. Open crates, discover real-world gemstones, merge matching gems, and grow a little crystal sanctuary.

## Run locally

Serve this folder with any static HTTP server and open it in a modern browser. JavaScript modules may be blocked when opening `index.html` directly using `file://`.

With Python installed:

```sh
python -m http.server 8000
```

Then visit `http://localhost:8000`.

## Development

- Native HTML, CSS, and JavaScript modules.
- No build step or third-party runtime dependencies for the game.
- Main entry: `src/js/main.js`.
- Gem data: `src/js/data/gems.js`.
- Shared economy values: `src/js/data/economy.js`.
- Shared economy rules: `src/js/core/economy.js`.
- Game design: `docs/GAME_DESIGN.md`.
- Roadmap: `docs/ROADMAP.md`.
- Automated economy method and current balance: `docs/ECONOMY_BALANCE.md`.

### Economy simulator and tests

Development tools use Node.js 22+ and Chromium for browser integration checks. They have no npm package dependencies.

```sh
# Simulate the baseline player scenarios (default: eight active hours)
node tools/economy-sim.mjs --hours 8

# Check whether nearby upgrade prices change the pacing materially
node tools/economy-sim.mjs --sweep --hours 2

# Search combinations of economy settings and save the best review candidate
node tools/economy-optimize.mjs --count 24 --seed 20261226 --hours 2 --days 7 --refine 3 --refine-step 0.06

# Compare upgrade-priority permutations and expansion-reserve strategies
node tools/economy-policy-optimize.mjs --coarse-days 7 --days 30 --finalists 4

# Search adaptive priorities that respond to board pressure
node tools/economy-adaptive-policy-optimize.mjs --coarse-days 7 --days 30 --finalists 4

# Refine adaptive board-pressure thresholds and priority orders across all eight 30-day profiles
node tools/economy-adaptive-pressure-refine.mjs --days 30

# Isolate hysteresis and minimum mode hold across all eight 30-day profiles
node tools/economy-adaptive-pressure-stability-ablation.mjs --days 30

# Stress-test hysteresis-only pressure control across activity patterns and a 3×3 sensitivity grid
node tools/economy-adaptive-pressure-robustness.mjs --days 30

# Search contextual policies using capacity, sessions, tap activity, affordability, and mode stability
node tools/economy-contextual-policy-optimize.mjs --coarse-days 7 --days 30 --finalists 4

# Run economy and save-migration regression tests
node --test tools/economy-sim.test.mjs

# Run research-only post-Ruby content-depth comparisons
node tools/economy-progression-research.mjs --days 30

# Compare Dust-powered board reclamation strategies
node tools/economy-reclaim-research.mjs --days 30

# Run real-UI Chromium checks at desktop and mobile viewports
node tools/browser-qa.mjs
```

Set `CHROME_BIN` to the Chromium/Chrome executable path if it is not on `PATH`. The browser harness loads the repository's exact UI and game sources into an isolated test page so it does not require a local web-server navigation exception.

Progress is stored in browser local storage. Clearing site data or switching browsers/devices can separate or remove the save. Export/import is planned.

Status: early playable prototype — under active development.
