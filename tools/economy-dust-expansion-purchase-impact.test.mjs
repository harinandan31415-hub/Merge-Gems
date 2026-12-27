import test from "node:test";
import assert from "node:assert/strict";
import { GEMS } from "../src/js/data/gems.js";
import {
  DUST_PURCHASE_IMPACT_PROFILE_KEYS,
  DUST_PURCHASE_IMPACT_STRATEGIES,
  DUST_PURCHASE_IMPACT_EXPANSIONS,
  DUST_PURCHASE_IMPACT_EXTENSION_DEPTHS,
  createDustExpansionPurchaseImpactReport,
  formatDustExpansionPurchaseImpactReport
} from "./economy-dust-expansion-purchase-impact.mjs";

test("Dust expansion purchase-impact research covers casual purchase and expansion comparators", () => {
  assert.deepEqual(DUST_PURCHASE_IMPACT_PROFILE_KEYS, [
    "dailyCasual", "dailyCasual15", "dailyCasual30"
  ]);
  assert.deepEqual(DUST_PURCHASE_IMPACT_STRATEGIES.map(strategy => strategy.id), [
    "no-purchases",
    "income-speed-no-space",
    "income-speed-space",
    "space-income-speed"
  ]);
  assert.deepEqual(DUST_PURCHASE_IMPACT_EXPANSIONS.map(candidate => candidate.id), [
    "no-expansion",
    "dust-space-25",
    "dust-space-200",
    "dust-space-100-growth-1_5"
  ]);
  assert.deepEqual(DUST_PURCHASE_IMPACT_EXTENSION_DEPTHS, [0, 4]);
});

test("purchase-impact report is deterministic and compares expansion with matching purchase controls", () => {
  const liveGems = structuredClone(GEMS);
  const options = {
    days: 1,
    profileKeys: ["dailyCasual", "dailyCasual30"],
    strategies: DUST_PURCHASE_IMPACT_STRATEGIES.slice(0, 3),
    expansionCandidates: DUST_PURCHASE_IMPACT_EXPANSIONS.slice(0, 2),
    extensionDepths: [0, 4]
  };
  const first = createDustExpansionPurchaseImpactReport(options);
  const second = createDustExpansionPurchaseImpactReport(options);

  assert.deepEqual(first, second);
  assert.equal(first.experiment.expectedSimulationCount, 24);
  assert.equal(first.results.length, 24);
  assert.equal(first.experiment.liveEconomyMutated, false);
  assert.equal(first.experiment.liveGemDataMutated, false);
  assert.equal(first.experiment.playerFacingBehaviourChanged, false);
  assert.equal(first.experiment.purchaseRulesMutated, false);
  assert.deepEqual(GEMS, liveGems);

  for (const result of first.results) {
    assert.ok(result.board.capacity >= 8);
    assert.ok(result.dust.recycledGems === 0);
    assert.equal(typeof result.economy.totalEarned, "number");
    assert.equal(typeof result.economy.totalSpent, "number");
    assert.equal(typeof result.economy.endingCoins, "number");
    assert.equal(typeof result.economy.upgradePurchases.space, "number");
  }
  for (const [id, comparison] of Object.entries(first.comparisons)) {
    assert.ok(id.includes("|"));
    assert.equal(typeof comparison.additionalCoinsEarned, "number");
    assert.equal(typeof comparison.additionalCoinsSpent, "number");
    assert.equal(typeof comparison.endingCoinsDifference, "number");
    assert.equal(typeof comparison.blockedFullMinutesReduction, "number");
    assert.equal(typeof comparison.upgradeLevelChanges.space, "number");
  }
  const noPurchaseRows = first.results.filter(result => result.strategy.id === "no-purchases");
  assert.ok(noPurchaseRows.every(result => result.economy.totalSpent === 0));
  assert.ok(noPurchaseRows.every(result => result.economy.purchaseEvents.length === 0));
});

test("purchase-impact research rejects malformed scenario selections", () => {
  assert.throws(
    () => createDustExpansionPurchaseImpactReport({ days: 0 }),
    /Research days/
  );
  assert.throws(
    () => createDustExpansionPurchaseImpactReport({ days: 1, profileKeys: ["unknown"] }),
    /Profile keys/
  );
  assert.throws(
    () => createDustExpansionPurchaseImpactReport({
      days: 1,
      strategies: [{ id: "bad", label: "Bad", order: ["space", "space"], purchasesPerMinute: 1 }]
    }),
    /Purchase strategies/
  );
  assert.throws(
    () => createDustExpansionPurchaseImpactReport({
      days: 1,
      expansionCandidates: [
        DUST_PURCHASE_IMPACT_EXPANSIONS[0],
        { id: "bad-cost", label: "Bad", policy: { costDust: 0 } }
      ]
    }),
    /Expansion candidates/
  );
});

test("purchase-impact formatter distinguishes earned coins from purchase spending", () => {
  const report = createDustExpansionPurchaseImpactReport({
    days: 1,
    profileKeys: ["dailyCasual"],
    strategies: DUST_PURCHASE_IMPACT_STRATEGIES.slice(0, 2),
    expansionCandidates: DUST_PURCHASE_IMPACT_EXPANSIONS.slice(0, 2),
    extensionDepths: [0]
  });
  const output = formatDustExpansionPurchaseImpactReport(report);
  assert.match(output, /Coins earned/);
  assert.match(output, /Coins spent/);
  assert.match(output, /Income → Speed/);
  assert.match(output, /No upgrades/);
  assert.doesNotMatch(output, /\bundefined\b/);
});
