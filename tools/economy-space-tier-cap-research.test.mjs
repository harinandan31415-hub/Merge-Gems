import test from "node:test";
import assert from "node:assert/strict";
import { GEMS } from "../src/js/data/gems.js";
import {
  SPACE_TIER_CAP_PROFILE_KEYS,
  SPACE_TIER_CAP_VALUES,
  SPACE_TIER_CAP_STRATEGIES,
  SPACE_TIER_CAP_EXPANSIONS,
  SPACE_TIER_CAP_EXTENSION_DEPTHS,
  createSpaceTierCapReport,
  formatSpaceTierCapReport
} from "./economy-space-tier-cap-research.mjs";

test("partial Space research spans all paid-level caps, purchase orders, and Dust controls", () => {
  assert.deepEqual(SPACE_TIER_CAP_VALUES, [0, 1, 2, 4, 6, 8]);
  assert.deepEqual(SPACE_TIER_CAP_STRATEGIES.map(strategy => strategy.id), [
    "income-speed-space",
    "space-income-speed",
    "speed-income-space"
  ]);
  assert.deepEqual(SPACE_TIER_CAP_PROFILE_KEYS, ["dailyCasual", "dailyCasual15", "dailyCasual30"]);
  assert.deepEqual(SPACE_TIER_CAP_EXPANSIONS.map(candidate => candidate.id), ["no-expansion", "dust-space-25"]);
  assert.deepEqual(SPACE_TIER_CAP_EXTENSION_DEPTHS, [0, 4]);
});

test("partial Space report is deterministic, accounts for every currency unit, and preserves live gem data", () => {
  const liveGems = structuredClone(GEMS);
  const options = {
    days: 2,
    profileKeys: ["dailyCasual", "dailyCasual30"],
    strategies: SPACE_TIER_CAP_STRATEGIES.slice(0, 2),
    spaceCaps: [0, 2, 8],
    extensionDepths: [0]
  };
  const first = createSpaceTierCapReport(options);
  const second = createSpaceTierCapReport(options);
  assert.deepEqual(first, second);
  assert.equal(first.experiment.expectedSimulationCount, 24);
  assert.equal(first.results.length, 24);
  assert.equal(first.experiment.liveEconomyMutated, false);
  assert.equal(first.experiment.liveGemDataMutated, false);
  assert.equal(first.experiment.playerFacingBehaviourChanged, false);
  assert.equal(first.experiment.purchaseRulesMutated, false);
  assert.equal(first.experiment.simulatorPolicyMutated, false);
  assert.equal(first.experiment.purchaseLevelCapsAreResearchOnly, true);
  assert.deepEqual(GEMS, liveGems);

  for (const row of first.results) {
    assert.ok(row.economy.upgradeLevels.space <= row.spaceLevelCap);
    assert.equal(row.board.paidSpaceCapacity, 8 + row.economy.upgradeLevels.space);
    assert.ok(row.board.capacity >= row.board.paidSpaceCapacity);
    assert.equal(row.economy.accountingDifference, 0);
    assert.equal(row.dust.accountingDifference, 0);
    assert.equal(row.economy.nonFiniteDetected, false);
    const furthestDiscovered = [...GEMS].reverse()
      .find(gem => Object.hasOwn(row.progression.firstDiscoveryMinutes, gem.name));
    assert.equal(row.progression.furthestDiscoveredGem, furthestDiscovered?.name ?? "None");
    assert.equal(
      row.progression.furthestDiscoveredMinute,
      furthestDiscovered ? row.progression.firstDiscoveryMinutes[furthestDiscovered.name] : null
    );
    assert.equal(typeof row.progression.highestGemOnBoardAtEnd, "string");
    for (const id of ["space", "speed", "income", "tap"]) {
      assert.equal(
        row.economy.coinsSpentByUpgrade[id],
        row.economy.purchaseEventsByUpgrade[id].reduce((sum, event) => sum + event.cost, 0)
      );
      assert.equal(
        row.economy.purchaseCounts[id],
        row.economy.purchaseEventsByUpgrade[id].length
      );
    }
    if (row.spaceLevelCap === 0) {
      assert.equal(row.economy.upgradeLevels.space, 0);
      assert.equal(row.economy.purchaseCounts.space, 0);
    }
  }

  for (const comparison of Object.values(first.comparisons)) {
    assert.equal(typeof comparison.blockedFullMinutesReduction, "number");
    assert.equal(typeof comparison.coinsEarnedDifference, "number");
    assert.equal(typeof comparison.endingCoinsDifference, "number");
    assert.equal(typeof comparison.progressionRankDifference, "number");
  }
});

test("partial Space research rejects invalid caps, profiles, purchase orders, and expansion prices", () => {
  assert.throws(() => createSpaceTierCapReport({ days: 0 }), /Research days/);
  assert.throws(() => createSpaceTierCapReport({ days: 1, profileKeys: ["unknown"] }), /Profile keys/);
  for (const spaceCaps of [[], [0, 0], [-1], [9], [1.5]]) {
    assert.throws(() => createSpaceTierCapReport({ days: 1, spaceCaps }), /Space level caps/);
  }
  assert.throws(() => createSpaceTierCapReport({
    days: 1,
    strategies: [{ id: "bad-order", label: "Bad", order: ["space", "space"], purchasesPerMinute: 1 }]
  }), /Purchase strategies/);
  assert.throws(() => createSpaceTierCapReport({
    days: 1,
    expansionCandidates: [
      SPACE_TIER_CAP_EXPANSIONS[0],
      { id: "bad-cost", label: "Bad", policy: { costDust: 0 } }
    ]
  }), /Expansion candidates/);
});

test("partial Space formatter exposes cap, progression, coin balance, and Dust accounting", () => {
  const report = createSpaceTierCapReport({
    days: 1,
    profileKeys: ["dailyCasual"],
    strategies: SPACE_TIER_CAP_STRATEGIES.slice(0, 1),
    spaceCaps: [0, 2],
    extensionDepths: [0]
  });
  const output = formatSpaceTierCapReport(report);
  assert.match(output, /Paid Space cap/);
  assert.match(output, /Furthest discovered/);
  assert.match(output, /Highest gem on end board/);
  assert.match(output, /Ending coins/);
  assert.match(output, /Dust spent/);
  assert.doesNotMatch(output, /\bundefined\b/);
});
