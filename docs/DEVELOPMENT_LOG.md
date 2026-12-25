# Merge Gems — Development Log

## 2026-12-25 — Initial project scaffold
- Verified the public repository and main branch.
- Created the v1-next development branch.
- Added the first browser prototype using native HTML, CSS, and JavaScript modules.
- Implemented the original board, crate generator, merging, passive income, upgrades, collection facts, local persistence, and capped offline earnings.

## 2026-12-25 — Board-first layout and distinct gem progression
- Reworked the desktop interface into a two-column dashboard designed to fit within a typical desktop viewport; narrow screens retain a stacked layout.
- Removed the crate reserve. Generator progress now pauses whenever all unlocked cells are occupied, including during offline progression.
- Fixed the NaN coin bug by excluding crate cells from gem income calculations and sanitizing non-finite saved currency values.
- Normal crates now reveal Quartz. Merging two identical gems creates the next distinct gem in the progression, from Amethyst through Ruby; no strength or level values remain.
- Updated the Encyclopedia to show only gems already discovered.
- Added migration for older saves: old gem levels are translated into the equivalent position in the new species progression.
- Next: browser QA at desktop and mobile sizes, then tune the economy based on actual play.

## 2026-12-25 — Browser QA
- Ran the current v1-next HTML, CSS, and JavaScript sources through headless Chromium at desktop and mobile viewport sizes, from 761×480 desktop through 1440×900 and 320×568 mobile through 760×800.
- Verified no JavaScript runtime errors or horizontal overflow. Desktop layouts stayed within the viewport, including short-height windows; mobile layouts stacked and used normal vertical page scrolling.
- Exercised fresh saves, the discovered-only Encyclopedia, crate generation and opening, passive Quartz coin income, Quartz-to-Amethyst merging and dust rewards, full-board pause/resume, offline crate generation with no reserve, and legacy-save migration with invalid coin-value sanitization.
- No game-code or layout fixes were required. With all ten entries unlocked, the Encyclopedia uses its own internal scroll area on shorter desktop viewports; the main desktop page remains fixed.
- Economy tuning remains open for a separate playtest.
