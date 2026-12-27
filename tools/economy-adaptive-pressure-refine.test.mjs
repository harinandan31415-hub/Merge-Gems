import test from "node:test";
import assert from "node:assert/strict";
import { CURRENT_RULES } from "./economy-sim.mjs";
import {
  ADAPTIVE_PRESSURE_REFINEMENT_ORDERS,
  ADAPTIVE_PRESSURE_REFINEMENT_THRESHOLDS,
  ADAPTIVE_PRESSURE_REFINEMENT_MAX_SWITCH_RATE,
  createAdaptivePressureRefinementReport,
  generateAdaptivePressureRefinementPolicies
} from "./economy-adaptive-pressure-refine.mjs";

test("threshold refinement deterministically covers every threshold/order pair and retains adaptive-013", () => {
  const policies = generateAdaptivePressureRefinementPolicies();
  assert.equal(policies.length, 8);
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
    && item.adaptive.highPressureOrder.join("|") === "space|speed|income|tap"));
});

test("candidate generation rejects invalid thresholds and malformed pressure orders", () => {
  assert.throws(() => generateAdaptivePressureRefinementPolicies({ thresholds: [] }), /non-empty array/);
  assert.throws(() => generateAdaptivePressureRefinementPolicies({ thresholds: [0] }), /greater than 0/);
  assert.throws(() => generateAdaptivePressureRefinementPolicies({ thresholds: [1.1] }), /greater than 0/);
  assert.throws(() => generateAdaptivePressureRefinementPolicies({
    pressureOrders: [["space", "space", "income", "tap"]]
  }), /exactly once/);
});

test("candidate generation deduplicates thresholds and orders without losing deterministic identity", () => {
  const policies = generateAdaptivePressureRefinementPolicies({
    thresholds: [0.5, 0.5],
    pressureOrders: [ADAPTIVE_PRESSURE_REFINEMENT_ORDERS[0], ADAPTIVE_PRESSURE_REFINEMENT_ORDERS[0]]
  });
  assert.equal(policies.length, 1);
  assert.equal(policies[0].id, "pressure-refine-001");
});

test("full-profile report is deterministic, compares all three controls, and leaves economy immutable", () => {
  const options = {
    days: 1,
    thresholds: [0.5],
    pressureOrders: [ADAPTIVE_PRESSURE_REFINEMENT_ORDERS[0]]
  };
  const first = createAdaptivePressureRefinementReport(options);
  const second = createAdaptivePressureRefinementReport(options);
  assert.deepEqual(first, second);
  assert.equal(first.evaluation.candidatePolicyCount, 1);
  assert.equal(first.evaluation.finalSimulationCount, 4 * 8);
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
  assert.equal(CURRENT_RULES.upgrades.space.baseCost, 10_000);
  assert.equal(ADAPTIVE_PRESSURE_REFINEMENT_MAX_SWITCH_RATE, 0.05);
});

test("report and CLI options validate bounded evaluation horizons", () => {
  assert.throws(() => createAdaptivePressureRefinementReport({ days: 0 }), /1 to 60/);
  assert.throws(() => createAdaptivePressureRefinementReport({ days: 61 }), /1 to 60/);
});
