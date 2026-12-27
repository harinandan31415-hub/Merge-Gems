# Merge Gems — Automated Economy Balance

## Why this exists

Economy changes should be evaluated against repeatable simulations and regression tests, rather than requiring a developer to spend hours playing each candidate build. The simulator uses the same gem definitions, economy configuration, merge rules, income calculation, and upgrade-purchase code as the browser game.

This is a deterministic design model, not player telemetry. Its pacing targets are provisional design choices and should be revised if the intended game length or feel changes.

## Economic invariant

Every transition currently doubles the passive income rate:

`2 × coinsPerSecond(gem) = coinsPerSecond(nextGem)`

Therefore, merging two matching gems into the next species preserves total board income exactly. The merge is valuable because it frees a board cell and advances the Encyclopedia; it does not create money by itself. Income is tied to the number of opened Quartz-equivalent crates and the income-upgrade multiplier.

The regression suite checks this invariant for every transition and for bulk merges.

## Current tuning values

| Rule | Value |
| --- | ---: |
| Starting / maximum board capacity | 8 / 16 cells |
| Base / minimum crate interval | 30s / 9s |
| Generator progress per tap | 3.5% initially |
| Maximum generator progress per tap | 35% |
| Offline earnings and crate progression cap | 8 hours per absence |

| Upgrade | Base price | Price growth | Maximum levels | Total cost to max |
| --- | ---: | ---: | ---: | ---: |
| Quicker deliveries | 180 | ×1.65 | 8 | 14,941 |
| Gentle nudge | 120 | ×1.55 | 13 | 64,820 |
| Crystal knowledge | 300 | ×2 | 4 | 4,500 |
| Expand the workbench | 10,000 | ×2 | 8 | 2,550,000 |

Costs are rounded up to the next whole coin at each level. Speed bottoms out at 9 seconds; tap power tops out at 35%; income upgrades add 20% each and top out at a 2.0736× multiplier for new saves; board capacity tops out at 16 cells. Maxed upgrades display `MAX` and cannot be purchased again.

## Simulation method

Run:

```sh
node tools/economy-sim.mjs --hours 8
node tools/economy-sim.mjs --sweep --hours 2
node --test tools/economy-sim.test.mjs
```

The simulator advances in one-second steps and supports two interaction models:

- **Manual:** one board click opens one crate; a merge takes two board clicks (select one gem, then select its matching partner). The player can be active continuously or in a five-minute daily session. Generator taps are modelled separately.
- **Auto-handler upper bound:** all present crates are opened and all possible pairs are merged immediately. This intentionally optimistic mode shows the best plausible progression when board management never becomes a bottleneck.

Both modes model passive income, timed and tapped crate generation, the eight-hour offline cap, board capacity, upgrade effects and costs. Manual mode opens a waiting crate before selecting the lowest-tier available matching pair, making the handling rule reproducible. A deterministic purchase policy tries upgrades in a stated priority order. It is a repeatable comparison policy, not a claim that a perfect mathematical optimiser has been found.

The baseline purchase policies are:

- Daily buyer: 18 board clicks/minute during a five-minute daily session; tries space, speed, income, then tap; at most one purchase/minute.
- Continuous buyer without generator taps: auto-handler; tries speed, income, then space; at most six purchase attempts/minute.
- Continuous buyer with 30 generator taps/minute: auto-handler; tries speed, tap, income, then space; at most six purchase attempts/minute.
- Sensitivity sweep: same priority order as the continuous no-tap buyer, with six purchase attempts/minute.

The sensitivity sweep changes one upgrade's base price at a time, leaving all other values fixed. It checks the provisional target envelope of:

- First workbench expansion between 20 and 60 minutes.
- First Ruby discovery between 60 and 120 minutes under the continuous auto-handler buyer with no generator taps.

These windows are a starting point for a moderately paced prototype; they are not backed by analytics from real players.

## Baseline results (current candidate)

The following run uses eight simulated hours for continuous scenarios and seven simulated days for daily scenarios.

| Scenario | Highest gem | Crates | Capacity | Final coins | Interpretation |
| --- | --- | ---: | ---: | ---: | --- |
| Hands-off idle; never opens crates | None | 8 | 8 | 0 | Board fills after about four minutes; expected because unopened crates cannot earn income. |
| Daily casual; 5 minutes/day, 12 board clicks/min | Topaz | 89 | 8 | 1,175,469.6 | Manual crate-opening and two-click merging model; no purchases or generator taps. |
| Daily buyer; 5 minutes/day, 18 board clicks/min | Peridot | 167 | 16 | 1,189,937.7 | Buys upgrades during sessions; offline income is capped at eight hours per absence. |
| Continuous manual; 30 board clicks/min | Sapphire | 255 | 8 | 763,596.24 | Board management is sufficient to reach the eight-cell binary limit, then stalls without expansion. |
| Continuous auto-handler; no upgrades | Sapphire | 255 | 8 | 763,776 | Ideal crate handling still reaches the same eight-cell capacity limit. |
| Continuous auto-handler buyer; no generator taps | Ruby | 3,105 | 16 | 8,227,007.95 | Ruby appears at 91.02 minutes; first board expansion is purchased at 37.52 minutes. |
| Continuous auto-handler buyer; 30 generator taps/min | Ruby | 4,095 | 16 | 18,148,086.67 | Faster progression reaches the current 16-cell endgame ceiling later in the run. |
| Auto-handler stress; 300 generator taps/min | Ruby | 4,095 | 16 | 23,829,398.35 | Deliberate high-input stress case, not a representative player profile. |

The scripted no-tap buyer's first-discovery timeline is Quartz 0.50m, Amethyst 1.00m, Citrine 2.00m, Rose Quartz 4.00m, Garnet 7.55m, Peridot 13.23m, Topaz 21.95m, Sapphire 33.42m, Emerald 52.62m, and Ruby 91.02m.

The daily and manual scenarios are approximations of player activity. They make click rate explicit, but they cannot reproduce attention, hesitation, device latency, or whether someone chooses to open a crate rather than merge. The auto-handler results are upper bounds, not realistic promises.

## Sensitivity check

The nine one-variable price candidates all remain inside the provisional target windows:

| Parameter | Tested base prices | First expansion range | Ruby discovery range | Result |
| --- | --- | --- | --- | --- |
| Workbench expansion | 5,000 / 10,000 / 20,000 | 32.02–41.52 min | 91.02–91.18 min | 3/3 pass |
| Crate speed | 120 / 180 / 300 | 33.68–43.52 min | 88.97–94.32 min | 3/3 pass |
| Income multiplier | 200 / 300 / 500 | 36.02–39.85 min | 90.50–91.45 min | 3/3 pass |

This suggests that the chosen middle values are not fragile to small price changes in the tested range. It does not prove that all combinations or all player styles are balanced.

## Multi-variable optimizer

The one-variable sensitivity sweep is retained as a quick regression check. For interactions between settings, use the seeded multi-variable optimizer:

```sh
node tools/economy-optimize.mjs --count 24 --seed 20261226 --hours 2 --days 7 --refine 3 --refine-step 0.06
```

The optimizer always includes the current branch configuration as a baseline, then generates a reproducible Latin-hypercube sample across 12 bounded dimensions: base crate interval, starting generator tap strength, and the cost, growth, and effect parameters for speed and tap upgrades plus the cost and growth parameters for income and workbench upgrades. The search bounds include the live baseline values. Price dimensions use logarithmic sampling; interval and effect dimensions use linear sampling. The default run evaluates 24 coarse candidates plus the baseline, then refines the three highest-ranked structurally valid candidates with bounded one-parameter-at-a-time neighbours. At a 0.06 step fraction, each parent produces up to 24 nearby candidates (both directions across 12 dimensions), giving up to 97 configurations total. Use `--refine 0` to disable the second stage, or `--count 0 --refine 1` for a quick baseline-neighbour experiment.

