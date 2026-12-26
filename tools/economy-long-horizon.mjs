#!/usr/bin/env node
/**
 * Deterministic long-horizon economy evaluation for Merge Gems.
 *
 * The current live rules are always included as the control. Up to N passing
 * candidates are read from a prior optimizer report and evaluated separately.
 * Each candidate/profile is simulated once; snapshots are captured at 8h, 24h,
 * 3d, 7d, 14d, and 30d where that profile's duration reaches the checkpoint.
 * This tool reports diagnostics and never applies a candidate to game data.
 */
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { CURRENT_RULES, simulateScenario } from "./economy-sim.mjs";
import { buildCandidateRules, classifyBoardLock, OPTIMIZER_TARGETS } from "./economy-optimize.mjs";

export const LONG_HORIZON_CHECKPOINT_HOURS = Object.freeze([8, 24, 72, 168, 336, 720]);
export const LONG_HORIZON_PROFILES = Object.freeze([
  {
    key: "handsOff",
    name: "Hands-off idle — no opening, taps, or purchases",
    duration: "days",
    activity: "idle",
    interactionMode: "manual",
    actionsPerMinute: 0,
    tapsPerMinute: 0
  },
  {
    key: "dailyCasual",
    name: "Daily casual — 5 minutes/day, 12 manual board actions/min",
    duration: "days",
    activity: "session",
    sessionMinutes: 5,
    interactionMode: "manual",
    actionsPerMinute: 12,
    tapsPerMinute: 0
  },
  {
    key: "dailyCasual15",
    name: "Daily casual plus — 15 minutes/day, 12 manual board actions/min",
    duration: "days",
    activity: "session",
    sessionMinutes: 15,
    interactionMode: "manual",
    actionsPerMinute: 12,
    tapsPerMinute: 0
  },
  {
    key: "dailyCasual30",
    name: "Daily extended casual — 30 minutes/day, 12 manual board actions/min",
    duration: "days",
    activity: "session",
    sessionMinutes: 30,
    interactionMode: "manual",
    actionsPerMinute: 12,
    tapsPerMinute: 0
  },
  {
    key: "threeDayCasual",
    name: "Three-day casual — 15 minutes on Monday, Wednesday, Friday",
    duration: "days",
    activity: "session",
    sessionMinutes: 15,
    sessionDays: [0, 2, 4],
    interactionMode: "manual",
    actionsPerMinute: 12,
    tapsPerMinute: 0
  },
  {
    key: "weekendCasual",
    name: "Weekend casual — 30 minutes on Saturday and Sunday",
    duration: "days",
    activity: "session",
    sessionMinutes: 30,
    sessionDays: [5, 6],
    interactionMode: "manual",
    actionsPerMinute: 12,
    tapsPerMinute: 0
  },
  {
    key: "dailyBuyer",
    name: "Daily buyer — 5 minutes/day, 18 manual board actions/min",
    duration: "days",
    activity: "session",
    sessionMinutes: 5,
    interactionMode: "manual",
    actionsPerMinute: 18,
    tapsPerMinute: 0,
    purchaseOrder: ["space", "speed", "income", "tap"],
    purchasesPerMinute: 1
  },
  {
    key: "dailyBuyer15",
    name: "Daily buyer plus — 15 minutes/day, purchases enabled",
    duration: "days",
    activity: "session",
    sessionMinutes: 15,
    interactionMode: "manual",
    actionsPerMinute: 18,
    tapsPerMinute: 0,
    purchaseOrder: ["space", "speed", "income", "tap"],
    purchasesPerMinute: 1
  },
  {
    key: "dailyBuyer30",
    name: "Daily extended buyer — 30 minutes/day, purchases enabled",
    duration: "days",
    activity: "session",
    sessionMinutes: 30,
    interactionMode: "manual",
    actionsPerMinute: 18,
    tapsPerMinute: 0,
    purchaseOrder: ["space", "speed", "income", "tap"],
    purchasesPerMinute: 1
  },
  {
    key: "threeDayBuyer",
    name: "Three-day buyer — 15 minutes Monday, Wednesday, Friday",
    duration: "days",
    activity: "session",
    sessionMinutes: 15,
    sessionDays: [0, 2, 4],
    interactionMode: "manual",
    actionsPerMinute: 18,
    tapsPerMinute: 0,
    purchaseOrder: ["space", "speed", "income", "tap"],
    purchasesPerMinute: 1
  },
  {
    key: "weekendBuyer",
    name: "Weekend buyer — 30 minutes Saturday and Sunday",
    duration: "days",
    activity: "session",
    sessionMinutes: 30,
    sessionDays: [5, 6],
    interactionMode: "manual",
    actionsPerMinute: 18,
    tapsPerMinute: 0,
    purchaseOrder: ["space", "speed", "income", "tap"],
    purchasesPerMinute: 1
  },
  {
    key: "continuousManual",
    name: "Continuous manual — 30 board actions/min, no purchases",
    duration: "hours",
    hours: 24,
    activity: "continuous",
    interactionMode: "manual",
    actionsPerMinute: 30,
    tapsPerMinute: 0
  },
  {
    key: "manualBuyer",
    name: "Continuous manual buyer — upgrades enabled",
    duration: "hours",
    hours: 24,
    activity: "continuous",
    interactionMode: "manual",
    actionsPerMinute: 30,
    tapsPerMinute: 0,
    purchaseOrder: ["space", "speed", "income", "tap"],
    purchasesPerMinute: 6
  },
  {
    key: "autoBuyer",
    name: "Auto-handler upper bound — buyer, no generator taps",
    duration: "hours",
    hours: 24,
    activity: "continuous",
    interactionMode: "auto",
    tapsPerMinute: 0,
    purchaseOrder: ["speed", "income", "space"],
    purchasesPerMinute: 6
  },
  {
    key: "autoTapBuyer",
    name: "Auto-handler upper bound — buyer, 30 generator taps/min",
    duration: "hours",
    hours: 24,
    activity: "continuous",
    interactionMode: "auto",
    tapsPerMinute: 30,
    purchaseOrder: ["speed", "tap", "income", "space"],
    purchasesPerMinute: 6
  },
  {
    key: "stress",
    name: "Stress — auto-handler, 300 generator taps/min",
    duration: "hours",
    hours: 8,
    activity: "continuous",
    interactionMode: "auto",
    tapsPerMinute: 300,
    purchaseOrder: ["speed", "tap", "income", "space"],
    purchasesPerMinute: 6
  }
]);

