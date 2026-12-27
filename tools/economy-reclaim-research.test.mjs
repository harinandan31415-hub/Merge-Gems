import test from "node:test";
import assert from "node:assert/strict";
import {
  RECLAIM_RESEARCH_CANDIDATES,
  RECLAIM_RESEARCH_PROFILE_KEYS,
  createReclaimResearchReport,
  formatReclaimResearchReport
} from "./economy-reclaim-research.mjs";
import { simulateScenario } from "./economy-sim.mjs";
import { GEMS } from "../src/js/data/gems.js";

test("Dust reclaim candidates cover the control, target tiers, and bounded costs", () => {
  assert.equal(RECLAIM_RESEARCH_CANDIDATES.length, 5);
  assert.equal(RECLAIM_RESEARCH_CANDIDATES[0].policy, null);
  assert.deepEqual(
    RECLAIM_RESEARCH_CANDIDATES.slice(1).map(candidate => candidate.policy),
    [
      { costDust: 1, strategy: "highest-tier" },
      { costDust: 1, strategy: "lowest-tier" },
      { costDust: 3, strategy: "highest-tier" },
      { costDust: 3, strategy: "lowest-tier" }
    ]
  );
  assert.equal(RECLAIM_RESEARCH_PROFILE_KEYS.length, 8);
});

test("reclamation action validation rejects invalid Dust costs and strategies", () => {
  for (const reclaimPolicy of [
    { costDust: 0, strategy: "highest-tier" },
    { costDust: -1, strategy: "lowest-tier" },
    { costDust: 1.5, strategy: "highest-tier" },
    { costDust: 1, strategy: "random" }
  ]) {
    assert.throws(() => simulateScenario({ hours: 0.01, reclaimPolicy }), /Reclaim policy/);
  }
});

test("reclamation report is deterministic, preserves live rules, and isolates the no-reclaim control", () => {
  const options = { days: 1, profileKeys: ["dailyCasual", "dailyBuyer"] };
  const first = createReclaimResearchReport(options);
  const second = createReclaimResearchReport(options);
  assert.deepEqual(first, second);
  assert.equal(first.experiment.liveEconomyMutated, false);
  assert.equal(first.experiment.liveGemDataMutated, false);
  assert.equal(first.experiment.playerFacingBehaviourChanged, false);
  assert.equal(first.experiment.reclaimCountsAsMeaningfulProgress, false);
  assert.equal(first.candidates[0].id, "no-reclaim");
  for (const result of Object.values(first.candidates[0].profiles)) {
    assert.equal(result.dust.spent, 0);
    assert.equal(result.dust.recycledGems, 0);
  }
  assert.equal(first.experiment.economyFingerprintSha256.length, 64);
  assert.ok(first.comparisons["dust-1-high"]);
});


test("reclamation research reports every profile and formats blocked-time and currency deltas", () => {
  const report = createReclaimResearchReport({ days: 1 });

  assert.equal(report.candidates.length, 5);
  for (const candidate of report.candidates) {
    assert.deepEqual(Object.keys(candidate.profiles), RECLAIM_RESEARCH_PROFILE_KEYS);
  }
  for (const [candidateId, comparison] of Object.entries(report.comparisons)) {
    assert.equal(Object.keys(comparison.profiles).length, 8);
    for (const profile of Object.values(comparison.profiles)) {
      assert.equal(typeof profile.blockedFullMinutesReductionPercent, "number");
      assert.equal(typeof profile.additionalCoinsEarned, "number");
      assert.equal(typeof profile.additionalCoinsSpent, "number");
      assert.equal(typeof profile.endingCoinsDifference, "number");
    }
    assert.equal(typeof comparison.totalAdditionalCoinsEarned, "number");
    assert.equal(typeof comparison.totalBlockedMinutesReduction, "number");
    assert.ok(candidateId.startsWith("dust-"));
  }

  const formatted = formatReclaimResearchReport(report);
  assert.match(formatted, /Blocked min reduced/);
  assert.match(formatted, /Blocked reduction %/);
  assert.match(formatted, /Extra coins earned/);
  assert.match(formatted, /Ending coins Δ/);
  assert.doesNotMatch(formatted, /\bundefined\b/);

  const summaryHeader = formatted.split("\n").find(line => line.startsWith("| Candidate | Profiles"));
  const profileHeader = formatted.split("\n").find(line => line.startsWith("| Candidate | Profile |"));
  assert.equal(summaryHeader.split("|").length - 2, 8);
  assert.equal(profileHeader.split("|").length - 2, 13);
});

test("reclamation research evaluates +4 post-Ruby tiers without mutating live gem data", () => {
  const liveGemSnapshot = structuredClone(GEMS);
  const report = createReclaimResearchReport({
    days: 1,
    profileKeys: ["dailyCasual", "dailyBuyer30"],
    extensionDepth: 4
  });

  assert.equal(report.experiment.extensionDepth, 4);
  assert.equal(report.experiment.researchOnlyExtensionGems, true);
  assert.equal(report.experiment.gemCatalog.length, GEMS.length + 4);
  assert.deepEqual(report.experiment.gemCatalog.slice(0, GEMS.length).map(gem => gem.id),
    GEMS.map(gem => gem.id));
  assert.deepEqual(report.experiment.gemCatalog.slice(-4).map(gem => gem.name),
    ["Diamond", "Alexandrite", "Tanzanite", "Opal"]);
  assert.deepEqual(GEMS, liveGemSnapshot);
  assert.equal(report.experiment.liveGemDataMutated, false);
  assert.equal(report.experiment.liveEconomyMutated, false);

  for (const candidate of report.candidates) {
    for (const profile of Object.values(candidate.profiles)) {
      assert.ok(profile.progression.highestGemIndex >= 0);
      assert.ok(profile.progression.highestGemIndex < GEMS.length + 4);
    }
  }
  assert.ok(report.comparisons["dust-1-high"]);
});