Every candidate is run through the same seven deterministic profiles: daily casual, daily buyer, continuous manual without purchases, continuous manual buyer, auto-handler buyer without taps, auto-handler buyer with 30 taps/minute, and a 300-taps/minute stress case. The two daily profiles run for seven days by default; continuous profiles run for two hours. `--hours` and `--days` adjust those shared horizons. No random events are currently used by the simulator; the seed controls candidate sampling so that comparisons can be reproduced exactly.

The scoring report is deliberately inspectable and separates two scores. The compliance score (0–1,000) applies explicit penalties to failed constraints; passing candidates rank ahead of failures. A separate quality score (0–1,000) breaks ties between candidates that satisfy the hard constraints. It rewards closeness to the 40-minute expansion and 90-minute Ruby pacing targets, reasonable progression across casual/daily/manual buyers, a roughly 10-minute manual-versus-auto Ruby gap, and actual upgrade usefulness. Its component scores are included in each result so the ranking can be audited. The stress guardrail is normalized by simulation hours and limits the 300-taps/minute stress profile to 4,000,000 coins earned per simulated hour; this is a provisional design guardrail, not player telemetry. Board-lock evaluation now covers continuous manual buyer, no-tap auto buyer, and high-input stress profiles. A prolonged full-board lock below maximum capacity is a recoverable progression stall and fails the candidate. A prolonged lock at maximum capacity is instead recorded as the known content ceiling, so the optimizer does not incorrectly punish an economy configuration for the missing post-Ruby content mechanic. Every candidate includes per-profile results, score deductions, board-lock classifications, the proposed economy configuration, and its parameter values.

The best candidate is written to `tools/reports/economy-optimizer-best.json` (override with `--out path`). The generated report is ignored by Git so it remains a local review artifact. **Nothing is applied automatically:** copy an explicitly reviewed configuration into `src/js/data/economy.js` only as a separate deliberate balance change. The search is a constrained candidate-ranking tool, not a claim that its score captures every aspect of player experience. The refinement stage perturbs one parameter at a time around the current elite candidates; it is a local neighbourhood search, not a proof of a global optimum.

The optimizer intentionally keeps the known full-Ruby-era capacity ceiling visible as a content limit. It must not try to solve that issue merely by changing prices; that still requires a deliberate content or board-clearing design decision.

## Save compatibility

The old save loader already capped the persisted income multiplier at 1,000×. Migration preserves the value existing players had earned up to that previous ceiling, infers their existing upgrade levels, and marks the old unlimited income-upgrade tier as maxed. This avoids silently removing a legacy player's income while preventing further fixed-price purchases. New saves use the finite 2.0736× cap.

Old gem `level` values continue to migrate into the distinct-gem progression; they do not become a strength stat.

## Known design limit: full Ruby-era board

With the current ten-gem chain, a 16-cell board can eventually contain seven Rubies and one of each lower species. There is then no mergeable pair and no capacity upgrade left. The UI now reports that the collection is complete for the current content instead of recommending an unavailable expansion.

This is a real content ceiling, not an economy-price problem. A future milestone must extend the endgame with additional gem tiers, a recycling/selling action, or another meaningful way to reclaim cells. The prototype intentionally does not invent that mechanic as part of the economy pass.

## Reproducible browser and regression checks

Run:

```sh
node tools/browser-qa.mjs
node --test tools/economy-sim.test.mjs
```

The Chromium harness exercises the actual repository HTML, CSS and JavaScript source in an isolated browser document. It checks desktop and mobile overflow, upgrade prices/purchases/caps, legacy migration, crate opening and passive income, merging, full-board recovery, the maximum-capacity message, and browser errors. It has no npm package dependency; set `CHROME_BIN` if Chromium is not on `PATH`.


## Long-horizon economy evaluation

The multi-variable optimizer still performs the bounded 2-hour continuous and 7-day daily search used for efficient candidate ranking. A separate long-horizon pass now evaluates the current live economy as an immutable control alongside the top two unique passing optimizer candidates. It does not tune or apply economy values.

Run it after generating an optimizer report:

    node tools/economy-optimize.mjs --count 24 --seed 20261226 --hours 2 --days 7 --refine 3 --refine-step 0.06 --out tools/reports/economy-optimizer-best.json
    node tools/economy-long-horizon.mjs --input tools/reports/economy-optimizer-best.json --days 30 --candidates 2 --out tools/reports/economy-long-horizon.json

The long-horizon runner executes each candidate/profile once and records cumulative snapshots at 8 hours, 24 hours, 3 days, 7 days, 14 days, and 30 days when the profile reaches those checkpoints. The profile set includes hands-off idle, daily five-minute casual play, daily five-minute buying, continuous manual play, continuous manual buying, no-tap auto handling, tap-assisted auto handling, and the existing 300-taps/minute stress case. Daily profiles run for the selected number of days; continuous interaction profiles run for 24 hours and the stress case runs for 8 hours.

The JSON report includes exact purchase simulation seconds, purchase costs and levels, before/after upgrade effects, cumulative coins earned and spent, current and peak balances, upgrade levels and next costs at each horizon, first-discovery timestamps, gem counts, board occupancy/capacity pressure, blocked-board timing and streaks, and final progression state. The board-lock diagnostic distinguishes a recoverable stall below maximum capacity from the known maximum-capacity no-pair content ceiling. The existing 4,000,000 coins per simulated hour stress guardrail is only applied to the explicit stress profile; normal profiles are reported rather than judged against an invented economy target.

The long-horizon report is a diagnostic comparison, not a second optimizer score. Its candidate selection is deterministic, the live economy is always included, and repeated runs with the same optimizer report and options produce the same JSON. The CI workflow runs this evaluation for the baseline and the top two passing candidates, then uploads the full JSON report as a separate artifact.


## Activity-sensitive progression diagnostics

The long-horizon evaluator compares 5-, 15-, and 30-minute daily sessions, three 15-minute sessions per week (Monday/Wednesday/Friday), and 30-minute weekend sessions (Saturday/Sunday), alongside buyers, continuous manual profiles, and auto-handler upper bounds. Weekday schedules repeat every seven simulated days, beginning with weekday index 0. They are deterministic comparison profiles, not assumptions about real player populations.

Each profile reports session count, active minutes, offline-processed hours, and time excluded by the eight-hour offline cap. The session schedule supports selected weekdays and an optional start hour. Duplicate or invalid weekday indices and sessions extending past midnight are rejected.

Progress diagnostics distinguish `awaiting-player-interaction`, `recoverable-board-stall`, `known-content-ceiling`, `progression-stalled`, `upgrades-exhausted`, and `progressing`. They also report the last meaningful progression time, the first time all upgrades were maxed, and elapsed time between discoveries. Opening crates and merging gems count as board progress; selecting a gem is interaction but not completed progression. Passive coin accrual alone is not considered gem progression.

These are diagnostic classifications only. They do not change upgrade costs, award automatic expansions, or reinterpret the known Ruby-era content ceiling as an economy-price failure.


The 12-hour prolonged-stall threshold is measured in accumulated active playtime since meaningful progress, not wall-clock time. Normal overnight or weekly absences therefore cannot falsely trigger a progression-stall or upgrade-exhaustion diagnosis. Wall-clock discovery gaps and offline-cap utilization remain separately visible.


For a controlled comparison of play duration versus spending behaviour, purchase-enabled variants mirror the 15- and 30-minute daily, Monday/Wednesday/Friday, and weekend sessions. These use the same manual interaction rate and upgrade priority order as the five-minute daily buyer. Comparing each buyer with its no-purchase counterpart helps isolate whether progression changes are due to more active play or simply buying the available upgrades.