function stableValueSignature(values) {
  return JSON.stringify(Object.entries(values ?? {}).sort(([left], [right]) => left.localeCompare(right)));
}

export function selectLongHorizonCandidates(optimizerReport = null, candidateCount = 2) {
  if (!Number.isInteger(candidateCount) || candidateCount < 0 || candidateCount > 8) {
    throw new RangeError("Long-horizon candidate count must be an integer from 0 to 8.");
  }
  const selected = [{
    id: "baseline",
    label: "Current live economy (control)",
    isControl: true,
    values: null,
    rules: CURRENT_RULES
  }];
  if (!optimizerReport || candidateCount === 0) return selected;

  const ranked = Array.isArray(optimizerReport.rankedCandidates)
    ? optimizerReport.rankedCandidates
    : optimizerReport.best ? [optimizerReport.best] : [];
  const seen = new Set();
  for (const item of ranked) {
    if (!item || item.id === "baseline" || item.passed !== true
      || !item.values || typeof item.values !== "object") continue;
    const signature = stableValueSignature(item.values);
    if (seen.has(signature)) continue;
    seen.add(signature);
    selected.push({
      id: item.id,
      label: item.label ?? item.id,
      isControl: false,
      values: { ...item.values },
      rules: buildCandidateRules(item.values)
    });
    if (selected.length > candidateCount) break;
  }
  return selected;
}

function classifyProgressionStatus(result, boardLock, inactivityThresholdMinutes = 12 * 60) {
  if (result.cratesOpened === 0 && result.boardActions === 0 && result.purchaseEvents.length === 0) {
    return "awaiting-player-interaction";
  }
  if (boardLock.status === "recoverable-stall") return "recoverable-board-stall";
  if (boardLock.status === "known-content-ceiling") return "known-content-ceiling";
  if (result.activeMinutesSinceLastProgress !== null
    && result.activeMinutesSinceLastProgress >= inactivityThresholdMinutes) {
    return result.allUpgradesMaxed ? "upgrades-exhausted" : "progression-stalled";
  }
  return "progressing";
}

