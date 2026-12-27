## 2026-12-27 — Switch-stabilized adaptive pressure refinement

- The eight-candidate threshold/order sweep showed that lowering pressure thresholds alone did not improve daily extended-buyer Ruby timing and increased switching. The alternate pressure order delayed Ruby by about 23.9 hours.
- Expanded the refinement to 16 policies: four occupancy thresholds, two capacity-first pressure orders, and either responsive behaviour or 6.25 percentage-point hysteresis with a three-purchase-decision hold. Every policy was evaluated for 30 days across all eight purchase profiles.
- The corrected evaluation recommends research candidate pressure-refine-002: 43.75% pressure threshold; space → speed → income → tap pressure order; 6.25 percentage-point hysteresis; three-decision minimum hold; no expansion reserve.
- It ties fixed-policy-037 and adaptive-013 at 950.22/1000, preserves every measured expansion/Ruby timing, and reduces the maximum profile switch rate from 6.054% to 3.333% (a 2.721 percentage-point reduction). Four candidates passed all recommendation gates.
- Fixed candidate ordering to rank policies passing every hard score/timing/switch gate ahead of candidates that fail timing. Added regression tests for the previously observed ranking failure.
- Final full CI for the implementation/ranking-fix commit passed: 76/76 tests, 9/9 sensitivity candidates, 28/28 browser checks, and all economy/strategy optimizers and artifact uploads. The recommendation remains research-only; no game-economy values or live purchase settings changed.

## 2026-12-27 — Switch-stabilized adaptive pressure refinement

- The first eight threshold/order candidates preserved adaptive-013's 17,305.50-minute Ruby timing only with the original order, but the maximum profile switch rate remained 6.054%. Lower thresholds increased the maximum switch rate to 6.54%–7.512%; the alternate order delayed daily extended-buyer Ruby by about 23.9 hours.
- Updated the simulator so hysteresis and minimum mode hold can be enabled independently of expansion/session/tap priority modes.
- Expanded the full 30-day, eight-profile pressure refinement to 16 candidates, adding a stabilized variant (6.25pp hysteresis, three-purchase-decision hold) for every threshold/order combination.
- A recommendation requires no aggregate/profile score regression, no measured timing regression, ≤5% mode switching in every profile, and a meaningful quality/timing or ≥1pp switch-rate improvement.
- Added simulator and optimizer regression tests. This remains research-only; no game-economy values or live purchase settings are changed.

## 2026-12-27 — Adaptive board-pressure threshold refinement research

- Added an isolated eight-candidate search over four pressure thresholds (43.75%–62.5%) and two capacity-first pressure purchase orders.
- Evaluates every candidate over 30 days across all eight purchase-policy player profiles; compares current priorities, fixed-policy-037, and adaptive-013 in the same report.
- Added strict per-profile score guards, per-profile expansion/Ruby timing guards, mode-switch ceilings, daily extended-buyer Ruby timing diagnostics, tests, and a CI artifact.
- This refinement targets the contextual experiment's observed sensitivity to a two-decision delay in the first active session. No economy values or live purchase behaviour are changed.

## 2026-12-27 — Context-aware adaptive purchase-policy research

- Extended simulator adaptive policies with capacity-relative board pressure, occupancy hysteresis, affordable-expansion readiness, scheduled-session frequency, and generator-tap activity modes.
- Added a minimum mode-hold rule with an emergency full-board override, plus purchase-decision/mode-switch telemetry including affordability context and per-profile switch rates.
- Added a bounded 48-candidate contextual optimizer. It compares 30-day finalists against current per-profile priorities, fixed-policy-037, and adaptive-013 across eight player profiles.
- A recommendation now requires aggregate non-regression, no profile-level quality regression against the strongest existing control, a maximum 5% mode-switch rate in every profile, and a meaningful quality or robust timing improvement.
- Added simulator/contextual optimizer regression tests, CI execution and artifact upload, and methodology documentation. Economy values and live purchase behaviour remain unchanged.
- CI result: 48 candidates screened over seven days/six profiles (306 simulations); four finalists and three controls evaluated over 30 days/eight profiles (56 simulations). Best contextual result tied fixed-policy-037 and adaptive-013 at 950.22/1000, passed all profile guards, and stayed below the 5% mode-switch limit (2.667% maximum), but robust timing was worse (-0.03314) and one daily profile reached Ruby about 23.9 hours later. No contextual policy was recommended; live economy settings were not changed.

