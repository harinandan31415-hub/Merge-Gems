import test from "node:test";
import assert from "node:assert/strict";
import { CURRENT_RULES } from "./economy-sim.mjs";
import {
  PURCHASE_POLICY_FINAL_PROFILE_KEYS,
  PURCHASE_POLICY_RESERVE_FRACTIONS,
  PURCHASE_POLICY_SEARCH_PROFILE_KEYS,
  aggregatePurchasePolicyScores,
  comparePurchasePolicyEvaluations,
  createPurchasePolicyReport,
  evaluatePurchasePolicyProfile,
  generatePurchasePolicies,
  getProfileRelevantUpgradeIds,
  scorePurchasePolicyScenario
} from "./economy-policy-optimize.mjs";
import { LONG_HORIZON_PROFILES } from "./economy-long-horizon.mjs";

test("purchase-policy generation exhaustively covers all unique order and reserve combinations", () => {
  const policies = generatePurchasePolicies();
  assert.equal(policies.length, 72);
  assert.equal(new Set(policies.map(policy => policy.order.join("|"))).size, 24);
  assert.deepEqual([...new Set(policies.map(policy => policy.reserveSpaceFraction))], [0, 0.5, 1]);
  assert.equal(policies[0].id, "policy-001");
  assert.equal(policies[71].id, "policy-072");
  assert.deepEqual(generatePurchasePolicies(), policies);
});

test("purchase-policy generation validates and deduplicates custom bounded search inputs", () => {
  const order = ["space", "speed", "income", "tap"];
  const policies = generatePurchasePolicies({
    orders: [order, order],
    reserveFractions: [0, 0.5, 0.5]
  });
  assert.equal(policies.length, 2);
  assert.throws(() => generatePurchasePolicies({ orders: [["space", "speed"]] }), /exactly once/);
  assert.throws(() => generatePurchasePolicies({ reserveFractions: [-0.1] }), /from 0 to 1/);
});

test("cross-profile aggregation rewards strong average results without hiding the weakest profile", () => {
  const aggregate = aggregatePurchasePolicyScores({
    daily: { qualityScore: 900 },
    weekly: { qualityScore: 500 },
    continuous: { qualityScore: 700 }
  });
  assert.equal(aggregate.meanProfileScore, 700);
  assert.equal(aggregate.worstProfileScore, 500);
  assert.equal(aggregate.qualityScore, 630);
  const strongWorst = { id: "robust", qualityScore: 800, worstProfileScore: 700, meanProfileScore: 850 };
  const highMean = { id: "overfit", qualityScore: 800, worstProfileScore: 400, meanProfileScore: 950 };
  assert.ok(comparePurchasePolicyEvaluations(strongWorst, highMean) < 0);
});

test("policy scoring uses profile-relevant upgrade levels and classifies the known content ceiling", () => {
  const result = {
    highestGem: "Ruby",
    capacity: 16,
    blockedFullMinutes: 30,
    maxBlockedFullStreakMinutes: 30,
    upgradeLevels: { space: 8, speed: 8, income: 4, tap: 0 }
  };
  const noTapProfile = { tapsPerMinute: 0 };
  const tapProfile = { tapsPerMinute: 30 };
  const noTap = scorePurchasePolicyScenario(result, noTapProfile, CURRENT_RULES);
  const withTap = scorePurchasePolicyScenario(result, tapProfile, CURRENT_RULES);
  assert.equal(noTap.score, 1000);
  assert.equal(withTap.score, 985);
  assert.deepEqual(getProfileRelevantUpgradeIds(noTapProfile), ["space", "speed", "income"]);
  assert.deepEqual(getProfileRelevantUpgradeIds(tapProfile), ["space", "speed", "income", "tap"]);
  assert.equal(noTap.boardLock.status, "known-content-ceiling");
});

test("irrelevant generator-tap purchases reduce a no-tap profile's purchase-efficiency score", () => {
  const result = {
    highestGem: "Ruby",
    capacity: 16,
    maxBlockedFullStreakMinutes: 0,
    upgradeLevels: { space: 8, speed: 8, income: 4, tap: 13 },
    totalSpent: 1_000,
    purchaseEvents: [{ upgrade: "tap", cost: 250 }]
  };
  const scored = scorePurchasePolicyScenario(result, { tapsPerMinute: 0 }, CURRENT_RULES);
  assert.equal(scored.irrelevantUpgradeSpend, 250);
  assert.equal(scored.purchaseEfficiency, 0.75);
  assert.equal(scored.components.purchaseEfficiency, 75);
  assert.equal(scored.score, 975);
});

test("profile evaluator preserves the current control and applies the same economy to a policy candidate", () => {
  const profile = LONG_HORIZON_PROFILES.find(item => item.key === "dailyBuyer");
  const control = evaluatePurchasePolicyProfile(profile, null, { days: 1 });
  const candidate = evaluatePurchasePolicyProfile(profile, {
    id: "space-first-reserved",
    order: ["space", "speed", "income", "tap"],
    reserveSpaceFraction: 0.5
  }, { days: 1 });
  assert.equal(control.profile.key, "dailyBuyer");
  assert.deepEqual(control.purchases.policy.order, profile.purchaseOrder);
  assert.equal(control.purchases.policy.reserveSpaceFraction, 0);
  assert.equal(candidate.purchases.policy.reserveSpaceFraction, 0.5);
  assert.equal(candidate.safety.nonFiniteDetected, false);
  assert.ok(candidate.purchases.events.every(event => Number.isInteger(event.timeSeconds)));
  assert.equal(candidate.purchases.events.length, candidate.purchases.count);
  assert.equal(candidate.currency.totalSpent >= 0, true);
});

