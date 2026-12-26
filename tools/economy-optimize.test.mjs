import test from "node:test";
import assert from "node:assert/strict";
import { CURRENT_RULES } from "./economy-sim.mjs";
import {
  SEARCH_SPACE,
  buildCandidateRules,
  classifyBoardLock,
  compareCandidates,
  createOptimizerReport,
  evaluateCandidate,
  generateCandidates,
  generateRefinementCandidates
} from "./economy-optimize.mjs";

test("seeded candidate generation is reproducible and retains the current baseline", () => {
  const first = generateCandidates({ count: 8, seed: 12345 });
  const second = generateCandidates({ count: 8, seed: 12345 });
  assert.equal(first.length, 9);
  assert.deepEqual(first.map(candidate => candidate.values), second.map(candidate => candidate.values));
  assert.equal(first[0].id, "baseline");
  assert.deepEqual(first[0].rules, CURRENT_RULES);
  assert.equal(SEARCH_SPACE.length, 12);
});

test("candidate generation changes only declared parameters and never mutates shared game rules", () => {
  const originalSpeedCost = CURRENT_RULES.upgrades.speed.baseCost;
  const candidate = generateCandidates({ count: 1, seed: 77 })[1];
  assert.notDeepEqual(candidate.values, generateCandidates({ count: 1, seed: 78 })[1].values);
  assert.equal(CURRENT_RULES.upgrades.speed.baseCost, originalSpeedCost);
  assert.ok(candidate.rules.baseCrateIntervalMs > candidate.rules.minCrateIntervalMs);
  assert.ok(candidate.rules.startingClickPower + candidate.rules.upgrades.tap.clickPowerStep * (candidate.rules.upgrades.tap.maxLevel - 1) < candidate.rules.maxClickPower);
  assert.equal(candidate.rules.clickPowerStep, candidate.rules.upgrades.tap.clickPowerStep);
  assert.deepEqual(Object.keys(candidate.values).sort(), SEARCH_SPACE.map(item => item.key).sort());
});

test("unknown and non-finite candidate parameters are rejected", () => {
  assert.throws(() => buildCandidateRules({ "unknown.cost": 10 }), /Unknown candidate parameter/);
  assert.throws(() => buildCandidateRules({ baseCrateIntervalMs: Infinity }), /must be finite/);
});

test("refinement creates deterministic one-coordinate neighbours within every search bound", () => {
  const baseline = generateCandidates({ count: 0 })[0];
  const first = generateRefinementCandidates({
    parents: [baseline],
    stepFraction: 0.06,
    existingCandidates: [baseline]
  });
  const second = generateRefinementCandidates({
    parents: [baseline],
    stepFraction: 0.06,
    existingCandidates: [baseline]
  });
  assert.deepEqual(first, second);
  assert.ok(first.length >= 23 && first.length <= 24);
  for (const candidate of first) {
    const changed = SEARCH_SPACE.filter(dimension => candidate.values[dimension.key] !== baseline.values[dimension.key]);
    assert.equal(changed.length, 1, candidate.label + " must change exactly one parameter");
    for (const dimension of SEARCH_SPACE) {
      const value = candidate.values[dimension.key];
      assert.ok(value >= dimension.min && value <= dimension.max, dimension.key + " fell outside its bounds");
    }
    assert.equal(candidate.rules.clickPowerStep, candidate.rules.upgrades.tap.clickPowerStep);
  }
  assert.equal(new Set(first.map(candidate => JSON.stringify(candidate.values))).size, first.length);
});

test("refinement validates its parent list and step size", () => {
  assert.throws(() => generateRefinementCandidates({ parents: [], stepFraction: 0 }), /Refinement step/);
  assert.throws(() => generateRefinementCandidates({ parents: [{}] }), /complete candidate values/);
});

test("board-lock classification separates clear boards, recoverable stalls, and the known content ceiling", () => {
  assert.deepEqual(classifyBoardLock(
    { capacity: 15, maxBlockedFullStreakMinutes: 31 }
  ), { status: "recoverable-stall", longestStreakMinutes: 31, capacity: 15 });
  assert.deepEqual(classifyBoardLock(
    { capacity: 16, maxBlockedFullStreakMinutes: 31 }
  ), { status: "known-content-ceiling", longestStreakMinutes: 31, capacity: 16 });
  assert.deepEqual(classifyBoardLock(
    { capacity: 15, maxBlockedFullStreakMinutes: 10 }
  ), { status: "clear", longestStreakMinutes: 10, capacity: 15 });
});

