import test from "node:test";
import assert from "node:assert/strict";
import { CURRENT_RULES } from "./economy-sim.mjs";
import {
  ADAPTIVE_PRESSURE_REFINEMENT_MAX_SWITCH_RATE,
  ADAPTIVE_PRESSURE_REFINEMENT_MIN_SWITCH_RATE_GAIN,
  ADAPTIVE_PRESSURE_REFINEMENT_ORDERS,
  ADAPTIVE_PRESSURE_REFINEMENT_STABILITY_MODES,
  ADAPTIVE_PRESSURE_REFINEMENT_THRESHOLDS,
  compareAdaptivePressureRefinementCandidates,
  createAdaptivePressureRefinementReport,
  generateAdaptivePressureRefinementPolicies
} from "./economy-adaptive-pressure-refine.mjs";

test("stability refinement covers every threshold, pressure-order, and stability combination", () => {
  const policies = generateAdaptivePressureRefinementPolicies();
  assert.equal(policies.length, 16);
  assert.deepEqual(generateAdaptivePressureRefinementPolicies(), policies);
  assert.deepEqual(
    [...new Set(policies.map(item => item.adaptive.occupancyThreshold))],
    ADAPTIVE_PRESSURE_REFINEMENT_THRESHOLDS
  );
  assert.deepEqual(
    [...new Set(policies.map(item => item.adaptive.highPressureOrder.join("|")))].sort(),
    ADAPTIVE_PRESSURE_REFINEMENT_ORDERS.map(order => order.join("|")).sort()
  );
  assert.ok(policies.some(item => item.adaptive.occupancyThreshold === 0.625
    && item.adaptive.highPressureOrder.join("|") === "space|speed|income|tap"
    && item.adaptive.occupancyHysteresis === undefined));
  assert.ok(policies.some(item => item.adaptive.occupancyThreshold === 0.625
    && item.adaptive.highPressureOrder.join("|") === "space|speed|income|tap"
    && item.adaptive.occupancyHysteresis === 0.0625
    && item.adaptive.minimumModeHoldPurchases === 3));
  assert.equal(ADAPTIVE_PRESSURE_REFINEMENT_STABILITY_MODES.length, 2);
});

test("candidate generation rejects invalid thresholds, orders, and stability controls", () => {
  assert.throws(() => generateAdaptivePressureRefinementPolicies({ thresholds: [] }), /non-empty array/);
  assert.throws(() => generateAdaptivePressureRefinementPolicies({ thresholds: [0] }), /greater than 0/);
  assert.throws(() => generateAdaptivePressureRefinementPolicies({ thresholds: [1.1] }), /greater than 0/);
  assert.throws(() => generateAdaptivePressureRefinementPolicies({
    pressureOrders: [["space", "space", "income", "tap"]]
  }), /exactly once/);
  assert.throws(() => generateAdaptivePressureRefinementPolicies({ stabilityModes: [] }), /non-empty array/);
  assert.throws(() => generateAdaptivePressureRefinementPolicies({
    stabilityModes: [{ id: "broken", occupancyHysteresis: 0.0625 }]
  }), /both hysteresis and hold/);
  assert.throws(() => generateAdaptivePressureRefinementPolicies({
    stabilityModes: [{ id: "too-much", occupancyHysteresis: 0.5, minimumModeHoldPurchases: 3 }]
  }), /smaller than every pressure threshold/);
  assert.throws(() => generateAdaptivePressureRefinementPolicies({
    stabilityModes: [{ id: "bad-hold", occupancyHysteresis: 0.01, minimumModeHoldPurchases: 0 }]
  }), /hold must be an integer/);
});

test("candidate generation deduplicates thresholds, orders, and stability values", () => {
  const policies = generateAdaptivePressureRefinementPolicies({
    thresholds: [0.5, 0.5],
    pressureOrders: [ADAPTIVE_PRESSURE_REFINEMENT_ORDERS[0], ADAPTIVE_PRESSURE_REFINEMENT_ORDERS[0]],
    stabilityModes: [
      ADAPTIVE_PRESSURE_REFINEMENT_STABILITY_MODES[0],
      { id: "duplicate-responsive", occupancyHysteresis: null, minimumModeHoldPurchases: null }
    ]
  });
  assert.equal(policies.length, 1);
  assert.equal(policies[0].id, "pressure-refine-001");
});