## 2026-12-27 — Adaptive board-pressure-aware purchase strategies

- Extended simulator purchase policies with a deterministic occupancy-threshold switch between a normal order and a workbench-first high-pressure order. A completely full board without a mergeable pair activates pressure mode even at a 100% threshold.
- Adaptive purchase events record the active priority mode and board occupancy ratio; fixed-policy event sequences remain backward-compatible.
- Added a separate 48-candidate adaptive optimizer covering normal order, pressure order, occupancy threshold, and workbench reserve. It compares the current control with fixed policy-037 and uses timing only as a tie-breaker; a recommendation is blocked by any quality-score regression.
- Added simulator and optimizer tests, CI execution and artifact upload, and research documentation. The live economy and game purchase behaviour remain unchanged.

## 2026-12-27 — Profile-aware upgrade eligibility and spending efficiency

- Reviewed the first complete 72-policy CI artifact. It showed that the existing fixed-priority control buys all 13 generator-tap levels even for profiles that never use generator taps; the first score version did not account for that opportunity cost.
- Candidate policies now exclude tap upgrades when a profile has zero generator taps, while the control remains an exact reproduction of the current behaviour. Manual board actions do not make generator-tap upgrades relevant.
- Added a 100-point purchase-efficiency component based on spending directed to eligible upgrades, plus explicit profile-relevant max-level and stop-time reporting distinct from the game's all-upgrades-maxed state.
- Added regression tests for tap eligibility, irrelevant spend penalties, tap-assisted profiles, and the no-tap profile stop condition. Live economy data and live purchase behaviour remain unchanged.

## 2026-12-27 — Automated upgrade purchase-strategy optimization

- Extended the shared deterministic simulator with a declarative purchase-policy option and a configurable reserve for the next workbench expansion. The reserve is a bounded fraction of the next space-upgrade cost, is recorded on purchases, and stops applying once capacity is maxed; legacy ordered-purchase scenarios remain compatible.
- Added a separate policy optimizer that exhaustively compares all 24 upgrade-priority permutations at 0%, 50%, and 100% expansion reserves. Coarse screening spans daily, weekly, auto-handler, and tap-assisted activity patterns; the strongest candidates receive a 30-day, eight-profile evaluation.
- Added robust cross-profile ranking (65% mean score, 35% worst-profile score), profile-relevant tap-upgrade scoring, exact event/discovery timelines, and explicit max-upgrade stop/post-max progression diagnostics.
- Added deterministic simulator and optimizer tests, a dedicated purchase-policy CI artifact, and usage/method documentation. The live economy configuration and live game purchase behaviour remain unchanged.

# Merge Gems — Development Log

## 2026-12-26 — Casual buyer activity cross-checks

- Added purchase-enabled counterparts to 15-/30-minute daily, three-day-per-week, and weekend play profiles.
- Kept manual action rates and upgrade priority identical across buyer variants so report comparisons isolate session frequency/duration and purchase participation.
- Extended activity-matrix tests to verify scheduled sessions and successful upgrade purchases in all added profiles.

## 2026-12-26 — Active-time progression stall correction

- Changed prolonged progression-stall classification to use accumulated active playtime since the last meaningful board or upgrade action, not wall-clock time.
- Kept elapsed wall-clock time and discovery gaps visible for offline pacing analysis.
- Added a regression assertion proving that a daily buyer who has maxed upgrades is not falsely diagnosed as stalled solely because of a normal overnight absence.

