import test from "node:test";
import assert from "node:assert/strict";
import {
  RECLAIM_RESEARCH_CANDIDATES,
  RECLAIM_RESEARCH_PROFILE_KEYS,
  createReclaimResearchReport
} from "./economy-reclaim-research.mjs";
import { simulateScenario } from "./economy-sim.mjs";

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

