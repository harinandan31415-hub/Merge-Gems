#!/usr/bin/env node
/**
 * Isolate the contribution of occupancy hysteresis and minimum mode hold.
 * Every policy is evaluated in the deterministic simulator only.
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

export const ADAPTIVE_PRESSURE_STABILITY_THRESHOLD = 0.4375;
export const ADAPTIVE_PRESSURE_STABILITY_HYSTERESIS = 0.0625;
export const ADAPTIVE_PRESSURE_STABILITY_MINIMUM_HOLD = 3;
export const ADAPTIVE_PRESSURE_STABILITY_MAX_SWITCH_RATE = 0.05;
export const ADAPTIVE_PRESSURE_STABILITY_MIN_MEANINGFUL_GAIN = 0.01;

const NORMAL_ORDER = Object.freeze(["income", "space", "speed", "tap"]);
const PRESSURE_ORDER = Object.freeze(["space", "speed", "income", "tap"]);
const EPSILON = 1e-9;

function makeAdaptivePolicy(id, label, { hysteresis = false, minimumHold = false } = {}) {
  const adaptive = {
    occupancyThreshold: ADAPTIVE_PRESSURE_STABILITY_THRESHOLD,
    highPressureOrder: [...PRESSURE_ORDER]
  };
  if (hysteresis) adaptive.occupancyHysteresis = ADAPTIVE_PRESSURE_STABILITY_HYSTERESIS;
  if (minimumHold) adaptive.minimumModeHoldPurchases = ADAPTIVE_PRESSURE_STABILITY_MINIMUM_HOLD;
  return Object.freeze({
    id,
    label,
    mechanisms: Number(hysteresis) + Number(minimumHold),
    policy: {
      order: [...NORMAL_ORDER],
      reserveSpaceFraction: 0,
      adaptive
    }
  });
}

export const ADAPTIVE_PRESSURE_STABILITY_CANDIDATES = Object.freeze([
  makeAdaptivePolicy("stability-neither", "Neither hysteresis nor minimum hold"),
  makeAdaptivePolicy("stability-hysteresis-only", "Hysteresis only", { hysteresis: true }),
  makeAdaptivePolicy("stability-minimum-hold-only", "Minimum hold only", { minimumHold: true }),
  makeAdaptivePolicy("pressure-refine-002", "Both mechanisms — pressure-refine-002", {
    hysteresis: true,
    minimumHold: true
  })
]);

const CURRENT_REFERENCE = Object.freeze({
  id: "current-control",
  label: "Current per-profile priorities",
  policy: null
});
const FIXED_REFERENCE = Object.freeze({
  id: "fixed-policy-037",
  label: "Best fixed policy — income → space → speed → tap",
  policy: { order: [...NORMAL_ORDER], reserveSpaceFraction: 0 }
});
const ADAPTIVE_013_REFERENCE = Object.freeze({
  id: "adaptive-013",
  label: "Adaptive-013 — 62.5% threshold",
  policy: {
    order: [...NORMAL_ORDER],
    reserveSpaceFraction: 0,
    adaptive: {
      occupancyThreshold: 0.625,
      highPressureOrder: [...PRESSURE_ORDER]
    }
  }
});

const round = (value, digits = 5) => Number(value.toFixed(digits));

function getProfiles() {
  const byKey = new Map(LONG_HORIZON_PROFILES.map(profile => [profile.key, profile]));
  return PURCHASE_POLICY_FINAL_PROFILE_KEYS.map(key => {
    const profile = byKey.get(key);
    if (!profile) throw new RangeError("Unknown stability-ablation profile: " + key);
    return profile;
  });
}

function telemetrySwitchRate(telemetry) {
  const decisions = telemetry?.decisionCount ?? 0;
  return decisions > 0 ? (telemetry.modeSwitches ?? 0) / decisions : 0;
}

function evaluatePolicy(reference, profiles, rules, days) {
  const profileResults = {};
  for (const profile of profiles) {
    profileResults[profile.key] = evaluatePurchasePolicyProfile(profile, reference.policy, { rules, days });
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
      decisionCount: telemetry.decisionCount,
      modeSwitches: telemetry.modeSwitches,
      switchRate: round(switchRate),
      modeCounts: telemetry.modeCounts,
      switchEvents: telemetry.switchEvents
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
      withinSwitchLimit: maxProfileSwitchRate <= ADAPTIVE_PRESSURE_STABILITY_MAX_SWITCH_RATE + EPSILON
    }
  };
}

function getTiming(profileResult, metric) {
  if (metric === "firstExpansionMinute") {
    return profileResult.purchases.firstExpansionMinute ?? null;
  }
  return profileResult.progression.firstDiscoveryMinutes.Ruby ?? null;
}

function compareTimingsAgainstControls(candidate, controls) {
  const byControl = {};
  let noRegression = true;
  let observations = 0;
  const regressions = [];

  for (const control of controls) {
    let controlPasses = true;
    const profiles = {};
    for (const key of Object.keys(candidate.profileResults)) {
      const metrics = {};
      for (const metric of ["firstExpansionMinute", "firstRubyMinute"]) {
        const metricKey = metric === "firstExpansionMinute" ? "firstExpansionMinute" : "Ruby";
        const controlValue = getTiming(control.profileResults[key], metricKey);
        const candidateValue = getTiming(candidate.profileResults[key], metricKey);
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

function compareProfileScoresAgainstControls(candidate, controls) {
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

function compareStabilityAgainstNeither(candidate, baseline) {
  const profiles = {};
  let noProfileSwitchRateRegression = true;
  const reductions = [];
  for (const key of Object.keys(baseline.behaviour.profiles)) {
    const baselineTelemetry = baseline.behaviour.profiles[key];
    const candidateTelemetry = candidate.behaviour.profiles[key];
    const baselineRate = baselineTelemetry.decisionCount > 0
      ? baselineTelemetry.modeSwitches / baselineTelemetry.decisionCount : 0;
    const candidateRate = candidateTelemetry.decisionCount > 0
      ? candidateTelemetry.modeSwitches / candidateTelemetry.decisionCount : 0;
    const reduction = baselineRate - candidateRate;
    const noRegression = candidateRate <= baselineRate + EPSILON;
    profiles[key] = {
      baselineSwitchRate: round(baselineRate),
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
  const meaningfulImprovement = noProfileSwitchRateRegression
    && maximumSwitchRateReduction + EPSILON >= ADAPTIVE_PRESSURE_STABILITY_MIN_MEANINGFUL_GAIN;

  return {
    baselineMaxProfileSwitchRate: baseline.behaviour.maxProfileSwitchRate,
    candidateMaxProfileSwitchRate: candidate.behaviour.maxProfileSwitchRate,
    maximumSwitchRateReduction: round(maximumSwitchRateReduction),
    meanProfileSwitchRateReduction: round(meanProfileSwitchRateReduction),
    profiles,
    noProfileSwitchRateRegression,
    meaningfulImprovement,
    meaningfulImprovementThreshold: ADAPTIVE_PRESSURE_STABILITY_MIN_MEANINGFUL_GAIN
  };
}

function compareCandidates(left, right) {
  if (left.mechanismCount !== right.mechanismCount) return left.mechanismCount - right.mechanismCount;
  if (left.final.behaviour.maxProfileSwitchRate !== right.final.behaviour.maxProfileSwitchRate) {
    return left.final.behaviour.maxProfileSwitchRate - right.final.behaviour.maxProfileSwitchRate;
  }
  if (left.final.qualityScore !== right.final.qualityScore) {
    return right.final.qualityScore - left.final.qualityScore;
  }
  return left.id.localeCompare(right.id);
}

export function createAdaptivePressureStabilityAblationReport({ rules = CURRENT_RULES, days = 30 } = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Evaluation days must be an integer from 1 to 60.");
  }

  const profiles = getProfiles();
  const candidateResults = ADAPTIVE_PRESSURE_STABILITY_CANDIDATES.map(candidate => ({
    ...candidate,
    final: evaluatePolicy({
      id: candidate.id,
      label: candidate.label,
      policy: candidate.policy
    }, profiles, rules, days)
  }));
  const byCandidateId = new Map(candidateResults.map(candidate => [candidate.id, candidate]));
  const controls = {
    current: evaluatePolicy(CURRENT_REFERENCE, profiles, rules, days),
    fixedReference: evaluatePolicy(FIXED_REFERENCE, profiles, rules, days),
    adaptive013: evaluatePolicy(ADAPTIVE_013_REFERENCE, profiles, rules, days),
    pressureRefine002: byCandidateId.get("pressure-refine-002").final
  };
  const controlList = Object.values(controls);
  const noStabilityCandidate = byCandidateId.get("stability-neither");

  const candidates = candidateResults.map(candidate => {
    const profileGuard = compareProfileScoresAgainstControls(candidate.final, controlList);
    const bestControlScore = Math.max(...controlList.map(control => control.qualityScore));
    const aggregateNoRegression = candidate.final.qualityScore + EPSILON >= bestControlScore;
    const timing = compareTimingsAgainstControls(candidate.final, [controls.fixedReference, controls.adaptive013, controls.pressureRefine002]);
    const stability = compareStabilityAgainstNeither(candidate.final, noStabilityCandidate.final);
    const switchLimitPassed = candidate.final.behaviour.withinSwitchLimit;
    const hardGuardsPassed = aggregateNoRegression && profileGuard.noRegression
      && timing.noRegression && switchLimitPassed;
    const eligibleForRecommendation = candidate.mechanisms > 0
      && hardGuardsPassed && stability.meaningfulImprovement;

    return {
      id: candidate.id,
      label: candidate.label,
      mechanismCount: candidate.mechanisms,
      policy: candidate.final.policy,
      final: candidate.final,
      profileGuard,
      aggregateNoRegression,
      timingNoRegression: timing.noRegression,
      timing,
      switchLimitPassed,
      stability,
      hardGuardsPassed,
      meaningfulStabilityImprovement: stability.meaningfulImprovement,
      eligibleForRecommendation
    };
  });

  const qualifiedCandidates = candidates.filter(candidate => candidate.eligibleForRecommendation)
    .sort(compareCandidates);
  const recommendation = qualifiedCandidates.length
    ? {
      candidateId: qualifiedCandidates[0].id,
      policy: qualifiedCandidates[0].policy,
      qualityScore: qualifiedCandidates[0].final.qualityScore,
      mechanismCount: qualifiedCandidates[0].mechanismCount,
      maxProfileModeSwitchRate: qualifiedCandidates[0].final.behaviour.maxProfileSwitchRate,
      switchRateReductionVsNeither: qualifiedCandidates[0].stability.maximumSwitchRateReduction,
      basis: "30-day validation: aggregate and every profile score avoid regression against all four controls; every measured expansion/Ruby time avoids regression against fixed-policy-037, adaptive-013, and pressure-refine-002; every profile switch rate stays at or below 5%; no profile switch rate increases versus the no-stabilizer candidate; maximum profile switch rate improves by at least one percentage point."
    }
    : null;

  const singleMechanismCandidates = candidates.filter(candidate =>
    candidate.mechanismCount === 1 && candidate.eligibleForRecommendation
  );

  return {
    schemaVersion: 1,
    evaluation: {
      algorithm: "Four-way stabilization ablation at one fixed threshold/order; all eight final profiles run for the full horizon; all controls use identical rules and horizon.",
      days,
      occupancyThreshold: ADAPTIVE_PRESSURE_STABILITY_THRESHOLD,
      normalOrder: [...NORMAL_ORDER],
      highPressureOrder: [...PRESSURE_ORDER],
      candidatePolicyCount: candidates.length,
      controlCount: controlList.length,
      uniquePolicyCount: candidates.length + 3,
      finalProfileKeys: [...PURCHASE_POLICY_FINAL_PROFILE_KEYS],
      finalSimulationCount: (candidates.length + 3) * profiles.length,
      reusedCombinedCandidateAsPressureRefine002Control: true,
      timingGuardControls: ["fixed-policy-037", "adaptive-013", "pressure-refine-002"],
      comparisonControls: [
        "current per-profile priorities",
        "fixed-policy-037",
        "adaptive-013",
        "pressure-refine-002"
      ],
      maxAllowedModeSwitchRate: ADAPTIVE_PRESSURE_STABILITY_MAX_SWITCH_RATE,
      meaningfulMaximumSwitchRateReduction: ADAPTIVE_PRESSURE_STABILITY_MIN_MEANINGFUL_GAIN,
      economyFingerprintSha256: createHash("sha256").update(JSON.stringify(rules)).digest("hex"),
      economyConfigurationOptimized: false,
      liveEconomyMutated: false
    },
    controls,
    candidates,
    singleMechanismQualifiedCandidateIds: singleMechanismCandidates.map(candidate => candidate.id),
    recommendation,
    conclusion: recommendation
      ? (recommendation.mechanismCount === 1
        ? "One stabilization mechanism is sufficient under all measured guards; the combined mechanism is not required by this experiment."
        : "Neither single mechanism passes every guard; retain both hysteresis and minimum hold in the research recommendation.")
      : "No candidate passes every hard guard plus the meaningful stability-improvement requirement; retain the existing research recommendation without simplification.",
    comparison: {
      currentQualityScore: controls.current.qualityScore,
      fixedPolicy037QualityScore: controls.fixedReference.qualityScore,
      adaptive013QualityScore: controls.adaptive013.qualityScore,
      pressureRefine002QualityScore: controls.pressureRefine002.qualityScore,
      pressureRefine002MaxProfileSwitchRate: controls.pressureRefine002.behaviour.maxProfileSwitchRate,
      qualifiedCandidateCount: qualifiedCandidates.length,
      singleMechanismQualifiedCandidateCount: singleMechanismCandidates.length,
      recommendedCandidateId: recommendation?.candidateId ?? null,
      aggregateNoRegression: candidates.every(candidate => candidate.aggregateNoRegression),
      allProfileScoresNoRegression: candidates.every(candidate => candidate.profileGuard.noRegression),
      allTimingsNoRegression: candidates.every(candidate => candidate.timingNoRegression),
      switchLimitPassed: candidates.every(candidate => candidate.switchLimitPassed)
    }
  };
}

export function formatAdaptivePressureStabilityAblationReport(report) {
  const lines = [
    "# Merge Gems adaptive pressure stability ablation",
    "",
    "Economy fingerprint: " + report.evaluation.economyFingerprintSha256,
    "Live economy mutated: no.",
    "Horizon: " + report.evaluation.days + " days; profiles: " + report.evaluation.finalProfileKeys.length + ".",
    "Unique simulations: " + report.evaluation.finalSimulationCount + " (the both-mechanisms candidate is reused as pressure-refine-002 control).",
    "Fixed threshold/order: 43.75% | income → space → speed → tap / space → speed → income → tap.",
    "Timing guard controls: fixed-policy-037, adaptive-013, and pressure-refine-002 (current control is included in score guards).",
    "",
    "| Candidate | Hysteresis | Minimum hold | Score | Worst profile | Max switch rate | Reduction vs neither | Score guard | Timing guard | Stability gain | Eligible |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- | --- |"
  ];

  for (const candidate of report.candidates) {
    const adaptive = candidate.policy.adaptive;
    lines.push("| " + candidate.id
      + " | " + (adaptive.occupancyHysteresis ?? 0)
      + " | " + (adaptive.minimumModeHoldPurchases ?? 1)
      + " | " + candidate.final.qualityScore
      + " | " + candidate.final.worstProfileScore
      + " | " + (candidate.final.behaviour.maxProfileSwitchRate * 100).toFixed(3) + "%"
      + " | " + (candidate.stability.maximumSwitchRateReduction * 100).toFixed(3) + "pp"
      + " | " + candidate.aggregateNoRegression + "/" + candidate.profileGuard.noRegression
      + " | " + candidate.timingNoRegression
      + " | " + candidate.stability.meaningfulImprovement
      + " | " + candidate.eligibleForRecommendation + " |");
  }

  lines.push(
    "",
    "## Controls",
    "",
    "| Control | Score | Worst profile | Max switch rate |",
    "| --- | ---: | ---: | ---: |"
  );
  for (const control of Object.values(report.controls)) {
    lines.push("| " + control.id + " | " + control.qualityScore + " | " + control.worstProfileScore
      + " | " + (control.behaviour.maxProfileSwitchRate * 100).toFixed(3) + "% |");
  }

  lines.push(
    "",
    "## Per-profile switch rates",
    "",
    "| Profile | Neither | Hysteresis only | Minimum hold only | Both |",
    "| --- | ---: | ---: | ---: | ---: |"
  );
  const candidateById = new Map(report.candidates.map(candidate => [candidate.id, candidate]));
  for (const key of report.evaluation.finalProfileKeys) {
    const rates = [
      "stability-neither",
      "stability-hysteresis-only",
      "stability-minimum-hold-only",
      "pressure-refine-002"
    ].map(id => candidateById.get(id).final.behaviour.profiles[key].switchRate);
    lines.push("| " + key + " | " + rates.map(rate => (rate * 100).toFixed(3) + "%").join(" | ") + " |");
  }

  lines.push(
    "",
    "## Result",
    "",
    "Conclusion: " + report.conclusion,
    report.recommendation
      ? "Recommendation: " + report.recommendation.candidateId + " (" + report.recommendation.mechanismCount + " mechanism(s)); maximum switch-rate reduction versus neither: " + (report.recommendation.switchRateReductionVsNeither * 100).toFixed(3) + " percentage points."
      : "Recommendation: none; retain the existing research-only policy pending further evidence.",
    ""
  );
  return lines.join("\n") + "\n";
}

function parseArguments(args) {
  const options = { days: 30, out: "adaptive-pressure-stability-ablation-report.json", help: false, json: false };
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
    console.log("Usage: node tools/economy-adaptive-pressure-stability-ablation.mjs [--days 30] [--out report.json] [--json]");
    return;
  }
  const report = createAdaptivePressureStabilityAblationReport({ days: options.days });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatAdaptivePressureStabilityAblationReport(report));
  console.log("\nSaved adaptive pressure-stability ablation report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