## 2026-12-26 — Activity-sensitive progression matrix

- Added weekday-aware schedules for five- and 15-/30-minute daily play, three 15-minute sessions per week, and weekend-only sessions.
- Simulator telemetry now separates active minutes, session counts, offline-processed hours, and time excluded by the eight-hour offline cap.
- Added exact last-interaction, last-board-progress, last-meaningful-progress, last-upgrade-purchase, and all-upgrades-maxed timestamps.
- Long-horizon reports now classify unattended waiting, recoverable board stalls, the known content ceiling, prolonged progression stalls, and upgrade exhaustion separately.
- Added time gaps between gem discoveries and tests for weekly attendance, offline caps, and progression-status classification. No live economy values changed.

## 2026-12-26 — Multi-horizon economy diagnostics

- Extended simulator checkpoints from the existing five-minute-to-eight-hour schedule through 24 hours, 3 days, 7 days, 14 days, and 30 days. Each snapshot now captures currency flow, peak balance, upgrade levels and next costs, first discoveries, occupancy pressure, and board-lock timing.
- Purchase records now preserve exact simulation seconds plus the before/after values for the purchased upgrade; first-discovery events are also emitted as an ordered timestamped timeline.
- Added a separate long-horizon evaluator. It always includes the current economy as a control and compares up to two unique passing optimizer candidates using hands-off, daily casual, daily buyer, continuous manual, manual buyer, auto buyer, tap-assisted auto buyer, and stress profiles.
- Each candidate/profile is simulated once and emits cumulative snapshots at the supported horizons. The evaluator reports currency and late-game diagnostics without silently changing the live economy or scoring the known maximum-capacity Ruby-era content ceiling as an economy failure.
- Added deterministic tests for checkpoint capture, exact event times, candidate filtering, profile coverage, long-horizon reporting, and repeatability. CI now runs these tests and uploads the separate long-horizon JSON report.

## 2026-12-26 — Stress-profile board-lock review

- Reviewed the refined 96-configuration report and found that the highest-ranked candidates could spend more than 30 minutes blocked below maximum workbench capacity in the high-input stress profile.
- Extended the recoverable-board-lock check to the stress profile, alongside the existing manual-buyer and no-tap auto-buyer profiles.
- Added explicit board-lock classification: clear, recoverable stall below maximum capacity, or known content ceiling at maximum capacity. The latter is reported as a diagnostic rather than an economy-balance failure.
- Added regression coverage for the three classifications and ensured the text report surfaces known content-ceiling diagnostics.
- This check does not invent a recycling mechanic or alter the live game economy; it prevents the optimizer from ranking configurations that strand a high-input player while an expansion is still available.

## 2026-12-26 — Optimizer report review and second-stage refinement

- Reviewed the generated 25-configuration report: 10 candidates passed all hard checks, while 15 missed the first-Ruby target within the two-hour evaluation horizon.
- Identified that the original compliance score tied every passing candidate at 1,000, leaving candidate ID as the effective tie-breaker. Added a separate transparent 1,000-point quality score to distinguish pacing and player-profile outcomes without weakening hard constraints.
- Added target-fit components for expansion/Ruby timing, daily casual and buyer progression, manual buyer progression, manual-versus-auto Ruby timing, and upgrade usefulness. Passing candidates rank before failing candidates; compliance score precedes quality score.
- Replaced the effectively inactive one-billion-coin stress ceiling with a provisional 4,000,000 coins per simulated hour guardrail for the 300-taps/minute profile.
- Added deterministic elite coordinate refinement: the best three structurally valid coarse candidates each seed up to 24 one-parameter neighbours, bounded to the declared search ranges. Default search size is up to 97 configurations.
- Widened the speed-effect and tap-strength search ranges to include the current live baseline values, so the refinement stage can actually move in both directions around the existing configuration.
- Expanded automated tests for refinement bounds/determinism, quality ranking, stress exploit detection, and report reproducibility. Updated the CI workflow to run and upload the full refined candidate report.

