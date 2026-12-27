import test from "node:test";
import assert from "node:assert/strict";
import { GEMS } from "../src/js/data/gems.js";
import {
  DUST_EXPANSION_COSTS,
  DUST_EXPANSION_CANDIDATES,
  createDustExpansionResearchReport,
  formatDustExpansionResearchReport
} from "./economy-dust-expansion-research.mjs";

test("Dust expansion research covers a control and four bounded cell costs", () => {
  assert.deepEqual(DUST_EXPANSION_COSTS, [25, 50, 100, 200]);
  assert.deepEqual(DUST_EXPANSION_CANDIDATES.map(candidate => candidate.id), [
    "no-expansion",
    "dust-space-25",
    "dust-space-50",
    "dust-space-100",
    "dust-space-200"
  ]);
  assert.equal(DUST_EXPANSION_CANDIDATES[0].policy, null);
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
  assert.equal(first.experiment.candidateCount, 5);
  assert.deepEqual(first.experiment.expansionCostsDustPerCell, [25, 50, 100, 200]);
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
      assert.ok(profile.board.capacity >= profile.board.capacity);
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
    }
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
  assert.equal(profileHeader.split("|").length - 2, 13);
});
