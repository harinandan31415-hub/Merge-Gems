import test from "node:test";
import assert from "node:assert/strict";
import { CURRENT_RULES, selectPurchasePolicyOrder } from "./economy-sim.mjs";
import {
  CONTEXTUAL_EXPANSION_THRESHOLDS,
  CONTEXTUAL_MAX_MODE_SWITCH_RATE,
  CONTEXTUAL_MODE_HOLD_PURCHASES,
  CONTEXTUAL_PRESSURE_THRESHOLDS,
  CONTEXTUAL_TAP_THRESHOLDS,
  CONTEXTUAL_WEEKLY_ACTIVITY_THRESHOLDS,
  createContextualAdaptivePolicyReport,
  generateContextualAdaptivePolicies
} from "./economy-contextual-policy-optimize.mjs";

const ORDER = ["income", "space", "speed", "tap"];
const PRESSURE = ["space", "speed", "income", "tap"];
const EXPANSION = ["space", "income", "speed", "tap"];
const LOW_FREQUENCY = ["income", "speed", "space", "tap"];
const TAP_INTENSIVE = ["speed", "tap", "income", "space"];

function makeState({ occupied = 0, capacity = 8, coins = 0, mode = null } = {}) {
  return {
    cells: Array.from({ length: occupied }, (_, index) => ({ type: ["quartz", "amethyst", "topaz", "sapphire", "emerald", "ruby", "garnet", "opal"][index % 8] })),
    capacity,
    coins,
    upgradeLevels: { speed: 0, tap: 0, income: 0, space: 0 },
    timeSeconds: 60,
    adaptivePolicyMode: mode,
    adaptivePolicyDecisionCount: mode ? 1 : 0,
    adaptivePolicyLastModeSwitchDecision: mode ? 1 : 0,
    adaptivePolicyModeSwitches: 0,
    adaptivePolicyModeCounts: {},
    adaptivePolicyModeSwitchEvents: []
  };
}

function makePolicy(overrides = {}, context = { activity: "continuous", weeklyActiveMinutes: 10080, tapsPerMinute: 0 }) {
  return {
    order: ORDER,
    activityContext: context,
    adaptive: {
      occupancyThreshold: 0.875,
      highPressureOrder: PRESSURE,
      expansionOccupancyThreshold: 0.5,
      expansionOrder: EXPANSION,
      lowFrequencyWeeklyMinutesThreshold: 60,
      lowFrequencyOrder: LOW_FREQUENCY,
      tapActivityThreshold: 15,
      tapIntensiveOrder: TAP_INTENSIVE,
      occupancyHysteresis: 0.0625,
      minimumModeHoldPurchases: 1,
      contextual: true,
      ...overrides
    }
  };
}

test("contextual search deterministically covers 48 bounded policies", () => {
  const policies = generateContextualAdaptivePolicies();
  assert.equal(policies.length, 48);
  assert.deepEqual(generateContextualAdaptivePolicies(), policies);
  assert.deepEqual([...new Set(policies.map(item => item.adaptive.occupancyThreshold))], CONTEXTUAL_PRESSURE_THRESHOLDS);
  assert.deepEqual([...new Set(policies.map(item => item.adaptive.expansionOccupancyThreshold))], CONTEXTUAL_EXPANSION_THRESHOLDS);
  assert.deepEqual([...new Set(policies.map(item => item.adaptive.tapActivityThreshold))], CONTEXTUAL_TAP_THRESHOLDS);
  assert.deepEqual([...new Set(policies.map(item => item.adaptive.lowFrequencyWeeklyMinutesThreshold))], CONTEXTUAL_WEEKLY_ACTIVITY_THRESHOLDS);
  assert.deepEqual([...new Set(policies.map(item => item.adaptive.minimumModeHoldPurchases))], CONTEXTUAL_MODE_HOLD_PURCHASES);
  assert.ok(policies.every(item => item.reserveSpaceFraction === 0));
});

test("contextual candidate generation rejects invalid dimensions", () => {
  assert.throws(() => generateContextualAdaptivePolicies({ pressureThresholds: [0] }), /Pressure threshold/);
  assert.throws(() => generateContextualAdaptivePolicies({ expansionThresholds: [1.1] }), /Expansion threshold/);
  assert.throws(() => generateContextualAdaptivePolicies({ tapThresholds: [0] }), /Tap threshold/);
  assert.throws(() => generateContextualAdaptivePolicies({ weeklyActivityThresholds: [-1] }), /Weekly activity threshold/);
  assert.throws(() => generateContextualAdaptivePolicies({ modeHoldPurchases: [0] }), /Mode hold values/);
});

test("policy selection uses session-frequency context only for scheduled-session profiles", () => {
  const state = makeState();
  const decision = selectPurchasePolicyOrder(state, makePolicy(), CURRENT_RULES);
  assert.equal(decision.mode, "normal");

  const casual = selectPurchasePolicyOrder(makeState(), makePolicy({}, {
    activity: "session", weeklyActiveMinutes: 35, tapsPerMinute: 0
  }), CURRENT_RULES);
  assert.equal(casual.mode, "low-frequency");
  assert.deepEqual(casual.order, LOW_FREQUENCY);
});