## 2026-12-26 — Multi-variable economy search

- Added a seeded Latin-hypercube candidate generator covering 12 bounded economy dimensions, with the current live configuration always included as the baseline.
- Added cross-profile evaluation for daily casual, daily buyer, continuous manual, continuous manual buyer, no-tap auto-handler buyer, tap-assisted auto-handler buyer, and a high-input stress profile. Candidates are compared with identical deterministic horizons and player policies.
- Added transparent candidate scoring and explicit checks for target progression windows, daily/manual progression, recoverable board-lock duration, actual upgrade effects, finite currency, and stress-case guardrails.
- The optimizer writes a complete ranked JSON report with the best proposed configuration for deliberate review. It does not edit or apply changes to the browser game's shared economy configuration.
- Extended simulator output with first blocked-board time and longest uninterrupted blocked-board streak so the optimizer can distinguish brief full-board states from sustained stalls.
- Added a branch-scoped GitHub Actions regression workflow to reproduce economy tests, the baseline and nine-candidate sensitivity checks, the Chromium QA harness, and a smaller optimizer run on `v1-next`.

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
- Updated the Encyclopedia to show discovered gems only.
- Added migration for older saves: old gem levels are translated into the equivalent position in the new species progression.

## 2026-12-25 — Browser QA
- Ran the current v1-next HTML, CSS, and JavaScript sources through headless Chromium at desktop and mobile viewport sizes, from 761×480 desktop through 1440×900 and 320×568 mobile through 760×800.
- Verified no JavaScript runtime errors or horizontal overflow. Desktop layouts stayed within the viewport, including short-height windows; mobile layouts stacked and used normal vertical page scrolling.
- Exercised fresh saves, the discovered-only Encyclopedia, crate generation and opening, passive Quartz coin income, Quartz-to-Amethyst merging and dust rewards, full-board pause/resume, offline crate generation with no reserve, and legacy-save migration with invalid coin-value sanitization.
- No game-code or layout fixes were required. With all ten entries unlocked, the Encyclopedia uses its own internal scroll area on shorter desktop viewports; the main desktop page remains fixed.

## 2026-12-25 — Simulation-driven economy tuning
- Replaced subjective manual economy tuning with a deterministic, dependency-free simulator that imports the game's live gem data, economy config, merge rules, income calculation, and upgrade-purchase logic.
- Added a shared economy configuration for board size/capacity, crate timing, offline limits, click progression, upgrade prices, growth rates, and maximum levels. The browser game and simulator now read the same source of truth.
- Added manual interaction scenarios: a crate takes one board click to open and a matching pair takes two clicks to select/merge. Added daily five-minute sessions, continuous manual handling, and an optimistic auto-handler upper bound; generator taps and upgrade purchases are modelled separately.
- Fixed the previous unlimited fixed-price income-upgrade exploit. The four income levels now cost 300, 600, 1,200, and 2,400 coins and cap new saves at 2.0736×. Speed, tap, and capacity upgrades now have escalating prices, visible levels, and explicit `MAX` states; no-effect purchases are not offered.
- Preserved old-save compatibility: old upgrade levels are inferred from saved interval, click power, income multiplier, and capacity. Existing income multipliers are retained up to the old 1,000× load ceiling, while the old income upgrade is marked maxed so it cannot be purchased further.
- Simulation baseline: the scripted no-tap buyer first expands at 37.52 minutes and discovers Ruby at 91.02 minutes. All nine one-variable price-sensitivity candidates passed the provisional 20–60 minute first-expansion and 60–120 minute Ruby windows. These are design targets, not real-player analytics.
- Verified the merge-income invariant for every gem pair: two gems at rate R become one gem at rate 2R, preserving income exactly. This confirms merging is a space/progression action, not a currency exploit.
- Added a reproducible Node test suite and a dependency-free Chromium harness. Final test run: 11/11 economy tests passed; 28/28 browser checks passed, including 1440×900/1024×600 desktop and 390×844/320×568 mobile layouts, upgrade purchases/caps, old-save migration, crate opening/passive income, merges, board recovery, endgame messaging, and no browser runtime errors.
- Identified the expected 16-cell Ruby-era terminal ceiling: seven Rubies plus one of each lower gem tier can fill all cells with no merge available. The UI now explains that current content is complete; a future gem/content milestone must add another way to reclaim cells.


