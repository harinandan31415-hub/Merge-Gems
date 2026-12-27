import test from "node:test";
import assert from "node:assert/strict";
import { CURRENT_RULES } from "./economy-sim.mjs";
import {
  ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_HYSTERESIS,
  ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_THRESHOLD,
  ADAPTIVE_PRESSURE_ROBUSTNESS_CANDIDATES,
  ADAPTIVE_PRESSURE_ROBUSTNESS_HYSTERESIS_WIDTHS,
  ADAPTIVE_PRESSURE_ROBUSTNESS_MAX_SWITCH_RATE,
  ADAPTIVE_PRESSURE_ROBUSTNESS_MIN_SWITCH_REDUCTION,
  ADAPTIVE_PRESSURE_ROBUSTNESS_THRESHOLDS,
  createAdaptivePressureRobustnessReport,
  formatAdaptivePressureRobustnessReport
} from "./economy-adaptive-pressure-robustness.mjs";

test("robustness grid deterministically covers the complete 3x3 sensitivity matrix", () => {
  assert.equal(ADAPTIVE_PRESSURE_ROBUSTNESS_CANDIDATES.length, 9);
  assert.deepEqual(
    [...new Set(ADAPTIVE_PRESSURE_ROBUSTNESS_CANDIDATES.map(item => item.policy.adaptive.occupancyThreshold))],
    ADAPTIVE_PRESSURE_ROBUSTNESS_THRESHOLDS
  );
  assert.deepEqual(
    [...new Set(ADAPTIVE_PRESSURE_ROBUSTNESS_CANDIDATES.map(item => item.policy.adaptive.occupancyHysteresis))],
    ADAPTIVE_PRESSURE_ROBUSTNESS_HYSTERESIS_WIDTHS
  );
  assert.equal(new Set(ADAPTIVE_PRESSURE_ROBUSTNESS_CANDIDATES.map(item =>
    item.policy.adaptive.occupancyThreshold + ":" + item.policy.adaptive.occupancyHysteresis
  )).size, 9);
  assert.ok(ADAPTIVE_PRESSURE_ROBUSTNESS_CANDIDATES.every(candidate =>
    candidate.policy.order.join("|") === "income|space|speed|tap"
    && candidate.policy.adaptive.highPressureOrder.join("|") === "space|speed|income|tap"
    && !("minimumModeHoldPurchases" in candidate.policy.adaptive)
  ));
  assert.equal(ADAPTIVE_PRESSURE_ROBUSTNESS_MAX_SWITCH_RATE, 0.05);
  assert.equal(ADAPTIVE_PRESSURE_ROBUSTNESS_MIN_SWITCH_REDUCTION, 0.01);
});

test("expanded profile matrix includes the existing eight and four distinct activity patterns", () => {
  const report = createAdaptivePressureRobustnessReport({ days: 1 });
  assert.equal(report.evaluation.profileCount, 12);
  assert.deepEqual(report.evaluation.finalProfileKeys.slice(0, 8), [
    "dailyBuyer", "dailyBuyer15", "dailyBuyer30", "threeDayBuyer",
    "weekendBuyer", "manualBuyer", "autoBuyer", "autoTapBuyer"
  ]);
  assert.deepEqual(report.evaluation.finalProfileKeys.slice(8), [
    "weekdayBuyer", "twiceWeeklyBuyer", "dailyLongSessionBuyer", "tapStressSessionBuyer"
  ]);
  assert.equal(report.evaluation.allCalendarProfilesUseFullHorizon, true);
  assert.equal(report.evaluation.calendarProfileCount, 9);
  assert.deepEqual(report.evaluation.fixedHorizonProfileKeys, ["manualBuyer", "autoBuyer", "autoTapBuyer"]);
  assert.equal(report.evaluation.simulationCount, (9 + 5) * 12);
  const weekday = report.evaluation.profileDescriptors.find(item => item.key === "weekdayBuyer");
  const twiceWeekly = report.evaluation.profileDescriptors.find(item => item.key === "twiceWeeklyBuyer");
  const longSession = report.evaluation.profileDescriptors.find(item => item.key === "dailyLongSessionBuyer");
  const tapStress = report.evaluation.profileDescriptors.find(item => item.key === "tapStressSessionBuyer");
  assert.deepEqual(weekday.sessionDays, [0, 1, 2, 3, 4]);
  assert.deepEqual(twiceWeekly.sessionDays, [1, 5]);
  assert.equal(longSession.sessionMinutes, 60);
  assert.equal(tapStress.tapsPerMinute, 300);
  assert.equal(tapStress.interactionMode, "auto");
});

