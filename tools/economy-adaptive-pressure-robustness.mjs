#!/usr/bin/env node
/**
 * Stress-test the hysteresis-only adaptive pressure policy across activity
 * patterns and nearby threshold/hysteresis settings. Simulator-only.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CURRENT_RULES } from "./economy-sim.mjs";
import {
  aggregatePurchasePolicyScores,
  evaluatePurchasePolicyProfile,
  PURCHASE_POLICY_FINAL_PROFILE_KEYS
} from "./economy-policy-optimize.mjs";
import { LONG_HORIZON_PROFILES } from "./economy-long-horizon.mjs";

export const ADAPTIVE_PRESSURE_ROBUSTNESS_THRESHOLDS = Object.freeze([0.40625, 0.4375, 0.46875]);
export const ADAPTIVE_PRESSURE_ROBUSTNESS_HYSTERESIS_WIDTHS = Object.freeze([0.03125, 0.0625, 0.09375]);
export const ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_THRESHOLD = 0.4375;
export const ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_HYSTERESIS = 0.0625;
export const ADAPTIVE_PRESSURE_ROBUSTNESS_MAX_SWITCH_RATE = 0.05;
export const ADAPTIVE_PRESSURE_ROBUSTNESS_MIN_SWITCH_REDUCTION = 0.01;

const NORMAL_ORDER = Object.freeze(["income", "space", "speed", "tap"]);
const PRESSURE_ORDER = Object.freeze(["space", "speed", "income", "tap"]);
const EPSILON = 1e-9;

function cloneProfile(base, key, name, overrides) {
  return {
    ...base,
    ...overrides,
    key,
    name,
    duration: "days",
    sessionDays: overrides.sessionDays ? [...overrides.sessionDays] : [...(base.sessionDays ?? [0, 1, 2, 3, 4, 5, 6])],
    purchaseOrder: [...(overrides.purchaseOrder ?? base.purchaseOrder ?? NORMAL_ORDER)]
  };
}

function getProfiles() {
  const byKey = new Map(LONG_HORIZON_PROFILES.map(profile => [profile.key, profile]));
  const core = PURCHASE_POLICY_FINAL_PROFILE_KEYS.map(key => {
    const profile = byKey.get(key);
    if (!profile) throw new RangeError("Unknown pressure-robustness profile: " + key);
    return { ...profile, sessionDays: profile.sessionDays ? [...profile.sessionDays] : undefined };
  });
  const dailyBuyer15 = byKey.get("dailyBuyer15");
  const dailyBuyer30 = byKey.get("dailyBuyer30");
  const threeDayBuyer = byKey.get("threeDayBuyer");
  if (!dailyBuyer15 || !dailyBuyer30 || !threeDayBuyer) {
    throw new RangeError("Required source profiles for pressure robustness are missing.");
  }

  const additional = [
    cloneProfile(dailyBuyer15, "weekdayBuyer", "Weekday buyer — 12 minutes, Monday to Friday", {
      sessionDays: [0, 1, 2, 3, 4],
      sessionMinutes: 12,
      actionsPerMinute: 18,
      tapsPerMinute: 0,
      purchasesPerMinute: 1
    }),
    cloneProfile(threeDayBuyer, "twiceWeeklyBuyer", "Twice-weekly buyer — 20 minutes, two sessions/week", {
      sessionDays: [1, 5],
      sessionMinutes: 20,
      actionsPerMinute: 18,
      tapsPerMinute: 0,
      purchasesPerMinute: 0.5
    }),
    cloneProfile(dailyBuyer30, "dailyLongSessionBuyer", "Daily long-session buyer — 60 minutes/day", {
      sessionMinutes: 60,
      actionsPerMinute: 18,
      tapsPerMinute: 0,
      purchasesPerMinute: 1
    }),
    cloneProfile(dailyBuyer15, "tapStressSessionBuyer", "Tap-assisted stress buyer — 10 minutes/day, 300 taps/min", {
      sessionMinutes: 10,
      interactionMode: "auto",
      actionsPerMinute: 0,
      tapsPerMinute: 300,
      purchasesPerMinute: 1
    })
  ];

  return [...core, ...additional];
}

function makePolicy(id, label, occupancyThreshold, occupancyHysteresis, minimumModeHoldPurchases = null) {
  const adaptive = {
    occupancyThreshold,
    highPressureOrder: [...PRESSURE_ORDER]
  };
  if (occupancyHysteresis !== null) adaptive.occupancyHysteresis = occupancyHysteresis;
  if (minimumModeHoldPurchases !== null) adaptive.minimumModeHoldPurchases = minimumModeHoldPurchases;
  return {
    id,
    label,
    policy: {
      order: [...NORMAL_ORDER],
      reserveSpaceFraction: 0,
      adaptive
    }
  };
}

export const ADAPTIVE_PRESSURE_ROBUSTNESS_CANDIDATES = Object.freeze(
  ADAPTIVE_PRESSURE_ROBUSTNESS_THRESHOLDS.flatMap((threshold, thresholdIndex) =>
    ADAPTIVE_PRESSURE_ROBUSTNESS_HYSTERESIS_WIDTHS.map((hysteresis, hysteresisIndex) => {
      const id = "pressure-sensitivity-" + String(thresholdIndex * ADAPTIVE_PRESSURE_ROBUSTNESS_HYSTERESIS_WIDTHS.length
        + hysteresisIndex + 1).padStart(3, "0");
      return Object.freeze(makePolicy(
        id,
        Math.round(threshold * 10000) / 100 + "% threshold · "
          + (Math.round(hysteresis * 10000) / 100) + "pp hysteresis",
        threshold,
        hysteresis
      ));
    })
  )
);

const CURRENT_REFERENCE = Object.freeze({
  id: "current-control",
  label: "Current per-profile priorities",
  policy: null
});
const FIXED_REFERENCE = Object.freeze({
  id: "fixed-policy-037",
  label: "Fixed-policy-037 — income → space → speed → tap",
  policy: { order: [...NORMAL_ORDER], reserveSpaceFraction: 0 }
});
const ADAPTIVE_013_REFERENCE = Object.freeze({
  id: "adaptive-013",
  label: "Adaptive-013 — 62.5% pressure threshold",
  policy: {
    order: [...NORMAL_ORDER],
    reserveSpaceFraction: 0,
    adaptive: { occupancyThreshold: 0.625, highPressureOrder: [...PRESSURE_ORDER] }
  }
});
const PRESSURE_REFINE_002_REFERENCE = Object.freeze({
  id: "pressure-refine-002",
  label: "Pressure-refine-002 — hysteresis plus three-decision hold",
  policy: makePolicy(
    "pressure-refine-002",
    "Pressure-refine-002",
    ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_THRESHOLD,
    ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_HYSTERESIS,
    3
  ).policy
});
const NO_HYSTERESIS_REFERENCE = Object.freeze({
  id: "stability-neither",
  label: "No hysteresis — 43.75% threshold",
  policy: makePolicy(
    "stability-neither",
    "No hysteresis",
    ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_THRESHOLD,
    null
  ).policy
});

const round = (value, digits = 5) => Number(value.toFixed(digits));

function profileHours(profile, days) {
  return profile.duration === "days" ? days * 24 : profile.hours;
}

function telemetrySwitchRate(telemetry) {
  const decisions = telemetry?.decisionCount ?? 0;
  return decisions > 0 ? (telemetry.modeSwitches ?? 0) / decisions : 0;
}

function evaluatePolicy(reference, profiles, rules, days) {
  const profileResults = {};
  for (const profile of profiles) {
    profileResults[profile.key] = evaluatePurchasePolicyProfile(profile, reference.policy, {
      rules,
      days,
      hoursOverride: profileHours(profile, days)
    });
  }

  const profileBehaviour = {};
  let maxProfileSwitchRate = 0;
  let totalDecisions = 0;
  let totalModeSwitches = 0;
  for (const [key, result] of Object.entries(profileResults)) {
    const telemetry = result.purchases.adaptiveTelemetry ?? {
      decisionCount: 0, modeSwitches: 0, switchRate: 0, modeCounts: {}, switchEvents: []
    };
    const switchRate = telemetrySwitchRate(telemetry);
    profileBehaviour[key] = {
      decisionCount: telemetry.decisionCount ?? 0,
      modeSwitches: telemetry.modeSwitches ?? 0,
      switchRate: round(switchRate),
      modeCounts: telemetry.modeCounts ?? {},
      switchEvents: telemetry.switchEvents ?? []
    };
    maxProfileSwitchRate = Math.max(maxProfileSwitchRate, switchRate);
    totalDecisions += telemetry.decisionCount ?? 0;
    totalModeSwitches += telemetry.modeSwitches ?? 0;
  }

  return {
    id: reference.id,
    label: reference.label,
    policy: reference.policy ? {
      order: [...reference.policy.order],
      reserveSpaceFraction: reference.policy.reserveSpaceFraction ?? 0,
      adaptive: reference.policy.adaptive ? {
        ...reference.policy.adaptive,
        highPressureOrder: [...reference.policy.adaptive.highPressureOrder]
      } : null
    } : null,
    ...aggregatePurchasePolicyScores(profileResults),
    profileResults,
    behaviour: {
      profiles: profileBehaviour,
      totalDecisions,
      totalModeSwitches,
      maxProfileSwitchRate: round(maxProfileSwitchRate),
      withinSwitchLimit: maxProfileSwitchRate <= ADAPTIVE_PRESSURE_ROBUSTNESS_MAX_SWITCH_RATE + EPSILON
    }
  };
}

function getTiming(profileResult, metric) {
  if (metric === "firstExpansionMinute") return profileResult.purchases.firstExpansionMinute ?? null;
  return profileResult.progression.firstDiscoveryMinutes.Ruby ?? null;
}

function compareTimings(candidate, controls) {
  const byControl = {};
  let noRegression = true;
  let observations = 0;
  const regressions = [];
  for (const control of controls) {
    const profiles = {};
    let controlPasses = true;
    for (const key of Object.keys(candidate.profileResults)) {
      const metrics = {};
      for (const metric of ["firstExpansionMinute", "firstRubyMinute"]) {
        const controlValue = getTiming(control.profileResults[key],
          metric === "firstExpansionMinute" ? "firstExpansionMinute" : "Ruby");
        const candidateValue = getTiming(candidate.profileResults[key],
          metric === "firstExpansionMinute" ? "firstExpansionMinute" : "Ruby");
        const measured = controlValue !== null && controlValue !== undefined;
        const passes = !measured || (candidateValue !== null && candidateValue !== undefined
          && candidateValue <= controlValue + EPSILON);
        if (measured) observations++;
        if (!passes) {
          controlPasses = false;
          regressions.push({
            controlId: control.id,
            profile: key,
            metric,
            controlMinute: controlValue,
            candidateMinute: candidateValue
          });
        }
        metrics[metric] = {
          controlMinute: controlValue,
          candidateMinute: candidateValue,
          noRegression: passes
        };
      }
      profiles[key] = metrics;
    }
    byControl[control.id] = { noRegression: controlPasses, profiles };
    noRegression &&= controlPasses;
  }
  return { byControl, noRegression, observations, regressions };
}

function compareScores(candidate, controls) {
  const profiles = {};
  let noRegression = true;
  for (const key of Object.keys(candidate.profileResults)) {
    const candidateScore = candidate.profileResults[key].qualityScore;
    const bestControlScore = Math.max(...controls.map(control => control.profileResults[key].qualityScore));
    const passes = candidateScore + EPSILON >= bestControlScore;
    profiles[key] = { candidateScore, bestControlScore, nonRegressing: passes };
    noRegression &&= passes;
  }
  return { profiles, noRegression };
}

function compareStability(candidate, baseline) {
  const profiles = {};
  const reductions = [];
  let noProfileSwitchRateRegression = true;
  for (const key of Object.keys(baseline.behaviour.profiles)) {
    const base = baseline.behaviour.profiles[key];
    const proposed = candidate.behaviour.profiles[key];
    const baseRate = base.decisionCount > 0 ? base.modeSwitches / base.decisionCount : 0;
    const candidateRate = proposed.decisionCount > 0 ? proposed.modeSwitches / proposed.decisionCount : 0;
    const reduction = baseRate - candidateRate;
    const noRegression = candidateRate <= baseRate + EPSILON;
    profiles[key] = {
      baselineSwitchRate: round(baseRate),
      candidateSwitchRate: round(candidateRate),
      reduction: round(reduction),
      noRegression
    };
    reductions.push(reduction);
    noProfileSwitchRateRegression &&= noRegression;
  }
  const maximumSwitchRateReduction = baseline.behaviour.maxProfileSwitchRate
    - candidate.behaviour.maxProfileSwitchRate;
  const meanProfileSwitchRateReduction = reductions.length
    ? reductions.reduce((sum, value) => sum + value, 0) / reductions.length : 0;
  return {
    baselineMaxProfileSwitchRate: baseline.behaviour.maxProfileSwitchRate,
    candidateMaxProfileSwitchRate: candidate.behaviour.maxProfileSwitchRate,
    maximumSwitchRateReduction: round(maximumSwitchRateReduction),
    meanProfileSwitchRateReduction: round(meanProfileSwitchRateReduction),
    profiles,
    noProfileSwitchRateRegression,
    meaningfulImprovement: noProfileSwitchRateRegression
      && maximumSwitchRateReduction + EPSILON >= ADAPTIVE_PRESSURE_ROBUSTNESS_MIN_SWITCH_REDUCTION
  };
}

function profileDescriptor(profile, days) {
  return {
    key: profile.key,
    name: profile.name,
    activity: profile.activity,
    interactionMode: profile.interactionMode,
    horizonHours: profileHours(profile, days),
    sessionMinutes: profile.sessionMinutes ?? null,
    sessionDays: profile.sessionDays ?? [0, 1, 2, 3, 4, 5, 6],
    actionsPerMinute: profile.actionsPerMinute ?? 0,
    tapsPerMinute: profile.tapsPerMinute ?? 0,
    purchasesPerMinute: profile.purchasesPerMinute ?? 0
  };
}

function findCandidate(candidates, threshold, hysteresis) {
  return candidates.find(candidate =>
    Math.abs(candidate.policy.adaptive.occupancyThreshold - threshold) < EPSILON
    && Math.abs(candidate.policy.adaptive.occupancyHysteresis - hysteresis) < EPSILON
  ) ?? null;
}

function compareCandidateRank(left, right) {
  if (left.policy.adaptive.occupancyHysteresis !== right.policy.adaptive.occupancyHysteresis) {
    return left.policy.adaptive.occupancyHysteresis - right.policy.adaptive.occupancyHysteresis;
  }
  if (left.final.behaviour.maxProfileSwitchRate !== right.final.behaviour.maxProfileSwitchRate) {
    return left.final.behaviour.maxProfileSwitchRate - right.final.behaviour.maxProfileSwitchRate;
  }
  if (left.final.qualityScore !== right.final.qualityScore) return right.final.qualityScore - left.final.qualityScore;
  return left.id.localeCompare(right.id);
}

export function createAdaptivePressureRobustnessReport({ rules = CURRENT_RULES, days = 30 } = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Evaluation days must be an integer from 1 to 60.");
  }

  const profiles = getProfiles();
  const candidateResults = ADAPTIVE_PRESSURE_ROBUSTNESS_CANDIDATES.map(candidate => ({
    ...candidate,
    final: evaluatePolicy({ id: candidate.id, label: candidate.label, policy: candidate.policy },
      profiles, rules, days)
  }));
  const candidatesById = new Map(candidateResults.map(candidate => [candidate.id, candidate]));
  const controls = {
    current: evaluatePolicy(CURRENT_REFERENCE, profiles, rules, days),
    fixedReference: evaluatePolicy(FIXED_REFERENCE, profiles, rules, days),
    adaptive013: evaluatePolicy(ADAPTIVE_013_REFERENCE, profiles, rules, days),
    pressureRefine002: evaluatePolicy(PRESSURE_REFINE_002_REFERENCE, profiles, rules, days),
    noHysteresis: evaluatePolicy(NO_HYSTERESIS_REFERENCE, profiles, rules, days)
  };
  const scoreControls = Object.values(controls);
  const timingControls = [
    controls.fixedReference,
    controls.adaptive013,
    controls.pressureRefine002,
    controls.noHysteresis
  ];
  const noHysteresis = controls.noHysteresis;

  const candidates = candidateResults.map(candidate => {
    const scoreGuard = compareScores(candidate.final, scoreControls);
    const aggregateNoRegression = candidate.final.qualityScore + EPSILON
      >= Math.max(...scoreControls.map(control => control.qualityScore));
    const timing = compareTimings(candidate.final, timingControls);
    const stability = compareStability(candidate.final, noHysteresis);
    const switchLimitPassed = candidate.final.behaviour.withinSwitchLimit;
    const hardGuardsPassed = aggregateNoRegression && scoreGuard.noRegression
      && timing.noRegression && switchLimitPassed;
    const eligibleForRecommendation = hardGuardsPassed && stability.meaningfulImprovement;
    return {
      id: candidate.id,
      label: candidate.label,
      policy: candidate.final.policy,
      final: candidate.final,
      aggregateNoRegression,
      profileGuard: scoreGuard,
      timing,
      timingNoRegression: timing.noRegression,
      stability,
      switchLimitPassed,
      hardGuardsPassed,
      meaningfulStabilityImprovement: stability.meaningfulImprovement,
      eligibleForRecommendation
    };
  });

  const qualified = candidates.filter(candidate => candidate.eligibleForRecommendation);
  const central = findCandidate(candidates, ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_THRESHOLD,
    ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_HYSTERESIS);
  const lowerThresholdNeighbour = findCandidate(candidates,
    ADAPTIVE_PRESSURE_ROBUSTNESS_THRESHOLDS[0], ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_HYSTERESIS);
  const upperThresholdNeighbour = findCandidate(candidates,
    ADAPTIVE_PRESSURE_ROBUSTNESS_THRESHOLDS.at(-1), ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_HYSTERESIS);
  const lowerHysteresisNeighbour = findCandidate(candidates,
    ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_THRESHOLD, ADAPTIVE_PRESSURE_ROBUSTNESS_HYSTERESIS_WIDTHS[0]);
  const upperHysteresisNeighbour = findCandidate(candidates,
    ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_THRESHOLD, ADAPTIVE_PRESSURE_ROBUSTNESS_HYSTERESIS_WIDTHS.at(-1));
  const localRobustness = {
    centralCandidateId: central?.id ?? null,
    centralCandidatePasses: Boolean(central?.eligibleForRecommendation),
    thresholdNeighbourCandidateIds: [lowerThresholdNeighbour?.id, upperThresholdNeighbour?.id].filter(Boolean),
    thresholdNeighbourPasses: [lowerThresholdNeighbour, upperThresholdNeighbour]
      .some(candidate => candidate?.eligibleForRecommendation),
    hysteresisNeighbourCandidateIds: [lowerHysteresisNeighbour?.id, upperHysteresisNeighbour?.id].filter(Boolean),
    hysteresisNeighbourPasses: [lowerHysteresisNeighbour, upperHysteresisNeighbour]
      .some(candidate => candidate?.eligibleForRecommendation),
    localRobustnessPassed: Boolean(central?.eligibleForRecommendation
      && [lowerThresholdNeighbour, upperThresholdNeighbour].some(candidate => candidate?.eligibleForRecommendation)
      && [lowerHysteresisNeighbour, upperHysteresisNeighbour].some(candidate => candidate?.eligibleForRecommendation))
  };

  const recommendation = localRobustness.localRobustnessPassed
    ? {
      candidateId: central.id,
      occupancyThreshold: ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_THRESHOLD,
      occupancyHysteresis: ADAPTIVE_PRESSURE_ROBUSTNESS_BASE_HYSTERESIS,
      minimumModeHoldPurchases: null,
      qualifiedSensitivityCount: qualified.length,
      totalSensitivityCount: candidates.length,
      basis: "The central hysteresis-only policy and at least one adjacent value on each sensitivity axis pass aggregate/per-profile score guards, measured timing guards, the 5% switch ceiling, and the minimum one-percentage-point stability improvement."
    }
    : null;

  return {
    schemaVersion: 1,
    evaluation: {
      algorithm: "Nine hysteresis-only policies across a 3×3 threshold/hysteresis grid, compared over an expanded 12-profile activity set using equal rules and profile-specific horizons.",
      days,
      thresholds: [...ADAPTIVE_PRESSURE_ROBUSTNESS_THRESHOLDS],
      hysteresisWidths: [...ADAPTIVE_PRESSURE_ROBUSTNESS_HYSTERESIS_WIDTHS],
      normalOrder: [...NORMAL_ORDER],
      highPressureOrder: [...PRESSURE_ORDER],
      candidateCount: candidates.length,
      controlCount: Object.keys(controls).length,
      uniquePolicyCount: candidates.length + Object.keys(controls).length,
      finalProfileKeys: profiles.map(profile => profile.key),
      profileDescriptors: profiles.map(profile => profileDescriptor(profile, days)),
      profileCount: profiles.length,
      calendarProfileCount: profiles.filter(profile => profile.duration === "days").length,
      fixedHorizonProfileKeys: profiles.filter(profile => profile.duration !== "days").map(profile => profile.key),
      allCalendarProfilesUseFullHorizon: profiles.filter(profile => profile.duration === "days")
        .every(profile => profileHours(profile, days) === days * 24),
      simulationCount: (candidates.length + Object.keys(controls).length) * profiles.length,
      scoreComparisonControls: ["current per-profile priorities", "fixed-policy-037", "adaptive-013", "pressure-refine-002", "no-hysteresis"],
      timingGuardControls: ["fixed-policy-037", "adaptive-013", "pressure-refine-002", "no-hysteresis"],
      stabilityBaseline: "no-hysteresis at 43.75% threshold",
      maxAllowedModeSwitchRate: ADAPTIVE_PRESSURE_ROBUSTNESS_MAX_SWITCH_RATE,
      meaningfulMaximumSwitchRateReduction: ADAPTIVE_PRESSURE_ROBUSTNESS_MIN_SWITCH_REDUCTION,
      economyFingerprintSha256: createHash("sha256").update(JSON.stringify(rules)).digest("hex"),
      economyConfigurationOptimized: false,
      liveEconomyMutated: false
    },
    controls,
    candidates,
    qualifiedCandidateIds: qualified.sort(compareCandidateRank).map(candidate => candidate.id),
    localRobustness,
    recommendation,
    conclusion: recommendation
      ? "The hysteresis-only research policy is locally robust: the central configuration and adjacent threshold and hysteresis settings pass all hard guards across the expanded activity profiles."
      : "The hysteresis-only policy did not demonstrate the required local robustness across both sensitivity axes and the expanded activity profiles. Do not simplify the experimental policy or change live gameplay; investigate the failing profiles.",
    comparison: {
      centralQualityScore: central?.final.qualityScore ?? null,
      centralWorstProfileScore: central?.final.worstProfileScore ?? null,
      centralMaxProfileSwitchRate: central?.final.behaviour.maxProfileSwitchRate ?? null,
      noHysteresisMaxProfileSwitchRate: controls.noHysteresis.behaviour.maxProfileSwitchRate,
      qualifiedSensitivityCount: qualified.length,
      localRobustnessPassed: localRobustness.localRobustnessPassed,
      recommendationCandidateId: recommendation?.candidateId ?? null
    }
  };
}

export function formatAdaptivePressureRobustnessReport(report) {
  const lines = [
    "# Merge Gems adaptive pressure-policy robustness",
    "",
    "Economy fingerprint: " + report.evaluation.economyFingerprintSha256,
    "Live economy mutated: no.",
    "Horizon: " + report.evaluation.days + " days for calendar profiles; " + report.evaluation.profileCount + " profiles.",
    "Unique simulations: " + report.evaluation.simulationCount + ".",
    "Normal / pressure order: income → space → speed → tap / space → speed → income → tap.",
    "Threshold grid: " + report.evaluation.thresholds.map(value => (value * 100).toFixed(3) + "%").join(", "),
    "Hysteresis grid: " + report.evaluation.hysteresisWidths.map(value => (value * 100).toFixed(3) + "pp").join(", "),
    "",
    "| Candidate | Threshold | Hysteresis | Score | Worst profile | Max switch | Reduction vs none | Score guard | Timing guard | ≤5% | Eligible |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | --- |"
  ];

  for (const candidate of report.candidates) {
    lines.push("| " + candidate.id
      + " | " + (candidate.policy.adaptive.occupancyThreshold * 100).toFixed(3) + "%"
      + " | " + (candidate.policy.adaptive.occupancyHysteresis * 100).toFixed(3) + "pp"
      + " | " + candidate.final.qualityScore
      + " | " + candidate.final.worstProfileScore
      + " | " + (candidate.final.behaviour.maxProfileSwitchRate * 100).toFixed(3) + "%"
      + " | " + (candidate.stability.maximumSwitchRateReduction * 100).toFixed(3) + "pp"
      + " | " + candidate.aggregateNoRegression + "/" + candidate.profileGuard.noRegression
      + " | " + candidate.timingNoRegression
      + " | " + candidate.switchLimitPassed
      + " | " + candidate.eligibleForRecommendation + " |");
  }

  lines.push(
    "",
    "## Controls",
    "",
    "| Control | Score | Worst profile | Maximum switch rate |",
    "| --- | ---: | ---: | ---: |"
  );
  for (const control of Object.values(report.controls)) {
    lines.push("| " + control.id + " | " + control.qualityScore + " | " + control.worstProfileScore
      + " | " + (control.behaviour.maxProfileSwitchRate * 100).toFixed(3) + "% |");
  }

  lines.push(
    "",
    "## Expanded activity profiles",
    "",
    "| Profile | Activity | Interaction | Session | Days (0=Mon) | Actions/min | Taps/min | Purchases/min |",
    "| --- | --- | --- | ---: | --- | ---: | ---: | ---: |"
  );
  for (const profile of report.evaluation.profileDescriptors) {
    lines.push("| " + profile.key + " | " + profile.activity + " | " + profile.interactionMode
      + " | " + (profile.sessionMinutes ?? "continuous")
      + " | " + profile.sessionDays.join(",")
      + " | " + profile.actionsPerMinute
      + " | " + profile.tapsPerMinute
      + " | " + profile.purchasesPerMinute + " |");
  }

  const central = report.candidates.find(candidate => candidate.id === report.localRobustness.centralCandidateId);
  const noHysteresis = report.controls.noHysteresis;
  lines.push(
    "",
    "## Central-policy per-profile switch comparison",
    "",
    "| Profile | No hysteresis | Hysteresis-only | Difference |",
    "| --- | ---: | ---: | ---: |"
  );
  for (const key of report.evaluation.finalProfileKeys) {
    const baselineRate = noHysteresis.behaviour.profiles[key].switchRate;
    const centralRate = central?.final.behaviour.profiles[key].switchRate ?? null;
    lines.push("| " + key + " | " + (baselineRate * 100).toFixed(3) + "%"
      + " | " + (centralRate === null ? "—" : (centralRate * 100).toFixed(3) + "%")
      + " | " + (centralRate === null ? "—" : ((baselineRate - centralRate) * 100).toFixed(3) + "pp") + " |");
  }

  lines.push(
    "",
    "## Local robustness",
    "",
    "Central candidate passes: " + report.localRobustness.centralCandidatePasses,
    "Adjacent threshold candidate passes: " + report.localRobustness.thresholdNeighbourPasses,
    "Adjacent hysteresis candidate passes: " + report.localRobustness.hysteresisNeighbourPasses,
    "Local robustness passed: " + report.localRobustness.localRobustnessPassed,
    "Conclusion: " + report.conclusion,
    report.recommendation
      ? "Research recommendation: retain " + report.recommendation.candidateId + " (no minimum mode hold)."
      : "Research recommendation: no local robustness confirmation; do not simplify or change live gameplay.",
    ""
  );
  return lines.join("\n") + "\n";
}

function parseArguments(args) {
  const options = { days: 30, out: "adaptive-pressure-robustness-report.json", help: false, json: false };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--json") options.json = true;
    else if (["--days", "--out"].includes(arg)) {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error("Missing value for " + arg);
      if (arg === "--days") options.days = Number(value);
      else options.out = value;
      index++;
    } else {
      throw new Error("Unknown argument: " + arg);
    }
  }
  if (!options.help && (!Number.isInteger(options.days) || options.days < 1 || options.days > 60)) {
    throw new RangeError("--days must be an integer from 1 to 60.");
  }
  if (!options.help && (typeof options.out !== "string" || !options.out.trim())) {
    throw new RangeError("--out must be a non-empty file path.");
  }
  return options;
}

async function main() {
  let options;
  try {
    options = parseArguments(process.argv.slice(2));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 2;
    return;
  }
  if (options.help) {
    console.log("Usage: node tools/economy-adaptive-pressure-robustness.mjs [--days 30] [--out report.json] [--json]");
    return;
  }
  const report = createAdaptivePressureRobustnessReport({ days: options.days });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatAdaptivePressureRobustnessReport(report));
  console.log("\nSaved adaptive pressure-robustness report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