## 30-day activity and purchase-policy results

The December 26, 2026 CI report evaluated the current live economy as the control for 30 simulated days. Amounts below are deterministic simulation outputs, not player telemetry. The five no-purchase profiles deliberately have no upgrade purchase policy; do not read their results as evidence that a player who has coins should avoid buying upgrades. All buyer profiles use the same manual rate (18 board actions/minute), the same priority order (space, speed, income, tap), and at most one purchase/minute during an active session.

| Control profile | Active play | Sessions | Highest gem | Final capacity | Ending coins | Upgrade spend | Board result |
| --- | ---: | ---: | --- | ---: | ---: | ---: | --- |
| No-buy: 5 min daily | 150 min | 30 | Sapphire | 8 | 17,759,916.60 | 0 | Recoverable stall |
| No-buy: 15 min daily | 450 min | 30 | Sapphire | 8 | 23,965,419.60 | 0 | Recoverable stall |
| No-buy: 30 min daily | 900 min | 30 | Sapphire | 8 | 26,537,078.40 | 0 | Recoverable stall |
| No-buy: 15 min, Mon/Wed/Fri | 195 min | 13 | Sapphire | 8 | 8,515,479.60 | 0 | Recoverable stall |
| No-buy: 30 min, weekends | 240 min | 8 | Sapphire | 8 | 6,043,932.60 | 0 | Recoverable stall |
| Buyer: 5 min daily | 150 min | 30 | Sapphire | 16 | 83,400,554.86 | 2,634,261 | Progressing |
| Buyer: 15 min daily | 450 min | 30 | Ruby | 16 | 266,618,171.21 | 2,634,261 | Progressing |
| Buyer: 30 min daily | 900 min | 30 | Ruby | 16 | 545,470,129.15 | 2,634,261 | Known content ceiling |
| Buyer: 15 min, Mon/Wed/Fri | 195 min | 13 | Sapphire | 16 | 47,036,332.75 | 2,634,261 | Progressing |
| Buyer: 30 min, weekends | 240 min | 8 | Emerald | 16 | 38,907,290.01 | 2,634,261 | Progressing |

Every buyer profile reached all four upgrade caps during the 30-day run. Approximate first-all-upgrades-maxed times were 7.0 simulated days for the five-minute daily buyer, 4.0 days for the 15-minute daily buyer, 2.0 days for the 30-minute daily buyer, 9.0 days for the three-day buyer, and 12.0 days for the weekend buyer.

The weekday schedule begins on weekday index 0 (Monday) and repeats every seven days. Therefore, a 30-day run contains 13 Monday/Wednesday/Friday sessions and 8 weekend sessions. The 14-day unit tests independently verify complete two-week totals of 6 and 4 sessions.

Interpretation:

- Session duration alone does not expand the board in no-buy profiles because they deliberately never purchase the workbench upgrade. They accumulate coins but remain at eight cells.
- Purchase participation materially changes progression. The 15-minute daily buyer reaches Ruby by day 30; the 30-minute daily buyer reaches Ruby and then the known maximum-capacity content ceiling.
- Less frequent buyer schedules still max the upgrades, but have not reached Ruby by day 30: the three-day buyer is at Sapphire and the weekend buyer at Emerald.
- The five-minute daily buyer reaches Sapphire by day 30 and remains progression-active between scheduled sessions. The active-time stall metric correctly ignores normal overnight absences.

The refined optimizer winner remains very close to the live control across this activity matrix. These results improve diagnosis but do not justify applying a different economy configuration. The live game economy remains unchanged.

## Automated upgrade purchase-strategy research

The purchase-policy optimizer searches player purchase behaviour independently of the economy optimizer. It does not alter upgrade prices, effects, generator rates, the live economy module, or the current economy control.

Run:

    node tools/economy-policy-optimize.mjs --coarse-days 7 --days 30 --finalists 4

The bounded search evaluates all 24 permutations of the four upgrade priorities (space, speed, income, and tap) at three workbench-reserve fractions (0%, 50%, and 100%). The reserve is calculated from the price of the next space level at the current level. Before buying a non-space upgrade, the policy checks whether the remaining balance would still cover the configured fraction of that next expansion cost. The reserve automatically becomes zero after the workbench reaches maximum capacity.

A coarse deterministic screen compares the policies against six purchase-enabled activity profiles: five-minute daily buyers, 30-minute daily buyers, Monday/Wednesday/Friday buyers, weekend buyers, the no-tap auto-handler, and the tap-assisted auto-handler. The daily profiles are screened over three days, weekly profiles over at least seven days, and continuous profiles over 24 hours. The strongest candidates then receive a separate final evaluation against eight profiles, including the 15-minute daily and continuous manual buyers, over the requested long horizon.

The strategy score is separate from economy-configuration compliance. It combines progression (450 points), workbench capacity (175), recoverability of below-capacity board stalls (175), coverage of profile-relevant upgrades (100), and purchase efficiency (100). A generator-tap upgrade is eligible only when a profile actually uses generator taps; manual board clicks do not use tap power. For each profile, purchase efficiency is the share of upgrade spending applied to eligible upgrades, so buying unused tap levels counts as waste rather than progress. The current fixed-priority control is evaluated exactly as it exists, including any irrelevant purchases. Cross-profile ranking uses 65% of the mean profile score and 35% of the weakest profile score, reducing the chance that a policy wins by overfitting one play pattern. This is a deterministic design model, not player telemetry or proof of a globally optimal human strategy.

The JSON report includes the immutable economy fingerprint, exact purchase events and times, reserve skips, first expansion and Ruby timings, discovery timelines, eligible upgrade IDs, upgrade levels, first profile-relevant-upgrades-maxed time, separate all-game-upgrades-maxed time, last purchase time, stop reason, progression after maxing, currency flows, irrelevant spend, purchase efficiency, board-lock diagnostics, checkpoints, and the best policy observed for each activity profile. Candidate policies stop buying once all profile-relevant upgrades reach their existing caps; in a no-tap profile, tap remains explicitly ineligible rather than being falsely reported as unfinished progression. The control still records the current live purchase policy unchanged. No upgrade can be bought beyond its hard cap, and the live game's policy is not modified.

The current per-profile fixed-priority policies are retained as the control. A better-scoring policy is a research recommendation only; neither the optimizer nor CI applies it to the live game's economy or purchase behaviour.


## Adaptive, board-pressure-aware purchase strategies

The adaptive optimizer extends fixed purchase priorities with a state-aware switch between two orderings. It uses the normal priority order while occupied cells remain below a configured fraction of unlocked capacity. At or above that threshold, it switches to a capacity-first, high-pressure order. A completely full board without a mergeable pair activates the pressure order even when the configured threshold is 100%. Because the threshold is relative to current capacity, it remains meaningful after expansions.

The deterministic search evaluates 48 bounded policies: two normal orders, two workbench-first pressure orders, four occupancy thresholds (62.5%, 75%, 87.5%, and 100%), and three expansion-reserve fractions (0%, 50%, and 100%). The coarse search uses the same six purchase-enabled profiles as the fixed-policy optimizer; the strongest candidates receive a 30-day evaluation across eight profiles.

Each adaptive purchase event records the active mode and the board occupancy ratio at purchase. The report compares progression quality and first-expansion/Ruby timing against policy-037, the strongest fixed-policy reference from the previous search. Timing is used only as a tie-breaker. An adaptive policy cannot be recommended if its final robust multi-profile quality score is lower than policy-037, even if its timing is faster.

