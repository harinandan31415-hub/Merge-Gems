import test from "node:test";
import assert from "node:assert/strict";
import { CURRENT_RULES } from "./economy-sim.mjs";
import {
  ADAPTIVE_PRESSURE_STABILITY_CANDIDATES,
  ADAPTIVE_PRESSURE_STABILITY_HYSTERESIS,
  ADAPTIVE_PRESSURE_STABILITY_MAX_SWITCH_RATE,
  ADAPTIVE_PRESSURE_STABILITY_MINIMUM_HOLD,
  ADAPTIVE_PRESSURE_STABILITY_MIN_MEANINGFUL_GAIN,
  ADAPTIVE_PRESSURE_STABILITY_THRESHOLD,
  createAdaptivePressureStabilityAblationReport,
  formatAdaptivePressureStabilityAblationReport
} from "./economy-adaptive-pressure-stability-ablation.mjs";

test("stability ablation isolates all four independent hysteresis/hold combinations", () => {
  assert.equal(ADAPTIVE_PRESSURE_STABILITY_CANDIDATES.length, 4);
  const configs = ADAPTIVE_PRESSURE_STABILITY_CANDIDATES.map(candidate => ({
    id: candidate.id,
    mechanisms: candidate.mechanisms,
    adaptive: candidate.policy.adaptive
  }));
  assert.deepEqual(configs.map(item => item.id), [
    "stability-neither",
    "stability-hysteresis-only",
    "stability-minimum-hold-only",
    "pressure-refine-002"
  ]);
  assert.equal(configs[0].mechanisms, 0);
  assert.equal("occupancyHysteresis" in configs[0].adaptive, false);
  assert.equal("minimumModeHoldPurchases" in configs[0].adaptive, false);
  assert.equal(configs[1].mechanisms, 1);
  assert.equal(configs[1].adaptive.occupancyHysteresis, ADAPTIVE_PRESSURE_STABILITY_HYSTERESIS);
  assert.equal("minimumModeHoldPurchases" in configs[1].adaptive, false);
  assert.equal(configs[2].mechanisms, 1);
  assert.equal("occupancyHysteresis" in configs[2].adaptive, false);
  assert.equal(configs[2].adaptive.minimumModeHoldPurchases, ADAPTIVE_PRESSURE_STABILITY_MINIMUM_HOLD);
  assert.equal(configs[3].mechanisms, 2);
  assert.equal(configs[3].adaptive.occupancyHysteresis, ADAPTIVE_PRESSURE_STABILITY_HYSTERESIS);
  assert.equal(configs[3].adaptive.minimumModeHoldPurchases, ADAPTIVE_PRESSURE_STABILITY_MINIMUM_HOLD);
  assert.ok(configs.every(item => item.adaptive.occupancyThreshold === ADAPTIVE_PRESSURE_STABILITY_THRESHOLD));
  assert.ok(ADAPTIVE_PRESSURE_STABILITY_CANDIDATES.every(candidate =>
    candidate.policy.order.join("|") === "income|space|speed|tap"));
  assert.ok(configs.every(item => item.adaptive.highPressureOrder.join("|") === "space|speed|income|tap"));
  assert.ok(configs.every(item => item.adaptive.occupancyThreshold === 0.4375));
  assert.equal(ADAPTIVE_PRESSURE_STABILITY_MAX_SWITCH_RATE, 0.05);
  assert.equal(ADAPTIVE_PRESSURE_STABILITY_MIN_MEANINGFUL_GAIN, 0.01);
});