## 2026-12-26 — 30-day activity and purchase matrix results

- Added purchase-enabled counterparts for the 15-/30-minute daily, Monday/Wednesday/Friday, and weekend schedules so session duration and purchase participation can be compared independently.
- The 30-day live-control report shows no-buy profiles remain at eight cells because those scenarios intentionally never buy upgrades. Buyer profiles max all four upgrades; 15-minute daily play reaches Ruby, 30-minute daily play reaches the known content ceiling, three-day play reaches Sapphire, and weekend play reaches Emerald.
- Recorded exact baseline balances, active session totals, purchase spend, progression classifications, and interpretation caveats in the economy balance documentation. The optimizer winner remains close to the live control, so no live economy values were changed.

## 2026-12-27 — Adaptive pressure stabilization ablation

- Added a deterministic four-way, 30-day ablation of no stabilization, 6.25-percentage-point occupancy hysteresis only, a three-purchase-decision minimum hold only, and both mechanisms at the fixed 43.75% pressure threshold and original purchase orders.
- Evaluated all eight profiles and compared against current per-profile priorities, fixed-policy-037, adaptive-013, and pressure-refine-002. Reused the combined candidate as the pressure-refine-002 control for 56 unique profile simulations.
- All four candidates scored 950.22 with a worst-profile score of 910; all score and measured timing guards passed for both single-mechanism variants. The no-stabilizer variant reached 6.540% maximum profile switching and failed the 5% ceiling.
- Hysteresis-only reached 4.667% maximum switching (1.873pp better than no stabilization); minimum-hold-only reached 4.711% (1.829pp better). Both remained non-increasing in switch rate for every profile and preserved measured expansion/Ruby timing. The combined configuration reached 3.333%.
- The experiment therefore supports a simpler research recommendation using hysteresis alone; minimum hold is not required for the measured guards. This is research-only: no live economy or player-facing purchase behaviour was changed.


## 2026-12-27 — Hysteresis-only pressure robustness matrix

- Added a nine-candidate 3×3 sensitivity matrix for occupancy thresholds (40.625%, 43.75%, 46.875%) and hysteresis widths (3.125pp, 6.25pp, 9.375pp), with minimum mode hold disabled for every candidate.
- Expanded the standard eight-profile set with weekday-only, twice-weekly/slow-purchase, 60-minute daily-session, and tap-assisted 300-taps/minute stress profiles.
- Added hard score, expansion/Ruby timing, per-profile switch-rate, 5% ceiling, and local-neighbourhood robustness gates against the current, fixed, adaptive-013, pressure-refine-002, and no-hysteresis controls.
- Added deterministic tests, a README command, and a CI artifact upload. The experiment remains simulator-only; its measured outcome will be recorded after the full 30-day CI run.


## 2026-12-27 — Hysteresis-only pressure robustness result

- Completed the nine-candidate 3×3 threshold/hysteresis sensitivity matrix over 12 activity profiles (168 unique profile simulations including five controls).
- The expanded population included weekday-only, twice-weekly/slow-purchase, 60-minute daily-session, and 300-taps/minute tap-assisted stress profiles; calendar profiles ran 30 days and established continuous profiles retained their 24-hour horizons.
- Five of nine candidates passed all score, timing, per-profile switching, 5% ceiling, and meaningful-stability gates. The central 43.75% / 6.25pp hysteresis-only policy scored 949/1,000 (worst profile 910), with 4.667% maximum switching versus 7.865% with no hysteresis.
- The central policy and adjacent settings on both sensitivity axes passed, confirming local robustness. It remains a research-only recommendation; no live economy settings or player-facing behaviour changed.