test("tap-intensive mode requires the configured generator-tap activity level", () => {
  const lowTap = selectPurchasePolicyOrder(makeState(), makePolicy({
    tapActivityThreshold: 60
  }, { activity: "continuous", weeklyActiveMinutes: 10080, tapsPerMinute: 30 }), CURRENT_RULES);
  assert.equal(lowTap.mode, "normal");

  const highTap = selectPurchasePolicyOrder(makeState(), makePolicy({
    tapActivityThreshold: 15
  }, { activity: "continuous", weeklyActiveMinutes: 10080, tapsPerMinute: 30 }), CURRENT_RULES);
  assert.equal(highTap.mode, "tap-intensive");
  assert.deepEqual(highTap.order, TAP_INTENSIVE);
});

test("expansion-ready mode requires both an occupied-board threshold and an affordable next expansion", () => {
  const cannotAfford = selectPurchasePolicyOrder(makeState({ occupied: 4, coins: 9_999 }), makePolicy(), CURRENT_RULES);
  assert.equal(cannotAfford.mode, "normal");
  assert.equal(cannotAfford.spaceAffordable, false);

  const canAfford = selectPurchasePolicyOrder(makeState({ occupied: 4, coins: 10_000 }), makePolicy(), CURRENT_RULES);
  assert.equal(canAfford.mode, "expansion-ready");
  assert.equal(canAfford.spaceAffordable, true);
  assert.ok(canAfford.affordableUpgradeIds.includes("space"));
  assert.deepEqual(canAfford.order, EXPANSION);
});

test("pressure hysteresis and minimum hold suppress mode flapping while blocked boards override the hold", () => {
  const state = makeState({ occupied: 7 });
  const policy = makePolicy({ minimumModeHoldPurchases: 3 });
  assert.equal(selectPurchasePolicyOrder(state, policy, CURRENT_RULES).mode, "high-pressure");

  state.cells = state.cells.slice(0, 4);
  assert.equal(selectPurchasePolicyOrder(state, policy, CURRENT_RULES).mode, "high-pressure");
  assert.equal(selectPurchasePolicyOrder(state, policy, CURRENT_RULES).mode, "high-pressure");
  assert.equal(selectPurchasePolicyOrder(state, policy, CURRENT_RULES).mode, "normal");

  state.adaptivePolicyMode = "low-frequency";
  state.adaptivePolicyDecisionCount = 1;
  state.adaptivePolicyLastModeSwitchDecision = 1;
  state.cells = [
    { type: "quartz" }, { type: "amethyst" }, { type: "topaz" }, { type: "sapphire" },
    { type: "emerald" }, { type: "ruby" }, { type: "garnet" }, { type: "opal" }
  ];
  assert.equal(selectPurchasePolicyOrder(state, policy, CURRENT_RULES).mode, "high-pressure");
  assert.equal(state.adaptivePolicyModeSwitchEvents.at(-1).emergency, true);
});

test("contextual report is deterministic, compares all controls, and leaves economy untouched", () => {
  const options = {
    coarseDays: 7,
    days: 1,
    finalistCount: 1,
    pressureThresholds: [0.75],
    expansionThresholds: [0.5],
    tapThresholds: [15],
    weeklyActivityThresholds: [60],
    modeHoldPurchases: [3]
  };
  const first = createContextualAdaptivePolicyReport(options);
  const second = createContextualAdaptivePolicyReport(options);
  assert.deepEqual(first, second);
  assert.equal(first.evaluation.candidatePolicyCount, 1);
  assert.equal(first.evaluation.coarseSimulationCount, 4 * 6);
  assert.equal(first.evaluation.finalSimulationCount, 4 * 8);
  assert.equal(first.evaluation.economyConfigurationOptimized, false);
  assert.equal(first.evaluation.liveEconomyMutated, false);
  assert.ok(first.controls.fixedReference.profileResults.dailyBuyer);
  assert.ok(first.controls.adaptive013.profileResults.autoTapBuyer);
  assert.ok(first.finalists[0].final.profileResults.manualBuyer);
  assert.equal(typeof first.finalists[0].profileGuard.profiles.dailyBuyer.nonRegressing, "boolean");
  assert.equal(typeof first.finalists[0].final.behaviour.withinSwitchLimit, "boolean");
  assert.equal(CURRENT_RULES.upgrades.space.baseCost, 10_000);
  assert.equal(CONTEXTUAL_MAX_MODE_SWITCH_RATE, 0.05);
});

test("contextual report validates search horizons and finalist count", () => {
  assert.throws(() => createContextualAdaptivePolicyReport({ coarseDays: 6 }), /7 to 14/);
  assert.throws(() => createContextualAdaptivePolicyReport({ days: 0 }), /1 to 60/);
  assert.throws(() => createContextualAdaptivePolicyReport({ finalistCount: 9 }), /0 to 8/);
});