test("one candidate evaluation covers casual, manual, buyer, tap, and stress profiles", () => {
  const baseline = generateCandidates({ count: 0 })[0];
  const result = evaluateCandidate(baseline, { hours: 0.1, days: 1 });
  assert.equal(result.id, "baseline");
  assert.equal(result.scenarios.dailyCasual.name.includes("Daily casual"), true);
  assert.equal(result.scenarios.manualBuyer.name.includes("manual buyer"), true);
  assert.equal(result.scenarios.autoTapBuyer.name.includes("30 generator taps"), true);
  assert.equal(result.scenarios.stress.name.includes("300 generator taps"), true);
  assert.equal(result.checks.find(check => check.name === "configuration-valid").passed, true);
  assert.equal(result.configuration.economy.clickPowerStep, result.configuration.upgrades.tap.clickPowerStep);
  assert.equal(result.checks.some(check => check.name === "finite-economy"), true);
  assert.equal(result.checks.some(check => check.name === "stress-and-exploit-guard"), true);
  assert.equal(result.checks.some(check => check.name === "stress-board-lock"), true);
  assert.deepEqual(Object.keys(result.boardLockDiagnostics), ["manualBuyer", "autoBuyer", "stress"]);
  assert.ok(Array.isArray(result.diagnostics));
  assert.ok(result.qualityScore >= 0 && result.qualityScore <= 1000);
  assert.equal(result.penalty, result.checks.reduce((sum, check) => sum + check.penalty, 0));
  assert.equal(result.score, Number((1000 - result.penalty).toFixed(2)));
});

test("quality score breaks ties between equally compliant candidates", () => {
  const better = { id: "better", passed: true, score: 1000, qualityScore: 850 };
  const lower = { id: "lower", passed: true, score: 1000, qualityScore: 700 };
  assert.ok(compareCandidates(better, lower) < 0);
  assert.ok(compareCandidates(lower, better) > 0);
  const failed = { id: "failed", passed: false, score: 1000, qualityScore: 1000 };
  assert.ok(compareCandidates(better, failed) < 0);
});

test("an excessive income multiplier trips the hourly stress guardrail", () => {
  const baseline = generateCandidates({ count: 0 })[0];
  const rules = buildCandidateRules({
    "income.baseCost": 1,
    "income.growth": 1.01,
    "income.multiplier": 20
  });
  const result = evaluateCandidate({ ...baseline, id: "stress-probe", rules }, { hours: 2, days: 1 });
  const guard = result.checks.find(check => check.name === "stress-and-exploit-guard");
  assert.equal(guard.passed, false);
  assert.match(guard.detail, /coins\/hour|configured income/);
});

test("optimizer report performs deterministic coarse and refinement stages", () => {
  const first = createOptimizerReport({
    count: 0, seed: 19, hours: 0.1, days: 1, refineParents: 1
  });
  const second = createOptimizerReport({
    count: 0, seed: 19, hours: 0.1, days: 1, refineParents: 1
  });
  assert.deepEqual(first, second);
  assert.equal(first.schemaVersion, 2);
  assert.equal(first.search.coarseCandidateCount, 1);
  assert.equal(first.search.refinementParentCount, 1);
  assert.ok(first.search.refinementCandidateCount >= 23 && first.search.refinementCandidateCount <= 24);
  assert.equal(first.search.totalCandidates, first.search.coarseCandidateCount + first.search.refinementCandidateCount);
  assert.equal(first.search.algorithm.includes("coordinate refinement"), true);
  assert.equal(first.rankedCandidates.length, first.search.totalCandidates);
  assert.deepEqual(first.best.configuration, first.rankedCandidates[0].configuration);
  assert.ok(first.best.configuration.upgrades.speed.baseCost > 0);
  assert.ok(first.best.qualityScore >= 0 && first.best.qualityScore <= 1000);
});

test("baseline-only report can disable refinement explicitly", () => {
  const report = createOptimizerReport({
    count: 0, seed: 19, hours: 0.1, days: 1, refineParents: 0
  });
  assert.equal(report.rankedCandidates.length, 1);
  assert.equal(report.search.refinementCandidateCount, 0);
  assert.equal(report.best.id, "baseline");
});

test("candidate count, refinement settings, and simulation horizons are validated", () => {
  assert.throws(() => generateCandidates({ count: -1 }), /Candidate count/);
  assert.throws(() => generateCandidates({ count: 257 }), /Candidate count/);
  assert.throws(() => evaluateCandidate(generateCandidates({ count: 0 })[0], { hours: 0 }), /positive finite/);
  assert.throws(() => evaluateCandidate(generateCandidates({ count: 0 })[0], { days: 15 }), /1 to 14/);
  assert.throws(() => createOptimizerReport({ count: 0, refineParents: 9 }), /0 to 8/);
  assert.throws(() => createOptimizerReport({ count: 0, refineStep: 0.5 }), /at most 0.25/);
});