function summarizeScenario(result, profile, rules, hours) {
  const boardLock = classifyBoardLock(result, { maxCapacity: rules.maxCapacity });
  const progressionStatus = classifyProgressionStatus(result, boardLock);
  const earningsPerHour = result.totalEarned / hours;
  const diagnostics = [];
  if (result.nonFiniteDetected) {
    diagnostics.push({ type: "non-finite-economy", severity: "error", message: "Simulation produced a non-finite currency or multiplier value." });
  }
  if (boardLock.status === "recoverable-stall") {
    diagnostics.push({
      type: "recoverable-board-stall",
      severity: "warning",
      durationMinutes: boardLock.longestStreakMinutes,
      message: "The board remained blocked below maximum capacity; an available expansion or board action could recover it."
    });
  } else if (boardLock.status === "known-content-ceiling") {
    diagnostics.push({
      type: "known-content-ceiling",
      severity: "info",
      durationMinutes: boardLock.longestStreakMinutes,
      message: "The board reached the known maximum-capacity no-pair content ceiling; this is not classified as an economy-price failure."
    });
  }
  if (progressionStatus === "progression-stalled" || progressionStatus === "upgrades-exhausted") {
    diagnostics.push({
      type: progressionStatus,
      severity: "warning",
      minutesSinceLastProgress: result.minutesSinceLastProgress,
      message: progressionStatus === "upgrades-exhausted"
        ? "All upgrades are maxed and meaningful progression has been inactive for at least 12 hours of active play."
        : "Meaningful progression has been inactive for at least 12 hours of active play without a classified board-lock explanation."
    });
  }
  if (progressionStatus === "awaiting-player-interaction") {
    diagnostics.push({
      type: "awaiting-player-interaction",
      severity: "info",
      message: "Unattended crate generation has not produced player progression."
    });
  }
  if (profile.key === "stress" && earningsPerHour > OPTIMIZER_TARGETS.maximumStressEarningsPerHour) {
    diagnostics.push({
      type: "stress-currency-guardrail",
      severity: "warning",
      observedCoinsPerHour: Number(earningsPerHour.toFixed(2)),
      limitCoinsPerHour: OPTIMIZER_TARGETS.maximumStressEarningsPerHour,
      message: "The high-input stress profile exceeded the existing provisional currency-earnings guardrail."
    });
  }

  const discoveryGaps = result.discoveryTimeline.map((event, index, timeline) => ({
    ...event,
    previousGem: index > 0 ? timeline[index - 1].gem : null,
    gapFromPreviousMinutes: index > 0
      ? Number(((event.timeSeconds - timeline[index - 1].timeSeconds) / 60).toFixed(2))
      : null
  }));
  const horizonSnapshots = result.checkpoints
    .filter(checkpoint => checkpoint.minute >= 480)
    .map(checkpoint => ({
      ...checkpoint,
      horizonHours: checkpoint.elapsedHours,
      horizonDays: checkpoint.elapsedDays
    }));
  return {
    profile: {
      key: profile.key,
      name: profile.name,
      activity: profile.activity,
      interactionMode: profile.interactionMode,
      sessionMinutes: profile.sessionMinutes ?? null,
      sessionDays: profile.activity === "session" ? (profile.sessionDays ?? [0, 1, 2, 3, 4, 5, 6]) : null,
      sessionStartHour: profile.activity === "session" ? (profile.sessionStartHour ?? 0) : null,
      actionsPerMinute: profile.actionsPerMinute ?? null,
      tapsPerMinute: profile.tapsPerMinute ?? 0,
      purchaseOrder: profile.purchaseOrder ?? []
    },
    simulatedHours: hours,
    horizonSnapshots,
    progressionStatus,
    activitySummary: {
      sessionCount: result.sessionCount,
      activeMinutes: result.activeMinutes,
      offlineProcessedHours: result.offlineProcessedHours,
      offlineCappedHours: result.offlineCappedHours,
      lastInteractionMinute: result.lastInteractionMinute,
      lastBoardProgressMinute: result.lastBoardProgressMinute,
      lastProgressMinute: result.lastProgressMinute,
      minutesSinceLastProgress: result.minutesSinceLastProgress,
      activeMinutesSinceLastProgress: result.activeMinutesSinceLastProgress
    },
    upgradeProgression: {
      firstAllUpgradesMaxedMinute: result.firstAllUpgradesMaxedMinute,
      allUpgradesMaxed: result.allUpgradesMaxed,
      finalLevels: result.upgradeLevels,
      lastPurchaseMinute: result.lastUpgradePurchaseMinute
    },
    discoveryTimeline: discoveryGaps,
    firstDiscoveryMinutes: result.firstDiscoveryMinutes,
    firstDiscoverySeconds: result.firstDiscoverySeconds,
    purchaseEvents: result.purchaseEvents,
    boardLock: {
      ...boardLock,
      firstBlockedFullMinute: result.firstBlockedFullMinute,
      blockedFullMinutes: result.blockedFullMinutes,
      boardFullMinutes: result.boardFullMinutes
    },
    currency: {
      endingBalance: result.coins,
      peakBalance: result.peakCoins,
      peakBalanceAtSecond: result.peakCoinsAtSecond,
      totalEarned: result.totalEarned,
      totalSpent: result.totalSpent,
      netCoinsCreated: Number((result.totalEarned - result.totalSpent).toFixed(2)),
      earnedPerSimulatedHour: Number(earningsPerHour.toFixed(2))
    },
    endingState: {
      highestGem: result.highestGem,
      finalGemCounts: result.finalGemCounts,
      cratesSpawned: result.cratesSpawned,
      cratesOpened: result.cratesOpened,
      merges: result.merges,
      crystalDust: result.dust,
      occupied: result.occupied,
      capacity: result.capacity,
      occupancyRatio: Number((result.occupied / result.capacity).toFixed(3)),
      maxOccupancy: result.maxOccupancy,
      boardFullMinutes: result.boardFullMinutes,
      blockedFullMinutes: result.blockedFullMinutes,
      firstBlockedFullMinute: result.firstBlockedFullMinute,
      maxBlockedFullStreakMinutes: result.maxBlockedFullStreakMinutes,
      incomePerSecond: result.incomePerSecond,
      multiplier: result.multiplier,
      crateIntervalSeconds: result.crateIntervalSeconds,
      clickPower: result.clickPower,
      upgradeLevels: result.upgradeLevels,
      upgradePurchases: result.upgradePurchases,
      nextUpgradeCosts: result.nextUpgradeCosts,
      nonFiniteDetected: result.nonFiniteDetected,
      incomeMultiplierCapReached: result.incomeMultiplierCapReached
    },
    diagnostics
  };
}