The adaptive policy changes only simulator purchase ordering. It does not change board rules, crate generation, upgrade costs/effects, passive income, or the live game's purchase behaviour. A recommendation is not automatically applied.


## Contextual adaptive purchase-policy research

The next strategy search extends the first board-pressure switch without changing any game-economy values. It evaluates 48 bounded policies with five signals and guardrails:

- **Capacity and occupancy:** board pressure is measured as occupied cells divided by current capacity, so the trigger remains meaningful after expansion.
- **Session frequency:** scheduled-session profiles are classified by their configured active minutes per simulated week. Continuous profiles do not get misclassified as casual sessions.
- **Generator taps:** tap-intensive mode is considered only when the profile's configured generator-tap rate meets the candidate threshold. Profiles with no taps continue to exclude tap upgrades from eligible spending.
- **Affordability:** expansion-ready mode can activate only when the next workbench level is currently affordable and occupancy has reached its own threshold. The simulator continues to check every upgrade's live affordability before purchase.
- **Switch stability:** occupancy hysteresis, a minimum number of purchase decisions between mode changes, and explicit switch telemetry discourage mode flapping. A blocked full board can override the hold as an emergency pressure state.

Mode precedence is blocked/high occupancy, affordable expansion under occupancy pressure, tap-intensive activity, low weekly session activity, then normal priority. The optimizer varies pressure threshold (62.5% or 75%), expansion threshold (50% or 62.5%), tap threshold (15 or 60 taps/minute), low-frequency weekly active-time cutoff (60 or 120 minutes), and mode hold (1, 3, or 5 purchase decisions). Each candidate uses explicit normal, pressure, expansion, low-frequency, and tap-intensive upgrade orders.

The contextual optimizer compares every finalist across the same eight 30-day profiles against three controls: current per-profile purchase priorities, fixed-policy-037, and adaptive-013. A recommendation must meet all of these gates:

1. Aggregate quality is no lower than both fixed-policy-037 and adaptive-013.
2. No final player-profile quality score is lower than the best result among the current, fixed, and adaptive-013 controls for that profile.
3. Every profile's observed policy-mode switch rate is no greater than 5% of purchase decisions.
4. The result demonstrates a meaningful quality or robust timing improvement over adaptive-013.

The report includes per-profile mode decision counts, switch counts/rates, mode counts, switch events, and score guard results. A failed gate blocks a recommendation; the best observed candidate remains research-only. The current economy fingerprint is recorded and the economyConfigurationOptimized and liveEconomyMutated flags remain false. These profiles are deterministic design scenarios, not actual player telemetry. No live upgrade order, economy value, or browser-game behaviour is changed by this search.


### 2026-12-27 contextual search result

The completed CI search screened 48 contextual policies over seven days and six profiles (306 coarse simulations), then evaluated four finalists over 30 days and eight profiles (56 final simulations including the three controls). The best finalist was contextual-033: 75% board-pressure threshold, 50% expansion-ready occupancy threshold, tap-intensive mode at 60 taps/minute, low-frequency cutoff of 60 weekly active minutes, 6.25 percentage-point occupancy hysteresis, and a five-purchase-decision minimum mode hold.

The best contextual quality score was 950.22/1000, exactly tying both fixed-policy-037 and adaptive-013. All eight profile quality guards passed with scores identical to adaptive-013, and the maximum profile switch rate was 2.667%, below the 5% limit. However, the robust timing gain against adaptive-013 was -0.03314 (mean -0.00637; worst -0.08284). The 30-minute daily profile reached Ruby at 18,739.17 minutes versus 17,305.50 minutes for adaptive-013, about 23.9 hours later. Thus the meaningful-improvement gate failed and the report produced no recommendation. The contextual policy remains research-only; no game-economy or live purchase configuration was changed.


## Adaptive board-pressure threshold refinement

The contextual-policy evaluation identified a specific timing sensitivity in the 30-minute daily buyer: adaptive-013 switched into high-pressure mode on the earlier purchase decision at a 62.5% occupancy threshold, while the 75% contextual threshold switched two decisions later. That small first-session difference corresponded to a roughly 23.9-hour Ruby delay for the daily extended buyer, despite equal quality scores.

The next isolated experiment refines that trigger rather than adding more policy modes. It evaluates every combination of four pressure thresholds (43.75%, 50%, 56.25%, and 62.5%) and two pressure-mode orders (space → speed → income → tap; space → income → speed → tap). This yields eight candidates, all evaluated over 30 days across the same eight player profiles. The existing adaptive-013, fixed-policy-037, and current per-profile policies are re-simulated as controls in the same report.

The ranking reports aggregate quality, robust expansion/Ruby timing, daily 30-minute buyer Ruby timing, and profile mode-switch rates. A recommendation requires aggregate and every per-profile score to avoid regression against the three controls; every measured first-expansion and Ruby timing must avoid regression against adaptive-013; all profile switch rates must remain at or below 5%; and the candidate must show a meaningful aggregate quality or robust timing improvement. This timing guard is intentionally stricter than a score-only guard because the previous contextual result showed that identical quality scores can conceal a one-session progression delay.

The threshold refinement is simulator-only. It does not change any economy values, the live purchase order, or game behaviour. Every candidate and control records the same immutable economy rules fingerprint; the report's economyConfigurationOptimized and liveEconomyMutated fields remain false.


### Switch-stabilized pressure-threshold refinement

The first eight-candidate threshold/order sweep confirmed that the original 62.5% pressure threshold with the space → speed → income → tap order retained the best observed daily extended-buyer Ruby time (17,305.50 minutes), but its maximum profile switch rate was 6.054%, above the 5% stability ceiling. Lower thresholds increased the maximum switch rate to 6.54%–7.512% without improving Ruby timing. The alternate space → income → speed → tap order delayed daily extended-buyer Ruby to 18,739.28 minutes (about 23.9 hours later), so it failed the timing guard.

This identified a missing experiment dimension: switch stability must be tested independently of the extra contextual purchase modes. The simulator now accepts occupancy hysteresis and minimum mode hold by themselves, without requiring expansion/session/tap-specific orders. The refinement search evaluates 16 full 30-day candidates: the same four pressure thresholds and two pressure orders, each with either no added stability controls or 6.25-percentage-point hysteresis plus a three-purchase-decision hold.

A recommendation requires aggregate and every profile score to avoid regression against current priorities, fixed-policy-037, and adaptive-013; every measured expansion/Ruby time to avoid regression against adaptive-013; every profile switch rate to stay at or below 5%; and a meaningful quality, timing, or at least one-percentage-point worst-profile switch-rate improvement. This is intentionally stricter than a score-only comparison because equal quality scores can conceal meaningful switching or progression differences. The experiment remains simulator-only and never mutates game economy or live purchase settings.


### Stabilized refinement result and candidate-selection correction

The first 16-candidate report found that the stabilized original pressure order (6.25 percentage-point hysteresis, three-purchase-decision hold) preserves the daily extended-buyer Ruby discovery time at 17,305.50 minutes, exactly matching adaptive-013, while reducing maximum profile switching from 6.054% to 3.333%. Its quality score remains 950.22, tying fixed-policy-037 and adaptive-013. This is a 2.721-percentage-point switch-rate reduction with no measured score or timing regression.

The raw report ranking initially chose an alternate pressure order with a slightly lower maximum switch rate (2.512%), but that order delays daily extended-buyer Ruby to 18,739.28 minutes. The report therefore initially withheld a recommendation because the raw top candidate failed the timing guard even though other candidates passed every gate. Candidate selection has been corrected: qualified candidates that satisfy every hard non-regression and switch-limit gate now rank ahead of ineligible candidates, with score and switch-rate comparisons applied within each group. A new regression test protects this exact case.