test("robustness report is deterministic, compares all controls, and never mutates economy", () => {
  const first = createAdaptivePressureRobustnessReport({ days: 1 });
  const second = createAdaptivePressureRobustnessReport({ days: 1 });
  assert.deepEqual(first, second);
  assert.deepEqual(Object.keys(first.controls).sort(), [
    "adaptive013", "current", "fixedReference", "noHysteresis", "pressureRefine002"
  ]);
  assert.deepEqual(first.evaluation.scoreComparisonControls, [
    "current per-profile priorities", "fixed-policy-037", "adaptive-013", "pressure-refine-002", "no-hysteresis"
  ]);
  assert.deepEqual(first.evaluation.timingGuardControls, [
    "fixed-policy-037", "adaptive-013", "pressure-refine-002", "no-hysteresis"
  ]);
  assert.equal(first.evaluation.candidateCount, 9);
  assert.equal(first.candidates.length, 9);
  assert.equal(first.evaluation.economyConfigurationOptimized, false);
  assert.equal(first.evaluation.liveEconomyMutated, false);
  assert.equal(CURRENT_RULES.upgrades.space.baseCost, 10_000);
  assert.equal(typeof first.localRobustness.localRobustnessPassed, "boolean");
  assert.equal(first.recommendation === null || typeof first.recommendation === "object", true);
  for (const candidate of first.candidates) {
    assert.equal(candidate.final.profileResults && Object.keys(candidate.final.profileResults).length, 12);
    assert.equal(candidate.eligibleForRecommendation,
      candidate.hardGuardsPassed && candidate.stability.meaningfulImprovement);
    assert.deepEqual(Object.keys(candidate.timing.byControl).sort(), [
      "adaptive-013", "fixed-policy-037", "no-hysteresis", "pressure-refine-002"
    ]);
    assert.ok(candidate.final.behaviour.profiles.weekdayBuyer);
    assert.ok(candidate.final.behaviour.profiles.twiceWeeklyBuyer);
    assert.ok(candidate.final.behaviour.profiles.dailyLongSessionBuyer);
    assert.ok(candidate.final.behaviour.profiles.tapStressSessionBuyer);
  }
  const central = first.candidates.find(item =>
    item.policy.adaptive.occupancyThreshold === ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_THRESHOLD
    && item.policy.adaptive.occupancyHysteresis === ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_HYSTERESIS
  );
  assert.ok(central);
});

test("formatted robustness report includes the sensitivity matrix and expanded profile evidence", () => {
  const report = createAdaptivePressureRobustnessReport({ days: 1 });
  const formatted = formatAdaptivePressureRobustnessReport(report);
  assert.match(formatted, /Central-policy per-profile switch comparison/);
  assert.match(formatted, /tapStressSessionBuyer/);
  assert.match(formatted, /Local robustness passed:/);
  assert.match(formatted, /Live economy mutated: no/);
});

test("robustness report rejects invalid horizons", () => {
  assert.throws(() => createAdaptivePressureRobustnessReport({ days: 0 }), /1 to 60/);
  assert.throws(() => createAdaptivePressureRobustnessReport({ days: 61 }), /1 to 60/);
});
