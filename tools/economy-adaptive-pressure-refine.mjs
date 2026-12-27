#!/usr/bin/env node
/**
 * Refine the adaptive board-pressure trigger and pressure-mode priority.
 * All candidates are simulator-only; no live economy values or game policy change.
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

export const ADAPTIVE_PRESSURE_REFINEMENT_THRESHOLDS = Object.freeze([0.4375, 0.5, 0.5625, 0.625]);
export const ADAPTIVE_PRESSURE_REFINEMENT_ORDERS = Object.freeze([
  Object.freeze(["space", "speed", "income", "tap"]),
  Object.freeze(["space", "income", "speed", "tap"])
]);
export const ADAPTIVE_PRESSURE_REFINEMENT_STABILITY_MODES = Object.freeze([
  Object.freeze({
    id: "responsive",
    label: "no hysteresis · 1-decision hold",
    occupancyHysteresis: null,
    minimumModeHoldPurchases: null
  }),
  Object.freeze({
    id: "stabilized",
    label: "6.25pp hysteresis · 3-decision hold",
    occupancyHysteresis: 0.0625,
    minimumModeHoldPurchases: 3
  })
]);
export const ADAPTIVE_PRESSURE_REFINEMENT_MAX_SWITCH_RATE = 0.05;
export const ADAPTIVE_PRESSURE_REFINEMENT_MIN_SWITCH_RATE_GAIN = 0.01;

const NORMAL_ORDER = Object.freeze(["income", "space", "speed", "tap"]);
const FIXED_REFERENCE = Object.freeze({
  id: "fixed-policy-037",
  label: "Best fixed policy — income → space → speed → tap",
  order: NORMAL_ORDER,
  reserveSpaceFraction: 0
});
const ADAPTIVE_013_REFERENCE = Object.freeze({
  id: "adaptive-013",
  label: "Existing adaptive control — 62.5% pressure threshold",
  order: NORMAL_ORDER,
  reserveSpaceFraction: 0,
  adaptive: {
    occupancyThreshold: 0.625,
    highPressureOrder: ADAPTIVE_PRESSURE_REFINEMENT_ORDERS[0]
  }
});
const round = (value, digits = 5) => Number(value.toFixed(digits));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function validateThreshold(value) {
  if (!Number.isFinite(value) || value <= 0 || value > 1) {
    throw new RangeError("Pressure thresholds must be finite values greater than 0 and no greater than 1.");
  }
}

function validateOrder(order) {
  const required = ["space", "speed", "income", "tap"];
  if (!Array.isArray(order) || order.length !== required.length
    || new Set(order).size !== required.length
    || required.some(id => !order.includes(id))) {
    throw new RangeError("Each pressure order must contain space, speed, income, and tap exactly once.");
  }
  return [...order];
}

export function generateAdaptivePressureRefinementPolicies({
  thresholds = ADAPTIVE_PRESSURE_REFINEMENT_THRESHOLDS,
  pressureOrders = ADAPTIVE_PRESSURE_REFINEMENT_ORDERS,
  stabilityModes = ADAPTIVE_PRESSURE_REFINEMENT_STABILITY_MODES
} = {}) {
  if (!Array.isArray(thresholds) || thresholds.length === 0) {
    throw new TypeError("Thresholds must be a non-empty array.");
  }
  thresholds.forEach(validateThreshold);
  if (!Array.isArray(pressureOrders) || pressureOrders.length === 0) {
    throw new TypeError("Pressure orders must be a non-empty array.");
  }
  if (!Array.isArray(stabilityModes) || stabilityModes.length === 0) {
    throw new TypeError("Stability modes must be a non-empty array.");
  }
  const uniqueThresholds = [...new Set(thresholds)];
  const uniqueOrders = [];
  const seenOrders = new Set();
  for (const candidate of pressureOrders) {
    const order = validateOrder(candidate);
    const signature = order.join("|");
    if (!seenOrders.has(signature)) {
      seenOrders.add(signature);
      uniqueOrders.push(order);
    }
  }
  const uniqueStabilityModes = [];
  const seenStability = new Set();
  for (const mode of stabilityModes) {
    if (!mode || typeof mode !== "object" || typeof mode.id !== "string" || !mode.id.trim()) {
      throw new TypeError("Each stability mode must have a non-empty id.");
    }
    const hasHysteresis = mode.occupancyHysteresis !== null && mode.occupancyHysteresis !== undefined;
    const hasHold = mode.minimumModeHoldPurchases !== null && mode.minimumModeHoldPurchases !== undefined;
    if (hasHysteresis !== hasHold) {
      throw new TypeError("Stability modes must specify both hysteresis and hold, or neither.");
    }
    if (hasHysteresis && (!Number.isFinite(mode.occupancyHysteresis) || mode.occupancyHysteresis < 0
      || mode.occupancyHysteresis >= Math.min(...uniqueThresholds))) {
      throw new RangeError("Stability hysteresis must be non-negative and smaller than every pressure threshold.");
    }
    if (hasHold && (!Number.isInteger(mode.minimumModeHoldPurchases)
      || mode.minimumModeHoldPurchases < 1 || mode.minimumModeHoldPurchases > 20)) {
      throw new RangeError("Stability hold must be an integer from 1 to 20 purchase decisions.");
    }
    const signature = JSON.stringify([mode.occupancyHysteresis ?? null, mode.minimumModeHoldPurchases ?? null]);
    if (!seenStability.has(signature)) {
      seenStability.add(signature);
      uniqueStabilityModes.push({
        id: mode.id,
        label: mode.label ?? mode.id,
        occupancyHysteresis: hasHysteresis ? mode.occupancyHysteresis : null,
        minimumModeHoldPurchases: hasHold ? mode.minimumModeHoldPurchases : null
      });
    }
  }
  const policies = [];
  for (const occupancyThreshold of uniqueThresholds) {
    for (const highPressureOrder of uniqueOrders) {
      for (const stability of uniqueStabilityModes) {
        const adaptive = { occupancyThreshold, highPressureOrder: [...highPressureOrder] };
        if (stability.occupancyHysteresis !== null) {
          adaptive.occupancyHysteresis = stability.occupancyHysteresis;
          adaptive.minimumModeHoldPurchases = stability.minimumModeHoldPurchases;
        }
        policies.push({
          id: "pressure-refine-" + String(policies.length + 1).padStart(3, "0"),
          label: Math.round(occupancyThreshold * 100) + "% pressure · " + highPressureOrder.join(" → ")
            + " · " + stability.label,
          order: [...NORMAL_ORDER],
          reserveSpaceFraction: 0,
          adaptive
        });
      }
    }
  }
  return policies;
}

function getProfiles() {
  const byKey = new Map(LONG_HORIZON_PROFILES.map(profile => [profile.key, profile]));
  return PURCHASE_POLICY_FINAL_PROFILE_KEYS.map(key => {
    const profile = byKey.get(key);
    if (!profile) throw new RangeError("Unknown adaptive refinement profile: " + key);
    return profile;
  });
}

function evaluatePolicy(policy, profiles, rules, days) {
  const profileResults = {};
  for (const profile of profiles) {
    profileResults[profile.key] = evaluatePurchasePolicyProfile(profile, policy, { rules, days });
  }
  const behaviour = {};
  let maxProfileSwitchRate = 0;
  let totalDecisions = 0;
  let totalModeSwitches = 0;
  for (const [key, result] of Object.entries(profileResults)) {
    const telemetry = result.purchases.adaptiveTelemetry ?? {
      decisionCount: 0, modeSwitches: 0, switchRate: 0, modeCounts: {}, switchEvents: []
    };
    behaviour[key] = {
      decisionCount: telemetry.decisionCount,
      modeSwitches: telemetry.modeSwitches,
      switchRate: telemetry.switchRate,
      modeCounts: telemetry.modeCounts,
      switchEvents: telemetry.switchEvents
    };
    maxProfileSwitchRate = Math.max(maxProfileSwitchRate, telemetry.switchRate);
    totalDecisions += telemetry.decisionCount;
    totalModeSwitches += telemetry.modeSwitches;
  }
  return {
    id: policy?.id ?? "current-control",
    label: policy?.label ?? "Current per-profile priorities",
    policy: policy ? {
      order: [...policy.order],
      reserveSpaceFraction: policy.reserveSpaceFraction ?? 0,
      adaptive: policy.adaptive ? {
        ...policy.adaptive,
        highPressureOrder: [...policy.adaptive.highPressureOrder]
      } : null
    } : null,
    ...aggregatePurchasePolicyScores(profileResults),
    profileResults,
    behaviour: {
      profiles: behaviour,
      totalDecisions,
      totalModeSwitches,
      maxProfileSwitchRate: round(maxProfileSwitchRate),
      withinSwitchLimit: maxProfileSwitchRate <= ADAPTIVE_PRESSURE_REFINEMENT_MAX_SWITCH_RATE
    }
  };
}

function timingGain(referenceMinute, candidateMinute) {
  if (referenceMinute === null && candidateMinute === null) {
    return { gain: null, noRegression: true, referenceMinute, candidateMinute };
  }
  if (referenceMinute === null) {
    return { gain: 1, noRegression: true, referenceMinute, candidateMinute };
  }
  if (candidateMinute === null) {
    return { gain: -1, noRegression: false, referenceMinute, candidateMinute };
  }
  return {
    gain: clamp((referenceMinute - candidateMinute) / Math.max(referenceMinute, 60), -1, 1),
    noRegression: candidateMinute <= referenceMinute + 1e-9,
    referenceMinute,
    candidateMinute
  };
}

function compareProfileTimings(reference, candidate) {
  const profiles = {};
  const gains = [];
  let noRegression = true;
  for (const key of Object.keys(reference.profileResults)) {
    const baseline = reference.profileResults[key];
    const proposed = candidate.profileResults[key];
    const firstExpansion = timingGain(
      baseline.purchases.firstExpansionMinute,
      proposed.purchases.firstExpansionMinute
    );
    const ruby = timingGain(
      baseline.progression.firstDiscoveryMinutes.Ruby ?? null,
      proposed.progression.firstDiscoveryMinutes.Ruby ?? null
    );
    profiles[key] = { firstExpansion, ruby };
    for (const metric of [firstExpansion, ruby]) {
      if (metric.gain !== null) gains.push(metric.gain);
      noRegression &&= metric.noRegression;
    }
  }
  const meanGain = gains.length ? gains.reduce((sum, value) => sum + value, 0) / gains.length : 0;
  const worstGain = gains.length ? Math.min(...gains) : 0;
  return {
    profiles,
    meanGain: round(meanGain),
    worstGain: round(worstGain),
    robustGain: round(meanGain * 0.65 + worstGain * 0.35),
    observations: gains.length,
    noRegression
  };
}

function evaluateProfileScoreGuards(candidate, controls) {
  const profiles = {};
  let noRegression = true;
  for (const key of Object.keys(candidate.profileResults)) {
    const candidateScore = candidate.profileResults[key].qualityScore;
    const controlScores = controls.map(item => item.profileResults[key].qualityScore);
    const bestExistingScore = Math.max(...controlScores);
    const passes = candidateScore + 1e-9 >= bestExistingScore;
    profiles[key] = { candidateScore, bestExistingScore, nonRegressing: passes };
    noRegression &&= passes;
  }
  return { profiles, noRegression };
}

function compareEvaluations(left, right) {
  if (left.qualityScore !== right.qualityScore) return right.qualityScore - left.qualityScore;
  if (left.worstProfileScore !== right.worstProfileScore) return right.worstProfileScore - left.worstProfileScore;
  const leftSwitch = left.behaviour?.maxProfileSwitchRate ?? Infinity;
  const rightSwitch = right.behaviour?.maxProfileSwitchRate ?? Infinity;
  if (leftSwitch !== rightSwitch) return leftSwitch - rightSwitch;
  const leftTiming = left.timing?.robustGain ?? -Infinity;
  const rightTiming = right.timing?.robustGain ?? -Infinity;
  if (leftTiming !== rightTiming) return rightTiming - leftTiming;
  return left.id.localeCompare(right.id);
}

export function compareAdaptivePressureRefinementCandidates(left, right) {
  const eligibilityOrder = Number(Boolean(right.eligibleForRecommendation))
    - Number(Boolean(left.eligibleForRecommendation));
  return eligibilityOrder || compareEvaluations(left.final, right.final);
}

export function createAdaptivePressureRefinementReport({
  rules = CURRENT_RULES,
  days = 30,
  thresholds = ADAPTIVE_PRESSURE_REFINEMENT_THRESHOLDS,
  pressureOrders = ADAPTIVE_PRESSURE_REFINEMENT_ORDERS,
  stabilityModes = ADAPTIVE_PRESSURE_REFINEMENT_STABILITY_MODES
} = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Evaluation days must be an integer from 1 to 60.");
  }
  const profiles = getProfiles();
  const policies = generateAdaptivePressureRefinementPolicies({ thresholds, pressureOrders, stabilityModes });
  const current = evaluatePolicy(null, profiles, rules, days);
  const fixed = evaluatePolicy(FIXED_REFERENCE, profiles, rules, days);
  const adaptive013 = evaluatePolicy(ADAPTIVE_013_REFERENCE, profiles, rules, days);
  const controls = [current, fixed, adaptive013];

  const candidates = policies.map(policy => {
    const final = evaluatePolicy(policy, profiles, rules, days);
    const timing = compareProfileTimings(adaptive013, final);
    const profileGuard = evaluateProfileScoreGuards(final, controls);
    const qualityImprovement = round(final.qualityScore - adaptive013.qualityScore, 2);
    const aggregateNoRegression = final.qualityScore + 1e-9
      >= Math.max(fixed.qualityScore, adaptive013.qualityScore);
    const switchRateImprovement = adaptive013.behaviour.maxProfileSwitchRate
      - final.behaviour.maxProfileSwitchRate;
    const meaningfulImprovement = qualityImprovement >= 0.1
      || timing.robustGain >= 0.005
      || switchRateImprovement >= ADAPTIVE_PRESSURE_REFINEMENT_MIN_SWITCH_RATE_GAIN;
    const switchLimitPassed = final.behaviour.withinSwitchLimit;
    const timingNoRegression = timing.noRegression;
    const eligibleForRecommendation = aggregateNoRegression
      && profileGuard.noRegression
      && switchLimitPassed
      && timingNoRegression
      && meaningfulImprovement;
    return {
      id: policy.id,
      label: policy.label,
      policy: final.policy,
      final: {
        ...final,
        timing
      },
      profileGuard,
      aggregateNoRegression,
      switchLimitPassed,
      timingNoRegression,
      switchRateImprovement: round(switchRateImprovement),
      meaningfulImprovement,
      eligibleForRecommendation
    };
  }).sort(compareAdaptivePressureRefinementCandidates);

  const qualifiedCandidateCount = candidates.filter(item => item.eligibleForRecommendation).length;
  const best = candidates.find(item => item.eligibleForRecommendation) ?? candidates[0] ?? null;
  const qualityDelta = best ? round(best.final.qualityScore - adaptive013.qualityScore, 2) : null;
  const aggregateNoRegression = Boolean(best
    && best.final.qualityScore + 1e-9 >= Math.max(fixed.qualityScore, adaptive013.qualityScore));
  const profileNoRegression = Boolean(best?.profileGuard.noRegression);
  const switchLimitPassed = Boolean(best?.switchLimitPassed);
  const timingNoRegression = Boolean(best?.timingNoRegression);
  const switchRateImprovement = best
    ? adaptive013.behaviour.maxProfileSwitchRate - best.final.behaviour.maxProfileSwitchRate
    : null;
  const meaningfulImprovement = Boolean(best && (
    qualityDelta >= 0.1
    || best.final.timing.robustGain >= 0.005
    || switchRateImprovement >= ADAPTIVE_PRESSURE_REFINEMENT_MIN_SWITCH_RATE_GAIN
  ));
  const recommendation = best && aggregateNoRegression && profileNoRegression
    && switchLimitPassed && timingNoRegression && meaningfulImprovement
    ? {
      candidateId: best.id,
      policy: best.policy,
      qualityScore: best.final.qualityScore,
      qualityImprovementOverAdaptive013: qualityDelta,
      robustTimingGainOverAdaptive013: best.final.timing.robustGain,
      dailyBuyer30RubyGain: best.final.timing.profiles.dailyBuyer30?.ruby?.gain ?? null,
      maxProfileModeSwitchRate: best.final.behaviour.maxProfileSwitchRate,
      modeSwitchRateImprovementOverAdaptive013: switchRateImprovement,
      basis: "30-day validation: aggregate and every profile score do not regress against current, fixed-policy-037, or adaptive-013 controls; no measured expansion/Ruby timing regresses against adaptive-013; mode switches stay within 5%; meaningful improvement includes at least a 1 percentage-point worst-profile switch-rate reduction"
    }
    : null;

  const profileLeaders = Object.fromEntries(profiles.map(profile => {
    const leaders = [current, fixed, adaptive013, ...candidates.map(item => item.final)]
      .map(item => ({
        id: item.id,
        label: item.label,
        policy: item.policy,
        qualityScore: item.profileResults[profile.key].qualityScore,
        rubyMinute: item.profileResults[profile.key].progression.firstDiscoveryMinutes.Ruby ?? null,
        firstExpansionMinute: item.profileResults[profile.key].purchases.firstExpansionMinute
      }))
      .sort((left, right) => right.qualityScore - left.qualityScore
        || ((left.rubyMinute ?? Infinity) - (right.rubyMinute ?? Infinity))
        || left.id.localeCompare(right.id));
    return [profile.key, {
      ...leaders[0],
      currentControlScore: current.profileResults[profile.key].qualityScore,
      fixedReferenceScore: fixed.profileResults[profile.key].qualityScore,
      adaptive013Score: adaptive013.profileResults[profile.key].qualityScore,
      adaptive013RubyMinute: adaptive013.profileResults[profile.key].progression.firstDiscoveryMinutes.Ruby ?? null
    }];
  }));

  return {
    schemaVersion: 1,
    evaluation: {
      algorithm: "Full 30-day evaluation of every refined pressure threshold/order pair; no coarse-screen truncation",
      days,
      candidatePolicyCount: policies.length,
      thresholds: [...new Set(thresholds)],
      pressureOrders: [...new Map(policies.map(policy => [
        policy.adaptive.highPressureOrder.join("|"),
        [...policy.adaptive.highPressureOrder]
      ])).values()],
      stabilityModes: [...new Map(policies.map(policy => [
        JSON.stringify([
          policy.adaptive.occupancyHysteresis ?? null,
          policy.adaptive.minimumModeHoldPurchases ?? null
        ]),
        {
          occupancyHysteresis: policy.adaptive.occupancyHysteresis ?? null,
          minimumModeHoldPurchases: policy.adaptive.minimumModeHoldPurchases ?? null
        }
      ])).values()],
      finalProfileKeys: [...PURCHASE_POLICY_FINAL_PROFILE_KEYS],
      controlCount: 3,
      finalSimulationCount: (policies.length + 3) * profiles.length,
      qualifiedCandidateCount,
      candidateRanking: "eligible no-score-regression, no-timing-regression, switch-limit-compliant candidates rank ahead of ineligible candidates; score and switch-rate ranking apply within each group",
      maxAllowedModeSwitchRate: ADAPTIVE_PRESSURE_REFINEMENT_MAX_SWITCH_RATE,
      comparisonControls: ["current per-profile priorities", "fixed-policy-037", "adaptive-013"],
      economyFingerprintSha256: createHash("sha256").update(JSON.stringify(rules)).digest("hex"),
      economyConfigurationOptimized: false,
      liveEconomyMutated: false
    },
    controls: { current, fixedReference: fixed, adaptive013 },
    candidates,
    profileLeaders,
    recommendation,
    comparison: {
      bestRefinedQualityScore: best?.final.qualityScore ?? null,
      fixedReferenceQualityScore: fixed.qualityScore,
      adaptive013QualityScore: adaptive013.qualityScore,
      qualityImprovementOverAdaptive013: qualityDelta,
      bestRobustTimingGainOverAdaptive013: best?.final.timing.robustGain ?? null,
      bestDailyBuyer30RubyGainOverAdaptive013: best?.final.timing.profiles.dailyBuyer30?.ruby?.gain ?? null,
      bestQualifiedCandidateId: candidates.find(item => item.eligibleForRecommendation)?.id ?? null,
      bestMaxProfileModeSwitchRate: best?.final.behaviour.maxProfileSwitchRate ?? null,
      adaptive013MaxProfileModeSwitchRate: adaptive013.behaviour.maxProfileSwitchRate,
      modeSwitchRateImprovementOverAdaptive013: switchRateImprovement,
      aggregateNoRegression,
      profileNoRegression,
      switchLimitPassed,
      timingNoRegression,
      meaningfulImprovement,
      improved: Boolean(recommendation)
    }
  };
}

export function formatAdaptivePressureRefinementReport(report) {
  const lines = [
    "# Merge Gems adaptive pressure-threshold and stability refinement",
    "",
    "Economy fingerprint: " + report.evaluation.economyFingerprintSha256,
    "Live economy mutated: no.",
    "Evaluated every one of " + report.evaluation.candidatePolicyCount + " pressure-threshold/order/stability combinations over "
      + report.evaluation.days + " days and " + report.evaluation.finalProfileKeys.length + " profiles.",
    "Eligible candidates: " + report.evaluation.qualifiedCandidateCount + ".",
    "",
    "| Rank | Threshold | Pressure order | Hysteresis | Hold | Score | Robust timing gain | Daily 30m Ruby gain | Max switch rate |",
    "| ---: | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: |"
  ];
  report.candidates.forEach((item, index) => {
    const adaptive = item.policy.adaptive;
    lines.push("| " + (index + 1)
      + " | " + Math.round(adaptive.occupancyThreshold * 100) + "%"
      + " | " + adaptive.highPressureOrder.join(" → ")
      + " | " + (adaptive.occupancyHysteresis ?? 0)
      + " | " + (adaptive.minimumModeHoldPurchases ?? 1)
      + " | " + item.final.qualityScore
      + " | " + item.final.timing.robustGain
      + " | " + (item.final.timing.profiles.dailyBuyer30?.ruby?.gain ?? "—")
      + " | " + item.final.behaviour.maxProfileSwitchRate + " |");
  });
  lines.push(
    "",
    "Current control score: " + report.controls.current.qualityScore,
    "Fixed-policy-037 score: " + report.controls.fixedReference.qualityScore,
    "Adaptive-013 score: " + report.controls.adaptive013.qualityScore,
    "Adaptive-013 maximum switch rate: " + report.controls.adaptive013.behaviour.maxProfileSwitchRate,
    ""
  );
  if (report.recommendation) {
    lines.push(
      "Recommendation: " + report.recommendation.candidateId,
      "Quality improvement over adaptive-013: " + report.recommendation.qualityImprovementOverAdaptive013,
      "Robust timing gain over adaptive-013: " + report.recommendation.robustTimingGainOverAdaptive013,
      "Daily 30-minute Ruby timing gain: " + report.recommendation.dailyBuyer30RubyGain,
      "Maximum profile mode-switch rate: " + report.recommendation.maxProfileModeSwitchRate,
      "Mode-switch rate improvement over adaptive-013: " + report.recommendation.modeSwitchRateImprovementOverAdaptive013
    );
  } else {
    lines.push("No refined policy passed all gates: no profile score or measured timing regression, switch rate ≤5%, and a meaningful quality, timing, or ≥1 percentage-point switch-stability improvement.");
  }
  lines.push(
    "",
    "## Per-profile best observed results",
    "",
    "| Profile | Policy | Score | Ruby minute | Adaptive-013 Ruby minute |",
    "| --- | --- | ---: | ---: | ---: |"
  );
  for (const [key, leader] of Object.entries(report.profileLeaders)) {
    lines.push("| " + key + " | " + leader.id + " | " + leader.qualityScore
      + " | " + (leader.rubyMinute ?? "—")
      + " | " + (leader.adaptive013RubyMinute ?? "—") + " |");
  }
  return lines.join("\n") + "\n";
}

function parseArguments(args) {
  const options = { days: 30, out: "adaptive-pressure-refinement-report.json", help: false, json: false };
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
    console.log("Usage: node tools/economy-adaptive-pressure-refine.mjs [--days 30] [--out report.json] [--json]");
    return;
  }
  const report = createAdaptivePressureRefinementReport({ days: options.days });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatAdaptivePressureRefinementReport(report));
  console.log("\nSaved adaptive pressure-refinement report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