The corrected 30-day report recommends candidate pressure-refine-002: 43.75% occupancy threshold, space → speed → income → tap pressure order, 6.25-percentage-point occupancy hysteresis, and a three-purchase-decision minimum hold. Its quality score is 950.22/1000, matching fixed-policy-037 and adaptive-013. All eight profile scores and every measured first-expansion/Ruby time avoid regression against the controls. Maximum profile mode-switch rate falls from 6.054% to 3.333%, a 2.721-percentage-point improvement. Four of the 16 candidates passed every gate.

The first raw ranking had placed a different, faster-switching candidate first even though it delayed daily Ruby by about 23.9 hours. Candidate selection now ranks hard-gate-qualified strategies before candidates that fail profile timing, and a regression test protects that behaviour. The recommendation is research-only and is not applied to the live game. No economy values, purchase rules, or player-facing behaviour have been changed.


### Hysteresis and minimum-hold ablation

A follow-up controlled ablation isolated the two stabilization mechanisms at the already selected 43.75% occupancy threshold and the original normal/pressure purchase orders. It compared four variants: no added stabilization, 6.25-percentage-point hysteresis only, a three-purchase-decision minimum hold only, and both mechanisms together. All four candidates were evaluated for 30 simulated days across all eight purchase-enabled profiles. The current, fixed-policy-037, adaptive-013, and pressure-refine-002 controls were evaluated on the same economy rules and horizon. The combined candidate was reused as the pressure-refine-002 control, giving 56 unique profile simulations.

The aggregate quality score was 950.22/1,000 for every candidate and control except the current control (948.16); the worst-profile score was 910 for all four candidates, fixed-policy-037, adaptive-013, and pressure-refine-002. Every candidate passed aggregate and per-profile score guards against all four controls. Every measured first-expansion and Ruby timing was no later than the reference under fixed-policy-037, adaptive-013, and pressure-refine-002; some candidates were earlier than fixed-policy-037 on dailyBuyer expansion, dailyBuyer15 expansion, and dailyBuyer30 Ruby discovery. The current per-profile-priority control remained part of the score comparison, but not the timing guard, to preserve the established adaptive-policy timing baseline. The eight-profile timing observations were identical across the four candidate variants.

| Stabilization | Quality | Worst profile | Maximum profile switch rate | Reduction from neither | Hard guards |
| --- | ---: | ---: | ---: | ---: | --- |
| Neither | 950.22 | 910 | 6.540% | — | Fails 5% switch limit |
| Hysteresis only (6.25pp) | 950.22 | 910 | 4.667% | 1.873pp | Pass |
| Minimum hold only (3 decisions) | 950.22 | 910 | 4.711% | 1.829pp | Pass |
| Both mechanisms | 950.22 | 910 | 3.333% | 3.207pp | Pass |

Both single-mechanism candidates also kept every individual profile's switch rate at or below the no-stabilizer rate and below the 5% ceiling. Each improved the worst-profile switch rate by more than the required one percentage point without changing any measured expansion or Ruby timing. Hysteresis-only was the preferred simplification: it had the lower maximum switch rate of the two single-mechanism options (4.667% versus 4.711%). Minimum hold alone also passed, so the evidence shows that neither mechanism is individually indispensable; one is sufficient. The combined mechanism produces a lower switch rate (3.333%) but its extra minimum-hold control is not needed to satisfy the stated guards.

This result is a research recommendation only. Hysteresis-only replaces the combined pair in the proposed experimental policy, but no live gameplay economy, purchase configuration, or player-facing behaviour was changed. The simulator records `economyConfigurationOptimized: false` and `liveEconomyMutated: false`.


### Hysteresis-only robustness and sensitivity follow-up

The previous four-way ablation found that hysteresis alone met the measured score, timing, and switching guards across the eight standard purchase profiles. The next validation isolates whether that conclusion survives a broader activity mix and nearby policy parameters. It evaluates a 3×3 grid: pressure thresholds of 40.625%, 43.75%, and 46.875%, crossed with hysteresis widths of 3.125, 6.25, and 9.375 percentage points. All nine candidates use the same normal and high-pressure purchase orders and omit minimum mode hold.

The profile set retains the eight standard purchase profiles and adds weekday-only sessions, twice-weekly sessions with a slower purchase cadence, a 60-minute daily session, and a 300-taps/minute tap-assisted stress session. Session-based profiles run over the full configured calendar horizon; the three existing continuous activity controls retain their established 24-hour horizon so comparisons remain aligned with those reference scenarios.

Candidates are compared with current per-profile priorities, fixed-policy-037, adaptive-013, pressure-refine-002, and a no-hysteresis baseline. Score guards cover all five controls; measured expansion/Ruby timing guards cover fixed-policy-037, adaptive-013, pressure-refine-002, and the no-hysteresis baseline. Every candidate must keep all profile switch rates at or below 5%, avoid increasing any profile's switch rate relative to no hysteresis, and reduce the maximum profile switch rate by at least one percentage point. Local robustness requires the central 43.75% / 6.25pp configuration and at least one adjacent setting on each sensitivity axis to pass every guard.

This is a simulator-only stress test. It does not alter live economy rules, purchase settings, or player-facing game behaviour.


### Hysteresis-only expanded-profile robustness result

The follow-up robustness experiment tested nine hysteresis-only policies in a complete 3×3 grid: pressure thresholds of 40.625%, 43.75%, and 46.875%, crossed with hysteresis widths of 3.125pp, 6.25pp, and 9.375pp. Every candidate retained the original Income → Space → Speed → Tap normal order and Space → Speed → Income → Tap pressure order, with minimum mode hold omitted.

The evaluation retained the eight standard purchase profiles and added four distinct activity patterns: a 12-minute weekday-only buyer (Monday–Friday), a 20-minute twice-weekly buyer with a half-purchase-per-minute cadence, a 60-minute daily-session buyer, and a 10-minute daily tap-assisted stress buyer at 300 generator taps/minute. All nine calendar-session profiles ran the full 30 simulated days. The three established continuous buyer profiles retained their existing 24-hour horizons so their scenario definitions remained comparable. Five controls were evaluated on the same economy fingerprint: current per-profile priorities, fixed-policy-037, adaptive-013, pressure-refine-002, and no hysteresis at 43.75%. The 9 candidates plus 5 controls across 12 profiles required 168 unique simulations.

The central hysteresis-only policy (43.75% threshold, 6.25pp hysteresis) scored 949/1,000 with a worst-profile score of 910. It matched the fixed-policy-037, adaptive-013, and pressure-refine-002 aggregate and profile-score baselines under the expanded 12-profile scoring population; every measured first-expansion and Ruby timing was no later than the fixed, adaptive-013, pressure-refine-002, or no-hysteresis controls. (The 949 score uses the expanded profile set and is not directly comparable to the earlier 950.22 eight-profile score.) Its maximum profile switch rate was 4.667%, versus 7.865% with no hysteresis. All 12 profile switch rates were lower than or equal to their no-hysteresis values, including the new tap-stress and unusual-session patterns.

| Threshold | Hysteresis | Quality | Worst profile | Maximum switch rate | Score guard | Timing guard | 5% limit | Eligible |
| ---: | ---: | ---: | ---: | ---: | --- | --- | --- | --- |
| 40.625% | 3.125pp | 949 | 910 | 5.000% | Pass | Pass | Pass | Yes |
| 40.625% | 6.25pp | 949 | 910 | 4.667% | Pass | Pass | Pass | Yes |
| 40.625% | 9.375pp | 949 | 910 | 6.000% | Pass | Pass | Fail | No |
| 43.75% | 3.125pp | 949 | 910 | 6.054% | Pass | Pass | Fail | No |
| 43.75% | 6.25pp | 949 | 910 | 4.667% | Pass | Pass | Pass | Yes |
| 43.75% | 9.375pp | 949 | 910 | 4.667% | Pass | Pass | Pass | Yes |
| 46.875% | 3.125pp | 949 | 910 | 7.865% | Pass | Pass | Fail | No |
| 46.875% | 6.25pp | 949 | 910 | 5.618% | Pass | Pass | Fail | No |
| 46.875% | 9.375pp | 949 | 910 | 4.667% | Pass | Pass | Pass | Yes |

