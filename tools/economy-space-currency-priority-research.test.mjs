import test from "node:test";
import assert from "node:assert/strict";
import { GEMS } from "../src/js/data/gems.js";
import {
  SPACE_CURRENCY_PRIORITY_PROFILE_KEYS,
  SPACE_CURRENCY_PRIORITY_STRATEGIES,
  SPACE_CURRENCY_PRIORITY_EXPANSIONS,
  SPACE_CURRENCY_PRIORITY_EXTENSION_DEPTHS,
  createSpaceCurrencyPriorityReport,
  formatSpaceCurrencyPriorityReport
} from "./economy-space-currency-priority-research.mjs";

test("Space/currency research spans partial reserves, purchase rates, and priority orders", () => {
  assert.deepEqual(SPACE_CURRENCY_PRIORITY_PROFILE_KEYS, [
    "dailyCasual", "dailyCasual15", "dailyCasual30"
  ]);
  assert.equal(SPACE_CURRENCY_PRIORITY_STRATEGIES.length, 12);
  assert.deepEqual(SPACE_CURRENCY_PRIORITY_STRATEGIES.slice(2, 6).map(strategy => strategy.reserveSpaceFraction), [
    0, 0.25, 0.5, 0.75
  ]);
  assert.ok(SPACE_CURRENCY_PRIORITY_STRATEGIES.some(strategy => strategy.purchasesPerMinute === 0.25));
  assert.ok(SPACE_CURRENCY_PRIORITY_STRATEGIES.some(strategy => strategy.purchasesPerMinute === 2));
  assert.ok(SPACE_CURRENCY_PRIORITY_STRATEGIES.some(strategy => strategy.order.includes("tap")));
  assert.deepEqual(SPACE_CURRENCY_PRIORITY_EXPANSIONS.map(candidate => candidate.id), [
    "no-expansion", "dust-space-25"
  ]);
  assert.deepEqual(SPACE_CURRENCY_PRIORITY_EXTENSION_DEPTHS, [0, 4]);
});

test("Space/currency report is deterministic, complete, and leaves live data unchanged", () => {
  const liveGems = structuredClone(GEMS);
  const options = {
    days: 1,
    profileKeys: ["dailyCasual", "dailyCasual30"],
    strategies: SPACE_CURRENCY_PRIORITY_STRATEGIES.slice(0, 6),
    extensionDepths: [0]
  };
  const first = createSpaceCurrencyPriorityReport(options);
  const second = createSpaceCurrencyPriorityReport(options);

  assert.deepEqual(first, second);
  assert.equal(first.experiment.expectedSimulationCount, 24);
  assert.equal(first.results.length, 24);
  assert.equal(first.experiment.liveEconomyMutated, false);
  assert.equal(first.experiment.liveGemDataMutated, false);
  assert.equal(first.experiment.playerFacingBehaviourChanged, false);
  assert.equal(first.experiment.purchaseRulesMutated, false);
  assert.equal(first.experiment.simulatorPolicyMutated, false);
  assert.deepEqual(GEMS, liveGems);

  const orderedGemNames = [
    ...GEMS.map(gem => gem.name),
    ...first.experiment.catalogs.find(catalog => catalog.extensionDepth === 4).addedGems.map(gem => gem.name)
  ];
  for (const result of first.results) {
    assert.ok(result.board.capacity >= 8);
    const furthestDiscovered = [...orderedGemNames].reverse()
      .find(name => Object.hasOwn(result.progression.firstDiscoveryMinutes, name));
    assert.equal(result.progression.furthestDiscoveredGem, furthestDiscovered ?? "None");
    assert.equal(
      result.progression.furthestDiscoveredMinute,
      furthestDiscovered ? result.progression.firstDiscoveryMinutes[furthestDiscovered] : null
    );
    assert.equal(typeof result.progression.highestGemOnBoardAtEnd, "string");
    assert.equal(result.dust.accountingDifference, 0);
    assert.equal(result.economy.accountingDifference, 0);
    assert.equal(typeof result.economy.totalEarned, "number");
    assert.equal(typeof result.economy.totalSpent, "number");
    assert.equal(typeof result.economy.endingCoins, "number");
    assert.equal(typeof result.economy.upgradeLevels.space, "number");
    assert.equal(typeof result.economy.coinsSpentByUpgrade.tap, "number");
    assert.ok(result.dust.expansionCount >= 0);
    assert.ok(result.dust.expansionSpent >= 0);
    for (const id of ["space", "speed", "income", "tap"]) {
      assert.equal(
        result.economy.coinsSpentByUpgrade[id],
        result.economy.purchaseMinutesByUpgrade[id].reduce((sum, event) => sum + event.cost, 0)
      );
      assert.equal(
        result.economy.purchaseCounts[id],
        result.economy.purchaseMinutesByUpgrade[id].length
      );
    }
    assert.ok(result.economy.coinsSpentAfterIncomeAndSpeedCapped === null
      || typeof result.economy.coinsSpentAfterIncomeAndSpeedCapped === "number");
  }

  const noPurchaseRows = first.results.filter(result => result.strategy.id === "no-purchases");
  assert.ok(noPurchaseRows.every(result => result.economy.totalSpent === 0));
  assert.ok(noPurchaseRows.every(result => result.economy.purchaseMinutesByUpgrade.space.length === 0));

  const reservedRows = first.results.filter(result => result.strategy.reserveSpaceFraction > 0);
  assert.ok(reservedRows.every(result => result.strategy.order.includes("space")));
  assert.ok(reservedRows.every(result => result.strategy.reserveSpaceFraction <= 1));

  for (const [id, comparison] of Object.entries(first.comparisons)) {
    assert.ok(id.includes("|"));
    assert.equal(typeof comparison.progressionRankDifference, "number");
    assert.equal(typeof comparison.furthestDiscoveredGemBefore, "string");
    assert.equal(typeof comparison.furthestDiscoveredGemAfter, "string");
    assert.equal(typeof comparison.blockedFullMinutesReduction, "number");
    assert.equal(typeof comparison.coinsEarnedDifference, "number");
    assert.equal(typeof comparison.coinsSpentDifference, "number");
    assert.equal(typeof comparison.endingCoinsDifference, "number");
    assert.equal(typeof comparison.upgradeLevelChanges.space, "number");
  }
});