test("purchase-policy report is deterministic, bounded, profile-aware, and leaves economy untouched", () => {
  const order = ["space", "speed", "income", "tap"];
  const options = {
    coarseDays: 7,
    days: 1,
    finalistCount: 1,
    reserveFractions: [0, 1],
    orders: [order]
  };
  const first = createPurchasePolicyReport(options);
  const second = createPurchasePolicyReport(options);
  assert.deepEqual(first, second);
  assert.equal(first.schemaVersion, 1);
  assert.equal(first.evaluation.candidatePolicyCount, 2);
  assert.equal(first.evaluation.coarseSimulationCount, 3 * PURCHASE_POLICY_SEARCH_PROFILE_KEYS.length);
  assert.equal(first.evaluation.finalSimulationCount, 2 * PURCHASE_POLICY_FINAL_PROFILE_KEYS.length);
  assert.equal(first.evaluation.economyConfigurationOptimized, false);
  assert.equal(first.evaluation.liveEconomyMutated, false);
  assert.deepEqual(first.evaluation.coarseProfileKeys, PURCHASE_POLICY_SEARCH_PROFILE_KEYS);
  assert.deepEqual(first.evaluation.finalProfileKeys, PURCHASE_POLICY_FINAL_PROFILE_KEYS);
  assert.ok(first.control.final.qualityScore >= 0 && first.control.final.qualityScore <= 1000);
  assert.equal(first.finalists.length, 1);
  assert.ok(first.finalists[0].final.profileResults.dailyBuyer);
  assert.deepEqual(Object.keys(first.coarseProfileLeaders), PURCHASE_POLICY_SEARCH_PROFILE_KEYS);
  assert.deepEqual(Object.keys(first.finalProfileLeaders), PURCHASE_POLICY_FINAL_PROFILE_KEYS);
  assert.ok(first.coarseProfileLeaders.weekendBuyer.qualityScore >= 0);
  assert.ok(first.finalProfileLeaders.autoTapBuyer.qualityScore >= 0);
  assert.equal(CURRENT_RULES.upgrades.space.baseCost, 10_000);
});

test("purchase-policy report validates coarse horizon, finalist count, and final horizon", () => {
  assert.throws(() => createPurchasePolicyReport({ coarseDays: 6 }), /7 to 14/);
  assert.throws(() => createPurchasePolicyReport({ days: 0 }), /1 to 60/);
  assert.throws(() => createPurchasePolicyReport({ finalistCount: 9 }), /0 to 8/);
});


test("candidate policies omit generator-tap upgrades for profiles that never tap", () => {
  const noTapProfile = LONG_HORIZON_PROFILES.find(item => item.key === "dailyBuyer");
  const policy = {
    id: "tap-first-but-profile-aware",
    order: ["tap", "space", "speed", "income"],
    reserveSpaceFraction: 0
  };
  const result = evaluatePurchasePolicyProfile(noTapProfile, policy, { days: 1 });
  assert.deepEqual(result.purchases.eligibleUpgradeIds, ["space", "speed", "income"]);
  assert.deepEqual(result.purchases.policy.order, ["space", "speed", "income"]);
  assert.equal(result.purchases.upgradeLevels.tap, 0);
  assert.equal(result.purchases.events.some(event => event.upgrade === "tap"), false);
  assert.equal(result.purchases.irrelevantUpgradeSpend, 0);
  assert.equal(result.purchases.purchaseEfficiency, 1);

  const tapProfile = LONG_HORIZON_PROFILES.find(item => item.key === "autoTapBuyer");
  const tapResult = evaluatePurchasePolicyProfile(tapProfile, policy, {
    days: 1,
    hoursOverride: 0.5
  });
  assert.deepEqual(tapResult.purchases.eligibleUpgradeIds, ["space", "speed", "income", "tap"]);
  assert.ok(tapResult.purchases.events.some(event => event.upgrade === "tap"));
});

test("profile-relevant max levels produce an explicit stop time without pretending every game upgrade is maxed", () => {
  const profile = LONG_HORIZON_PROFILES.find(item => item.key === "dailyBuyer");
  const result = evaluatePurchasePolicyProfile(profile, {
    id: "no-generator-tap-policy",
    order: ["space", "speed", "income", "tap"],
    reserveSpaceFraction: 0
  }, { days: 30 });
  assert.equal(result.purchases.allRelevantUpgradesMaxed, true);
  assert.equal(result.purchases.allGameUpgradesMaxed, false);
  assert.ok(result.purchases.firstAllRelevantUpgradesMaxedMinute > 0);
  assert.equal(result.purchases.stopReason, "profile-relevant-upgrades-maxed");
  assert.equal(result.purchases.upgradeLevels.tap, 0);
  assert.ok(result.purchases.postMaxWindowMinutes > 0);
  assert.ok(result.purchases.events.every(event => event.upgrade !== "tap"));
});


test("profile-aware adaptive purchase orders filter tap for a player who never taps", () => {
  const profile = LONG_HORIZON_PROFILES.find(item => item.key === "dailyBuyer");
  const result = evaluatePurchasePolicyProfile(profile, {
    id: "adaptive-no-tap",
    order: ["income", "speed", "space", "tap"],
    reserveSpaceFraction: 0,
    adaptive: {
      occupancyThreshold: 0.75,
      highPressureOrder: ["space", "income", "speed", "tap"]
    }
  }, { days: 1 });
  assert.deepEqual(result.purchases.policy.order, ["income", "speed", "space"]);
  assert.deepEqual(result.purchases.policy.adaptive.highPressureOrder, ["space", "income", "speed"]);
  assert.equal(result.purchases.upgradeLevels.tap, 0);
});
