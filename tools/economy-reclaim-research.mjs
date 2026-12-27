#!/usr/bin/env node
/**
 * Research-only Dust reclamation study.
 * Reclaim actions are manual board actions and do not count as meaningful gem progression.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GEMS } from "../src/js/data/gems.js";
import { buildProgressionGemCatalog } from "./economy-progression-research.mjs";
import { CURRENT_RULES, simulateScenario } from "./economy-sim.mjs";
import { LONG_HORIZON_PROFILES } from "./economy-long-horizon.mjs";
import { classifyBoardLock } from "./economy-optimize.mjs";

export const RECLAIM_RESEARCH_PROFILE_KEYS = Object.freeze([
  "dailyCasual",
  "dailyCasual15",
  "dailyCasual30",
  "threeDayCasual",
  "weekendCasual",
  "dailyBuyer",
  "dailyBuyer15",
  "dailyBuyer30"
]);
export const RECLAIM_RESEARCH_CANDIDATES = Object.freeze([
  Object.freeze({ id: "no-reclaim", label: "Current rules (control)", policy: null }),
  Object.freeze({ id: "dust-1-high", label: "1 Dust · recycle highest tier", policy: Object.freeze({ costDust: 1, strategy: "highest-tier" }) }),
  Object.freeze({ id: "dust-1-low", label: "1 Dust · recycle lowest tier", policy: Object.freeze({ costDust: 1, strategy: "lowest-tier" }) }),
  Object.freeze({ id: "dust-3-high", label: "3 Dust · recycle highest tier", policy: Object.freeze({ costDust: 3, strategy: "highest-tier" }) }),
  Object.freeze({ id: "dust-3-low", label: "3 Dust · recycle lowest tier", policy: Object.freeze({ costDust: 3, strategy: "lowest-tier" }) })
]);

const PROFILE_BY_KEY = new Map(LONG_HORIZON_PROFILES.map(profile => [profile.key, profile]));

function validateProfileKeys(profileKeys) {
  if (!Array.isArray(profileKeys) || !profileKeys.length
    || profileKeys.some(key => typeof key !== "string" || !PROFILE_BY_KEY.has(key))
    || new Set(profileKeys).size !== profileKeys.length) {
    throw new RangeError("Profile keys must be a non-empty list of unique supported profiles.");
  }
}

function validateCandidates(candidates) {
  if (!Array.isArray(candidates) || !candidates.length
    || candidates.some(candidate => !candidate || typeof candidate.id !== "string"
      || typeof candidate.label !== "string"
      || !(candidate.policy === null || (
        Number.isInteger(candidate.policy.costDust) && candidate.policy.costDust > 0
        && ["highest-tier", "lowest-tier"].includes(candidate.policy.strategy)
      )))
    || !candidates.some(candidate => candidate.id === "no-reclaim" && candidate.policy === null)
    || new Set(candidates.map(candidate => candidate.id)).size !== candidates.length) {
    throw new RangeError("Candidates must be unique valid reclaim policies and include the no-reclaim control.");
  }
}

function summarize(result, profile, candidate, gemIndex) {
  const boardLock = classifyBoardLock(result, { maxCapacity: CURRENT_RULES.maxCapacity });
  const highestGemIndex = gemIndex.get(result.highestGem) ?? -1;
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
      highestGemIndex,
      discoveryTimeline: result.discoveryTimeline,
      lastProgressMinute: result.lastProgressMinute,
      activeMinutesSinceLastProgress: result.activeMinutesSinceLastProgress
    },
    activity: {
      activeMinutes: result.activeMinutes,
      sessionCount: result.sessionCount,
      boardActions: result.boardActions,
      cratesOpened: result.cratesOpened,
      merges: result.merges
    },
    board: {
      occupied: result.occupied,
      capacity: result.capacity,
      boardLockStatus: boardLock.status,
      boardFullMinutes: result.boardFullMinutes,
      blockedFullMinutes: result.blockedFullMinutes,
      firstBlockedFullMinute: result.firstBlockedFullMinute,
      maxBlockedFullStreakMinutes: result.maxBlockedFullStreakMinutes
    },
    dust: {
      ending: result.dust,
      spent: result.dustSpent,
      recycledGems: result.recycledGems,
      recycledGemCounts: result.recycledGemCounts,
      lastBoardRecoveryMinute: result.lastBoardRecoveryMinute
    },
    economy: {
      totalEarned: result.totalEarned,
      totalSpent: result.totalSpent,
      endingCoins: result.coins,
      nonFiniteDetected: result.nonFiniteDetected
    },
    candidate: {
      id: candidate.id,
      policy: candidate.policy
    }
  };
}

function compareToControl(control, candidate) {
  const profiles = {};
  for (const [key, current] of Object.entries(candidate.profiles)) {
    const base = control.profiles[key];
    profiles[key] = {
      highestGemIndexGain: current.progression.highestGemIndex - base.progression.highestGemIndex,
      highestGemBefore: base.progression.highestGem,
      highestGemAfter: current.progression.highestGem,
      baselineBlockedFullMinutes: base.board.blockedFullMinutes,
      candidateBlockedFullMinutes: current.board.blockedFullMinutes,
      blockedFullMinutesReduction: Number((base.board.blockedFullMinutes - current.board.blockedFullMinutes).toFixed(2)),
      blockedFullMinutesReductionPercent: base.board.blockedFullMinutes > 0
        ? Number(((base.board.blockedFullMinutes - current.board.blockedFullMinutes) / base.board.blockedFullMinutes * 100).toFixed(2))
        : 0,
      maximumBlockedStreakReduction: Number((base.board.maxBlockedFullStreakMinutes - current.board.maxBlockedFullStreakMinutes).toFixed(2)),
      baselineBoardLockStatus: base.board.boardLockStatus,
      candidateBoardLockStatus: current.board.boardLockStatus,
      recycledGems: current.dust.recycledGems,
      DustSpent: current.dust.spent,
      endingDust: current.dust.ending,
      additionalCoinsEarned: Number((current.economy.totalEarned - base.economy.totalEarned).toFixed(2)),
      additionalCoinsSpent: Number((current.economy.totalSpent - base.economy.totalSpent).toFixed(2)),
      endingCoinsDifference: Number((current.economy.endingCoins - base.economy.endingCoins).toFixed(2)),
      meaningfulProgressMinute: current.progression.lastProgressMinute,
      meaningfulProgressMinuteDifference: current.progression.lastProgressMinute === null
        || base.progression.lastProgressMinute === null
        ? null
        : Number((current.progression.lastProgressMinute - base.progression.lastProgressMinute).toFixed(2)),
      activeMinutesSinceLastProgress: current.progression.activeMinutesSinceLastProgress
    };
  }
  const values = Object.values(profiles);
  return {
    profiles,
    profilesWithLessBlockedTime: values.filter(item => item.blockedFullMinutesReduction > 0).length,
    profilesWithHigherGemProgress: values.filter(item => item.highestGemIndexGain > 0).length,
    profilesWithoutRecoverableLock: values.filter(item =>
      item.baselineBoardLockStatus === "recoverable-stall" && item.candidateBoardLockStatus !== "recoverable-stall"
    ).length,
    totalRecycledGems: values.reduce((sum, item) => sum + item.recycledGems, 0),
    totalDustSpent: values.reduce((sum, item) => sum + item.DustSpent, 0),
    totalBlockedMinutesReduction: Number(values
      .reduce((sum, item) => sum + item.blockedFullMinutesReduction, 0).toFixed(2)),
    totalAdditionalCoinsEarned: Number(values
      .reduce((sum, item) => sum + item.additionalCoinsEarned, 0).toFixed(2)),
    totalAdditionalCoinsSpent: Number(values
      .reduce((sum, item) => sum + item.additionalCoinsSpent, 0).toFixed(2)),
    totalEndingCoinsDifference: Number(values
      .reduce((sum, item) => sum + item.endingCoinsDifference, 0).toFixed(2))
  };
}

export function createReclaimResearchReport({
  days = 30,
  profileKeys = RECLAIM_RESEARCH_PROFILE_KEYS,
  candidates = RECLAIM_RESEARCH_CANDIDATES,
  extensionDepth = 0
} = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Research days must be an integer from 1 to 60.");
  }
  validateProfileKeys(profileKeys);
  validateCandidates(candidates);
  const gemCatalog = buildProgressionGemCatalog(extensionDepth);
  const gemDefinitions = gemCatalog.gemDefinitions;
  const gemIndex = new Map(gemDefinitions.map((gem, index) => [gem.name, index]));

  const results = candidates.map(candidate => {
    const profiles = {};
    for (const key of profileKeys) {
      const profile = PROFILE_BY_KEY.get(key);
      const hours = profile.duration === "days" ? days * 24 : profile.hours;
      const result = simulateScenario({
        ...profile,
        hours,
        name: profile.name,
        gemDefinitions,
        reclaimPolicy: candidate.policy
      });
      profiles[key] = summarize(result, profile, candidate, gemIndex);
    }
    return { id: candidate.id, label: candidate.label, policy: candidate.policy, profiles };
  });
  const control = results.find(candidate => candidate.id === "no-reclaim");
  const comparisons = Object.fromEntries(results
    .filter(candidate => candidate.id !== "no-reclaim")
    .map(candidate => [candidate.id, compareToControl(control, candidate)]));

  return {
    schemaVersion: 1,
    experiment: {
      name: "Crystal Dust board reclamation",
      algorithm: "Manual one-action reclamation is permitted only on a full board with no mergeable pair and sufficient Dust. Highest-tier and lowest-tier sacrifice are compared at 1- and 3-Dust costs.",
      days,
      profileKeys: [...profileKeys],
      candidateIds: candidates.map(candidate => candidate.id),
      candidateCount: candidates.length,
      extensionDepth: gemCatalog.depth,
      researchOnlyExtensionGems: gemCatalog.addedGems.length > 0,
      gemCatalog: gemDefinitions.map(gem => ({ id: gem.id, name: gem.name, researchOnly: gem.researchOnly === true })),
      economyFingerprintSha256: createHash("sha256").update(JSON.stringify(CURRENT_RULES)).digest("hex"),
      reclaimActionCountsAsManualAction: true,
      reclaimCountsAsMeaningfulProgress: false,
      liveEconomyMutated: false,
      liveGemDataMutated: false,
      playerFacingBehaviourChanged: false
    },
    candidates: results,
    comparisons
  };
}

export function formatReclaimResearchReport(report) {
  const lines = [
    "# Merge Gems Crystal Dust reclamation research",
    "",
    "Research-only. The current rules are the control; reclaim actions consume manual board actions and do not count as meaningful gem progression.",
    "Post-Ruby content extension: +" + report.experiment.extensionDepth + " tiers (research-only).",
    "",
    "| Candidate | Profiles with less blocked time | Profiles with higher gem | Recoverable locks removed | Gems recycled | Dust spent | Blocked min reduced | Extra coins earned |",
    "| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
  ];
  for (const candidate of report.candidates) {
    if (candidate.id === "no-reclaim") {
      lines.push("| " + candidate.id + " | — | — | — | 0 | 0 | 0 | 0 |");
      continue;
    }
    const comparison = report.comparisons[candidate.id];
    lines.push("| " + candidate.id + " | " + comparison.profilesWithLessBlockedTime
      + " | " + comparison.profilesWithHigherGemProgress
      + " | " + comparison.profilesWithoutRecoverableLock
      + " | " + comparison.totalRecycledGems
      + " | " + comparison.totalDustSpent
      + " | " + comparison.totalBlockedMinutesReduction
      + " | " + comparison.totalAdditionalCoinsEarned + " |");
  }
  lines.push("", "## Profile-level results", "",
    "| Candidate | Profile | Highest gem | Board lock | Blocked min | Blocked reduction % | Max blocked streak min | Gems recycled | Dust spent | Ending Dust | Extra coins earned | Extra coins spent | Ending coins Δ |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |");
  for (const candidate of report.candidates) {
    for (const [key, profile] of Object.entries(candidate.profiles)) {
      lines.push("| " + candidate.id + " | " + key
        + " | " + profile.progression.highestGem
        + " | " + profile.board.boardLockStatus
        + " | " + profile.board.blockedFullMinutes
        + " | " + (candidate.id === "no-reclaim" ? 0 : report.comparisons[candidate.id].profiles[key].blockedFullMinutesReductionPercent)
        + " | " + profile.board.maxBlockedFullStreakMinutes
        + " | " + profile.dust.recycledGems
        + " | " + profile.dust.spent
        + " | " + profile.dust.ending
        + " | " + (candidate.id === "no-reclaim" ? 0 : report.comparisons[candidate.id].profiles[key].additionalCoinsEarned)
        + " | " + (candidate.id === "no-reclaim" ? 0 : report.comparisons[candidate.id].profiles[key].additionalCoinsSpent)
        + " | " + (candidate.id === "no-reclaim" ? 0 : report.comparisons[candidate.id].profiles[key].endingCoinsDifference) + " |");
    }
  }
  lines.push("", "## Interpretation rules", "",
    "- A recycle action only frees a cell; it does not itself count as gem progression.",
    "- Reclamation uses a manual board action and may reduce the active time available for opening crates and merging.",
    "- Reclaim policy is a simulator-assisted choice among eligible sacrifice targets, not evidence of actual player choice.",
    "- Compare dust spending, remaining Dust, board blockage, discovery progression, and earned coins together.",
    "- No live gem records, economy values, save formats, or browser UI are changed.");
  return lines.join("\n") + "\n";
}

function parseArguments(args) {
  const options = { days: 30, extensionDepth: 0, out: "dust-reclaim-research-report.json", json: false, help: false };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--json") options.json = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else if (["--days", "--out", "--extension-depth"].includes(argument)) {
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
    console.log("Usage: node tools/economy-reclaim-research.mjs [--days 30] [--extension-depth 0|2|4|6] [--out report.json] [--json]");
    return;
  }
  const report = createReclaimResearchReport({ days: options.days, extensionDepth: options.extensionDepth });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatReclaimResearchReport(report));
  console.log("\nSaved Dust reclamation report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