Five of nine candidates passed all hard and meaningful-stability gates. The central configuration and at least one adjacent threshold setting and one adjacent hysteresis-width setting passed, so the predeclared local-robustness check passed. The recommendation remains the central 43.75% / 6.25pp hysteresis-only policy with no minimum mode hold; it is a research recommendation, not a live configuration change.

For the central policy, the per-profile switch rates (no hysteresis → hysteresis-only) were: dailyBuyer 6.000% → 4.667%; dailyBuyer15 2.000% → 1.111%; dailyBuyer30 0.556% → 0.111%; threeDayBuyer 4.615% → 2.564%; weekendBuyer 2.917% → 1.250%; manualBuyer 2.280% → 0.567%; autoBuyer 6.540% → 3.299%; autoTapBuyer 3.160% → 1.447%; weekdayBuyer 2.652% → 1.894%; twiceWeeklyBuyer 7.865% → 1.124%; dailyLongSessionBuyer 0.278% → 0.056%; tapStressSessionBuyer 5.000% → 4.333%.

The report records `economyConfigurationOptimized: false` and `liveEconomyMutated: false`. No game economy values, live purchase settings, or player-facing behaviours were changed.


## Post-Ruby progression-extension research

The current Ruby-era no-pair ceiling is a content-depth problem. The progression research runner evaluates a simulator-only continuation of Ruby by +2, +4, or +6 provisional gem tiers, against the current ten-gem chain as a zero-extension control.

Run:

    node tools/economy-progression-research.mjs --days 30

The experiment reuses the economy simulator's crate, merge, income, upgrade, offline-cap, board-capacity, and manual/automatic interaction mechanics. It evaluates ten activity profiles: 5-minute casual play, 5-, 15-, and 30-minute daily buyers, three-day and weekend buyers, continuous manual buying, auto-handler buying, tap-assisted auto handling, and high-input stress. Each candidate is measured over the same horizons and activity assumptions.

Only research gem definitions are extended. The 16-cell board, prices, upgrade limits, crate rate, income multiplier, purchase orders, save schema, and browser UI are held fixed. Post-Ruby gem names are placeholders for simulation; no Encyclopedia facts, icons, artwork, or live gem records are added. The model doubles income at each added merge exactly as the existing chain does, preserving the current merge-income invariant.

The report records first-discovery timestamps, how many added tiers each profile reaches, board-lock duration and classification, currency flow, unchanged pre-Ruby timing checks, and a fixed economy fingerprint. The CI job uploads the full JSON report as `merge-gems-progression-research`.

Interpretation must remain separated by bottleneck:

- Additional tiers can extend the content horizon for profiles that reach Ruby.
- They do not solve below-capacity recoverable stalls among casual players who have not reached Ruby.
- They do not prove that +6 is sufficient for long-term play; the experiment measures only the tested 30-day profile horizons.
- A promising content depth still needs player-facing design review, gemstone-fact review, UI work, save compatibility review, and separate browser QA before implementation.

All candidates are research-only. The experiment does not mutate live game data or recommend a live rule change automatically.


### 2026-12-27 post-Ruby extension result

The 30-day research-only comparison completed across ten activity profiles and four gem catalogs (0, +2, +4, and +6 tiers). The simulator fingerprint was `c0462977335dcdbede875eea295e20fa81a0a221722c99a2602f40ba04220985`. All original discovery timestamps, including Ruby, remained identical across all extension depths. The live gem data, economy configuration, and player-facing rules were not mutated.

| Added tiers | Total gem tiers | Profiles reaching any added tier | Profiles reaching the candidate's final added tier | Content-ceiling profiles at horizon | Baseline ceiling profiles deferred |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 0 | 10 | 0 | 0 | 5 | 0 |
| 2 | 12 | 5 | 4 | 2 | 3 |
| 4 | 14 | 5 | 4 | 1 | 4 |
| 6 | 16 | 5 | 1 | 0 | 5 |

The five baseline content-ceiling profiles were the 30-minute daily buyer, continuous manual buyer, continuous auto-handler buyer, 30-taps/minute auto-tap buyer, and 300-taps/minute stress profile.

The +4 candidate is the strongest initial scope hypothesis for ordinary intensive/automated activity in the tested horizons:

- The 30-minute daily buyer reached Diamond by day 30 and did not hit a content ceiling.
- Continuous manual and no-tap auto buyers reached Opal during their 24-hour runs, with no terminal board lock.
- The 30-taps/minute auto-tap buyer reached Opal and had only a 5.12-minute maximum blocked streak, below the 15-minute prolonged-lock classification threshold.
- The deliberate 300-taps/minute stress profile still reached the content ceiling, although its longest blocked streak fell from 385.42 to 163.38 minutes.

The +6 candidate prevented a classified content ceiling in all five baseline ceiling profiles within their respective horizons. However, only the 300-taps/minute stress profile reached the sixth added tier (Spinel); the 30-taps/minute auto-tap profile reached Tourmaline, and manual/auto buyers reached Opal. This suggests that +6 primarily adds headroom for extreme throughput rather than content most tested profiles consume within their run.

**A larger chain does not solve the casual board-stall problem.** The five-minute daily no-purchase profile remained at Sapphire with a recoverable eight-cell board stall for exactly 12,958.12 simulated minutes at every extension depth. The five-minute buyer, 15-minute buyer, three-day buyer, and weekend buyer did not discover post-Ruby content during this 30-day run. Their outcomes are constrained by active interaction, purchase participation, or not yet reaching Ruby—not by the absence of post-Ruby merge destinations.

There is also a material economy side effect. Because additional merge destinations let the board continue processing crates rather than remaining terminally blocked, total earned coins rose even though all live economy inputs were fixed. Relative to the current chain, the +4 candidate increased 30-day/24-hour earned currency by:

| Profile | Earned currency change |
| --- | ---: |
| 30-minute daily buyer | +3.0% |
| Continuous manual buyer | +47.6% |
| Continuous auto-handler buyer | +47.9% |
| 30-taps/minute auto-tap buyer | +224.6% |
| 300-taps/minute stress | +473.5% |

The +6 candidate raised the stress-profile earned currency by +557.6% relative to the current chain. These are deterministic simulator results, not player telemetry. They demonstrate that a content extension also changes long-run currency supply and must be evaluated alongside future shop sinks, upgrades, and rewards.

**Research direction, not a live recommendation:** carry +4 forward as the initial content-depth candidate; retain +6 as an extreme-throughput comparison. Do not select final tier identities, facts, rewards, or live income tuning yet. The next separate investigation should target recoverable board stalls for casual/no-purchase play, including whether the currently unused Crystal Dust can support a carefully bounded board-recovery action. Any such action must be simulated independently and together with the post-Ruby extension before changing gameplay.


## Crystal Dust board-reclamation research

The existing game awards Crystal Dust for merges but does not currently spend it. This research evaluates a proposed board-recovery action: when the board is full and no mergeable pair exists, recycle one gem to free a cell by spending Dust.

Run:

    node tools/economy-reclaim-research.mjs --days 30