## 2026-12-27 — Post-Ruby progression research harness

- Extended the deterministic economy simulator to accept an optional research gem catalog while preserving the default live ten-gem catalog and existing simulation defaults.
- Added a post-Ruby content-depth experiment comparing the current chain with +2, +4, and +6 provisional merge tiers across ten casual, regular, intensive, and automated activity profiles.
- Added deterministic tests for catalog validation, doubled-income merge progression, original discovery-time preservation, and no mutation of live gem/economy data.
- Added the research test and a 30-day JSON artifact to the `v1-next` CI workflow.
- The research uses placeholders only. No game economy settings, live gem definitions, player-facing behaviour, or save data were changed.


## 2026-12-27 — Post-Ruby content-depth experiment result

- Completed a 30-day, four-depth (+0/+2/+4/+6) comparison across ten casual, regular, intensive, and automated profiles (40 deterministic simulations).
- All original pre-Ruby discovery timestamps remained identical. The +4 candidate deferred 4 of 5 baseline content ceilings; +6 deferred all 5, but only the 300-taps/minute stress profile reached the sixth added tier.
- The five-minute daily no-purchase profile remained at the same recoverable eight-cell Sapphire stall at every depth, proving that extra content does not solve the casual board-recovery bottleneck.
- Recorded a significant earned-currency side effect: +4 raised total earned coins by 47.6%–473.5% in the continuous/manual/automated intensive profiles; +6 raised the explicit stress profile by 557.6%. All figures are simulator output, not player telemetry.
- Carry +4 forward as an initial content-depth research candidate, not a live design decision. Next investigate a bounded Crystal-Dust-powered board-recovery mechanic separately.
- No live economy values, gem definitions, save data, UI, or player-facing behaviour changed.


## 2026-12-27 — Crystal Dust reclamation research harness

- Added an opt-in simulator-only board-reclamation policy that consumes Dust to remove one gem only when the board is full and has no mergeable pair.
- Compared highest-tier and lowest-tier sacrifice strategies at 1- and 3-Dust costs; reclamation consumes a manual board action and is tracked separately from meaningful gem progression.
- Added simulator regression tests, an eight-profile 30-day research runner, and a dedicated CI JSON artifact.
- No live Dust spending, UI action, gem data, economy parameter, save format, or player-facing behaviour was changed.


## 2026-12-27 — Dust-funded board expansion pricing and affordability

- Extended the simulator's research-only Dust expansion policy with optional per-cell escalation and exact expansion cost histories; the default growth factor remains 1, preserving fixed-cost behavior.
- Expanded the price matrix to ten fixed costs (25–3,200 Dust), four escalating schedules, the current gem catalog, and the research-only +4 post-Ruby catalog.
- Added deterministic affordability coverage proving that all five 30-day casual/no-purchase controls can trigger a 247-Dust first expansion, but cannot trigger at 248 Dust.
- Both catalog studies confirm that successful policies recover the five casual board stalls and improve progression, while 248+ fixed costs cannot start the loop. Fixed 25 Dust minimizes the tested Dust sink; escalating and higher fixed costs produce the same progression in the measured scenarios.
- Added a 96-simulation purchase-impact study crossing three daily session lengths, four purchase priorities, four Dust expansion policies, and current/+4 catalogs.
- The purchase-impact study shows that Income/Speed-first players who defer Space can use Dust expansion to continue progression, but the additional coin income remains unspent after those existing upgrades are maxed. Space-first (or Income/Speed/Space) buyers max the existing 16-cell capacity with paid upgrades and do not trigger Dust expansion.
- Recorded both analyses and method caveats in `docs/ECONOMY_BALANCE.md`. All work is research-only; no live economy values, gem definitions, save format, browser UI, or player-facing behavior changed.