test("Space/currency research rejects invalid rates, reserves, profiles, and expansions", () => {
  assert.throws(
    () => createSpaceCurrencyPriorityReport({ days: 0 }),
    /Research days/
  );
  assert.throws(
    () => createSpaceCurrencyPriorityReport({ days: 1, profileKeys: ["unknown"] }),
    /Profile keys/
  );
  assert.throws(
    () => createSpaceCurrencyPriorityReport({
      days: 1,
      strategies: [{
        id: "bad-rate",
        label: "Bad rate",
        order: ["space"],
        purchasesPerMinute: -1,
        reserveSpaceFraction: 0
      }]
    }),
    /Purchase strategies/
  );
  assert.throws(
    () => createSpaceCurrencyPriorityReport({
      days: 1,
      strategies: [{
        id: "bad-reserve",
        label: "Bad reserve",
        order: ["income", "speed"],
        purchasesPerMinute: 1,
        reserveSpaceFraction: 0.5
      }]
    }),
    /Purchase strategies/
  );
  assert.throws(
    () => createSpaceCurrencyPriorityReport({
      days: 1,
      strategies: [{
        id: "too-much-reserve",
        label: "Too much reserve",
        order: ["space"],
        purchasesPerMinute: 1,
        reserveSpaceFraction: 1.1
      }]
    }),
    /Purchase strategies/
  );
  assert.throws(
    () => createSpaceCurrencyPriorityReport({
      days: 1,
      expansionCandidates: [
        SPACE_CURRENCY_PRIORITY_EXPANSIONS[0],
        { id: "bad-cost", label: "Bad", policy: { costDust: 0 } }
      ]
    }),
    /Expansion candidates/
  );
});

test("Space/currency formatter reports cash balances and post-cap upgrade spending", () => {
  const report = createSpaceCurrencyPriorityReport({
    days: 1,
    profileKeys: ["dailyCasual"],
    strategies: SPACE_CURRENCY_PRIORITY_STRATEGIES.slice(0, 3),
    extensionDepths: [0]
  });
  const output = formatSpaceCurrencyPriorityReport(report);
  assert.match(output, /Coins earned/);
  assert.match(output, /Coins spent/);
  assert.match(output, /Ending coins/);
  assert.match(output, /Post-cap spend/);
  assert.match(output, /Space reserve/);
  assert.doesNotMatch(output, /\bundefined\b/);
});
