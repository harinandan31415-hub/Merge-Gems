#!/usr/bin/env node
/**
 * Research-only evaluation of permanent, Dust-funded board-capacity expansion.
 * It frees a cell without recycling or deleting a gem and consumes one manual action.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GEMS } from "../src/js/data/gems.js";
import { buildProgressionGemCatalog } from "./economy-progression-research.mjs";
import { CURRENT_RULES, simulateScenario } from "./economy-sim.mjs";
import { LONG_HORIZON_PROFILES } from "./economy-long-horizon.mjs";
import { RECLAIM_RESEARCH_PROFILE_KEYS } from "./economy-reclaim-research.mjs";
import { classifyBoardLock } from "./economy-optimize.mjs";

export const DUST_EXPANSION_COSTS = Object.freeze([25, 50, 100, 200, 247, 248, 400, 800, 1600, 3200]);
export const DUST_EXPANSION_ESCALATING_POLICIES = Object.freeze([
  Object.freeze({ costDust: 25, costGrowth: 1.5 }),
  Object.freeze({ costDust: 25, costGrowth: 2 }),
  Object.freeze({ costDust: 50, costGrowth: 1.5 }),
  Object.freeze({ costDust: 100, costGrowth: 1.5 })
]);
export const DUST_EXPANSION_CANDIDATES = Object.freeze([
  Object.freeze({ id: "no-expansion", label: "Current rules — no Dust expansion", policy: null }),
  ...DUST_EXPANSION_COSTS.map(costDust => Object.freeze({
    id: "dust-space-" + costDust,
    label: costDust + " Dust per permanent cell",
    policy: Object.freeze({ costDust, costGrowth: 1 })
  })),
  ...DUST_EXPANSION_ESCALATING_POLICIES.map(policy => Object.freeze({
    id: "dust-space-" + policy.costDust + "-growth-" + String(policy.costGrowth).replace(".", "_"),
    label: policy.costDust + " Dust base; ×" + policy.costGrowth + " per additional cell",
    policy
  }))
]);

const PROFILE_BY_KEY = new Map(LONG_HORIZON_PROFILES.map(profile => [profile.key, profile]));

function validateProfileKeys(profileKeys) {
  if (!Array.isArray(profileKeys) || profileKeys.length === 0
    || profileKeys.some(key => typeof key !== "string" || !PROFILE_BY_KEY.has(key))
    || new Set(profileKeys).size !== profileKeys.length) {
    throw new RangeError("Profile keys must be a non-empty list of unique supported activity profiles.");
  }
}

function validateCandidates(candidates) {
  if (!Array.isArray(candidates) || candidates.length < 2
    || candidates.filter(candidate => candidate?.id === "no-expansion").length !== 1
    || candidates.some(candidate => !candidate || typeof candidate.id !== "string"
      || (candidate.policy !== null && (!Number.isInteger(candidate.policy.costDust) || candidate.policy.costDust < 1
        || !Number.isFinite(candidate.policy.costGrowth ?? 1)
        || (candidate.policy.costGrowth ?? 1) < 1
        || (candidate.policy.costGrowth ?? 1) > 4)))
    || new Set(candidates.map(candidate => candidate.id)).size !== candidates.length) {
    throw new RangeError("Expansion candidates must contain one unique no-expansion control and valid positive integer Dust costs.");
  }
}

function summarize(result, profile, catalog) {
  const boardLock = classifyBoardLock(result, { maxCapacity: CURRENT_RULES.maxCapacity });
  return {
    profile: {
      key: profile.key,
      name: profile.name,
      activity: profile.activity,
      sessionMinutes: profile.sessionMinutes ?? null,
      sessionDays: profile.sessionDays ?? null,
      actionsPerMinute: profile.actionsPerMinute ?? null,
      purchaseOrder: profile.purchaseOrder ?? []
    },
    progression: {
      highestGem: result.highestGem,
      highestGemIndex: catalog.gemDefinitions.findIndex(gem => gem.name === result.highestGem),
      lastProgressMinute: result.lastProgressMinute,
      activeMinutesSinceLastProgress: result.activeMinutesSinceLastProgress,
      firstDiscoveryMinutes: result.firstDiscoveryMinutes
    },
    board: {
      occupied: result.occupied,
      capacity: result.capacity,
      maximumCapacity: CURRENT_RULES.maxCapacity,
      boardFullMinutes: result.boardFullMinutes,
      blockedFullMinutes: result.blockedFullMinutes,
      firstBlockedFullMinute: result.firstBlockedFullMinute,
      maxBlockedFullStreakMinutes: result.maxBlockedFullStreakMinutes,
      boardLockStatus: boardLock.status
    },
    dust: {
      ending: result.dust,
      expansionCount: result.dustExpansions,
      expansionSpent: result.dustExpansionSpent,
      expansionCostHistory: result.dustExpansionCostHistory,
      recycledGems: result.recycledGems,
      reclaimedDustSpent: result.dustSpent
    },
    economy: {
      endingCoins: result.coins,
      totalEarned: result.totalEarned,
      totalSpent: result.totalSpent,
      incomePerSecond: result.incomePerSecond,
      nonFiniteDetected: result.nonFiniteDetected
    }
  };
}

function compareToControl(control, candidate) {
  const profiles = {};
  for (const [key, current] of Object.entries(candidate.profiles)) {
    const baseline = control.profiles[key];
    const baselineBlocked = baseline.board.blockedFullMinutes;
    const blockedReduction = baselineBlocked - current.board.blockedFullMinutes;
    profiles[key] = {
      highestGemIndexGain: current.progression.highestGemIndex - baseline.progression.highestGemIndex,
      highestGemBefore: baseline.progression.highestGem,
      highestGemAfter: current.progression.highestGem,
      baselineCapacity: baseline.board.capacity,
      candidateCapacity: current.board.capacity,
      baselineBlockedFullMinutes: baselineBlocked,
      candidateBlockedFullMinutes: current.board.blockedFullMinutes,
      blockedFullMinutesReduction: Number(blockedReduction.toFixed(2)),
      blockedFullMinutesReductionPercent: baselineBlocked > 0
        ? Number((blockedReduction / baselineBlocked * 100).toFixed(2))
        : 0,
      baselineBoardLockStatus: baseline.board.boardLockStatus,
      candidateBoardLockStatus: current.board.boardLockStatus,
      expansions: current.dust.expansionCount,
      expansionCostHistory: current.dust.expansionCostHistory,
      DustSpent: current.dust.expansionSpent,
      endingDust: current.dust.ending,
      additionalCoinsEarned: Number((current.economy.totalEarned - baseline.economy.totalEarned).toFixed(2)),
      additionalCoinsSpent: Number((current.economy.totalSpent - baseline.economy.totalSpent).toFixed(2)),
      endingCoinsDifference: Number((current.economy.endingCoins - baseline.economy.endingCoins).toFixed(2)),
      meaningfulProgressMinuteDifference: current.progression.lastProgressMinute === null
        || baseline.progression.lastProgressMinute === null
        ? null
        : Number((current.progression.lastProgressMinute - baseline.progression.lastProgressMinute).toFixed(2))
    };
  }
  const values = Object.values(profiles);
  return {
    profiles,
    profilesWithLessBlockedTime: values.filter(item => item.blockedFullMinutesReduction > 0).length,
    profilesWithHigherGemProgress: values.filter(item => item.highestGemIndexGain > 0).length,
    recoverableLocksRemoved: values.filter(item =>
      item.baselineBoardLockStatus === "recoverable-stall"
        && item.candidateBoardLockStatus !== "recoverable-stall"
    ).length,
    totalExpansions: values.reduce((sum, item) => sum + item.expansions, 0),
    totalDustSpent: values.reduce((sum, item) => sum + item.DustSpent, 0),
    totalBlockedMinutesReduction: Number(values.reduce((sum, item) => sum + item.blockedFullMinutesReduction, 0).toFixed(2)),
    totalAdditionalCoinsEarned: Number(values.reduce((sum, item) => sum + item.additionalCoinsEarned, 0).toFixed(2)),
    totalAdditionalCoinsSpent: Number(values.reduce((sum, item) => sum + item.additionalCoinsSpent, 0).toFixed(2)),
    totalEndingCoinsDifference: Number(values.reduce((sum, item) => sum + item.endingCoinsDifference, 0).toFixed(2))
  };
}

export function createDustExpansionResearchReport({
  days = 30,
  profileKeys = RECLAIM_RESEARCH_PROFILE_KEYS,
  candidates = DUST_EXPANSION_CANDIDATES,
  extensionDepth = 0
} = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Research days must be an integer from 1 to 60.");
  }
  validateProfileKeys(profileKeys);
  validateCandidates(candidates);
  const catalog = buildProgressionGemCatalog(extensionDepth);
  const results = candidates.map(candidate => {
    const profiles = {};
    for (const key of profileKeys) {
      const profile = PROFILE_BY_KEY.get(key);
      const hours = profile.duration === "days" ? days * 24 : profile.hours;
      const result = simulateScenario({
        ...profile,
        hours,
        name: profile.name,
        gemDefinitions: catalog.gemDefinitions,
        dustExpansionPolicy: candidate.policy
      });
      profiles[key] = summarize(result, profile, catalog);
    }
    return { id: candidate.id, label: candidate.label, policy: candidate.policy, profiles };
  });
  const control = results.find(candidate => candidate.id === "no-expansion");
  const comparisons = Object.fromEntries(results
    .filter(candidate => candidate.id !== "no-expansion")
    .map(candidate => [candidate.id, compareToControl(control, candidate)]));

  return {
    schemaVersion: 1,
    experiment: {
      name: "Crystal Dust permanent board-capacity expansion",
      algorithm: "On a full board with no mergeable pair, spend the candidate Dust cost to permanently unlock one additional cell. Expansion is limited by the existing maximum capacity and consumes one manual action; no gem is removed.",
      days,
      profileKeys: [...profileKeys],
      candidateIds: candidates.map(candidate => candidate.id),
      candidateCount: candidates.length,
      extensionDepth: catalog.depth,
      researchOnlyExtensionGems: catalog.addedGems.length > 0,
      gemCatalog: catalog.gemDefinitions.map(gem => ({
        id: gem.id,
        name: gem.name,
        researchOnly: gem.researchOnly === true
      })),
      expansionPricingModels: candidates.filter(candidate => candidate.policy).map(candidate => ({
        id: candidate.id,
        baseCostDust: candidate.policy.costDust,
        costGrowth: candidate.policy.costGrowth ?? 1,
        costSequenceThroughEightCells: Array.from({ length: 8 }, (_, index) =>
          Math.ceil(candidate.policy.costDust * (candidate.policy.costGrowth ?? 1) ** index))
      })),
      economyFingerprintSha256: createHash("sha256").update(JSON.stringify(CURRENT_RULES)).digest("hex"),
      expansionCountsAsManualAction: true,
      expansionCountsAsMeaningfulGemProgress: false,
      gemsAreRecycled: false,
      liveEconomyMutated: false,
      liveGemDataMutated: false,
      playerFacingBehaviourChanged: false
    },
    candidates: results,
    comparisons
  };
}

export function formatDustExpansionResearchReport(report) {
  const lines = [
    "# Merge Gems Crystal Dust capacity-expansion research",
    "",
    "Research-only. Each purchase permanently unlocks one board cell without removing a gem; it consumes a manual action and cannot exceed the existing maximum capacity.",
    "Post-Ruby content extension: +" + report.experiment.extensionDepth + " tiers.",
    "",
    "| Candidate | Profiles with less blocked time | Recoverable locks removed | Profiles with higher gem | Cells unlocked | Dust spent | Blocked min reduced | Extra coins earned |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
  ];
  for (const candidate of report.candidates) {
    if (candidate.id === "no-expansion") {
      lines.push("| no-expansion | — | — | — | 0 | 0 | 0 | 0 |");
      continue;
    }
    const comparison = report.comparisons[candidate.id];
    lines.push("| " + candidate.id
      + " | " + comparison.profilesWithLessBlockedTime
      + " | " + comparison.recoverableLocksRemoved
      + " | " + comparison.profilesWithHigherGemProgress
      + " | " + comparison.totalExpansions
      + " | " + comparison.totalDustSpent
      + " | " + comparison.totalBlockedMinutesReduction
      + " | " + comparison.totalAdditionalCoinsEarned + " |");
  }
  lines.push(
    "",
    "## Profile-level results",
    "",
    "| Candidate | Profile | Highest gem | Capacity | Blocked min | Blocked reduction % | Board lock | Cells unlocked | Expansion costs | Dust spent | Ending Dust | Extra coins earned | Extra coins spent | Ending coins Δ |",
    "| --- | --- | --- | ---: | ---: | ---: | --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |"
  );
  for (const candidate of report.candidates) {
    for (const [key, profile] of Object.entries(candidate.profiles)) {
      const comparison = candidate.id === "no-expansion" ? null : report.comparisons[candidate.id].profiles[key];
      lines.push("| " + candidate.id
        + " | " + key
        + " | " + profile.progression.highestGem
        + " | " + profile.board.capacity
        + " | " + profile.board.blockedFullMinutes
        + " | " + (comparison?.blockedFullMinutesReductionPercent ?? 0)
        + " | " + profile.board.boardLockStatus
        + " | " + profile.dust.expansionCount
        + " | " + profile.dust.expansionCostHistory.join(",")
        + " | " + profile.dust.expansionSpent
        + " | " + profile.dust.ending
        + " | " + (comparison?.additionalCoinsEarned ?? 0)
        + " | " + (comparison?.additionalCoinsSpent ?? 0)
        + " | " + (comparison?.endingCoinsDifference ?? 0) + " |");
    }
  }
  lines.push(
    "",
    "## Interpretation rules",
    "",
    "- The model buys permanent cells only when the board is full, no mergeable pair exists, Dust is sufficient, and capacity is below the existing cap.",
    "- No gems are deleted or downgraded. The action does not itself count as meaningful gem progression.",
    "- Fixed costs from 25 to 3,200 Dust and escalating costs are sensitivity candidates, not proposed live prices.",
    "- Escalating policies multiply the previous cell's base-cost sequence by the configured growth factor and round each cell cost up to a whole Dust.",
    "- Compare blocked time, actual gem progression, earned currency, ending Dust, and whether a new full-board lock appears at the capacity cap.",
    "- No live economy, gem catalog, save format, browser UI, or player-facing behaviour is changed."
  );
  return lines.join("\n") + "\n";
}

function parseArguments(args) {
  const options = { days: 30, extensionDepth: 0, out: "dust-capacity-expansion-research.json", json: false, help: false };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--json") options.json = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else if (["--days", "--extension-depth", "--out"].includes(argument)) {
      const value = args[++index];
      if (value === undefined || value.startsWith("--")) throw new Error("Missing value for " + argument);
      if (argument === "--days") options.days = Number(value);
      else if (argument === "--extension-depth") options.extensionDepth = Number(value);
      else options.out = value;
    } else throw new Error("Unknown argument: " + argument);
  }
  if (!Number.isInteger(options.days) || options.days < 1 || options.days > 60) {
    throw new RangeError("--days must be an integer from 1 to 60.");
  }
  if (![0, 2, 4, 6].includes(options.extensionDepth)) {
    throw new RangeError("--extension-depth must be 0, 2, 4, or 6.");
  }
  if (typeof options.out !== "string" || !options.out.trim()) {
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
    console.log("Usage: node tools/economy-dust-expansion-research.mjs [--days 30] [--extension-depth 0|2|4|6] [--out report.json] [--json]");
    return;
  }
  const report = createDustExpansionResearchReport({
    days: options.days,
    extensionDepth: options.extensionDepth
  });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatDustExpansionResearchReport(report));
  console.log("\nSaved Dust capacity-expansion report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