test("full-profile report is deterministic, compares all controls, and preserves the economy", () => {
  const options = {
    days: 1,
    thresholds: [0.5],
    pressureOrders: [ADAPTIVE_PRESSURE_REFINEMENT_ORDERS[0]],
    stabilityModes: [ADAPTIVE_PRESSURE_REFINEMENT_STABILITY_MODES[1]]
  };
  const first = createAdaptivePressureRefinementReport(options);
  const second = createAdaptivePressureRefinementReport(options);
  assert.deepEqual(first, second);
  assert.equal(first.evaluation.candidatePolicyCount, 1);
  assert.equal(first.evaluation.finalSimulationCount, 4 * 8);
  assert.equal(first.evaluation.stabilityModes.length, 1);
  assert.deepEqual(first.evaluation.comparisonControls, [
    "current per-profile priorities", "fixed-policy-037", "adaptive-013"
  ]);
  assert.equal(first.evaluation.economyConfigurationOptimized, false);
  assert.equal(first.evaluation.liveEconomyMutated, false);
  assert.ok(first.controls.fixedReference.profileResults.dailyBuyer30);
  assert.ok(first.controls.adaptive013.profileResults.dailyBuyer15);
  assert.ok(first.candidates[0].final.profileResults.autoTapBuyer);
  assert.equal(typeof first.candidates[0].timingNoRegression, "boolean");
  assert.equal(typeof first.candidates[0].profileGuard.noRegression, "boolean");
  assert.ok(first.candidates[0].final.timing.profiles.dailyBuyer30);
  assert.equal(first.candidates[0].policy.adaptive.occupancyHysteresis, 0.0625);
  assert.equal(first.candidates[0].policy.adaptive.minimumModeHoldPurchases, 3);
  assert.equal(CURRENT_RULES.upgrades.space.baseCost, 10_000);
  assert.equal(ADAPTIVE_PRESSURE_REFINEMENT_MAX_SWITCH_RATE, 0.05);
  assert.equal(ADAPTIVE_PRESSURE_REFINEMENT_MIN_SWITCH_RATE_GAIN, 0.01);
});

test("report validates evaluation horizon", () => {
  assert.throws(() => createAdaptivePressureRefinementReport({ days: 0 }), /1 to 60/);
  assert.throws(() => createAdaptivePressureRefinementReport({ days: 61 }), /1 to 60/);
});


test("eligible no-timing-regression policies rank ahead of faster-switching candidates that delay Ruby", () => {
  const eligible = {
    id: "pressure-refine-002",
    eligibleForRecommendation: true,
    final: {
      id: "pressure-refine-002",
      qualityScore: 950.22,
      worstProfileScore: 900,
      behaviour: { maxProfileSwitchRate: 0.03333 },
      timing: { robustGain: 0 }
    }
  };
  const ineligible = {
    id: "pressure-refine-004",
    eligibleForRecommendation: false,
    final: {
      id: "pressure-refine-004",
      qualityScore: 950.22,
      worstProfileScore: 900,
      behaviour: { maxProfileSwitchRate: 0.02512 },
      timing: { robustGain: -0.03314 }
    }
  };
  assert.ok(compareAdaptivePressureRefinementCandidates(eligible, ineligible) < 0);
  assert.ok(compareAdaptivePressureRefinementCandidates(ineligible, eligible) > 0);
});

test("report chooses a qualified candidate rather than the raw lowest-switching candidate", () => {
  const report = createAdaptivePressureRefinementReport({
    days: 1,
    thresholds: [0.5],
    pressureOrders: [ADAPTIVE_PRESSURE_REFINEMENT_ORDERS[0]],
    stabilityModes: [ADAPTIVE_PRESSURE_REFINEMENT_STABILITY_MODES[1]]
  });
  assert.equal(report.evaluation.qualifiedCandidateCount, report.candidates.filter(item => item.eligibleForRecommendation).length);
  assert.equal(report.comparison.bestQualifiedCandidateId, report.candidates.find(item => item.eligibleForRecommendation)?.id ?? null);
});
