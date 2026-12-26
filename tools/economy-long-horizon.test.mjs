import test from "node:test";
import assert from "node:assert/strict";
import { CURRENT_RULES } from "./economy-sim.mjs";
import {
  LONG_HORIZON_CHECKPOINT_HOURS,
  LONG_HORIZON_PROFILES,
  createLongHorizonReport,
  selectLongHorizonCandidates
} from "./economy-long-horizon.mjs";

test("long-horizon candidate selection always retains the live control and only adds passing unique candidates", () => {
  const report = {
    rankedCandidates: [
      { id: "failed", passed: false, values: { "speed.growth": 1.5 } },
      { id: "best", passed: true, label: "Best candidate", values: { "speed.growth": 1.7 } },
      { id: "duplicate", passed: true, values: { "speed.growth": 1.7 } },
      { id: "next", passed: true, values: { "speed.growth": 1.6 } }
    ]
  };
  const selected = selectLongHorizonCandidates(report, 2);
  assert.deepEqual(selected.map(candidate => candidate.id), ["baseline", "best", "next"]);
  assert.equal(selected[0].rules, CURRENT_RULES);
  assert.notEqual(selected[1].rules.upgrades.speed.growth, CURRENT_RULES.upgrades.speed.growth);
  assert.throws(() => selectLongHorizonCandidates(report, 9), /0 to 8/);
});

test("long-horizon report compares the control across idle, casual, buyer, manual, auto, and stress patterns", () => {
  const report = createLongHorizonReport({ days: 1, candidateCount: 0 });
  assert.equal(report.schemaVersion, 1);
  assert.equal(report.candidates.length, 1);
  assert.equal(report.candidates[0].id, "baseline");
  assert.equal(report.candidates[0].isControl, true);
  assert.deepEqual(Object.keys(report.candidates[0].scenarios), LONG_HORIZON_PROFILES.map(profile => profile.key));
  assert.deepEqual(report.evaluation.horizonCheckpointHours, LONG_HORIZON_CHECKPOINT_HOURS);
  assert.equal(report.evaluation.liveEconomyMutated, false);
  for (const scenario of Object.values(report.candidates[0].scenarios)) {
    assert.equal(scenario.endingState.nonFiniteDetected, false);
    assert.ok(scenario.horizonSnapshots.some(snapshot => snapshot.elapsedHours === 8));
  }
  assert.ok(report.candidates[0].scenarios.dailyCasual.horizonSnapshots.some(snapshot => snapshot.elapsedHours === 24));
});

test("long-horizon snapshots expose purchase timing, upgrade usefulness, currency, and board diagnostics", () => {
  const report = createLongHorizonReport({ days: 1, candidateCount: 0 });
  const buyer = report.candidates[0].scenarios.manualBuyer;
  assert.ok(buyer.purchaseEvents.length > 0);
  assert.ok(buyer.purchaseEvents.every(event => Number.isInteger(event.timeSeconds)));
  const speed = buyer.purchaseEvents.find(event => event.upgrade === "speed");
  assert.ok(speed);
  assert.ok(speed.after.crateInterval < speed.before.crateInterval);
  assert.ok(buyer.endingState.upgradeLevels.speed > 0);
  assert.ok(buyer.currency.peakBalance >= buyer.currency.endingBalance);
  assert.ok(buyer.horizonSnapshots[0].upgradeLevels);
  assert.ok(buyer.horizonSnapshots[0].totalEarned >= 0);
  assert.ok(["clear", "recoverable-stall", "known-content-ceiling"].includes(buyer.boardLock.status));
  assert.ok(Array.isArray(buyer.discoveryTimeline));
});

test("long-horizon evaluation is deterministic for identical inputs", () => {
  const first = createLongHorizonReport({ days: 1, candidateCount: 0 });
  const second = createLongHorizonReport({ days: 1, candidateCount: 0 });
  assert.deepEqual(first, second);
});

test("long-horizon duration is validated before running simulations", () => {
  assert.throws(() => createLongHorizonReport({ days: 0 }), /1 to 60/);
  assert.throws(() => createLongHorizonReport({ days: 61 }), /1 to 60/);
});


test("activity matrix separates daily durations, weekday attendance, and unattended waiting", () => {
  const report = createLongHorizonReport({ days: 14, candidateCount: 0 });
  const scenarios = report.candidates[0].scenarios;
  assert.equal(scenarios.dailyCasual.activitySummary.sessionCount, 14);
  assert.equal(scenarios.dailyCasual.activitySummary.activeMinutes, 70);
  assert.equal(scenarios.dailyCasual15.activitySummary.activeMinutes, 210);
  assert.equal(scenarios.dailyCasual30.activitySummary.activeMinutes, 420);
  assert.equal(scenarios.threeDayCasual.activitySummary.sessionCount, 6);
  assert.equal(scenarios.threeDayCasual.activitySummary.activeMinutes, 90);
  assert.equal(scenarios.weekendCasual.activitySummary.sessionCount, 4);
  assert.equal(scenarios.weekendCasual.activitySummary.activeMinutes, 120);
  assert.equal(scenarios.dailyBuyer15.activitySummary.activeMinutes, 210);
  assert.equal(scenarios.dailyBuyer30.activitySummary.activeMinutes, 420);
  assert.equal(scenarios.threeDayBuyer.activitySummary.sessionCount, 6);
  assert.equal(scenarios.threeDayBuyer.activitySummary.activeMinutes, 90);
  assert.equal(scenarios.weekendBuyer.activitySummary.sessionCount, 4);
  assert.equal(scenarios.weekendBuyer.activitySummary.activeMinutes, 120);
  for (const buyer of [scenarios.dailyBuyer15, scenarios.dailyBuyer30, scenarios.threeDayBuyer, scenarios.weekendBuyer]) {
    assert.ok(buyer.purchaseEvents.length > 0, buyer.profile.key + " should exercise the upgrade purchase policy");
  }
  assert.equal(scenarios.handsOff.progressionStatus, "awaiting-player-interaction");
  assert.ok(scenarios.dailyCasual.activitySummary.offlineCappedHours > 0);
});

test("progression diagnostics distinguish stalled boards, content ceiling, and maxed upgrades", () => {
  const report = createLongHorizonReport({ days: 30, candidateCount: 0 });
  const scenarios = report.candidates[0].scenarios;
  assert.equal(scenarios.dailyCasual.progressionStatus, "recoverable-board-stall");
  assert.equal(scenarios.autoBuyer.progressionStatus, "known-content-ceiling");
  assert.equal(scenarios.autoTapBuyer.progressionStatus, "known-content-ceiling");
  assert.ok(scenarios.autoTapBuyer.upgradeProgression.allUpgradesMaxed);
  assert.ok(scenarios.autoTapBuyer.upgradeProgression.firstAllUpgradesMaxedMinute > 0);
  assert.equal(scenarios.dailyBuyer.upgradeProgression.allUpgradesMaxed, true);
  assert.equal(scenarios.dailyBuyer.progressionStatus, "progressing",
    "normal once-daily offline time must not count as 12 hours of active-play stagnation");
  assert.ok(scenarios.dailyBuyer.activitySummary.activeMinutesSinceLastProgress < 12 * 60);
  assert.ok(scenarios.dailyCasual.discoveryTimeline.every((event,index) =>
    index === 0 ? event.gapFromPreviousMinutes === null : event.gapFromPreviousMinutes >= 0
  ));
});
