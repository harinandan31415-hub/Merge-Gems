import test from "node:test";
import assert from "node:assert/strict";
import { CURRENT_RULES } from "./economy-sim.mjs";
import {
  ADAPTIVE_HIGH_PRESSURE_ORDERS,
  ADAPTIVE_NORMAL_ORDERS,
  ADAPTIVE_OCCUPANCY_THRESHOLDS,
  ADAPTIVE_RESERVE_FRACTIONS,
  createAdaptivePurchasePolicyReport,
  generateAdaptivePurchasePolicies
} from "./economy-adaptive-policy-optimize.mjs";

test("adaptive candidate generation deterministically covers the bounded threshold and reserve space", () => {
  const policies = generateAdaptivePurchasePolicies();
  assert.equal(policies.length, 48);
  assert.deepEqual([...new Set(policies.map(item => item.adaptive.occupancyThreshold))], ADAPTIVE_OCCUPANCY_THRESHOLDS);
  assert.deepEqual([...new Set(policies.map(item => item.reserveSpaceFraction))], ADAPTIVE_RESERVE_FRACTIONS);
  assert.deepEqual(generateAdaptivePurchasePolicies(), policies);
  assert.ok(policies.every(item => item.order.join("|") !== item.adaptive.highPressureOrder.join("|")));
});

test("adaptive candidate generation rejects invalid thresholds, reserves, and priority orders", () => {
  assert.throws(() => generateAdaptivePurchasePolicies({ thresholds: [0] }), /thresholds/);
  assert.throws(() => generateAdaptivePurchasePolicies({ reserveFractions: [1.1] }), /reserve fractions/);
  assert.throws(() => generateAdaptivePurchasePolicies({ normalOrders: [["income", "speed"]] }), /exactly once/);
  assert.throws(() => generateAdaptivePurchasePolicies({ highPressureOrders: [["space", "space", "income", "tap"]] }), /exactly once/);
});

test("adaptive search includes the previous best fixed priority as its normal mode", () => {
  assert.ok(generateAdaptivePurchasePolicies().some(item =>
    item.order.join("|") === "income|space|speed|tap"
    && item.adaptive.highPressureOrder.join("|") === "space|income|speed|tap"
  ));
});

test("adaptive report is deterministic, bounded, profile-aware, and keeps economy immutable", () => {
  const options = {
    coarseDays: 7,
    days: 1,
    finalistCount: 1,
    thresholds: [0.75],
    reserveFractions: [0],
    normalOrders: [ADAPTIVE_NORMAL_ORDERS[0]],
    highPressureOrders: [ADAPTIVE_HIGH_PRESSURE_ORDERS[0]]
  };
  const first = createAdaptivePurchasePolicyReport(options);
  const second = createAdaptivePurchasePolicyReport(options);
  assert.deepEqual(first, second);
  assert.equal(first.evaluation.candidatePolicyCount, 1);
  assert.equal(first.evaluation.coarseSimulationCount, 3 * 6);
  assert.equal(first.evaluation.finalSimulationCount, 3 * 8);
  assert.equal(first.evaluation.economyConfigurationOptimized, false);
  assert.equal(first.evaluation.liveEconomyMutated, false);
  assert.ok(first.controls.fixedReference.profileResults.dailyBuyer);
  assert.ok(first.finalists[0].final.profileResults.autoBuyer);
  assert.ok(first.finalists[0].final.timing.observations >= 0);
  assert.equal(CURRENT_RULES.upgrades.space.baseCost, 10_000);
});

test("adaptive report validates coarse horizon, final horizon, and finalist count", () => {
  assert.throws(() => createAdaptivePurchasePolicyReport({ coarseDays: 6 }), /7 to 14/);
  assert.throws(() => createAdaptivePurchasePolicyReport({ days: 0 }), /1 to 60/);
  assert.throws(() => createAdaptivePurchasePolicyReport({ finalistCount: 9 }), /0 to 8/);
});