test("full-profile ablation report is deterministic, reuses pressure-refine-002, and preserves live economy", () => {
  const options = { days: 1 };
  const first = createAdaptivePressureStabilityAblationReport(options);
  const second = createAdaptivePressureStabilityAblationReport(options);
  assert.deepEqual(first, second);
  assert.equal(first.evaluation.candidatePolicyCount, 4);
  assert.equal(first.evaluation.controlCount, 4);
  assert.equal(first.evaluation.uniquePolicyCount, 7);
  assert.equal(first.evaluation.finalSimulationCount, 7 * 8);
  assert.equal(first.evaluation.days, 1);
  assert.deepEqual(first.evaluation.finalProfileKeys, [
    "dailyBuyer", "dailyBuyer15", "dailyBuyer30", "threeDayBuyer",
    "weekendBuyer", "manualBuyer", "autoBuyer", "autoTapBuyer"
  ]);
  assert.deepEqual(first.evaluation.comparisonControls, [
    "current per-profile priorities", "fixed-policy-037", "adaptive-013", "pressure-refine-002"
  ]);
  assert.deepEqual(first.evaluation.timingGuardControls, ["fixed-policy-037", "adaptive-013", "pressure-refine-002"]);
  const combined = first.candidates.find(candidate => candidate.id === "pressure-refine-002");
  assert.deepEqual(first.controls.pressureRefine002.profileResults, combined.final.profileResults);
  assert.equal(first.controls.pressureRefine002.qualityScore, combined.final.qualityScore);
  assert.equal(first.controls.pressureRefine002.behaviour.maxProfileSwitchRate,
    combined.final.behaviour.maxProfileSwitchRate);
  assert.equal(first.evaluation.reusedCombinedCandidateAsPressureRefine002Control, true);
  assert.equal(first.evaluation.economyConfigurationOptimized, false);
  assert.equal(first.evaluation.liveEconomyMutated, false);
  assert.equal(CURRENT_RULES.upgrades.space.baseCost, 10_000);
  assert.equal(typeof first.recommendation === "object" || first.recommendation === null, true);
  for (const candidate of first.candidates) {
    assert.equal(typeof candidate.aggregateNoRegression, "boolean");
    assert.equal(typeof candidate.profileGuard.noRegression, "boolean");
    assert.equal(typeof candidate.timingNoRegression, "boolean");
    assert.deepEqual(Object.keys(candidate.timing.byControl).sort(), ["adaptive-013", "fixed-policy-037", "pressure-refine-002"]);
    assert.equal(typeof candidate.switchLimitPassed, "boolean");
    assert.equal(typeof candidate.stability.meaningfulImprovement, "boolean");
    assert.equal(candidate.eligibleForRecommendation,
      candidate.mechanismCount > 0 && candidate.hardGuardsPassed && candidate.stability.meaningfulImprovement);
    assert.equal(candidate.final.behaviour.withinSwitchLimit, candidate.switchLimitPassed);
  }
});

test("recommendation prefers one qualifying mechanism over the combined configuration", () => {
  const report = createAdaptivePressureStabilityAblationReport({ days: 1 });
  const eligible = report.candidates.filter(candidate => candidate.eligibleForRecommendation);
  if (eligible.length) {
    const minimumMechanisms = Math.min(...eligible.map(candidate => candidate.mechanismCount));
    assert.equal(report.recommendation.mechanismCount, minimumMechanisms);
    assert.ok(report.recommendation.mechanismCount === 1 || report.recommendation.mechanismCount === 2);
    assert.equal(report.recommendation.candidateId,
      eligible.filter(candidate => candidate.mechanismCount === minimumMechanisms)
        .sort((left, right) =>
          left.final.behaviour.maxProfileSwitchRate - right.final.behaviour.maxProfileSwitchRate
          || right.final.qualityScore - left.final.qualityScore
          || left.id.localeCompare(right.id))[0].id);
  } else {
    assert.equal(report.recommendation, null);
  }
});

test("ablation report documents the per-profile switch comparison and research-only status", () => {
  const report = createAdaptivePressureStabilityAblationReport({ days: 1 });
  const formatted = formatAdaptivePressureStabilityAblationReport(report);
  assert.match(formatted, /Per-profile switch rates/);
  assert.match(formatted, /pressure-refine-002/);
  assert.match(formatted, /Live economy mutated: no/);
  assert.match(formatted, /Conclusion:/);
});

test("ablation report rejects invalid evaluation horizons", () => {
  assert.throws(() => createAdaptivePressureStabilityAblationReport({ days: 0 }), /1 to 60/);
  assert.throws(() => createAdaptivePressureStabilityAblationReport({ days: 61 }), /1 to 60/);
});