The simulator compares the current rules against four research-only policies: recycle the highest-tier or lowest-tier gem for either 1 or 3 Dust. The action consumes one of the profile's existing manual board actions. It is only eligible on a full board with no mergeable pair and sufficient Dust. Recycling does not award coins, does not change capacity, and does not count as meaningful gem progression. The report tracks the removed gem species, Dust spent and remaining, board blockage, discovery progress, and currency effects.

The 30-day profile set covers 5-, 15-, and 30-minute daily casual sessions, three-day and weekend casual schedules, and 5-, 15-, and 30-minute daily buyers. The policy is a simulator-assisted target-selection upper bound, not a claim that players would always choose the same gem to sacrifice.

The research is separate from the post-Ruby extension study. It uses the current ten-gem catalog so that its first comparison isolates board recovery rather than combining multiple rule changes. The CI workflow uploads the JSON result as `merge-gems-dust-reclaim-research`.

No live game action, UI, Dust economy, save schema, gem definition, or upgrade setting changes as a result of running this experiment.


## Crystal Dust-funded board-capacity expansion and purchase-impact research

The gem-sacrificing reclamation study showed that deleting a valuable gem frees space at a high progression and coin-income cost. The follow-up research instead tests a permanent cell unlock: when the board is full, no mergeable pair exists, Dust is sufficient, and capacity is below the existing 16-cell maximum, consume one manual action to unlock one cell. No gem is deleted and the action does not itself count as meaningful gem progression.

Run the 30-day capacity-price matrix:

    node tools/economy-dust-expansion-research.mjs --days 30 --extension-depth 0
    node tools/economy-dust-expansion-research.mjs --days 30 --extension-depth 4

The matrix compares a no-expansion control, ten fixed prices (25, 50, 100, 200, 247, 248, 400, 800, 1,600, and 3,200 Dust per cell), and four escalating schedules (25×1.5, 25×2, 50×1.5, and 100×1.5). Every policy is evaluated over the five casual/no-purchase profiles and three buyer controls, using both the current ten-gem catalog and the research-only +4 post-Ruby catalog. The report records the exact cost of each purchased cell.

### 2026-12-27 affordability and progression result

The five no-purchase casual controls each end with 247 Dust over the 30-day horizon. A dedicated deterministic test now verifies the exact first-purchase boundary for all five profiles: 247 Dust starts an expansion; 248 Dust does not. This boundary test is distinct from the price matrix artifact and guards against the recovery loop being activated at an unaffordable cost.

For the current catalog, all successful policies (fixed costs through 247 Dust and all four escalation schedules) remove all five recoverable locks and improve the highest gem reached for every casual profile. The 25-Dust policy unlocks nine cells across those five profiles, spends 225 Dust, and reduces blocked time by 115,182.45 minutes. The 247-Dust policy achieves the same progression but spends 2,223 Dust. A fixed cost of 248 or more cannot trigger the first expansion in these profiles.

With the +4 content extension, the same successful policies remove all five recoverable locks and improve progression. The 25-Dust policy unlocks eight cells and spends 200 Dust; the 247-Dust policy unlocks the same eight cells and spends 1,976 Dust. The 30-minute daily casual profile reaches Diamond rather than Ruby, so it requires one fewer recovery cell than in the current catalog.

All successful tested prices and escalation schedules produce the same progression, blocked-time, and earned-coin outcomes in these scenarios. Price changes only the amount of Dust consumed. Thus, 25 Dust is the least Dust-consuming successful candidate in this tested set, not an approved live price. No live economy values, gem records, save formats, UI, or player-facing behavior were changed.

### 2026-12-27 purchase and currency-impact result

The purchase-impact experiment tests three daily session lengths (5, 15, and 30 minutes), four purchase behaviors (no upgrades; Income→Speed while deferring Space; Income→Speed→Space; and Space→Income→Speed), four expansion policies (none, 25 Dust, 200 Dust, and 100 Dust with ×1.5 escalation), and both catalog depths. It runs 96 deterministic scenarios:

    node tools/economy-dust-expansion-purchase-impact.mjs --days 30

When players buy Income and Speed but defer Space, Dust expansion restores progression while leaving their coin-upgrade purchases unchanged. The 25-Dust expansion policy increases earned and ending coins by exactly the same amount because additional upgrade spending is zero relative to the matched control. In the current catalog, the extra earned currency is +9.78 million for the 5-minute daily profile, +101.68 million for the 15-minute profile, and +261.89 million for the 30-minute profile. The 30-minute profile's earned-coin increase is +464.66% versus its no-Dust-expansion, same-purchase-order control. The player has already maxed the four Income and eight Speed upgrade levels; additional coins remain unspent.

With +4 post-Ruby tiers, those coin deltas are effectively unchanged. The 30-minute profile reaches Diamond rather than Ruby, with four Dust-funded cells rather than six in the Income→Speed/no-Space strategy.

The two strategies that include the paid Space upgrade reach the existing 16-cell capacity, eliminate blocked time, and never trigger Dust expansion. They purchase all eight Space levels and spend 2,569,441 coins per scenario. Therefore, Dust expansion is useful in this model when Space is deferred; it is not an additional benefit for a player who buys the paid Space upgrade to the cap.

**Research decision:** keep Dust-funded capacity expansion research-only. It is a much better recovery hypothesis than deleting gems, but its extra earned coins persist after the existing Income and Speed upgrades are maxed. An additional currency sink or other balancing design would need a separate experiment before this could be considered for implementation. Retain paid Space as the comparator. Do not change live prices, upgrades, currency rules, or player-facing behavior automatically.


## 2026-12-27 — Intermediate Space purchasing and currency-management matrix

- Added a research-only matrix using the existing simulator purchase-policy interface; live economy values, upgrade rules, gem data, save data, and player-facing behavior remain unchanged.
- Crossed the three daily casual profiles (5, 15, and 30 minutes) with 12 purchase strategies: no purchases; Income/Speed with Space deferred; Space-first and Speed-first priorities; 0%, 25%, 50%, and 75% reserves toward the next paid Space level; Tap placed before or after Space; and slower/faster purchase-decision rates.
- Compared no Dust expansion with fixed 25-Dust expansion for both the current and provisional +4 gem catalogs, for 144 deterministic simulations over 30 days.
- Captured each upgrade's level, spend, purchase count, first/last purchase time, and every purchase timestamp/cost/balance. The report also records Income/Speed cap times, spending after both are capped, remaining coins, Dust generated/spent/remaining, progression milestones, board capacity, and blocked-board time.
- Evaluated Tap only as an existing upgrade that might absorb currency after Income and Speed are capped. No hypothetical currency sink was added.
- The matrix is a sensitivity study, not a purchase-policy recommendation or live-design approval; interpretation must compare like-for-like profiles, catalog depth, and purchase strategies.


## 2026-12-27 — Intermediate paid-Space, reserve, and purchase-rate results

The 144-scenario study crossed three daily casual schedules (5, 15, and 30 minutes), 12 purchase priorities/reserve/rate settings, no expansion versus fixed 25-Dust expansion, and current/+4 research gem catalogs over 30 days. All 144 coin-accounting checks and all 144 Dust-accounting checks reconciled exactly; no scenario produced non-finite economy values.

### Paid Space versus deferred Space

With Income → Speed purchases enabled and paid Space deferred, fixed-25-Dust expansion recovered the blocked board and improved progression in every current-catalog casual profile:

| Daily session | Highest gem without / with expansion | Blocked minutes without / with | Final capacity | Expansions | Dust spent | Additional coins earned | Ending coins |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 5 minutes | Sapphire → Emerald | 18,719.63 → 0.12 | 9 | 1 | 25 | 9.78M | 50.02M |
| 15 minutes | Sapphire → Ruby | 35,988.63 → 0.35 | 11 | 3 | 75 | 101.68M | 153.44M |
| 30 minutes | Sapphire → Ruby | 40,295.30 → 0.70 | 14 | 6 | 150 | 261.89M | 318.23M |

