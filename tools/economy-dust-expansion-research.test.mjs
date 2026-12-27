import test from "node:test";
import assert from "node:assert/strict";
import { GEMS } from "../src/js/data/gems.js";
import {
  DUST_EXPANSION_COSTS,
  DUST_EXPANSION_CANDIDATES,
  DUST_EXPANSION_ESCALATING_POLICIES,
  createDustExpansionResearchReport,
  formatDustExpansionResearchReport
} from "./economy-dust-expansion-research.mjs";

test("Dust expansion research covers high fixed prices and escalating cost models", () => {
  assert.deepEqual(DUST_EXPANSION_COSTS, [25, 50, 100, 200, 247, 248, 400, 800, 1600, 3200]);
  assert.deepEqual(DUST_EXPANSION_ESCALATING_POLICIES, [
    { costDust: 25, costGrowth: 1.5 },
    { costDust: 25, costGrowth: 2 },
    { costDust: 50, costGrowth: 1.5 },
    { costDust: 100, costGrowth: 1.5 }
  ]);
  assert.equal(DUST_EXPANSION_CANDIDATES.length, 15);
  assert.equal(DUST_EXPANSION_CANDIDATES[0].policy, null);
  assert.deepEqual(DUST_EXPANSION_CANDIDATES.slice(1, 11).map(candidate => candidate.policy.costDust),
    DUST_EXPANSION_COSTS);
  assert.deepEqual(DUST_EXPANSION_CANDIDATES.slice(11).map(candidate => candidate.policy),
    DUST_EXPANSION_ESCALATING_POLICIES);
});

test("Dust expansion report is deterministic, preserves gems, and compares every supplied profile", () => {
  const liveGems = structuredClone(GEMS);
  const options = {
    days: 1,
    profileKeys: ["dailyCasual", "dailyCasual30", "dailyBuyer30"],
    extensionDepth: 4
  };
  const first = createDustExpansionResearchReport(options);
  const second = createDustExpansionResearchReport(options);

  assert.deepEqual(first, second);
  assert.equal(first.experiment.extensionDepth, 4);
  assert.equal(first.experiment.researchOnlyExtensionGems, true);
  assert.equal(first.experiment.candidateCount, 15);
  assert.deepEqual(first.experiment.expansionPricingModels.slice(0, DUST_EXPANSION_COSTS.length)
    .map(model => model.baseCostDust), DUST_EXPANSION_COSTS);
  assert.deepEqual(first.experiment.expansionPricingModels[DUST_EXPANSION_COSTS.length]
    .costSequenceThroughEightCells, [25, 38, 57, 85, 127, 190, 285, 428]);
  assert.deepEqual(first.experiment.expansionPricingModels[DUST_EXPANSION_COSTS.length + 1]
    .costSequenceThroughEightCells, [25, 50, 100, 200, 400, 800, 1600, 3200]);
  assert.equal(first.experiment.expansionCountsAsManualAction, true);
  assert.equal(first.experiment.expansionCountsAsMeaningfulGemProgress, false);
  assert.equal(first.experiment.gemsAreRecycled, false);
  assert.equal(first.experiment.liveEconomyMutated, false);
  assert.equal(first.experiment.liveGemDataMutated, false);
  assert.equal(first.experiment.playerFacingBehaviourChanged, false);
  assert.deepEqual(GEMS, liveGems);

  for (const candidate of first.candidates) {
    assert.deepEqual(Object.keys(candidate.profiles), options.profileKeys);
    for (const profile of Object.values(candidate.profiles)) {
      assert.ok(profile.board.capacity >= 8);
      assert.ok(profile.board.capacity <= profile.board.maximumCapacity);
      assert.equal(profile.dust.recycledGems, 0);
    }
  }
  for (const [id, comparison] of Object.entries(first.comparisons)) {
    assert.ok(id.startsWith("dust-space-"));
    for (const profile of Object.values(comparison.profiles)) {
      assert.equal(typeof profile.blockedFullMinutesReduction, "number");
      assert.equal(typeof profile.highestGemIndexGain, "number");
      assert.equal(typeof profile.additionalCoinsEarned, "number");
      assert.equal(typeof profile.DustSpent, "number");
      assert.ok(Array.isArray(profile.expansionCostHistory));
    }
  }
});

test("247 Dust is the tested first-expansion affordability boundary for casual controls", () => {
  const costs = [247, 248];
  const candidates = [
    DUST_EXPANSION_CANDIDATES[0],
    ...costs.map(costDust => ({
      id: "boundary-" + costDust,
      label: costDust + " Dust boundary test",
      policy: { costDust, costGrowth: 1 }
    }))
  ];
  const report = createDustExpansionResearchReport({
    days: 30,
    profileKeys: ["dailyCasual", "dailyCasual15", "dailyCasual30", "threeDayCasual", "weekendCasual"],
    candidates
  });

  for (const profileKey of report.experiment.profileKeys) {
    const control = report.candidates[0].profiles[profileKey];
    const atBoundary = report.candidates[1].profiles[profileKey];
    const aboveBoundary = report.candidates[2].profiles[profileKey];
    assert.equal(control.dust.ending, 247);
    assert.ok(atBoundary.dust.expansionCount > 0, profileKey + " must afford 247 Dust");
    assert.equal(aboveBoundary.dust.expansionCount, 0, profileKey + " must not afford 248 Dust");
  }
});

test("Dust expansion report rejects invalid extension depths and malformed candidates", () => {
  assert.throws(
    () => createDustExpansionResearchReport({ days: 1, extensionDepth: 3 }),
    /Progression extension depth/
  );
  assert.throws(
    () => createDustExpansionResearchReport({
      days: 1,
      candidates: [
        DUST_EXPANSION_CANDIDATES[0],
        { id: "bad-cost", label: "Bad cost", policy: { costDust: 0 } }
      ]
    }),
    /Expansion candidates/
  );
  assert.throws(
    () => createDustExpansionResearchReport({
      days: 1,
      candidates: [
        DUST_EXPANSION_CANDIDATES[0],
        { id: "bad-growth", label: "Bad growth", policy: { costDust: 25, costGrowth: 5 } }
      ]
    }),
    /Expansion candidates/
  );
});

test("Dust expansion formatter reports blocked time, capacity, progression, and currency", () => {
  const report = createDustExpansionResearchReport({
    days: 1,
    profileKeys: ["dailyCasual"]
  });
  const formatted = formatDustExpansionResearchReport(report);
  assert.match(formatted, /Cells unlocked/);
  assert.match(formatted, /Blocked reduction %/);
  assert.match(formatted, /Ending coins/);
  assert.match(formatted, /Post-Ruby content extension: \+0 tiers/);
  assert.doesNotMatch(formatted, /\bundefined\b/);
  const summaryHeader = formatted.split("\n").find(line => line.startsWith("| Candidate | Profiles"));
  const profileHeader = formatted.split("\n").find(line => line.startsWith("| Candidate | Profile |"));
  assert.equal(summaryHeader.split("|").length - 2, 8);
  assert.equal(profileHeader.split("|").length - 2, 14);
});
