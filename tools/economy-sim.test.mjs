import test from "node:test";
import assert from "node:assert/strict";
import { GEMS } from "../src/js/data/gems.js";
import { ECONOMY, UPGRADES } from "../src/js/data/economy.js";
import {
  calculateIncome,
  getNextGemId,
  hasMergeablePair,
  getUpgradeCost,
  buyUpgrade,
  inferUpgradeLevels,
  normalizeSavedIncomeMultiplier
} from "../src/js/core/economy.js";
import { CURRENT_RULES, getDustExpansionCost, mergeAllPairs, simulateScenario, runSensitivitySweep } from "./economy-sim.mjs";

const close = (actual, expected, epsilon = 1e-10) => {
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} differs from ${expected}`);
};

function upgradeState(coins = 10_000_000) {
  return {
    coins,
    capacity: ECONOMY.startingCapacity,
    crateInterval: ECONOMY.baseCrateIntervalMs,
    clickPower: ECONOMY.startingClickPower,
    incomeMultiplier: ECONOMY.incomeMultiplierStart,
    upgradeLevels: { speed: 0, tap: 0, income: 0, space: 0 }
  };
}

test("manual board reclamation consumes Dust, removes one selected gem, and records recovery separately", () => {
  const base = {
    rules: { ...CURRENT_RULES, startingCapacity: 2, maxCapacity: 2 },
    hours: 2,
    activity: "continuous",
    interactionMode: "manual",
    // A two-cell board creates a repeatable sequence: merge a Quartz pair,
    // then fill the two cells with different tiers while holding one Dust.
    actionsPerMinute: 2,
    tapsPerMinute: 0,
    name: "dust reclamation regression"
  };
  const without = simulateScenario(base);
  const withHighest = simulateScenario({
    ...base,
    reclaimPolicy: { costDust: 1, strategy: "highest-tier" }
  });
  assert.equal(without.recycledGems, 0);
  assert.equal(without.dustSpent, 0);
  assert.ok(withHighest.recycledGems > 0);
  assert.equal(withHighest.dustSpent, withHighest.recycledGems);
  assert.ok(withHighest.dust >= 0);
  assert.ok(withHighest.lastBoardRecoveryMinute > 0);
  assert.equal(withHighest.nonFiniteDetected, false);
});

test("reclamation cannot clear a full unmergeable board without sufficient Dust", () => {
  const sealedCatalog = [{
    id: "sealed",
    name: "Sealed",
    coinsPerSecond: 0,
    mergeInto: null
  }];
  const locked = simulateScenario({
    hours: 0.2,
    activity: "continuous",
    interactionMode: "manual",
    actionsPerMinute: 30,
    tapsPerMinute: 0,
    gemDefinitions: sealedCatalog,
    startingGem: "sealed",
    reclaimPolicy: { costDust: 1, strategy: "highest-tier" }
  });

  assert.equal(locked.dust, 0);
  assert.equal(locked.dustSpent, 0);
  assert.equal(locked.recycledGems, 0);
  assert.equal(locked.occupied, locked.capacity);
  assert.ok(locked.blockedFullMinutes > 0);

  const notFull = simulateScenario({
    hours: 0.01,
    activity: "continuous",
    interactionMode: "manual",
    actionsPerMinute: 30,
    tapsPerMinute: 0,
    gemDefinitions: sealedCatalog,
    startingGem: "sealed",
    reclaimPolicy: { costDust: 1, strategy: "highest-tier" }
  });
  assert.equal(notFull.recycledGems, 0);
  assert.equal(notFull.boardFullMinutes, 0);
});

test("Dust expansion cost sequences round up and increase by the configured growth factor", () => {
  assert.deepEqual(
    Array.from({ length: 8 }, (_, index) => getDustExpansionCost(25, 1.5, index)),
    [25, 38, 57, 85, 127, 190, 285, 428]
  );
  assert.deepEqual(
    Array.from({ length: 5 }, (_, index) => getDustExpansionCost(50, 2, index)),
    [50, 100, 200, 400, 800]
  );
  assert.equal(getDustExpansionCost(400, 1, 7), 400);
  for (const args of [
    [0, 1, 0],
    [25, 0.99, 0],
    [25, 4.01, 0],
    [25, 1.5, -1],
    [25, 1.5, 1.5]
  ]) {
    assert.throws(() => getDustExpansionCost(...args), /Dust expansion cost/);
  }
});

test("Dust-funded board expansion unlocks capacity without recycling a gem", () => {
  const expanded = simulateScenario({
    rules: { ...CURRENT_RULES, startingCapacity: 2, maxCapacity: 3 },
    hours: 2,
    activity: "continuous",
    interactionMode: "manual",
    actionsPerMinute: 2,
    tapsPerMinute: 0,
    dustExpansionPolicy: { costDust: 1 }
  });

  assert.equal(expanded.dustExpansions, 1);
  assert.equal(expanded.dustExpansionSpent, 1);
  assert.equal(expanded.capacity, 3);
  assert.equal(expanded.recycledGems, 0);
  assert.equal(expanded.dustSpent, 0);
  assert.ok(expanded.lastDustExpansionMinute > 0);
  assert.ok(expanded.dust >= 0);

  const insufficientDust = simulateScenario({
    rules: { ...CURRENT_RULES, startingCapacity: 2, maxCapacity: 3 },
    hours: 0.2,
    activity: "continuous",
    interactionMode: "manual",
    actionsPerMinute: 30,
    tapsPerMinute: 0,
    gemDefinitions: [{ id: "sealed", name: "Sealed", coinsPerSecond: 0, mergeInto: null }],
    startingGem: "sealed",
    dustExpansionPolicy: { costDust: 1 }
  });
  assert.equal(insufficientDust.dust, 0);
  assert.equal(insufficientDust.dustExpansions, 0);
  assert.equal(insufficientDust.capacity, 2);
  assert.ok(insufficientDust.blockedFullMinutes > 0);

  const invalidPolicies = [
    { costDust: 0 },
    { costDust: -1 },
    { costDust: 1.5 },
    { costDust: "1" },
    null
  ];
  for (const dustExpansionPolicy of invalidPolicies) {
    if (dustExpansionPolicy === null) continue;
    assert.throws(
      () => simulateScenario({ hours: 0.01, dustExpansionPolicy }),
      /Dust expansion policy/
    );
  }
  for (const costGrowth of [0.99, 4.01, Infinity]) {
    assert.throws(
      () => simulateScenario({ hours: 0.01, dustExpansionPolicy: { costDust: 1, costGrowth } }),
      /Dust expansion cost/
    );
  }
});

test("reclamation policy rejects invalid Dust costs and strategies", () => {
  for (const reclaimPolicy of [
    { costDust: 0, strategy: "highest-tier" },
    { costDust: -1, strategy: "lowest-tier" },
    { costDust: 1.5, strategy: "highest-tier" },
    { costDust: 1, strategy: "random" },
    { costDust: 1, strategy: null }
  ]) {
    assert.throws(() => simulateScenario({ hours: 0.01, reclaimPolicy }), /Reclaim policy/);
  }
});

test("every two-to-one merge preserves total passive income", () => {
  for (const gem of GEMS) {
    if (!gem.mergeInto) continue;
    const merged = GEMS.find(candidate => candidate.id === gem.mergeInto);
    close(2 * gem.coinsPerSecond, merged.coinsPerSecond);
    close(
      calculateIncome([{ type: gem.id }, { type: gem.id }]),
      calculateIncome([{ type: merged.id }])
    );
    assert.equal(getNextGemId(gem.id, gem.id), merged.id);
  }
});

test("bulk merging is deterministic and preserves income", () => {
  const cells = Array.from({ length: 64 }, () => ({ type: "quartz" }));
  const before = calculateIncome(cells);
  const result = mergeAllPairs(cells);
  assert.equal(result.merges, 63);
  assert.deepEqual(result.cells, [{ type: "topaz" }]);
  close(calculateIncome(result.cells), before);
});

test("crate placeholders are recognised as openable Quartz for full-board guidance", () => {
  assert.equal(hasMergeablePair([{ type: "crate" }, { type: "crate" }]), true);
  assert.equal(hasMergeablePair([{ type: "crate" }, { type: "quartz" }]), true);
  assert.equal(hasMergeablePair([{ type: "ruby" }, { type: "ruby" }]), false);
  assert.equal(hasMergeablePair([{ type: "quartz" }, { type: "amethyst" }]), false);
});

test("upgrade costs grow by tier and stop at their maximum levels", () => {
  assert.deepEqual(
    [0, 1, 2, 3].map(level => getUpgradeCost("income", level)),
    [300, 600, 1200, 2400]
  );
  assert.equal(getUpgradeCost("income", UPGRADES.income.maxLevel), Infinity);
  assert.equal(getUpgradeCost("space", 1), 20_000);
  assert.equal(getUpgradeCost("space", 8), Infinity);
  assert.equal(getUpgradeCost("speed", 8), Infinity);
  assert.equal(getUpgradeCost("tap", 13), Infinity);
});

test("upgrade purchases apply their effect once and reject purchases after max level", () => {
  const state = upgradeState();
  for (let i = 0; i < UPGRADES.income.maxLevel; i++) {
    assert.equal(buyUpgrade(state, "income").success, true);
  }
  close(state.incomeMultiplier, 1.2 ** UPGRADES.income.maxLevel);
  const balanceAtCap = state.coins;
  assert.deepEqual(buyUpgrade(state, "income"), { success: false, reason: "max-level" });
  assert.equal(state.coins, balanceAtCap);

  for (let i = 0; i < UPGRADES.speed.maxLevel; i++) assert.equal(buyUpgrade(state, "speed").success, true);
  assert.equal(state.crateInterval, ECONOMY.minCrateIntervalMs);
  assert.equal(buyUpgrade(state, "speed").success, false);

  for (let i = 0; i < UPGRADES.tap.maxLevel; i++) assert.equal(buyUpgrade(state, "tap").success, true);
  close(state.clickPower, ECONOMY.maxClickPower);
  assert.equal(buyUpgrade(state, "tap").success, false);

  for (let i = 0; i < UPGRADES.space.maxLevel; i++) assert.equal(buyUpgrade(state, "space").success, true);
  assert.equal(state.capacity, ECONOMY.maxCapacity);
  assert.equal(buyUpgrade(state, "space").success, false);
});

test("legacy saves retain already-earned income while marking the former unlimited tier maxed", () => {
  const migrated = inferUpgradeLevels({
    savedUpgradeLevels: null,
    crateInterval: ECONOMY.minCrateIntervalMs,
    clickPower: ECONOMY.maxClickPower,
    incomeMultiplier: 1000,
    capacity: ECONOMY.maxCapacity
  });
  assert.deepEqual(migrated, { speed: 8, tap: 13, income: 4, space: 8 });
  // The new schema caps future purchases; loading must not erase a legacy player's
  // previously earned multiplier (up to the old loader's 1000x ceiling).
  assert.equal(normalizeSavedIncomeMultiplier(1000), 1000);
  assert.equal(normalizeSavedIncomeMultiplier(1.5), 1.5);
  assert.equal(normalizeSavedIncomeMultiplier(Infinity), 1);
  assert.equal(normalizeSavedIncomeMultiplier(-5), 1);
  assert.equal(normalizeSavedIncomeMultiplier(2000), 1000);
});

test("base progression reaches Sapphire then blocks at the eight-cell binary boundary", () => {
  const result = simulateScenario({ hours: 3, activity: "continuous", name: "baseline" });
  assert.equal(result.cratesSpawned, 255);
  assert.equal(result.highestGem, "Sapphire");
  assert.equal(result.capacity, 8);
  assert.ok(result.blockedFullMinutes > 0);
  assert.ok(result.firstBlockedFullMinute > 0);
  assert.ok(result.maxBlockedFullStreakMinutes > 0);
  assert.equal(result.nonFiniteDetected, false);
});

test("the configured upgrade path reaches Ruby without non-finite currency", () => {
  const result = simulateScenario({
    hours: 2,
    activity: "continuous",
    tapsPerMinute: 0,
    purchaseOrder: ["speed", "income", "space"],
    purchasesPerMinute: 6,
    name: "no-tap optimizer"
  });
  assert.equal(result.highestGem, "Ruby");
  assert.ok(result.firstDiscoveryMinutes.Ruby > 0 && result.firstDiscoveryMinutes.Ruby < 120);
  assert.equal(result.capacity, 13);
  assert.equal(result.multiplier, 2.074);
  assert.equal(result.nonFiniteDetected, false);
});

test("a daily five-minute player can make progress through offline crate fills", () => {
  const result = simulateScenario({
    hours: 24 * 7,
    activity: "session",
    sessionMinutes: 5,
    interactionMode: "manual",
    actionsPerMinute: 12,
    tapsPerMinute: 0,
    name: "daily casual"
  });
  assert.equal(result.highestGem, "Topaz");
  assert.ok(result.cratesSpawned > 80);
  assert.ok(result.cratesOpened > 0);
  assert.ok(result.boardActions > 0);
  assert.equal(result.nonFiniteDetected, false);
});

test("manual player actions account for one-click crate opening and two-click merges", () => {
  const result = simulateScenario({
    hours: 2,
    activity: "continuous",
    interactionMode: "manual",
    actionsPerMinute: 30,
    tapsPerMinute: 0,
    name: "manual click-through"
  });
  assert.ok(result.cratesOpened > 0);
  assert.ok(result.merges > 0);
  assert.ok(result.boardActions >= result.cratesOpened + result.merges * 2);
  assert.equal(result.highestGem, "Sapphire");
  assert.equal(result.nonFiniteDetected, false);
});

test("sensitivity sweep keeps board-expansion and Ruby pacing inside the target envelope", () => {
  const candidates = runSensitivitySweep(2);
  assert.equal(candidates.length, 9);
  assert.ok(candidates.every(candidate => candidate.targetPass));
  assert.ok(candidates.every(candidate => candidate.finite));
});


test("long-horizon checkpoints preserve economy, board, and upgrade state", () => {
  const result = simulateScenario({
    hours: 24,
    activity: "continuous",
    interactionMode: "auto",
    purchaseOrder: ["speed", "income", "space"],
    purchasesPerMinute: 6,
    name: "24-hour checkpoint regression"
  });
  const eightHour = result.checkpoints.find(item => item.minute === 480);
  const oneDay = result.checkpoints.find(item => item.minute === 1440);
  assert.ok(eightHour, "8-hour checkpoint should be recorded");
  assert.ok(oneDay, "24-hour checkpoint should be recorded");
  assert.equal(eightHour.timeSeconds, 8 * 60 * 60);
  assert.equal(oneDay.elapsedHours, 24);
  assert.ok(oneDay.totalEarned >= eightHour.totalEarned);
  assert.ok(oneDay.totalSpent >= eightHour.totalSpent);
  assert.equal(oneDay.occupancyRatio, Number((oneDay.occupied / oneDay.capacity).toFixed(3)));
  assert.deepEqual(oneDay.upgradeLevels, result.upgradeLevels);
  assert.ok(result.peakCoins >= Number(result.coins));
});

test("purchase and discovery timelines retain exact deterministic simulation seconds", () => {
  const result = simulateScenario({
    hours: 2,
    activity: "continuous",
    interactionMode: "auto",
    purchaseOrder: ["speed", "income", "space"],
    purchasesPerMinute: 6,
    name: "exact event timing"
  });
  assert.ok(result.purchaseEvents.length > 0);
  for (const event of result.purchaseEvents) {
    assert.ok(Number.isInteger(event.timeSeconds));
    assert.equal(event.minuteExact, Number((event.timeSeconds / 60).toFixed(4)));
    assert.equal(event.elapsedHours, Number((event.timeSeconds / 3600).toFixed(4)));
    assert.ok(event.after && event.before);
  }
  const speed = result.purchaseEvents.find(event => event.upgrade === "speed");
  assert.ok(speed);
  assert.ok(speed.after.crateInterval < speed.before.crateInterval);
  assert.ok(result.discoveryTimeline.length > 0);
  assert.deepEqual(
    result.discoveryTimeline.map(event => event.timeSeconds),
    [...result.discoveryTimeline.map(event => event.timeSeconds)].sort((a, b) => a - b)
  );
  for (const event of result.discoveryTimeline) {
    assert.equal(result.firstDiscoverySeconds[event.gem], event.timeSeconds);
  }
});


test("weekday activity schedules count sessions and active time exactly", () => {
  const daily = simulateScenario({
    hours: 24 * 7,
    activity: "session",
    sessionMinutes: 5,
    interactionMode: "manual",
    actionsPerMinute: 12,
    sessionDays: [0, 1, 2, 3, 4, 5, 6]
  });
  assert.equal(daily.sessionCount, 7);
  assert.equal(daily.activeMinutes, 35);
  assert.ok(daily.offlineProcessedHours > 0);
  assert.ok(daily.offlineCappedHours > 0);

  const selectedWeekdays = simulateScenario({
    hours: 24 * 14,
    activity: "session",
    sessionMinutes: 15,
    interactionMode: "manual",
    actionsPerMinute: 12,
    sessionDays: [0, 2, 4]
  });
  assert.equal(selectedWeekdays.sessionCount, 6);
  assert.equal(selectedWeekdays.activeMinutes, 90);
  assert.equal(selectedWeekdays.sessionDays.join(","), "0,2,4");
  assert.ok(selectedWeekdays.offlineProcessedHours > 0);
  assert.ok(selectedWeekdays.offlineCappedHours > 0);
});

test("session schedules reject invalid weekdays and sessions crossing midnight", () => {
  assert.throws(() => simulateScenario({ hours: 24, activity: "session", sessionDays: [0, 0] }), /unique weekday indices/);
  assert.throws(() => simulateScenario({ hours: 24, activity: "session", sessionDays: [7] }), /weekday indices/);
  assert.throws(() => simulateScenario({ hours: 24, activity: "session", sessionStartHour: 23, sessionMinutes: 120 }), /fit the selected session/);
});

test("unattended time is distinguished from manual player progress", () => {
  const idle = simulateScenario({ hours: 24, activity: "idle", interactionMode: "manual" });
  assert.equal(idle.sessionCount, 0);
  assert.equal(idle.activeMinutes, 0);
  assert.equal(idle.cratesOpened, 0);
  assert.equal(idle.lastProgressMinute, null);

  const active = simulateScenario({
    hours: 2, activity: "continuous", interactionMode: "manual", actionsPerMinute: 30
  });
  assert.equal(active.sessionCount, 1);
  assert.ok(active.activeMinutes > 0);
  assert.ok(active.lastInteractionMinute > 0);
  assert.ok(active.lastBoardProgressMinute > 0);
  assert.ok(active.lastProgressMinute > 0);
});


test("workbench reserve is a fraction of the next expansion price and ends at the capacity cap", async () => {
  const { calculateSpaceReserve, CURRENT_RULES } = await import("./economy-sim.mjs");
  assert.equal(calculateSpaceReserve(CURRENT_RULES, 0, 0), 0);
  assert.equal(calculateSpaceReserve(CURRENT_RULES, 0, 0.5), 5_000);
  assert.equal(calculateSpaceReserve(CURRENT_RULES, 1, 0.5), 10_000);
  assert.equal(calculateSpaceReserve(CURRENT_RULES, UPGRADES.space.maxLevel, 1), 0);
  assert.throws(() => calculateSpaceReserve(CURRENT_RULES, 0, 1.1), /between 0 and 1/);
});

test("a fully funded expansion reserve buys space before spending the reserved balance elsewhere", async () => {
  const { CURRENT_RULES } = await import("./economy-sim.mjs");
  const rules = {
    ...CURRENT_RULES,
    upgrades: {
      ...CURRENT_RULES.upgrades,
      speed: { ...CURRENT_RULES.upgrades.speed, baseCost: 1_000 },
      income: { ...CURRENT_RULES.upgrades.income, baseCost: 5_000 },
      tap: { ...CURRENT_RULES.upgrades.tap, baseCost: 1_000 },
      space: { ...CURRENT_RULES.upgrades.space, baseCost: 60 }
    }
  };
  const result = simulateScenario({
    rules,
    hours: 1,
    activity: "continuous",
    interactionMode: "auto",
    purchasePolicy: {
      order: ["speed", "income", "space", "tap"],
      reserveSpaceFraction: 1,
      purchasesPerMinute: 6
    }
  });
  assert.ok(result.purchaseEvents.length > 0);
  assert.equal(result.purchaseEvents[0].upgrade, "space");
  assert.ok(result.purchasePolicyReserveSkips > 0);
  assert.equal(result.purchaseEvents[0].reservedForSpaceCoins, undefined);
  assert.equal(result.nonFiniteDetected, false);
});

test("zero-reserve policy preserves the legacy ordered-purchase event sequence", () => {
  const common = {
    hours: 4,
    activity: "continuous",
    interactionMode: "auto",
    purchasesPerMinute: 6,
    name: "zero-reserve compatibility"
  };
  const legacy = simulateScenario({ ...common, purchaseOrder: ["speed", "income", "space"] });
  const policy = simulateScenario({
    ...common,
    purchasePolicy: {
      order: ["speed", "income", "space"],
      reserveSpaceFraction: 0,
      purchasesPerMinute: 6
    }
  });
  assert.deepEqual(policy.purchaseEvents, legacy.purchaseEvents);
  assert.deepEqual(policy.upgradePurchases, legacy.upgradePurchases);
  assert.equal(policy.purchasePolicyReserveSkips, 0);
});

test("purchase policies reject duplicate, unknown, and invalid reserve settings", () => {
  assert.throws(() => simulateScenario({
    hours: 0.1,
    purchasePolicy: { order: ["space", "space"], reserveSpaceFraction: 0 }
  }), /duplicate upgrades/);
  assert.throws(() => simulateScenario({
    hours: 0.1,
    purchasePolicy: { order: ["unknown"], reserveSpaceFraction: 0 }
  }), /unknown upgrade/);
  assert.throws(() => simulateScenario({
    hours: 0.1,
    purchasePolicy: { order: ["space"], reserveSpaceFraction: -0.1 }
  }), /between 0 and 1/);
});


test("adaptive purchase priorities switch at the configured occupancy threshold", async () => {
  const { selectPurchasePolicyOrder } = await import("./economy-sim.mjs");
  const policy = {
    order: ["income", "speed", "space", "tap"],
    adaptive: { occupancyThreshold: 0.75, highPressureOrder: ["space", "income", "speed", "tap"] }
  };
  const lowPressure = { capacity: 8, cells: Array.from({ length: 5 }, () => ({ type: "quartz" })) };
  const atThreshold = { capacity: 8, cells: Array.from({ length: 6 }, () => ({ type: "quartz" })) };
  assert.equal(selectPurchasePolicyOrder(lowPressure, policy).mode, "normal");
  assert.deepEqual(selectPurchasePolicyOrder(lowPressure, policy).order, policy.order);
  assert.equal(selectPurchasePolicyOrder(atThreshold, policy).mode, "high-pressure");
  assert.deepEqual(selectPurchasePolicyOrder(atThreshold, policy).order, policy.adaptive.highPressureOrder);
  assert.equal(selectPurchasePolicyOrder(atThreshold, policy).occupancyRatio, 0.75);
});

test("a completely full board without a mergeable pair triggers high-pressure purchasing at a 100% threshold", async () => {
  const { selectPurchasePolicyOrder } = await import("./economy-sim.mjs");
  const { GEMS } = await import("../src/js/data/gems.js");
  const policy = {
    order: ["income", "speed", "space", "tap"],
    adaptive: { occupancyThreshold: 1, highPressureOrder: ["space", "income", "speed", "tap"] }
  };
  const state = { capacity: 8, cells: GEMS.slice(0, 8).map(gem => ({ type: gem.id })) };
  const decision = selectPurchasePolicyOrder(state, policy);
  assert.equal(decision.mode, "high-pressure");
  assert.deepEqual(decision.order, policy.adaptive.highPressureOrder);
  assert.equal(decision.occupancyRatio, 1);
});

test("adaptive purchase settings reject invalid thresholds and malformed priority orders", () => {
  assert.throws(() => simulateScenario({
    hours: 0.1,
    purchasePolicy: {
      order: ["income", "speed", "space", "tap"],
      adaptive: { occupancyThreshold: 0, highPressureOrder: ["space"] }
    }
  }), /occupancy threshold/);
  assert.throws(() => simulateScenario({
    hours: 0.1,
    purchasePolicy: {
      order: ["income", "speed", "space", "tap"],
      adaptive: { occupancyThreshold: 0.75, highPressureOrder: ["space", "space"] }
    }
  }), /duplicate upgrades/);
  assert.throws(() => simulateScenario({
    hours: 0.1,
    purchasePolicy: {
      order: ["income", "speed", "space", "tap"],
      adaptive: { occupancyThreshold: 0.75, highPressureOrder: ["unknown"] }
    }
  }), /unknown upgrade/);
});

test("adaptive policy metadata is exposed without changing economy rules", () => {
  const result = simulateScenario({
    hours: 0.1,
    activity: "continuous",
    purchasePolicy: {
      order: ["income", "space", "speed", "tap"],
      reserveSpaceFraction: 0.5,
      adaptive: { occupancyThreshold: 0.875, highPressureOrder: ["space", "income", "speed", "tap"] }
    }
  });
  assert.deepEqual(result.purchasePolicy.adaptive, {
    occupancyThreshold: 0.875,
    highPressureOrder: ["space", "income", "speed", "tap"]
  });
  assert.equal(CURRENT_RULES.upgrades.space.baseCost, 10_000);
});


test("adaptive stability controls can be enabled without unrelated contextual priority orders", () => {
  const result = simulateScenario({
    hours: 0.1,
    activity: "continuous",
    purchasePolicy: {
      order: ["income", "space", "speed", "tap"],
      adaptive: {
        occupancyThreshold: 0.875,
        highPressureOrder: ["space", "speed", "income", "tap"],
        occupancyHysteresis: 0.0625,
        minimumModeHoldPurchases: 3
      }
    }
  });
  assert.deepEqual(result.purchasePolicy.adaptive, {
    occupancyThreshold: 0.875,
    highPressureOrder: ["space", "speed", "income", "tap"],
    occupancyHysteresis: 0.0625,
    minimumModeHoldPurchases: 3,
    contextual: true
  });
  assert.equal(CURRENT_RULES.upgrades.space.baseCost, 10_000);
});

test("standalone adaptive hysteresis holds pressure mode inside the hysteresis band", async () => {
  const { selectPurchasePolicyOrder } = await import("./economy-sim.mjs");
  const cellTypes = ["quartz", "amethyst", "topaz", "sapphire", "emerald", "ruby", "garnet", "opal"];
  const state = {
    cells: Array.from({ length: 10 }, (_, index) => ({ type: cellTypes[index % cellTypes.length] })),
    capacity: 16,
    coins: 0,
    upgradeLevels: { speed: 0, tap: 0, income: 0, space: 0 },
    timeSeconds: 600,
    adaptivePolicyMode: "high-pressure",
    adaptivePolicyDecisionCount: 10,
    adaptivePolicyLastModeSwitchDecision: 8,
    adaptivePolicyModeSwitches: 1,
    adaptivePolicyModeCounts: { "high-pressure": 10 },
    adaptivePolicyModeSwitchEvents: []
  };
  const policy = {
    order: ["income", "space", "speed", "tap"],
    activityContext: {},
    adaptive: {
      occupancyThreshold: 0.625,
      highPressureOrder: ["space", "speed", "income", "tap"],
      occupancyHysteresis: 0.0625,
      minimumModeHoldPurchases: 1,
      contextual: true
    }
  };
  assert.equal(selectPurchasePolicyOrder(state, policy, CURRENT_RULES).mode, "high-pressure");
  state.cells = state.cells.slice(0, 9);
  assert.equal(selectPurchasePolicyOrder(state, policy, CURRENT_RULES).mode, "high-pressure");
  state.cells = state.cells.slice(0, 8);
  assert.equal(selectPurchasePolicyOrder(state, policy, CURRENT_RULES).mode, "normal");
});


test("research purchase level caps stop selected upgrades while other upgrades remain purchasable", () => {
  const result = simulateScenario({
    hours: 4,
    activity: "continuous",
    interactionMode: "auto",
    purchasePolicy: {
      order: ["space", "income", "speed"],
      maxLevels: { space: 2 },
      purchasesPerMinute: 6
    }
  });
  assert.equal(result.upgradeLevels.space, 2);
  assert.equal(result.capacity, 10);
  assert.ok(result.upgradeLevels.income > 0);
  assert.ok(result.upgradeLevels.speed > 0);
  assert.deepEqual(result.purchasePolicy.maxLevels, { space: 2 });
  assert.ok(result.purchaseEvents.filter(event => event.upgrade === "space").every(event => event.level <= 2));
});

test("research purchase level caps can defer Space completely", () => {
  const result = simulateScenario({
    hours: 4,
    activity: "continuous",
    interactionMode: "auto",
    purchasePolicy: {
      order: ["income", "speed", "space"],
      maxLevels: { space: 0 },
      purchasesPerMinute: 6
    }
  });
  assert.equal(result.upgradeLevels.space, 0);
  assert.equal(result.capacity, CURRENT_RULES.startingCapacity);
  assert.equal(result.purchaseEvents.some(event => event.upgrade === "space"), false);
  assert.ok(result.upgradeLevels.income > 0);
  assert.ok(result.upgradeLevels.speed > 0);
});

test("research purchase level caps reject malformed, unknown, and out-of-range limits", () => {
  for (const maxLevels of [
    [],
    "space",
    { unknown: 1 },
    { space: -1 },
    { space: 1.5 },
    { space: CURRENT_RULES.upgrades.space.maxLevel + 1 }
  ]) {
    assert.throws(
      () => simulateScenario({ hours: 0.1, purchasePolicy: { order: ["space"], maxLevels } }),
      /Purchase level caps|Purchase level cap/
    );
  }
});
