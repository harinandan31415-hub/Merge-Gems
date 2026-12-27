#!/usr/bin/env node
/**
 * Deterministic purchase-policy search for Merge Gems.
 *
 * This optimizer changes purchase order and the share of the next workbench
 * expansion cost protected from other upgrades. It never changes economy data.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GEMS } from "../src/js/data/gems.js";
import { CURRENT_RULES, simulateScenario } from "./economy-sim.mjs";
import { classifyBoardLock } from "./economy-optimize.mjs";
import { LONG_HORIZON_PROFILES } from "./economy-long-horizon.mjs";

export const PURCHASE_POLICY_UPGRADES = Object.freeze(["space", "speed", "income", "tap"]);
export const PURCHASE_POLICY_RESERVE_FRACTIONS = Object.freeze([0, 0.5, 1]);
export const PURCHASE_POLICY_SEARCH_PROFILE_KEYS = Object.freeze([
  "dailyBuyer", "dailyBuyer30", "threeDayBuyer", "weekendBuyer", "autoBuyer", "autoTapBuyer"
]);
export const PURCHASE_POLICY_FINAL_PROFILE_KEYS = Object.freeze([
  "dailyBuyer", "dailyBuyer15", "dailyBuyer30", "threeDayBuyer",
  "weekendBuyer", "manualBuyer", "autoBuyer", "autoTapBuyer"
]);

const GEM_INDEX = new Map(GEMS.map((gem, index) => [gem.name, index]));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value, digits = 2) => Number(value.toFixed(digits));

function permutations(values) {
  if (values.length <= 1) return [values.slice()];
  const output = [];
  for (let index = 0; index < values.length; index++) {
    const first = values[index];
    const remaining = values.slice(0, index).concat(values.slice(index + 1));
    for (const rest of permutations(remaining)) output.push([first, ...rest]);
  }
  return output;
}

function validateOrder(order) {
  if (!Array.isArray(order) || order.length !== PURCHASE_POLICY_UPGRADES.length
    || new Set(order).size !== PURCHASE_POLICY_UPGRADES.length
    || PURCHASE_POLICY_UPGRADES.some(id => !order.includes(id))) {
    throw new RangeError("Each purchase order must contain space, speed, income, and tap exactly once.");
  }
  return order.slice();
}

export function generatePurchasePolicies({
  reserveFractions = PURCHASE_POLICY_RESERVE_FRACTIONS,
  orders = null
} = {}) {
  if (!Array.isArray(reserveFractions) || reserveFractions.some(value =>
    !Number.isFinite(value) || value < 0 || value > 1
  )) {
    throw new RangeError("Reserve fractions must be an array of finite values from 0 to 1.");
  }
  const uniqueFractions = [...new Set(reserveFractions)];
  const orderList = orders === null ? permutations(PURCHASE_POLICY_UPGRADES) : orders;
  if (!Array.isArray(orderList)) throw new TypeError("Purchase orders must be an array.");
  const uniqueOrders = [];
  const seenOrders = new Set();
  for (const candidateOrder of orderList) {
    const order = validateOrder(candidateOrder);
    const signature = order.join("|");
    if (!seenOrders.has(signature)) {
      seenOrders.add(signature);
      uniqueOrders.push(order);
    }
  }

  const policies = [];
  for (const order of uniqueOrders) {
    for (const reserveSpaceFraction of uniqueFractions) {
      policies.push({
        id: "policy-" + String(policies.length + 1).padStart(3, "0"),
        order: order.slice(),
        reserveSpaceFraction,
        label: order.join(" → ") + " · reserve " + Math.round(reserveSpaceFraction * 100) + "%"
      });
    }
  }
  return policies;
}

export function getProfileRelevantUpgradeIds(profile) {
  if (!profile || typeof profile !== "object") {
    throw new TypeError("A player activity profile is required.");
  }
  return PURCHASE_POLICY_UPGRADES.filter(id =>
    id !== "tap" || Number(profile.tapsPerMinute ?? 0) > 0
  );
}

export function scorePurchasePolicyScenario(result, profile, rules = CURRENT_RULES) {
  const highestGemIndex = GEM_INDEX.get(result.highestGem) ?? -1;
  const progression = clamp((highestGemIndex + 1) / GEMS.length, 0, 1);
  const capacityRange = rules.maxCapacity - rules.startingCapacity;
  const capacity = capacityRange > 0
    ? clamp((result.capacity - rules.startingCapacity) / capacityRange, 0, 1)
    : 1;
  const boardLock = classifyBoardLock(result, { maxCapacity: rules.maxCapacity });
  const boardRecovery = boardLock.status === "recoverable-stall"
    ? clamp(1 - boardLock.longestStreakMinutes / 120, 0, 1)
    : 1;

  const eligibleUpgradeIds = getProfileRelevantUpgradeIds(profile);
  const weights = {
    space: 0.35,
    speed: 0.25,
    income: 0.25,
    tap: eligibleUpgradeIds.includes("tap") ? 0.15 : 0
  };
  const totalWeight = Object.values(weights).reduce((sum, value) => sum + value, 0);
  const usefulUpgrades = Object.entries(weights).reduce((sum, [id, weight]) => {
    if (weight === 0) return sum;
    const maximum = rules.upgrades[id].maxLevel;
    const level = result.upgradeLevels[id] ?? 0;
    return sum + weight * clamp(level / maximum, 0, 1);
  }, 0) / totalWeight;

  const purchaseEvents = Array.isArray(result.purchaseEvents) ? result.purchaseEvents : [];
  const eventSpend = purchaseEvents.reduce((sum, event) => sum + Number(event.cost ?? 0), 0);
  const totalSpent = Number.isFinite(Number(result.totalSpent))
    ? Number(result.totalSpent)
    : eventSpend;
  const irrelevantUpgradeSpend = purchaseEvents
    .filter(event => !eligibleUpgradeIds.includes(event.upgrade))
    .reduce((sum, event) => sum + Number(event.cost ?? 0), 0);
  const purchaseEfficiency = totalSpent > 0
    ? clamp(1 - irrelevantUpgradeSpend / totalSpent, 0, 1)
    : 1;

  const components = {
    progression: round(progression * 450, 2),
    capacity: round(capacity * 175, 2),
    boardRecovery: round(boardRecovery * 175, 2),
    relevantUpgradeCoverage: round(usefulUpgrades * 100, 2),
    purchaseEfficiency: round(purchaseEfficiency * 100, 2)
  };
  return {
    score: round(Object.values(components).reduce((sum, value) => sum + value, 0), 2),
    highestGemIndex,
    boardLock,
    eligibleUpgradeIds,
    irrelevantUpgradeSpend: round(irrelevantUpgradeSpend, 2),
    purchaseEfficiency: round(purchaseEfficiency, 4),
    components
  };
}

export function comparePurchasePolicyEvaluations(left, right) {
  if (left.qualityScore !== right.qualityScore) return right.qualityScore - left.qualityScore;
  if (left.worstProfileScore !== right.worstProfileScore) return right.worstProfileScore - left.worstProfileScore;
  if (left.meanProfileScore !== right.meanProfileScore) return right.meanProfileScore - left.meanProfileScore;
  return left.id.localeCompare(right.id);
}

export function aggregatePurchasePolicyScores(profileResults) {
  const scores = Object.values(profileResults).map(item => item.qualityScore);
  if (!scores.length) throw new RangeError("At least one profile result is required for policy scoring.");
  const meanProfileScore = scores.reduce((sum, value) => sum + value, 0) / scores.length;
  const worstProfileScore = Math.min(...scores);
  return {
    meanProfileScore: round(meanProfileScore, 2),
    worstProfileScore: round(worstProfileScore, 2),
    qualityScore: round(meanProfileScore * 0.65 + worstProfileScore * 0.35, 2)
  };
}

function getProfiles(keys) {
  const byKey = new Map(LONG_HORIZON_PROFILES.map(profile => [profile.key, profile]));
  return keys.map(key => {
    const profile = byKey.get(key);
    if (!profile) throw new RangeError("Unknown purchase-policy activity profile: " + key);
    return profile;
  });
}

function profileHours(profile, { days, coarse = false }) {
  if (profile.duration !== "days") return profile.hours;
  if (!coarse) return days * 24;
  if (profile.key === "dailyBuyer" || profile.key === "dailyBuyer30") return Math.min(days, 3) * 24;
  return days * 24;
}

export function evaluatePurchasePolicyProfile(profile, policy = null, {
  rules = CURRENT_RULES,
  days = 7,
  hoursOverride = null
} = {}) {
  if (!profile || typeof profile !== "object" || !profile.key) {
    throw new TypeError("A named activity profile is required.");
  }
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Evaluation days must be an integer from 1 to 60.");
  }
  if (hoursOverride !== null && (!(hoursOverride > 0) || !Number.isFinite(hoursOverride))) {
    throw new RangeError("Hour override must be positive and finite.");
  }
  const hours = hoursOverride ?? profileHours(profile, { days });
  const eligibleUpgradeIds = getProfileRelevantUpgradeIds(profile);
  const scenario = {
    ...profile,
    rules,
    hours,
    name: profile.name + " [" + (policy?.id ?? "current-policy") + "]",
    purchasePolicy: null,
    purchaseOrder: profile.purchaseOrder ?? []
  };
  if (policy) {
    scenario.purchaseOrder = [];
    const adaptive = policy.adaptive ? {
      ...policy.adaptive,
      highPressureOrder: validateOrder(policy.adaptive.highPressureOrder)
        .filter(id => eligibleUpgradeIds.includes(id)),
      ...(policy.adaptive.expansionOrder ? {
        expansionOrder: validateOrder(policy.adaptive.expansionOrder)
          .filter(id => eligibleUpgradeIds.includes(id))
      } : {}),
      ...(policy.adaptive.lowFrequencyOrder ? {
        lowFrequencyOrder: validateOrder(policy.adaptive.lowFrequencyOrder)
          .filter(id => eligibleUpgradeIds.includes(id))
      } : {}),
      ...(policy.adaptive.tapIntensiveOrder ? {
        tapIntensiveOrder: validateOrder(policy.adaptive.tapIntensiveOrder)
          .filter(id => eligibleUpgradeIds.includes(id))
      } : {})
    } : null;
    scenario.purchasePolicy = {
      order: validateOrder(policy.order).filter(id => eligibleUpgradeIds.includes(id)),
      reserveSpaceFraction: policy.reserveSpaceFraction ?? 0,
      purchasesPerMinute: profile.purchasesPerMinute ?? 1,
      ...(adaptive ? { adaptive } : {})
    };
  }

  const result = simulateScenario(scenario);
  const scored = scorePurchasePolicyScenario(result, profile, rules);
  const firstSpaceEvent = result.purchaseEvents.find(event => event.upgrade === "space") ?? null;
  const firstAllMaxedMinute = result.firstAllUpgradesMaxedMinute;
  const relevantMaxEvents = eligibleUpgradeIds.map(id => {
    const maxLevel = rules.upgrades[id].maxLevel;
    const event = result.purchaseEvents.slice().reverse()
      .find(item => item.upgrade === id && item.level >= maxLevel);
    return { id, event };
  });
  const allRelevantUpgradesMaxed = eligibleUpgradeIds.every(id =>
    (result.upgradeLevels[id] ?? 0) >= rules.upgrades[id].maxLevel
  );
  const firstAllRelevantUpgradesMaxedSecond = allRelevantUpgradesMaxed
    ? Math.max(0, ...relevantMaxEvents.map(item => item.event?.timeSeconds ?? 0))
    : null;
  const firstAllRelevantUpgradesMaxedMinute = firstAllRelevantUpgradesMaxedSecond === null
    ? null
    : round(firstAllRelevantUpgradesMaxedSecond / 60, 2);
  const discoveriesAfterRelevantMax = firstAllRelevantUpgradesMaxedSecond === null
    ? []
    : result.discoveryTimeline.filter(event => event.timeSeconds > firstAllRelevantUpgradesMaxedSecond)
      .map(event => ({ gem: event.gem, timeSeconds: event.timeSeconds, minute: event.minute }));
  return {
    profile: {
      key: profile.key,
      name: profile.name,
      activity: profile.activity,
      interactionMode: profile.interactionMode,
      sessionMinutes: profile.sessionMinutes ?? null,
      sessionDays: profile.activity === "session" ? (profile.sessionDays ?? [0, 1, 2, 3, 4, 5, 6]) : null,
      actionsPerMinute: profile.actionsPerMinute ?? null,
      tapsPerMinute: profile.tapsPerMinute ?? 0,
      purchasesPerMinute: profile.purchasesPerMinute ?? 0,
      simulatedHours: hours
    },
    qualityScore: scored.score,
    scoreComponents: scored.components,
    progression: {
      highestGem: result.highestGem,
      highestGemIndex: scored.highestGemIndex,
      firstDiscoveryMinutes: result.firstDiscoveryMinutes,
      discoveryTimeline: result.discoveryTimeline,
      capacity: result.capacity,
      occupied: result.occupied,
      occupancyRatio: round(result.occupied / result.capacity, 3),
      cratesSpawned: result.cratesSpawned,
      cratesOpened: result.cratesOpened,
      merges: result.merges,
      crystalDust: result.dust
    },
    purchases: {
      policy: result.purchasePolicy,
      eligibleUpgradeIds,
      count: result.purchaseEvents.length,
      firstExpansionMinute: firstSpaceEvent?.minute ?? null,
      firstExpansionSecond: firstSpaceEvent?.timeSeconds ?? null,
      allRelevantUpgradesMaxed: allRelevantUpgradesMaxed,
      firstAllRelevantUpgradesMaxedMinute,
      firstAllUpgradesMaxedMinute: firstAllMaxedMinute,
      allGameUpgradesMaxed: result.allUpgradesMaxed,
      lastPurchaseMinute: result.lastUpgradePurchaseMinute,
      stopReason: allRelevantUpgradesMaxed
        ? "profile-relevant-upgrades-maxed"
        : "horizon-ended-before-profile-relevant-upgrades-maxed",
      postMaxWindowMinutes: firstAllRelevantUpgradesMaxedMinute === null
        ? null
        : round(Math.max(0, hours * 60 - firstAllRelevantUpgradesMaxedMinute), 2),
      discoveriesAfterAllRelevantUpgradesMaxed: discoveriesAfterRelevantMax,
      discoveriesAfterAllUpgradesMaxed: firstAllMaxedMinute === null
        ? []
        : result.discoveryTimeline
          .filter(event => event.minute > firstAllMaxedMinute)
          .map(event => ({ gem: event.gem, timeSeconds: event.timeSeconds, minute: event.minute })),
      reserveSkips: result.purchasePolicyReserveSkips,
      upgradeLevels: result.upgradeLevels,
      upgradePurchases: result.upgradePurchases,
      irrelevantUpgradeSpend: scored.irrelevantUpgradeSpend,
      purchaseEfficiency: scored.purchaseEfficiency,
      events: result.purchaseEvents,
      adaptiveTelemetry: result.policyModeTelemetry
    },
    board: {
      status: scored.boardLock.status,
      longestBlockedFullStreakMinutes: scored.boardLock.longestStreakMinutes,
      firstBlockedFullMinute: result.firstBlockedFullMinute,
      blockedFullMinutes: result.blockedFullMinutes,
      boardFullMinutes: result.boardFullMinutes
    },
    currency: {
      endingBalance: result.coins,
      peakBalance: result.peakCoins,
      totalEarned: result.totalEarned,
      totalSpent: result.totalSpent,
      netCoinsCreated: round(result.totalEarned - result.totalSpent, 2),
      earnedPerSimulatedHour: round(result.totalEarned / hours, 2)
    },
    safety: {
      nonFiniteDetected: result.nonFiniteDetected,
      incomeMultiplierCapReached: result.incomeMultiplierCapReached
    },
    checkpoints: result.checkpoints
  };
}

function evaluatePolicy(policy, profiles, { rules, days, coarse }) {
  const profileResults = {};
  for (const profile of profiles) {
    const hours = profileHours(profile, { days, coarse });
    profileResults[profile.key] = evaluatePurchasePolicyProfile(profile, policy, {
      rules, days, hoursOverride: hours
    });
  }
  const aggregate = aggregatePurchasePolicyScores(profileResults);
  return {
    id: policy?.id ?? "current-policy-control",
    label: policy?.label ?? "Current per-profile fixed purchase priorities",
    policy: policy ? {
      order: policy.order.slice(),
      reserveSpaceFraction: policy.reserveSpaceFraction,
      ...(policy.adaptive ? {
        adaptive: {
          occupancyThreshold: policy.adaptive.occupancyThreshold,
          highPressureOrder: policy.adaptive.highPressureOrder.slice()
        }
      } : {})
    } : null,
    ...aggregate,
    profileResults
  };
}

export function createPurchasePolicyReport({
  rules = CURRENT_RULES,
  coarseDays = 7,
  days = 30,
  finalistCount = 4,
  reserveFractions = PURCHASE_POLICY_RESERVE_FRACTIONS,
  orders = null
} = {}) {
  if (!Number.isInteger(coarseDays) || coarseDays < 7 || coarseDays > 14) {
    throw new RangeError("Coarse search days must be an integer from 7 to 14.");
  }
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Final evaluation days must be an integer from 1 to 60.");
  }
  if (!Number.isInteger(finalistCount) || finalistCount < 0 || finalistCount > 8) {
    throw new RangeError("Finalist count must be an integer from 0 to 8.");
  }

  const searchProfiles = getProfiles(PURCHASE_POLICY_SEARCH_PROFILE_KEYS);
  const finalProfiles = getProfiles(PURCHASE_POLICY_FINAL_PROFILE_KEYS);
  const policies = generatePurchasePolicies({ reserveFractions, orders });
  const controlCoarse = evaluatePolicy(null, searchProfiles, { rules, days: coarseDays, coarse: true });
  const controlFinal = evaluatePolicy(null, finalProfiles, { rules, days, coarse: false });
  const coarseResults = policies.map(policy =>
    evaluatePolicy(policy, searchProfiles, { rules, days: coarseDays, coarse: true })
  ).sort(comparePurchasePolicyEvaluations);
  const selected = coarseResults.slice(0, Math.min(finalistCount, coarseResults.length));
  const finalistResults = selected.map(candidate => {
    const policy = policies.find(item => item.id === candidate.id);
    const final = evaluatePolicy(policy, finalProfiles, { rules, days, coarse: false });
    return {
      id: candidate.id,
      label: candidate.label,
      policy: candidate.policy,
      coarseQualityScore: candidate.qualityScore,
      coarseMeanProfileScore: candidate.meanProfileScore,
      coarseWorstProfileScore: candidate.worstProfileScore,
      final
    };
  }).sort((left, right) => comparePurchasePolicyEvaluations(left.final, right.final));

  const best = finalistResults[0] ?? null;
  const coarsePool = [controlCoarse, ...coarseResults];
  const coarseProfileLeaders = Object.fromEntries(searchProfiles.map(profile => {
    const rankedForProfile = coarsePool.map(candidate => ({
      id: candidate.id,
      label: candidate.label,
      policy: candidate.policy,
      qualityScore: candidate.profileResults[profile.key].qualityScore
    })).sort((left, right) =>
      right.qualityScore - left.qualityScore || left.id.localeCompare(right.id)
    );
    const leader = rankedForProfile[0];
    return [profile.key, {
      ...leader,
      currentPolicyScore: controlCoarse.profileResults[profile.key].qualityScore,
      improvementOverCurrentPolicy: round(
        leader.qualityScore - controlCoarse.profileResults[profile.key].qualityScore, 2
      )
    }];
  }));
  const finalPool = [controlFinal, ...finalistResults.map(item => item.final)];
  const finalProfileLeaders = Object.fromEntries(finalProfiles.map(profile => {
    const rankedForProfile = finalPool.map(candidate => ({
      id: candidate.id,
      label: candidate.label,
      policy: candidate.policy,
      qualityScore: candidate.profileResults[profile.key].qualityScore
    })).sort((left, right) =>
      right.qualityScore - left.qualityScore || left.id.localeCompare(right.id)
    );
    const leader = rankedForProfile[0];
    return [profile.key, {
      ...leader,
      currentPolicyScore: controlFinal.profileResults[profile.key].qualityScore,
      improvementOverCurrentPolicy: round(
        leader.qualityScore - controlFinal.profileResults[profile.key].qualityScore, 2
      )
    }];
  }));
  const delta = best ? round(best.final.qualityScore - controlFinal.qualityScore, 2) : null;
  const recommendation = best && delta > 0
    ? {
      candidateId: best.id,
      policy: best.policy,
      qualityScore: best.final.qualityScore,
      improvementOverCurrentPolicy: delta,
      basis: "30-day multi-profile results; economy configuration is unchanged"
    }
    : null;
  const economyFingerprint = createHash("sha256")
    .update(JSON.stringify(rules))
    .digest("hex");

  return {
    schemaVersion: 1,
    evaluation: {
      algorithm: "deterministic exhaustive priority-order permutation and bounded workbench-reserve sweep; coarse robust ranking followed by multi-profile horizon validation",
      coarseDays,
      finalDays: days,
      purchaseOrderPermutationCount: permutations(PURCHASE_POLICY_UPGRADES).length,
      reserveFractions: [...new Set(reserveFractions)],
      candidatePolicyCount: policies.length,
      coarseProfileKeys: [...PURCHASE_POLICY_SEARCH_PROFILE_KEYS],
      finalProfileKeys: [...PURCHASE_POLICY_FINAL_PROFILE_KEYS],
      finalistCount: finalistResults.length,
      crossProfileAggregation: "0.65 × mean profile score + 0.35 × worst profile score",
      scoreWeights: {
        progression: 450,
        capacity: 175,
        boardRecovery: 175,
        relevantUpgradeCoverage: 100,
        purchaseEfficiency: 100
      },
      coarseSimulationCount: (policies.length + 1) * searchProfiles.length,
      finalSimulationCount: (finalistResults.length + 1) * finalProfiles.length,
      economyFingerprintSha256: economyFingerprint,
      economyConfigurationOptimized: false,
      liveEconomyMutated: false
    },
    control: {
      coarse: controlCoarse,
      final: controlFinal
    },
    rankedCandidates: coarseResults,
    coarseProfileLeaders,
    finalists: finalistResults,
    finalProfileLeaders,
    recommendation,
    comparison: {
      bestFinalistQualityScore: best?.final.qualityScore ?? null,
      currentPolicyQualityScore: controlFinal.qualityScore,
      improvement: delta,
      improved: Boolean(recommendation)
    }
  };
}

export function formatPurchasePolicyReport(report) {
  const lines = [
    "# Merge Gems purchase-policy optimization",
    "",
    "Economy configuration fingerprint: " + report.evaluation.economyFingerprintSha256,
    "Economy configuration optimized: no. Live economy mutated: no.",
    "",
    "## Coarse search",
    "",
    "Evaluated " + report.evaluation.candidatePolicyCount + " deterministic policies across "
      + report.evaluation.coarseProfileKeys.length + " activity profiles.",
    "",
    "| Rank | Policy | Reserve | Score | Mean | Worst |",
    "| ---: | --- | ---: | ---: | ---: | ---: |"
  ];
  report.rankedCandidates.slice(0, 10).forEach((candidate, index) => {
    lines.push("| " + (index + 1) + " | " + candidate.policy.order.join(" → ")
      + " | " + Math.round(candidate.policy.reserveSpaceFraction * 100) + "%"
      + " | " + candidate.qualityScore
      + " | " + candidate.meanProfileScore
      + " | " + candidate.worstProfileScore + " |");
  });
  lines.push(
    "",
    "### Coarse leaders by profile",
    "",
    "| Profile | Best observed policy | Reserve | Score | Current | Delta |",
    "| --- | --- | ---: | ---: | ---: | ---: |"
  );
  for (const [profile, leader] of Object.entries(report.coarseProfileLeaders)) {
    lines.push("| " + profile + " | " + (leader.policy ? leader.policy.order.join(" → ") : "Current control")
      + " | " + (leader.policy ? Math.round(leader.policy.reserveSpaceFraction * 100) + "%" : "—")
      + " | " + leader.qualityScore + " | " + leader.currentPolicyScore
      + " | " + leader.improvementOverCurrentPolicy + " |");
  }
  lines.push(
    "",
    "## Final evaluation",
    "",
    "Current per-profile policy score: " + report.control.final.qualityScore + "/1000.",
    "",
    "### Final leaders by profile",
    "",
    "| Profile | Best observed policy | Reserve | Score | Current | Delta |",
    "| --- | --- | ---: | ---: | ---: | ---: |"
  );
  for (const [profile, leader] of Object.entries(report.finalProfileLeaders)) {
    lines.push("| " + profile + " | " + (leader.policy ? leader.policy.order.join(" → ") : "Current control")
      + " | " + (leader.policy ? Math.round(leader.policy.reserveSpaceFraction * 100) + "%" : "—")
      + " | " + leader.qualityScore + " | " + leader.currentPolicyScore
      + " | " + leader.improvementOverCurrentPolicy + " |");
  }
  if (report.recommendation) {
    lines.push(
      "Best policy: " + report.recommendation.candidateId + " — "
        + report.recommendation.policy.order.join(" → ") + ", reserve "
        + Math.round(report.recommendation.policy.reserveSpaceFraction * 100) + "%.",
      "Robust multi-profile improvement over current policy: +" + report.recommendation.improvementOverCurrentPolicy + " points."
    );
  } else {
    lines.push("No evaluated policy outperformed the current per-profile priorities on the final multi-profile score.");
  }
  lines.push(
    "",
    "Exact purchase and discovery timelines, upgrade stop reasons, reserve skips, currency totals, board diagnostics, and checkpoint records are included in the JSON report.",
    ""
  );
  return lines.join("\n");
}

function parseArguments(args) {
  const options = { coarseDays: 7, days: 30, finalists: 4, out: "purchase-policy-report.json", json: false, help: false };
  for (let index = 0; index < args.length; index++) {
    const arg = args[index];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--json") {
      options.json = true;
    } else if (["--coarse-days", "--days", "--finalists", "--out"].includes(arg)) {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) {
        throw new Error("Missing value for " + arg);
      }
      if (arg === "--coarse-days") options.coarseDays = Number(value);
      else if (arg === "--days") options.days = Number(value);
      else if (arg === "--finalists") options.finalists = Number(value);
      else options.out = value;
      index++;
    } else {
      throw new Error("Unknown argument: " + arg);
    }
  }
  if (typeof options.out !== "string" || options.out.trim() === "") {
    throw new RangeError("--out must be a non-empty file path.");
  }
  if (!options.help && (!Number.isInteger(options.coarseDays) || options.coarseDays < 7 || options.coarseDays > 14)) {
    throw new RangeError("--coarse-days must be an integer from 7 to 14.");
  }
  if (!options.help && (!Number.isInteger(options.days) || options.days < 1 || options.days > 60)) {
    throw new RangeError("--days must be an integer from 1 to 60.");
  }
  if (!options.help && (!Number.isInteger(options.finalists) || options.finalists < 0 || options.finalists > 8)) {
    throw new RangeError("--finalists must be an integer from 0 to 8.");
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
    console.log("Usage: node tools/economy-policy-optimize.mjs [--coarse-days 7] [--days 30] [--finalists 4] [--out report.json] [--json]");
    return;
  }
  const report = createPurchasePolicyReport({
    coarseDays: options.coarseDays,
    days: options.days,
    finalistCount: options.finalists
  });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatPurchasePolicyReport(report));
  console.log("\nSaved purchase-policy report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