The +4 research catalog produced Emerald, Ruby, and Diamond for the same three schedules with Dust expansion. In the 30-minute +4 case, four expansions (100 Dust) raised capacity to 12 and reached Diamond. These extra tiers remain provisional research content, not live gems.

Every strategy that included paid Space eventually bought all eight levels, reached capacity 16, and recorded zero blocked minutes. None of those scenarios spent Dust on expansion: the paid upgrade path had already recovered the board. With the current catalog, the 5-, 15-, and 30-minute daily profiles reached Topaz, Emerald, and Ruby respectively with paid Space.

The 0%, 25%, 50%, and 75% reserve variants, as well as 0.25 and 2 purchase decisions per minute, changed purchase timing and final coin totals but did not change the final eight paid Space levels or eliminate a new progression bottleneck. Thus this matrix tested purchasing pace and reserve behavior, but did **not** yet test a player who stops at a fixed intermediate Space level.

### Currency absorption after Income and Speed are capped

The existing full paid Space path costs 2.55M coins across eight levels. Income and Speed together cost 19,441 coins. The existing Tap upgrade adds only 64,820 coins of possible spending across all 13 levels.

When a strategy purchased all four upgrade families, the final 30-day balances were still:

| Daily session | Coins earned | All-upgrade spend | Coins remaining | Share of earned coins remaining |
| --- | ---: | ---: | ---: | ---: |
| 5 minutes | 50.80M | 2.63M | 48.17M | 94.8% |
| 15 minutes | 153.40M | 2.63M | 150.76M | 98.3% |
| 30 minutes | 318.13M | 2.63M | 315.49M | 99.2% |

When Income and Speed were already capped before Space purchases began, Space absorbed 2.55M coins. Space-first ordering moved some of that Space spend earlier, reducing post-cap Space spend to 1.92M–2.40M depending on the profile. Tap absorbed another roughly 60K–65K coins, but did not solve the surplus. These tested profiles have zero generator taps, so Tap's gameplay benefit is not represented here.

Dust expansion therefore has a progression benefit when paid Space is deferred, but its additional progression also creates substantial extra coin accumulation while the only available non-Space purchases are already capped. Keep expansion and alternative currency sinks research-only; do not change live prices or player-facing mechanics from this matrix.

### Next experiment: fixed intermediate paid-Space levels

The reserve matrix did not leave any strategy at a partial paid Space level. A follow-up simulator control now caps the maximum purchased Space level directly at 0, 1, 2, 4, 6, or 8. Its research matrix crosses those caps with three existing purchase orders, the three casual schedules, both Dust-expansion controls, and current/+4 catalogs. The optional level cap is simulator-only and does not change the live upgrade rules.


## 2026-12-27 — Fixed partial paid-Space levels × Dust expansion results

The follow-up study completed **216 deterministic simulations** (six paid-Space level caps × three purchase priorities × three daily-session profiles × two Dust policies × current/+4 catalogs) and produced 108 matched expansion comparisons. All 216 coin-accounting checks and all 216 Dust-accounting checks reconciled exactly; no scenario produced non-finite economy values.

**Progression measurement clarification:** the simulator's highestGem field identifies the highest gem still present on the board at the end of a run. That is not necessarily the furthest gem the player discovered during the run. The updated research report now records both the highest gem on the end board and the furthestDiscoveredGem, deriving the latter from the ordered catalog and the historical firstDiscoveryMinutes timeline. The results below refer to the furthest historically discovered gem, not the end-board snapshot.

### Current gem catalog

| Daily session | Paid Space cap | Dust expansion | Furthest discovered | Expansion spend | Final capacity | Blocked full-board time |
| --- | ---: | --- | --- | ---: | ---: | ---: |
| 5 minutes | 0 | None | Sapphire | 0 | 8 | 18,720–20,156 min |
| 5 minutes | 0 | 25 Dust | Emerald | 25 Dust | 9 | 0.12 min |
| 5 minutes | 1 | None | Emerald | 0 | 9 | 0 min |
| 15 minutes | 0 | 25 Dust | Ruby | 75 Dust | 11 | 0.35 min |
| 15 minutes | 1 | 25 Dust | Ruby | 50 Dust | 11 | 0.23 min |
| 15 minutes | 2 | 25 Dust | Ruby | 25 Dust | 11 | 0.12 min |
| 15 minutes | 2 | None | Ruby | 0 | 10 | 11,508 min |
| 15 minutes | 4 | None | Ruby | 0 | 12 | 0 min |
| 30 minutes | 0 | 25 Dust | Ruby | 150 Dust | 14 | 0.70 min |
| 30 minutes | 1 | 25 Dust | Ruby | 125 Dust | 14 | 0.58 min |
| 30 minutes | 2 | 25 Dust | Ruby | 100 Dust | 14 | 0.47 min |
| 30 minutes | 4 | 25 Dust | Ruby | 50 Dust | 14 | 0.23 min |
| 30 minutes | 6 | None | Ruby | 0 | 14 | 0 min |
| 30 minutes | 8 | None | Ruby | 0 | 16 | 0 min |

Priority order has a small timing effect in the five-minute profile; the table uses the observed range where the strategy variants differ. The 15- and 30-minute historical milestone times are effectively the same across the three tested purchase orders.

### +4 post-Ruby research catalog

The 5- and 15-minute schedules did not discover any of the four added provisional gems, so their milestone results match the current catalog. The 30-minute schedule produced the following distinction:

| Paid Space cap | Dust expansion | Furthest discovered | First Diamond | Expansion spend | Final capacity | Blocked time |
| ---: | --- | --- | ---: | ---: | ---: | ---: |
| 0 | 25 Dust | Diamond | 24,481.50 min | 100 Dust | 12 | 0.47 min |
| 1 | 25 Dust | Diamond | 24,481.50 min | 75 Dust | 12 | 0.35 min |
| 2 | 25 Dust | Diamond | 24,481.17 min | 50 Dust | 12 | 0.23 min |
| 2 | None | Ruby | Not discovered | 0 | 10 | 27,350 min |
| 4 | None | Diamond | 31,701.50 min | 0 | 12 | 0 min |
| 6 | None | Ruby | Not discovered | 0 | 14 | 0 min |
| 8 | None | Ruby | Not discovered | 0 | 16 | 0 min |

For the 30-minute +4 profile, a paid cap of two Space levels plus two Dust expansions reaches Diamond at about 24,481 minutes with 50 Dust spent and 30,000 coins spent on Space. The cap-four paid-only case reaches Diamond later, at 31,701.50 minutes, with 150,000 coins spent on Space. Caps six and eight remove blocked-board time but do not reach Diamond within this deterministic horizon. This is a simulator result, not a prediction of actual player behavior.

### Interpretation and limits

- Partial paid Space plus limited Dust expansion is a materially different outcome from either no paid Space or automatically purchasing all eight Space levels.
- More board capacity did not produce monotonically higher historical gem progression in these manual-session simulations. For example, the 30-minute current-catalog profile discovered Ruby with a two-level paid cap at about 11,535 minutes, but reached Ruby later with four, six, or eight paid levels.
- Dust expansion is used only when the board is full, no mergeable pair exists, and enough Dust is available. The paid Space cap is a research-only ceiling on purchases; it does not alter upgrade prices or the live maximum capacity.
- These results support further testing of hybrid recovery and progression pacing, but they do not justify a live purchase cap, Dust expansion, a new currency sink, or any gameplay change. No live game parameters, UI, save data, or player-facing behavior changed.