export function createLongHorizonReport({
  optimizerReport = null,
  days = 30,
  candidateCount = 2
} = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Long-horizon days must be an integer from 1 to 60.");
  }
  const candidates = selectLongHorizonCandidates(optimizerReport, candidateCount);
  const candidateResults = candidates.map(candidate => {
    const scenarios = {};
    for (const profile of LONG_HORIZON_PROFILES) {
      const hours = profile.duration === "days" ? days * 24 : profile.hours;
      const result = simulateScenario({
        ...profile,
        hours,
        rules: candidate.rules,
        name: profile.name
      });
      scenarios[profile.key] = summarizeScenario(result, profile, candidate.rules, hours);
    }
    return {
      id: candidate.id,
      label: candidate.label,
      isControl: candidate.isControl,
      values: candidate.values,
      configuration: JSON.parse(JSON.stringify(candidate.rules)),
      scenarios
    };
  });

  return {
    schemaVersion: 1,
    evaluation: {
      algorithm: "single deterministic simulation per candidate/profile with cumulative horizon snapshots",
      days,
      candidateCount: candidates.length - 1,
      controlCandidate: "baseline",
      horizonCheckpointHours: LONG_HORIZON_CHECKPOINT_HOURS,
      profileKeys: LONG_HORIZON_PROFILES.map(profile => profile.key),
      selectionPolicy: "Always evaluate the current live economy; then evaluate up to N unique passing candidates from the ranked optimizer JSON report.",
      liveEconomyMutated: false,
      optimizerSource: optimizerReport?.search ? {
        seed: optimizerReport.search.seed ?? null,
        totalCandidates: optimizerReport.search.totalCandidates ?? null,
        bestCandidateId: optimizerReport.best?.id ?? null
      } : null
    },
    candidates: candidateResults
  };
}

