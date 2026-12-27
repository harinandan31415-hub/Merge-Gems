#!/usr/bin/env node
/**
 * Research-only study of post-Ruby content depth.
 * It holds live economy values, board capacity, upgrades, and activity profiles fixed.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GEMS } from "../src/js/data/gems.js";
import { CURRENT_RULES, simulateScenario } from "./economy-sim.mjs";
import { LONG_HORIZON_PROFILES } from "./economy-long-horizon.mjs";
import { classifyBoardLock, OPTIMIZER_TARGETS } from "./economy-optimize.mjs";

export const POST_RUBY_GEMS = Object.freeze([
  Object.freeze({ id: "diamond", name: "Diamond" }),
  Object.freeze({ id: "alexandrite", name: "Alexandrite" }),
  Object.freeze({ id: "tanzanite", name: "Tanzanite" }),
  Object.freeze({ id: "opal", name: "Opal" }),
  Object.freeze({ id: "tourmaline", name: "Tourmaline" }),
  Object.freeze({ id: "spinel", name: "Spinel" })
]);
export const PROGRESSION_EXTENSION_DEPTHS = Object.freeze([0, 2, 4, 6]);
export const PROGRESSION_RESEARCH_PROFILE_KEYS = Object.freeze([
  "dailyCasual",
  "dailyBuyer",
  "dailyBuyer15",
  "dailyBuyer30",
  "threeDayBuyer",
  "weekendBuyer",
  "manualBuyer",
  "autoBuyer",
  "autoTapBuyer",
  "stress"
]);

const GEM_NAMES = GEMS.map(gem => gem.name);
const PROFILE_BY_KEY = new Map(LONG_HORIZON_PROFILES.map(profile => [profile.key, profile]));

export function buildProgressionGemCatalog(extensionDepth = 0) {
  if (!PROGRESSION_EXTENSION_DEPTHS.includes(extensionDepth)) {
    throw new RangeError("Progression extension depth must be one of: " + PROGRESSION_EXTENSION_DEPTHS.join(", ") + ".");
  }
  const additions = POST_RUBY_GEMS.slice(0, extensionDepth);
  const gemDefinitions = GEMS.map(gem => ({ ...gem }));
  const ruby = gemDefinitions[gemDefinitions.length - 1];
  ruby.mergeInto = additions[0]?.id ?? null;
  let previousIncome = ruby.coinsPerSecond;
  for (let index = 0; index < additions.length; index++) {
    const addition = additions[index];
    previousIncome *= 2;
    gemDefinitions.push({
      id: addition.id,
      name: addition.name,
      icon: "◇",
      fact: "Research-only placeholder. Encyclopedia copy and artwork have not been authored.",
      hardness: "—",
      formula: "—",
      coinsPerSecond: previousIncome,
      mergeInto: additions[index + 1]?.id ?? null,
      researchOnly: true
    });
  }
  return {
    depth: extensionDepth,
    gemDefinitions,
    addedGems: additions.map(gem => ({ ...gem }))
  };
}

function validateProfiles(profileKeys) {
  if (!Array.isArray(profileKeys) || profileKeys.length === 0
    || profileKeys.some(key => typeof key !== "string" || !PROFILE_BY_KEY.has(key))
    || new Set(profileKeys).size !== profileKeys.length) {
    throw new RangeError("Profile keys must be a non-empty list of unique supported progression profiles.");
  }
}

function summarizeScenario(result, profile, catalog) {
  const boardLock = classifyBoardLock(result, { maxCapacity: CURRENT_RULES.maxCapacity });
  const addedNames = new Set(catalog.addedGems.map(gem => gem.name));
  const extensionDiscoveries = result.discoveryTimeline.filter(event => addedNames.has(event.gem));
  return {
    profile: {
      key: profile.key,
      name: profile.name,
      activity: profile.activity,
      interactionMode: profile.interactionMode,
      sessionMinutes: profile.sessionMinutes ?? null,
      sessionDays: profile.sessionDays ?? null,
      actionsPerMinute: profile.actionsPerMinute ?? null,
      tapsPerMinute: profile.tapsPerMinute ?? 0
    },
    progression: {
      highestGem: result.highestGem,
      firstRubyMinute: result.firstDiscoveryMinutes.Ruby ?? null,
      discoveredAddedGems: extensionDiscoveries,
      discoveredAddedGemCount: extensionDiscoveries.length,
      extensionDepth: catalog.depth,
      finalGemCounts: result.finalGemCounts,
      lastProgressMinute: result.lastProgressMinute,
      activeMinutesSinceLastProgress: result.activeMinutesSinceLastProgress
    },
    board: {
      occupied: result.occupied,
      capacity: result.capacity,
      boardFullMinutes: result.boardFullMinutes,
      blockedFullMinutes: result.blockedFullMinutes,
      firstBlockedFullMinute: result.firstBlockedFullMinute,
      maxBlockedFullStreakMinutes: result.maxBlockedFullStreakMinutes,
      boardLockStatus: boardLock.status
    },
    economy: {
      endingCoins: result.coins,
      totalEarned: result.totalEarned,
      totalSpent: result.totalSpent,
      incomePerSecond: result.incomePerSecond,
      upgradeLevels: result.upgradeLevels,
      nonFiniteDetected: result.nonFiniteDetected
    },
    firstDiscoverySeconds: result.firstDiscoverySeconds,
    firstDiscoveryMinutes: result.firstDiscoveryMinutes
  };
}

function summarizeComparison(baseline, candidate) {
  const profiles = {};
  for (const [key, current] of Object.entries(candidate.profiles)) {
    const originalDiscoveryTimes = Object.fromEntries(GEM_NAMES
      .filter(name => baseline.profiles[key].firstDiscoverySeconds[name] !== undefined)
      .map(name => [name, baseline.profiles[key].firstDiscoverySeconds[name]]));
    const candidateOriginalTimes = Object.fromEntries(GEM_NAMES
      .filter(name => current.firstDiscoverySeconds[name] !== undefined)
      .map(name => [name, current.firstDiscoverySeconds[name]]));
    const preRubyTimingsUnchanged = JSON.stringify(originalDiscoveryTimes) === JSON.stringify(candidateOriginalTimes);
    const wasAtCeiling = baseline.profiles[key].board.boardLockStatus === "known-content-ceiling";
    const isAtCeiling = current.board.boardLockStatus === "known-content-ceiling";
    const baselineBlocked = baseline.profiles[key].board.blockedFullMinutes;
    const candidateBlocked = current.board.blockedFullMinutes;
    profiles[key] = {
      preRubyTimingsUnchanged,
      firstRubyMinuteUnchanged: baseline.profiles[key].progression.firstRubyMinute === current.progression.firstRubyMinute,
      additionalTiersDiscovered: current.progression.discoveredAddedGemCount,
      reachedAnyAddedTier: current.progression.discoveredAddedGemCount > 0,
      reachedFinalAddedTier: candidate.catalogDepth > 0
        && current.progression.discoveredAddedGemCount === candidate.catalogDepth,
      baselineBoardLockStatus: baseline.profiles[key].board.boardLockStatus,
      candidateBoardLockStatus: current.board.boardLockStatus,
      ceilingDeferred: wasAtCeiling && (!isAtCeiling
        || (current.board.firstBlockedFullMinute !== null
          && baseline.profiles[key].board.firstBlockedFullMinute !== null
          && current.board.firstBlockedFullMinute > baseline.profiles[key].board.firstBlockedFullMinute)),
      blockedFullMinutesChange: Number((candidateBlocked - baselineBlocked).toFixed(2)),
      baselineFirstBlockedFullMinute: baseline.profiles[key].board.firstBlockedFullMinute,
      candidateFirstBlockedFullMinute: current.board.firstBlockedFullMinute
    };
  }
  return {
    profiles,
    preRubyTimingsUnchanged: Object.values(profiles).every(item => item.preRubyTimingsUnchanged),
    firstRubyTimingsUnchanged: Object.values(profiles).every(item => item.firstRubyMinuteUnchanged),
    profilesReachingAddedTiers: Object.values(profiles).filter(item => item.reachedAnyAddedTier).length,
    profilesReachingFinalAddedTier: Object.values(profiles).filter(item => item.reachedFinalAddedTier).length,
    baselineCeilingProfiles: Object.values(profiles).filter(item => item.baselineBoardLockStatus === "known-content-ceiling").length,
    candidateCeilingProfiles: Object.values(profiles).filter(item => item.candidateBoardLockStatus === "known-content-ceiling").length,
    ceilingDeferredProfiles: Object.values(profiles).filter(item => item.ceilingDeferred).length,
    netBlockedFullMinutesChange: Number(Object.values(profiles)
      .reduce((sum, item) => sum + item.blockedFullMinutesChange, 0).toFixed(2))
  };
}

export function createProgressionResearchReport({
  days = 30,
  profileKeys = PROGRESSION_RESEARCH_PROFILE_KEYS,
  extensionDepths = PROGRESSION_EXTENSION_DEPTHS
} = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Progression research days must be an integer from 1 to 60.");
  }
  validateProfiles(profileKeys);
  if (!Array.isArray(extensionDepths) || extensionDepths.length === 0
    || extensionDepths.some(depth => !PROGRESSION_EXTENSION_DEPTHS.includes(depth))
    || new Set(extensionDepths).size !== extensionDepths.length
    || !extensionDepths.includes(0)) {
    throw new RangeError("Extension depths must be unique supported values and include the current zero-extension control.");
  }

  const candidates = extensionDepths.map(extensionDepth => {
    const catalog = buildProgressionGemCatalog(extensionDepth);
    const profiles = {};
    for (const key of profileKeys) {
      const profile = PROFILE_BY_KEY.get(key);
      const hours = profile.duration === "days" ? days * 24 : profile.hours;
      const result = simulateScenario({
        ...profile,
        hours,
        name: profile.name,
        gemDefinitions: catalog.gemDefinitions
      });
      profiles[key] = summarizeScenario(result, profile, catalog);
    }
    return {
      extensionDepth,
      catalogDepth: extensionDepth,
      totalGemCount: catalog.gemDefinitions.length,
      addedGems: catalog.addedGems,
      profiles
    };
  });

  const baseline = candidates.find(candidate => candidate.extensionDepth === 0);
  const comparisons = Object.fromEntries(candidates
    .filter(candidate => candidate.extensionDepth > 0)
    .map(candidate => [String(candidate.extensionDepth), summarizeComparison(baseline, candidate)]));

  return {
    schemaVersion: 1,
    experiment: {
      name: "post-Ruby progression content-depth sensitivity",
      algorithm: "Current economy simulator with a configurable research-only gem catalog; only terminal Ruby merge destinations are extended.",
      days,
      profileKeys: [...profileKeys],
      extensionDepths: [...extensionDepths],
      currentGemCount: GEMS.length,
      currentTerminalGem: GEMS[GEMS.length - 1].name,
      unchangedRules: {
        startingCapacity: CURRENT_RULES.startingCapacity,
        maxCapacity: CURRENT_RULES.maxCapacity,
        upgradeRules: CURRENT_RULES.upgrades,
        crateIntervalMs: CURRENT_RULES.baseCrateIntervalMs,
        offlineCapSeconds: CURRENT_RULES.offlineCapSeconds
      },
      boardLockThresholdMinutes: OPTIMIZER_TARGETS.maximumRecoverableBoardLockMinutes,
      economyFingerprintSha256: createHash("sha256").update(JSON.stringify(CURRENT_RULES)).digest("hex"),
      liveEconomyMutated: false,
      liveGemDataMutated: false,
      playerFacingBehaviourChanged: false,
      researchOnlyGemDefinitions: true
    },
    candidates,
    comparisons
  };
}

export function formatProgressionResearchReport(report) {
  const lines = [
    "# Merge Gems post-Ruby progression research",
    "",
    "Research-only comparison. Economy, upgrades, board capacity, and player-facing game rules are unchanged.",
    "",
    "| Added tiers | Total tiers | Profiles reaching added content | Reaching final added tier | Content-ceiling profiles | Ceiling deferred |",
    "| ---: | ---: | ---: | ---: | ---: | ---: |"
  ];
  const baseline = report.candidates.find(candidate => candidate.extensionDepth === 0);
  lines.push("| 0 | " + baseline.totalGemCount + " | 0 | 0 | "
    + Object.values(baseline.profiles).filter(item => item.board.boardLockStatus === "known-content-ceiling").length
    + " | 0 |");
  for (const candidate of report.candidates.filter(item => item.extensionDepth > 0)) {
    const comparison = report.comparisons[String(candidate.extensionDepth)];
    lines.push("| +" + candidate.extensionDepth + " | " + candidate.totalGemCount
      + " | " + comparison.profilesReachingAddedTiers
      + " | " + comparison.profilesReachingFinalAddedTier
      + " | " + comparison.candidateCeilingProfiles
      + " | " + comparison.ceilingDeferredProfiles + " |");
  }
  lines.push("", "## Per-profile progression and board pressure", "",
    "| Extension | Profile | Highest gem | Added discoveries | Board lock | Blocked min | Max blocked streak min |",
    "| ---: | --- | --- | ---: | --- | ---: | ---: |");
  for (const candidate of report.candidates) {
    for (const [key, scenario] of Object.entries(candidate.profiles)) {
      lines.push("| +" + candidate.extensionDepth + " | " + key
        + " | " + scenario.progression.highestGem
        + " | " + scenario.progression.discoveredAddedGemCount
        + " | " + scenario.board.boardLockStatus
        + " | " + scenario.board.blockedFullMinutes
        + " | " + scenario.board.maxBlockedFullStreakMinutes + " |");
    }
  }
  lines.push("", "## Guardrails", "",
    "- Original gem discovery times, including Ruby, must remain identical between the current chain and every extension candidate.",
    "- No economy values, upgrade effects, board-capacity rules, live gem records, save formats, or browser UI are changed.",
    "- Candidate gem names and income rates are research placeholders; real facts, ordering, visual assets, and player-facing wording require separate review.",
    "- Additional tiers may defer the content ceiling but do not solve recoverable stalls below maximum board capacity.",
    "",
    "The JSON artifact contains per-profile first-discovery timestamps, blocked-board diagnostics, currency flows, and exact unchanged-rule fingerprints.");
  return lines.join("\n") + "\n";
}

function parseArguments(args) {
  const options = { days: 30, out: "progression-research-report.json", json: false, help: false };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--json") options.json = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else if (["--days", "--out"].includes(argument)) {
      const value = args[++index];
      if (value === undefined || value.startsWith("--")) throw new Error("Missing value for " + argument);
      if (argument === "--days") options.days = Number(value);
      else options.out = value;
    } else throw new Error("Unknown argument: " + argument);
  }
  if (!Number.isInteger(options.days) || options.days < 1 || options.days > 60) {
    throw new RangeError("--days must be an integer from 1 to 60.");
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
    console.log("Usage: node tools/economy-progression-research.mjs [--days 30] [--out report.json] [--json]");
    return;
  }
  const report = createProgressionResearchReport({ days: options.days });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatProgressionResearchReport(report));
  console.log("\nSaved progression research report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
