import test from "node:test";
import assert from "node:assert/strict";
import { CURRENT_RULES } from "./economy-sim.mjs";
import {
  SEARCH_SPACE,
  buildCandidateRules,
  createOptimizerReport,
  evaluateCandidate,
  generateCandidates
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
  assert.ok(candidate.rules.startingClickPower + candidate.rules.upgrades.tap.clickPowerStep * candidate.rules.upgrades.tap.maxLevel <= candidate.rules.maxClickPower);
  assert.equal(candidate.rules.clickPowerStep, candidate.rules.upgrades.tap.clickPowerStep);
  assert.deepEqual(Object.keys(candidate.values).sort(), SEARCH_SPACE.map(item => item.key).sort());
});

test("unknown and non-finite candidate parameters are rejected", () => {
  assert.throws(() => buildCandidateRules({ "unknown.cost": 10 }), /Unknown candidate parameter/);
  assert.throws(() => buildCandidateRules({ baseCrateIntervalMs: Infinity }), /must be finite/);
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
  assert.equal(result.penalty, result.checks.reduce((sum, check) => sum + check.penalty, 0));
  assert.equal(result.score, Number((1000 - result.penalty).toFixed(2)));
});

test("optimizer report ranks candidates deterministically and keeps the proposed config separate", () => {
  const first = createOptimizerReport({ count: 0, seed: 19, hours: 0.1, days: 1 });
  const second = createOptimizerReport({ count: 0, seed: 19, hours: 0.1, days: 1 });
  assert.deepEqual(first, second);
  assert.equal(first.rankedCandidates.length, 1);
  assert.deepEqual(first.best.configuration, first.rankedCandidates[0].configuration);
  assert.ok(first.best.configuration.upgrades.speed.baseCost > 0);
  assert.equal(first.search.algorithm, "seeded Latin-hypercube sampling");
});

test("candidate count and simulation horizons are validated", () => {
  assert.throws(() => generateCandidates({ count: -1 }), /Candidate count/);
  assert.throws(() => generateCandidates({ count: 257 }), /Candidate count/);
  assert.throws(() => evaluateCandidate(generateCandidates({ count: 0 })[0], { hours: 0 }), /positive finite/);
  assert.throws(() => evaluateCandidate(generateCandidates({ count: 0 })[0], { days: 15 }), /1 to 14/);
});