## 2026-12-27 — Intermediate Space-purchase and currency-management research harness

- Added tools/economy-space-currency-priority-research.mjs and deterministic tests.
- The 144-scenario matrix crosses three casual daily-session lengths, 12 purchase strategies, no-expansion/fixed-25-Dust policies, and current/+4 gem catalogs.
- Reused the existing reserveSpaceFraction purchase-policy behavior rather than changing simulator rules. Tested 0%, 25%, 50%, and 75% reserves, three priority orders, Tap before/after Space, and 0.25/1/2 purchase decisions per minute.
- Added per-upgrade purchase times, costs, levels, post-Income/Speed-cap spending, coin/Dust accounting checks, progression and board-pressure diagnostics, and matched Dust-expansion comparisons.
- Added the research test and a 30-day JSON artifact to the v1-next CI workflow. The experiment is research-only; no live game parameters or player-facing behavior changed.


## 2026-12-27 — Intermediate Space-purchase and currency-management results

- Completed the 144-scenario 30-day matrix across 12 priority/reserve/rate strategies, three casual schedules, no-expansion/fixed-25-Dust controls, and current/+4 catalogs.
- With Income/Speed purchases enabled but Space deferred, fixed-25-Dust expansion recovered all three daily casual profile stalls across both catalog depths and improved the highest gem. In the current catalog, the 5/15/30-minute profiles reached Emerald/Ruby/Ruby, while earning an additional 9.78M/101.68M/261.89M coins respectively.
- Every strategy that included paid Space finished all eight Space levels at capacity 16, with zero blocked-board time and no Dust expansion. Reserve fractions and purchase cadence changed timing and ending balances but did not create a stable partial paid-Space outcome.
- Captured Income/Speed cap timing and per-upgrade post-cap spend. Space absorbed 2.55M coins and Tap at most 64,820; even when all upgrades were maxed, 94.8%–99.2% of coins earned remained in the wallet across the three daily profiles.
- All 144 coin and Dust accounting checks reconciled; no non-finite scenarios were detected. No live economy values or player-facing behavior changed.
- Added an opt-in simulator purchase-policy max-level cap and a follow-up 216-scenario study to test exact paid Space caps of 0/1/2/4/6/8 levels with Dust expansion, three purchase priorities, three casual schedules, and current/+4 catalogs. This is research-only and leaves all existing behavior unchanged when no cap is supplied.


## 2026-12-27 — Fixed partial paid-Space / Dust-expansion results and progression metric correction

- Completed the 216-scenario 30-day fixed-level matrix across Space purchase caps 0/1/2/4/6/8, three purchase orders, three casual schedules, no-expansion/fixed-25-Dust controls, and current/+4 catalogs; all 216 coin and Dust accounting checks reconciled and no non-finite results occurred.
- Found hybrid outcomes that the reserve-only matrix could not express: for example, cap 2 plus 25 Dust reached Ruby for the 15-minute current-catalog schedule while leaving only 0.12 blocked minutes; cap 2 plus 100 Dust reached Ruby for the 30-minute current catalog with 0.47 blocked minutes.
- In the +4 catalog, the 30-minute profile reached Diamond at cap 2 plus 50 Dust in 24,481.17 minutes, versus 31,701.50 minutes with cap 4 and no Dust expansion. Caps 6 and 8 removed blocked time but reached only Ruby within the horizon.
- Corrected the research reports to distinguish the highest gem discovered historically (derived from the ordered catalog and firstDiscoveryMinutes) from the highest gem remaining on the board at the end. Comparisons and text tables now use the historical discovery milestone for progression.
- All work remains research-only. No live economy values, upgrade prices, browser UI, save data, or player-facing behavior changed.
