#!/usr/bin/env node
/**
 * Search compact contextual purchase policies without changing live economy rules.
 * Each candidate uses explicit context precedence and bounded mode-switch hysteresis.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CURRENT_RULES } from "./economy-sim.mjs";
import {
  aggregatePurchasePolicyScores,
  evaluatePurchasePolicyProfile,
  PURCHASE_POLICY_FINAL_PROFILE_KEYS,
  PURCHASE_POLICY_SEARCH_PROFILE_KEYS
} from "./economy-policy-optimize.mjs";
import { LONG_HORIZON_PROFILES } from "./economy-long-horizon.mjs";

export const CONTEXTUAL_PRESSURE_THRESHOLDS = Object.freeze([0.625, 0.75]);
export const CONTEXTUAL_EXPANSION_THRESHOLDS = Object.freeze([0.5, 0.625]);
export const CONTEXTUAL_TAP_THRESHOLDS = Object.freeze([15, 60]);
export const CONTEXTUAL_WEEKLY_ACTIVITY_THRESHOLDS = Object.freeze([60, 120]);
export const CONTEXTUAL_MODE_HOLD_PURCHASES = Object.freeze([1, 3, 5]);
export const CONTEXTUAL_MAX_MODE_SWITCH_RATE = 0.05;

const NORMAL_ORDER = Object.freeze(["income", "space", "speed", "tap"]);
const PRESSURE_ORDER = Object.freeze(["space", "speed", "income", "tap"]);
const EXPANSION_ORDER = Object.freeze(["space", "income", "speed", "tap"]);
const LOW_FREQUENCY_ORDER = Object.freeze(["income", "speed", "space", "tap"]);
const TAP_INTENSIVE_ORDER = Object.freeze(["speed", "tap", "income", "space"]);
const FIXED_REFERENCE = Object.freeze({
  id: "fixed-policy-037",
  label: "Best fixed policy — income → space → speed → tap",
  order: NORMAL_ORDER,
  reserveSpaceFraction: 0
});
const ADAPTIVE_013_REFERENCE = Object.freeze({
  id: "adaptive-013",
  label: "Previous adaptive control — occupancy pressure switch",
  order: NORMAL_ORDER,
  reserveSpaceFraction: 0,
  adaptive: {
    occupancyThreshold: 0.625,
    highPressureOrder: PRESSURE_ORDER
  }
});
const round = (value, digits = 2) => Number(value.toFixed(digits));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function uniqueValidated(values, label, validate) {
  if (!Array.isArray(values) || values.length === 0) throw new TypeError(label + " must be a non-empty array.");
  for (const value of values) validate(value);
  return [...new Set(values)];
}

function validateThreshold(value, label) {
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    throw new RangeError(label + " must be greater than 0 and no greater than 1.");
  }
}

function validatePositive(value, label) {
  if (!Number.isFinite(value) || value <= 0) throw new RangeError(label + " must be positive and finite.");
}

function validateNonNegative(value, label) {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(label + " must be non-negative and finite.");
}

export function generateContextualAdaptivePolicies({
  pressureThresholds = CONTEXTUAL_PRESSURE_THRESHOLDS,
  expansionThresholds = CONTEXTUAL_EXPANSION_THRESHOLDS,
  tapThresholds = CONTEXTUAL_TAP_THRESHOLDS,
  weeklyActivityThresholds = CONTEXTUAL_WEEKLY_ACTIVITY_THRESHOLDS,
  modeHoldPurchases = CONTEXTUAL_MODE_HOLD_PURCHASES
} = {}) {
  const pressures = uniqueValidated(pressureThresholds, "Pressure thresholds", value => validateThreshold(value, "Pressure threshold"));
  const expansions = uniqueValidated(expansionThresholds, "Expansion thresholds", value => validateThreshold(value, "Expansion threshold"));
  const taps = uniqueValidated(tapThresholds, "Tap thresholds", value => validatePositive(value, "Tap threshold"));
  const activity = uniqueValidated(weeklyActivityThresholds, "Weekly activity thresholds", value => validateNonNegative(value, "Weekly activity threshold"));
  const holds = uniqueValidated(modeHoldPurchases, "Mode hold values", value => {
    if (!Number.isInteger(value) || value < 1 || value > 20) {
      throw new RangeError("Mode hold values must be integers from 1 to 20.");
    }
  });
  const policies = [];
  for (const occupancyThreshold of pressures) {
    for (const expansionOccupancyThreshold of expansions) {
      for (const tapActivityThreshold of taps) {
        for (const lowFrequencyWeeklyMinutesThreshold of activity) {
          for (const minimumModeHoldPurchases of holds) {
            const id = "contextual-" + String(policies.length + 1).padStart(3, "0");
            policies.push({
              id,
              label: "pressure " + Math.round(occupancyThreshold * 100) + "%"
                + " | expansion " + Math.round(expansionOccupancyThreshold * 100) + "%"
                + " | tap " + tapActivityThreshold + "/min"
                + " | weekly activity ≤ " + lowFrequencyWeeklyMinutesThreshold + "m"
                + " | hold " + minimumModeHoldPurchases,
              order: [...NORMAL_ORDER],
              reserveSpaceFraction: 0,
              adaptive: {
                occupancyThreshold,
                highPressureOrder: [...PRESSURE_ORDER],
                expansionOccupancyThreshold,
                expansionOrder: [...EXPANSION_ORDER],
                lowFrequencyWeeklyMinutesThreshold,
                lowFrequencyOrder: [...LOW_FREQUENCY_ORDER],
                tapActivityThreshold,
                tapIntensiveOrder: [...TAP_INTENSIVE_ORDER],
                occupancyHysteresis: 0.0625,
                minimumModeHoldPurchases
              }
            });
          }
        }
      }
    }
  }
  return policies;
}

function getProfiles(keys) {
  const byKey = new Map(LONG_HORIZON_PROFILES.map(profile => [profile.key, profile]));
  return keys.map(key => {
    const profile = byKey.get(key);
    if (!profile) throw new RangeError("Unknown contextual-policy profile: " + key);
    return profile;
  });
}

function profileHours(profile, days, coarse) {
  if (profile.duration !== "days") return profile.hours;
  if (!coarse) return days * 24;
  if (profile.key === "dailyBuyer" || profile.key === "dailyBuyer30") return Math.min(days, 3) * 24;
  return days * 24;
}

function timingGain(referenceMinute, candidateMinute) {
  if (referenceMinute === null && candidateMinute === null) return null;
  if (referenceMinute === null) return 1;
  if (candidateMinute === null) return -1;
  return clamp((referenceMinute - candidateMinute) / Math.max(referenceMinute, 60), -1, 1);
}

function compareTiming(reference, candidate) {
  const gains = [];
  for (const key of Object.keys(reference.profileResults)) {
    const baseline = reference.profileResults[key];
    const proposed = candidate.profileResults[key];
    for (const pair of [
      [baseline.purchases.firstExpansionMinute, proposed.purchases.firstExpansionMinute],
      [baseline.progression.firstDiscoveryMinutes.Ruby ?? null, proposed.progression.firstDiscoveryMinutes.Ruby ?? null]
    ]) {
      const gain = timingGain(pair[0], pair[1]);
      if (gain !== null) gains.push(gain);
    }
  }
  if (!gains.length) return { meanGain: 0, worstGain: 0, robustGain: 0, observations: 0 };
  const meanGain = gains.reduce((sum, value) => sum + value, 0) / gains.length;
  const worstGain = Math.min(...gains);
  return {
    meanGain: round(meanGain, 5),
    worstGain: round(worstGain, 5),
    robustGain: round(meanGain * 0.65 + worstGain * 0.35, 5),
    observations: gains.length
  };
}

function collectModeBehaviour(profileResults) {
  const profiles = {};
  let totalDecisions = 0;
  let totalModeSwitches = 0;
  let maxProfileSwitchRate = 0;
  for (const [key, result] of Object.entries(profileResults)) {
    const telemetry = result.purchases.adaptiveTelemetry ?? {
      decisionCount: 0, modeSwitches: 0, switchRate: 0, modeCounts: {}, switchEvents: []
    };
    profiles[key] = {
      decisionCount: telemetry.decisionCount,
      modeSwitches: telemetry.modeSwitches,
      switchRate: telemetry.switchRate,
      modeCounts: telemetry.modeCounts,
      switchEvents: telemetry.switchEvents
    };
    totalDecisions += telemetry.decisionCount;
    totalModeSwitches += telemetry.modeSwitches;
    maxProfileSwitchRate = Math.max(maxProfileSwitchRate, telemetry.switchRate);
  }
  return {
    profiles,
    totalDecisions,
    totalModeSwitches,
    maxProfileSwitchRate: round(maxProfileSwitchRate, 5),
    withinSwitchLimit: maxProfileSwitchRate <= CONTEXTUAL_MAX_MODE_SWITCH_RATE
  };
}

function evaluatePolicy(policy, profiles, { rules, days, coarse }) {
  const profileResults = {};
  for (const profile of profiles) {
    profileResults[profile.key] = evaluatePurchasePolicyProfile(profile, policy, {
      rules,
      days,
      hoursOverride: profileHours(profile, days, coarse)
    });
  }
  return {
    id: policy?.id ?? "current-control",
    label: policy?.label ?? "Current per-profile policy",
    policy: policy ? {
      order: [...policy.order],
      reserveSpaceFraction: policy.reserveSpaceFraction ?? 0,
      adaptive: policy.adaptive ? { ...policy.adaptive } : null
    } : null,
    ...aggregatePurchasePolicyScores(profileResults),
    profileResults,
    behaviour: collectModeBehaviour(profileResults)
  };
}

function compareCandidateEvaluations(left, right) {
  if (left.qualityScore !== right.qualityScore) return right.qualityScore - left.qualityScore;
  if (left.worstProfileScore !== right.worstProfileScore) return right.worstProfileScore - left.worstProfileScore;
  const leftSwitchRate = left.behaviour?.maxProfileSwitchRate ?? Infinity;
  const rightSwitchRate = right.behaviour?.maxProfileSwitchRate ?? Infinity;
  if (leftSwitchRate !== rightSwitchRate) return leftSwitchRate - rightSwitchRate;
  if (left.meanProfileScore !== right.meanProfileScore) return right.meanProfileScore - left.meanProfileScore;
  const leftTiming = left.timing?.robustGain ?? -Infinity;
  const rightTiming = right.timing?.robustGain ?? -Infinity;
  if (leftTiming !== rightTiming) return rightTiming - leftTiming;
  return left.id.localeCompare(right.id);
}

function addTimingReference(candidate, reference) {
  return {
    ...candidate,
    timing: compareTiming(reference, candidate)
  };
}

function validateOptions({ coarseDays, days, finalistCount }) {
  if (!Number.isInteger(coarseDays) || coarseDays < 7 || coarseDays > 14) {
    throw new RangeError("Coarse search days must be an integer from 7 to 14.");
  }
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Final evaluation days must be an integer from 1 to 60.");
  }
  if (!Number.isInteger(finalistCount) || finalistCount < 0 || finalistCount > 8) {
    throw new RangeError("Finalist count must be an integer from 0 to 8.");
  }
}

function evaluateProfileGuards(candidate, controls) {
  const profiles = {};
  let noRegression = true;
  for (const key of Object.keys(candidate.profileResults)) {
    const candidateScore = candidate.profileResults[key].qualityScore;
    const controlScores = controls.map(control => control.profileResults[key].qualityScore);
    const bestExistingScore = Math.max(...controlScores);
    const passes = candidateScore + 1e-9 >= bestExistingScore;
    profiles[key] = {
      candidateScore,
      bestExistingScore,
      nonRegressing: passes
    };
    noRegression &&= passes;
  }
  return { profiles, noRegression };
}

export function createContextualAdaptivePolicyReport({
  rules = CURRENT_RULES,
  coarseDays = 7,
  days = 30,
  finalistCount = 4,
  pressureThresholds = CONTEXTUAL_PRESSURE_THRESHOLDS,
  expansionThresholds = CONTEXTUAL_EXPANSION_THRESHOLDS,
  tapThresholds = CONTEXTUAL_TAP_THRESHOLDS,
  weeklyActivityThresholds = CONTEXTUAL_WEEKLY_ACTIVITY_THRESHOLDS,
  modeHoldPurchases = CONTEXTUAL_MODE_HOLD_PURCHASES
} = {}) {
  validateOptions({ coarseDays, days, finalistCount });
  const searchProfiles = getProfiles(PURCHASE_POLICY_SEARCH_PROFILE_KEYS);
  const finalProfiles = getProfiles(PURCHASE_POLICY_FINAL_PROFILE_KEYS);
  const policies = generateContextualAdaptivePolicies({
    pressureThresholds,
    expansionThresholds,
    tapThresholds,
    weeklyActivityThresholds,
    modeHoldPurchases
  });

  const currentCoarse = evaluatePolicy(null, searchProfiles, { rules, days: coarseDays, coarse: true });
  const fixedCoarse = evaluatePolicy(FIXED_REFERENCE, searchProfiles, { rules, days: coarseDays, coarse: true });
  const adaptive013Coarse = evaluatePolicy(ADAPTIVE_013_REFERENCE, searchProfiles, { rules, days: coarseDays, coarse: true });
  const rankedCoarse = policies.map(policy => addTimingReference(
    evaluatePolicy(policy, searchProfiles, { rules, days: coarseDays, coarse: true }),
    adaptive013Coarse
  )).sort(compareCandidateEvaluations);

  const selected = rankedCoarse.slice(0, Math.min(finalistCount, rankedCoarse.length));
  const currentFinal = evaluatePolicy(null, finalProfiles, { rules, days, coarse: false });
  const fixedFinal = evaluatePolicy(FIXED_REFERENCE, finalProfiles, { rules, days, coarse: false });
  const adaptive013Final = evaluatePolicy(ADAPTIVE_013_REFERENCE, finalProfiles, { rules, days, coarse: false });
  const controls = [currentFinal, fixedFinal, adaptive013Final];
  const finalists = selected.map(coarse => {
    const policy = policies.find(item => item.id === coarse.id);
    const final = addTimingReference(
      evaluatePolicy(policy, finalProfiles, { rules, days, coarse: false }),
      adaptive013Final
    );
    const profileGuard = evaluateProfileGuards(final, controls);
    return {
      id: coarse.id,
      label: coarse.label,
      policy: coarse.policy,
      coarseQualityScore: coarse.qualityScore,
      coarseWorstProfileScore: coarse.worstProfileScore,
      coarseMaxProfileSwitchRate: coarse.behaviour.maxProfileSwitchRate,
      final,
      profileGuard,
      switchLimitPassed: final.behaviour.withinSwitchLimit,
      timingImprovementOverAdaptive013: final.timing.robustGain
    };
  }).sort((left, right) => compareCandidateEvaluations(left.final, right.final));

  const best = finalists[0] ?? null;
  const qualityDelta = best ? round(best.final.qualityScore - adaptive013Final.qualityScore, 2) : null;
  const aggregateNoRegression = Boolean(best
    && best.final.qualityScore >= Math.max(fixedFinal.qualityScore, adaptive013Final.qualityScore));
  const profileNoRegression = Boolean(best?.profileGuard.noRegression);
  const switchLimitPassed = Boolean(best?.switchLimitPassed);
  const meaningfulImprovement = Boolean(best && (
    qualityDelta >= 0.1 || best.timingImprovementOverAdaptive013 >= 0.005
  ));
  const recommendation = best && aggregateNoRegression && profileNoRegression
    && switchLimitPassed && meaningfulImprovement
    ? {
      candidateId: best.id,
      policy: best.policy,
      qualityScore: best.final.qualityScore,
      improvementOverAdaptive013QualityScore: qualityDelta,
      robustTimingGainOverAdaptive013: best.timingImprovementOverAdaptive013,
      maxProfileModeSwitchRate: best.final.behaviour.maxProfileSwitchRate,
      basis: "30-day validation: no profile score regresses against the current, fixed-policy, or adaptive-013 controls; mode switches remain at or below 5% of purchase decisions"
    }
    : null;

  const profileLeaders = Object.fromEntries(finalProfiles.map(profile => {
    const leaders = [currentFinal, fixedFinal, adaptive013Final, ...finalists.map(item => item.final)]
      .map(item => ({
        id: item.id,
        label: item.label,
        policy: item.policy,
        qualityScore: item.profileResults[profile.key].qualityScore
      })).sort((left, right) => right.qualityScore - left.qualityScore || left.id.localeCompare(right.id));
    return [profile.key, {
      ...leaders[0],
      currentControlScore: currentFinal.profileResults[profile.key].qualityScore,
      fixedReferenceScore: fixedFinal.profileResults[profile.key].qualityScore,
      adaptive013Score: adaptive013Final.profileResults[profile.key].qualityScore
    }];
  }));

  return {
    schemaVersion: 1,
    evaluation: {
      algorithm: "48 bounded contextual policies; precedence is blocked/high occupancy, affordable expansion under occupancy pressure, tap-intensive activity, low weekly session activity, then normal; hysteresis and minimum mode-hold decisions constrain switching",
      coarseDays,
      finalDays: days,
      candidatePolicyCount: policies.length,
      pressureThresholds: [...new Set(pressureThresholds)],
      expansionThresholds: [...new Set(expansionThresholds)],
      tapActivityThresholds: [...new Set(tapThresholds)],
      lowFrequencyWeeklyActivityThresholds: [...new Set(weeklyActivityThresholds)],
      minimumModeHoldPurchases: [...new Set(modeHoldPurchases)],
      coarseProfileKeys: [...PURCHASE_POLICY_SEARCH_PROFILE_KEYS],
      finalProfileKeys: [...PURCHASE_POLICY_FINAL_PROFILE_KEYS],
      finalistCount: finalists.length,
      coarseSimulationCount: (policies.length + 3) * searchProfiles.length,
      finalSimulationCount: (finalists.length + 3) * finalProfiles.length,
      maxAllowedModeSwitchRate: CONTEXTUAL_MAX_MODE_SWITCH_RATE,
      comparisonControls: ["current per-profile priorities", "fixed-policy-037", "adaptive-013"],
      economyFingerprintSha256: createHash("sha256").update(JSON.stringify(rules)).digest("hex"),
      economyConfigurationOptimized: false,
      liveEconomyMutated: false
    },
    controls: {
      current: currentFinal,
      fixedReference: fixedFinal,
      adaptive013: adaptive013Final
    },
    rankedCandidates: rankedCoarse,
    finalists,
    profileLeaders,
    recommendation,
    comparison: {
      bestContextualQualityScore: best?.final.qualityScore ?? null,
      fixedReferenceQualityScore: fixedFinal.qualityScore,
      adaptive013QualityScore: adaptive013Final.qualityScore,
      qualityImprovementOverAdaptive013: qualityDelta,
      bestContextualRobustTimingGainOverAdaptive013: best?.timingImprovementOverAdaptive013 ?? null,
      bestContextualMaxProfileModeSwitchRate: best?.final.behaviour.maxProfileSwitchRate ?? null,
      aggregateNoRegression,
      profileNoRegression,
      switchLimitPassed,
      meaningfulImprovement,
      improved: Boolean(recommendation)
    }
  };
}

export function formatContextualAdaptivePolicyReport(report) {
  const lines = [
    "# Merge Gems contextual adaptive purchase-policy optimization",
    "",
    "Economy fingerprint: " + report.evaluation.economyFingerprintSha256,
    "Live economy mutated: no.",
    "Evaluated " + report.evaluation.candidatePolicyCount + " contextual policies.",
    "",
    "| Rank | Pressure | Expansion | Tap/min | Weekly activity | Hold | Score | Max switch rate |",
    "| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
  ];
  report.rankedCandidates.slice(0, 10).forEach((item, index) => {
    const adaptive = item.policy.adaptive;
    lines.push("| " + (index + 1)
      + " | " + Math.round(adaptive.occupancyThreshold * 100) + "%"
      + " | " + Math.round(adaptive.expansionOccupancyThreshold * 100) + "%"
      + " | " + adaptive.tapActivityThreshold
      + " | " + adaptive.lowFrequencyWeeklyMinutesThreshold + "m"
      + " | " + adaptive.minimumModeHoldPurchases
      + " | " + item.qualityScore
      + " | " + item.behaviour.maxProfileSwitchRate + " |");
  });
  lines.push(
    "",
    "Current control score: " + report.controls.current.qualityScore,
    "Fixed-policy-037 score: " + report.controls.fixedReference.qualityScore,
    "Adaptive-013 score: " + report.controls.adaptive013.qualityScore,
    ""
  );
  if (report.recommendation) {
    lines.push(
      "Recommendation: " + report.recommendation.candidateId,
      "Quality change against adaptive-013: " + report.recommendation.improvementOverAdaptive013QualityScore,
      "Robust timing gain against adaptive-013: " + report.recommendation.robustTimingGainOverAdaptive013,
      "Maximum profile mode-switch rate: " + report.recommendation.maxProfileModeSwitchRate
    );
  } else {
    lines.push("No contextual policy passed all gates: aggregate and every per-profile score must not regress against all controls, mode switches must stay within 5%, and the improvement must be meaningful.");
  }
  lines.push(
    "",
    "## Per-profile stability",
    "",
    "| Profile | Decisions | Mode switches | Switch rate |",
    "| --- | ---: | ---: | ---: |"
  );
  const bestFinal = report.finalists[0]?.final;
  if (bestFinal) {
    for (const [key, telemetry] of Object.entries(bestFinal.behaviour.profiles)) {
      lines.push("| " + key + " | " + telemetry.decisionCount
        + " | " + telemetry.modeSwitches + " | " + telemetry.switchRate + " |");
    }
  }
  lines.push("", "## Best observed profile policies", "", "| Profile | Policy | Score | Current | Fixed | Adaptive-013 |", "| --- | --- | ---: | ---: | ---: | ---: |");
  for (const [key, leader] of Object.entries(report.profileLeaders)) {
    lines.push("| " + key + " | " + leader.id + " | " + leader.qualityScore
      + " | " + leader.currentControlScore + " | " + leader.fixedReferenceScore
      + " | " + leader.adaptive013Score + " |");
  }
  return lines.join("\n") + "\n";
}

function parseArguments(args) {
  const options = { coarseDays: 7, days: 30, finalists: 4, out: "contextual-adaptive-purchase-policy-report.json", help: false, json: false };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--help" || arg === "-h") options.help = true;
    else if (arg === "--json") options.json = true;
    else if (["--coarse-days", "--days", "--finalists", "--out"].includes(arg)) {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) throw new Error("Missing value for " + arg);
      if (arg === "--coarse-days") options.coarseDays = Number(value);
      else if (arg === "--days") options.days = Number(value);
      else if (arg === "--finalists") options.finalists = Number(value);
      else options.out = value;
      index++;
    } else {
      throw new Error("Unknown argument: " + arg);
    }
  }
  if (!options.help) validateOptions({ coarseDays: options.coarseDays, days: options.days, finalistCount: options.finalists });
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
    console.log("Usage: node tools/economy-contextual-policy-optimize.mjs [--coarse-days 7] [--days 30] [--finalists 4] [--out report.json] [--json]");
    return;
  }
  const report = createContextualAdaptivePolicyReport({
    coarseDays: options.coarseDays,
    days: options.days,
    finalistCount: options.finalists
  });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatContextualAdaptivePolicyReport(report));
  console.log("\nSaved contextual adaptive-policy report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