export function formatLongHorizonReport(report) {
  const lines = [
    "# Merge Gems long-horizon economy evaluation",
    "",
    "Daily and weekly activity profiles run for " + report.evaluation.days + " days. Continuous interaction profiles run for 24 hours; the high-input stress profile runs for 8 hours.",
    "The live economy is the control. Proposed configurations are diagnostic comparisons only and are not applied.",
    "Activity separates player-active minutes from offline-processed and offline-cap time.",
    "",
    "| Candidate | Profile | Gem | Active min | Offline h | Coins | Earned | Spent | Capacity | Blocked streak min | Progression |",
    "| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |"
  ];
  for (const candidate of report.candidates) {
    for (const [key, scenario] of Object.entries(candidate.scenarios)) {
      const end = scenario.endingState;
      lines.push("| " + candidate.id
        + " | " + key
        + " | " + end.highestGem
        + " | " + scenario.activitySummary.activeMinutes
        + " | " + scenario.activitySummary.offlineProcessedHours
        + " | " + scenario.currency.endingBalance
        + " | " + scenario.currency.totalEarned
        + " | " + scenario.currency.totalSpent
        + " | " + end.capacity
        + " | " + end.maxBlockedFullStreakMinutes
        + " | " + scenario.progressionStatus
        + " |");
    }
  }
  lines.push("", "## Event-level audit");
  for (const candidate of report.candidates) {
    lines.push("", "### " + candidate.id + " — " + candidate.label);
    for (const [key, scenario] of Object.entries(candidate.scenarios)) {
      lines.push("", "- " + key + ": " + scenario.purchaseEvents.length + " purchases; sessions "
        + scenario.activitySummary.sessionCount + "; active " + scenario.activitySummary.activeMinutes
        + " min; offline processed/capped " + scenario.activitySummary.offlineProcessedHours + "/"
        + scenario.activitySummary.offlineCappedHours + " h; progression " + scenario.progressionStatus
        + "; upgrades maxed at " + (scenario.upgradeProgression.firstAllUpgradesMaxedMinute ?? "not reached")
        + " min; discovery gaps " + JSON.stringify(scenario.discoveryTimeline)
        + "; diagnostics " + JSON.stringify(scenario.diagnostics));
    }
  }
  lines.push("", "The JSON report contains exact purchase/discovery times, inter-discovery gaps, active sessions, offline-cap utilization, upgrade exhaustion, last meaningful progress, and every horizon snapshot.");
  return lines.join("\n");
}

function parseArguments(args) {
  const options = {
    input: null,
    out: "tools/reports/economy-long-horizon.json",
    days: 30,
    candidates: 2,
    json: false,
    help: false
  };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--json") options.json = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else if (["--input", "--out", "--days", "--candidates"].includes(argument)) {
      const value = args[++index];
      if (value === undefined || value.startsWith("--")) throw new Error("Missing value for " + argument);
      if (argument === "--input") options.input = value;
      else if (argument === "--out") options.out = value;
      else if (argument === "--days") options.days = Number(value);
      else options.candidates = Number(value);
    } else throw new Error("Unknown argument: " + argument);
  }
  if (!Number.isInteger(options.days) || options.days < 1 || options.days > 60) {
    throw new RangeError("--days must be an integer from 1 to 60.");
  }
  if (!Number.isInteger(options.candidates) || options.candidates < 0 || options.candidates > 8) {
    throw new RangeError("--candidates must be an integer from 0 to 8.");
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
    console.log("Usage: node tools/economy-long-horizon.mjs [--input optimizer-report.json] [--days 30] [--candidates 2] [--out path] [--json]");
    return;
  }
  let optimizerReport = null;
  if (options.input) optimizerReport = JSON.parse(await readFile(resolve(process.cwd(), options.input), "utf8"));
  const report = createLongHorizonReport({
    optimizerReport,
    days: options.days,
    candidateCount: options.candidates
  });
  const outputPath = resolve(process.cwd(), options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatLongHorizonReport(report));
  console.log("\nSaved long-horizon report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
