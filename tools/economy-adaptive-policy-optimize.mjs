#!/usr/bin/env node
/**
 * Search deterministic board-pressure-aware purchase strategies.
 * Economy configuration remains immutable.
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

export const ADAPTIVE_OCCUPANCY_THRESHOLDS = Object.freeze([0.625, 0.75, 0.875, 1]);
export const ADAPTIVE_RESERVE_FRACTIONS = Object.freeze([0, 0.5, 1]);
export const ADAPTIVE_NORMAL_ORDERS = Object.freeze([
  Object.freeze(["income", "space", "speed", "tap"]),
  Object.freeze(["speed", "income", "space", "tap"])
]);
export const ADAPTIVE_HIGH_PRESSURE_ORDERS = Object.freeze([
  Object.freeze(["space", "income", "speed", "tap"]),
  Object.freeze(["space", "speed", "income", "tap"])
]);

const UPGRADE_IDS = ["space", "speed", "income", "tap"];
const REFERENCE_POLICY = Object.freeze({
  id: "fixed-policy-037",
  label: "Best fixed-policy reference — income → space → speed → tap",
  order: Object.freeze(["income", "space", "speed", "tap"]),
  reserveSpaceFraction: 0
});
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value, digits = 2) => Number(value.toFixed(digits));

function validateOrder(order) {
  if (!Array.isArray(order) || order.length !== UPGRADE_IDS.length
    || new Set(order).size !== UPGRADE_IDS.length
    || UPGRADE_IDS.some(id => !order.includes(id))) {
    throw new RangeError("Each adaptive priority order must contain space, speed, income, and tap exactly once.");
  }
  return [...order];
}

export function generateAdaptivePurchasePolicies({
  thresholds = ADAPTIVE_OCCUPANCY_THRESHOLDS,
  reserveFractions = ADAPTIVE_RESERVE_FRACTIONS,
  normalOrders = ADAPTIVE_NORMAL_ORDERS,
  highPressureOrders = ADAPTIVE_HIGH_PRESSURE_ORDERS
} = {}) {
  if (!Array.isArray(thresholds) || thresholds.some(value =>
    !Number.isFinite(value) || value <= 0 || value > 1
  )) {
    throw new RangeError("thresholds must contain finite values greater than 0 and no greater than 1.");
  }
  if (!Array.isArray(reserveFractions) || reserveFractions.some(value =>
    !Number.isFinite(value) || value < 0 || value > 1
  )) {
    throw new RangeError("reserve fractions must contain finite values from 0 to 1.");
  }
  if (!Array.isArray(normalOrders) || !Array.isArray(highPressureOrders)) {
    throw new TypeError("Adaptive normal and high-pressure orders must be arrays.");
  }
  const uniqueThresholds = [...new Set(thresholds)];
  const uniqueReserves = [...new Set(reserveFractions)];
  const uniqueNormal = [...new Map(normalOrders.map(order => {
    const valid = validateOrder(order);
    return [valid.join("|"), valid];
  })).values()];
  const uniquePressure = [...new Map(highPressureOrders.map(order => {
    const valid = validateOrder(order);
    return [valid.join("|"), valid];
  })).values()];
  const policies = [];
  for (const normalOrder of uniqueNormal) {
    for (const highPressureOrder of uniquePressure) {
      if (normalOrder.join("|") === highPressureOrder.join("|")) continue;
      for (const occupancyThreshold of uniqueThresholds) {
        for (const reserveSpaceFraction of uniqueReserves) {
          const id = "adaptive-" + String(policies.length + 1).padStart(3, "0");
          policies.push({
            id,
            label: "Normal " + normalOrder.join(" → ")
              + " | pressure " + highPressureOrder.join(" → ")
              + " | occupancy ≥ " + Math.round(occupancyThreshold * 100) + "%"
              + " | reserve " + Math.round(reserveSpaceFraction * 100) + "%",
            order: normalOrder.slice(),
            reserveSpaceFraction,
            adaptive: { occupancyThreshold, highPressureOrder: highPressureOrder.slice() }
          });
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
    if (!profile) throw new RangeError("Unknown adaptive-policy profile: " + key);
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
    for (const [before, after] of [
      [baseline.purchases.firstExpansionMinute, proposed.purchases.firstExpansionMinute],
      [baseline.progression.firstDiscoveryMinutes.Ruby ?? null, proposed.progression.firstDiscoveryMinutes.Ruby ?? null]
    ]) {
      const gain = timingGain(before, after);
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

function collectAdaptiveBehaviour(profileResults) {
  const profiles = {};
  let normalPurchases = 0;
  let highPressurePurchases = 0;
  let totalModeSwitches = 0;
  for (const [key, result] of Object.entries(profileResults)) {
    const events = result.purchases.events;
    const normal = events.filter(event => event.policyMode === "normal").length;
    const pressure = events.filter(event => event.policyMode === "high-pressure").length;
    let switches = 0;
    for (let index = 1; index < events.length; index++) {
      if (events[index - 1].policyMode !== events[index].policyMode) switches++;
    }
    profiles[key] = {
      normalPurchases: normal,
      highPressurePurchases: pressure,
      modeSwitches: switches,
      highPressurePurchaseShare: events.length ? round(pressure / events.length, 4) : 0
    };
    normalPurchases += normal;
    highPressurePurchases += pressure;
    totalModeSwitches += switches;
  }
  return { profiles, normalPurchases, highPressurePurchases, totalModeSwitches };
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
      adaptive: policy.adaptive ? {
        occupancyThreshold: policy.adaptive.occupancyThreshold,
        highPressureOrder: [...policy.adaptive.highPressureOrder]
      } : null
    } : null,
    ...aggregatePurchasePolicyScores(profileResults),
    profileResults
  };
}

function compareAdaptiveEvaluations(left, right) {
  if (left.qualityScore !== right.qualityScore) return right.qualityScore - left.qualityScore;
  if (left.worstProfileScore !== right.worstProfileScore) return right.worstProfileScore - left.worstProfileScore;
  if (left.meanProfileScore !== right.meanProfileScore) return right.meanProfileScore - left.meanProfileScore;
  const leftTiming = left.timing?.robustGain ?? -Infinity;
  const rightTiming = right.timing?.robustGain ?? -Infinity;
  if (leftTiming !== rightTiming) return rightTiming - leftTiming;
  return left.id.localeCompare(right.id);
}

function addTimingReference(candidate, reference) {
  return {
    ...candidate,
    timing: compareTiming(reference, candidate),
    behaviour: collectAdaptiveBehaviour(candidate.profileResults)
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

export function createAdaptivePurchasePolicyReport({
  rules = CURRENT_RULES,
  coarseDays = 7,
  days = 30,
  finalistCount = 4,
  thresholds = ADAPTIVE_OCCUPANCY_THRESHOLDS,
  reserveFractions = ADAPTIVE_RESERVE_FRACTIONS,
  normalOrders = ADAPTIVE_NORMAL_ORDERS,
  highPressureOrders = ADAPTIVE_HIGH_PRESSURE_ORDERS
} = {}) {
  validateOptions({ coarseDays, days, finalistCount });
  const searchProfiles = getProfiles(PURCHASE_POLICY_SEARCH_PROFILE_KEYS);
  const finalProfiles = getProfiles(PURCHASE_POLICY_FINAL_PROFILE_KEYS);
  const policies = generateAdaptivePurchasePolicies({ thresholds, reserveFractions, normalOrders, highPressureOrders });

  const currentCoarse = evaluatePolicy(null, searchProfiles, { rules, days: coarseDays, coarse: true });
  const fixedCoarse = evaluatePolicy(REFERENCE_POLICY, searchProfiles, { rules, days: coarseDays, coarse: true });
  const rankedCoarse = policies.map(policy => addTimingReference(
    evaluatePolicy(policy, searchProfiles, { rules, days: coarseDays, coarse: true }),
    fixedCoarse
  )).sort(compareAdaptiveEvaluations);

  const selected = rankedCoarse.slice(0, Math.min(finalistCount, rankedCoarse.length));
  const currentFinal = evaluatePolicy(null, finalProfiles, { rules, days, coarse: false });
  const fixedFinal = evaluatePolicy(REFERENCE_POLICY, finalProfiles, { rules, days, coarse: false });
  const fixedFinalWithTiming = addTimingReference(fixedFinal, fixedFinal);
  const finalists = selected.map(coarse => {
    const policy = policies.find(item => item.id === coarse.id);
    const final = addTimingReference(
      evaluatePolicy(policy, finalProfiles, { rules, days, coarse: false }),
      fixedFinal
    );
    return {
      id: coarse.id,
      label: coarse.label,
      policy: coarse.policy,
      coarseQualityScore: coarse.qualityScore,
      coarseMeanProfileScore: coarse.meanProfileScore,
      coarseWorstProfileScore: coarse.worstProfileScore,
      coarseTiming: coarse.timing,
      final
    };
  }).sort((left, right) => compareAdaptiveEvaluations(left.final, right.final));

  const best = finalists[0] ?? null;
  const qualityDelta = best ? round(best.final.qualityScore - fixedFinal.qualityScore, 2) : null;
  const timingDelta = best ? round(best.final.timing.robustGain - fixedFinalWithTiming.timing.robustGain, 5) : null;
  const recommendation = best
    && best.final.qualityScore >= fixedFinal.qualityScore
    && best.final.timing.robustGain > fixedFinalWithTiming.timing.robustGain
    ? {
      candidateId: best.id,
      policy: best.policy,
      qualityScore: best.final.qualityScore,
      improvementOverFixedQualityScore: qualityDelta,
      robustTimingGain: timingDelta,
      basis: "adaptive strategy does not regress on the existing robust multi-profile score and improves first-expansion/Ruby timing against fixed policy-037"
    }
    : null;

  const profileLeaders = Object.fromEntries(finalProfiles.map(profile => {
    const leaders = [currentFinal, fixedFinal, ...finalists.map(item => item.final)]
      .map(item => ({
        id: item.id,
        label: item.label,
        policy: item.policy,
        qualityScore: item.profileResults[profile.key].qualityScore,
        firstExpansionMinute: item.profileResults[profile.key].purchases.firstExpansionMinute,
        firstRubyMinute: item.profileResults[profile.key].progression.firstDiscoveryMinutes.Ruby ?? null
      })).sort((left, right) => right.qualityScore - left.qualityScore || left.id.localeCompare(right.id));
    return [profile.key, {
      ...leaders[0],
      currentControlScore: currentFinal.profileResults[profile.key].qualityScore,
      fixedReferenceScore: fixedFinal.profileResults[profile.key].qualityScore
    }];
  }));

  return {
    schemaVersion: 1,
    evaluation: {
      algorithm: "bounded occupancy-threshold switch search; each candidate is screened against current control and fixed policy-037, then finalists receive 30-day validation over eight player profiles",
      coarseDays,
      finalDays: days,
      candidatePolicyCount: policies.length,
      normalOrderCount: [...new Set(normalOrders.map(order => validateOrder(order).join("|")))].length,
      highPressureOrderCount: [...new Set(highPressureOrders.map(order => validateOrder(order).join("|")))].length,
      occupancyThresholds: [...new Set(thresholds)],
      reserveFractions: [...new Set(reserveFractions)],
      coarseProfileKeys: [...PURCHASE_POLICY_SEARCH_PROFILE_KEYS],
      finalProfileKeys: [...PURCHASE_POLICY_FINAL_PROFILE_KEYS],
      finalistCount: finalists.length,
      coarseSimulationCount: (policies.length + 2) * searchProfiles.length,
      finalSimulationCount: (finalists.length + 2) * finalProfiles.length,
      timingComparison: "Timing is the robust relative change in first expansion and first Ruby discovery versus fixed policy-037. It breaks ties only and cannot offset a lower final quality score.",
      economyFingerprintSha256: createHash("sha256").update(JSON.stringify(rules)).digest("hex"),
      economyConfigurationOptimized: false,
      liveEconomyMutated: false
    },
    controls: { current: currentFinal, fixedReference: fixedFinalWithTiming },
    rankedCandidates: rankedCoarse,
    finalists,
    profileLeaders,
    recommendation,
    comparison: {
      bestAdaptiveQualityScore: best?.final.qualityScore ?? null,
      fixedReferenceQualityScore: fixedFinal.qualityScore,
      qualityImprovement: qualityDelta,
      bestAdaptiveRobustTimingGain: best?.final.timing.robustGain ?? null,
      fixedReferenceRobustTimingGain: fixedFinalWithTiming.timing.robustGain,
      timingImprovement: timingDelta,
      improved: Boolean(recommendation)
    }
  };
}

export function formatAdaptivePurchasePolicyReport(report) {
  const lines = [
    "# Merge Gems adaptive purchase-policy optimization",
    "",
    "Economy fingerprint: " + report.evaluation.economyFingerprintSha256,
    "Live economy mutated: no.",
    "Evaluated " + report.evaluation.candidatePolicyCount + " adaptive policies.",
    "",
    "| Rank | Normal order | High-pressure order | Threshold | Reserve | Score | Timing gain |",
    "| ---: | --- | --- | ---: | ---: | ---: | ---: |"
  ];
  report.rankedCandidates.slice(0, 12).forEach((item, index) => {
    lines.push("| " + (index + 1) + " | " + item.policy.order.join(" → ")
      + " | " + item.policy.adaptive.highPressureOrder.join(" → ")
      + " | " + Math.round(item.policy.adaptive.occupancyThreshold * 100) + "%"
      + " | " + Math.round(item.policy.reserveSpaceFraction * 100) + "%"
      + " | " + item.qualityScore + " | " + item.timing.robustGain + " |");
  });
  lines.push(
    "",
    "Current policy score: " + report.controls.current.qualityScore,
    "Fixed policy-037 reference score: " + report.controls.fixedReference.qualityScore,
    ""
  );
  if (report.recommendation) {
    lines.push(
      "Recommendation: " + report.recommendation.candidateId,
      "Quality change against fixed reference: " + report.recommendation.improvementOverFixedQualityScore,
      "Robust timing gain against fixed reference: " + report.recommendation.robustTimingGain
    );
  } else {
    lines.push("No adaptive policy passed both gates: no quality regression versus policy-037 and a positive robust expansion/Ruby timing gain.");
  }
  lines.push("", "Final profile leaders:", "", "| Profile | Policy | Score | Expansion minute | Ruby minute |", "| --- | --- | ---: | ---: | ---: |");
  for (const [key, leader] of Object.entries(report.profileLeaders)) {
    lines.push("| " + key + " | " + leader.id + " | " + leader.qualityScore
      + " | " + (leader.firstExpansionMinute ?? "—")
      + " | " + (leader.firstRubyMinute ?? "—") + " |");
  }
  return lines.join("\n") + "\n";
}

function parseArguments(args) {
  const options = { coarseDays: 7, days: 30, finalists: 4, out: "adaptive-purchase-policy-report.json", help: false, json: false };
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
  if (!options.help && (typeof options.out !== "string" || !options.out.trim())) throw new RangeError("--out must be a non-empty file path.");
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
    console.log("Usage: node tools/economy-adaptive-policy-optimize.mjs [--coarse-days 7] [--days 30] [--finalists 4] [--out report.json] [--json]");
    return;
  }
  const report = createAdaptivePurchasePolicyReport({
    coarseDays: options.coarseDays,
    days: options.days,
    finalistCount: options.finalists
  });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatAdaptivePurchasePolicyReport(report));
  console.log("\nSaved adaptive purchase-policy report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
