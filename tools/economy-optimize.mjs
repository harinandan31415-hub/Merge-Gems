#!/usr/bin/env node
/**
 * Deterministic multi-variable economy search for Merge Gems.
 *
 * Candidate configurations are evaluated in the existing game simulator.
 * The optimizer writes reviewable JSON; it never edits the live game balance.
 */
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GEMS } from "../src/js/data/gems.js";
import { CURRENT_RULES, simulateScenario, upgradeCost } from "./economy-sim.mjs";

export const SEARCH_SPACE = Object.freeze([
  { key: "baseCrateIntervalMs", min: 24_000, max: 36_000, scale: "linear", integer: 100 },
  { key: "startingClickPower", min: 0.025, max: 0.045, scale: "linear", digits: 4 },
  { key: "speed.baseCost", min: 120, max: 260, scale: "log", integer: 5 },
  { key: "speed.growth", min: 1.4, max: 1.8, scale: "linear", digits: 4 },
  { key: "speed.intervalMultiplier", min: 0.885, max: 0.93, scale: "linear", digits: 4 },
  { key: "tap.baseCost", min: 80, max: 220, scale: "log", integer: 5 },
  { key: "tap.growth", min: 1.35, max: 1.75, scale: "linear", digits: 4 },
  { key: "tap.clickPowerStep", min: 0.018, max: 0.023, scale: "linear", digits: 4 },
  { key: "income.baseCost", min: 220, max: 480, scale: "log", integer: 5 },
  { key: "income.growth", min: 1.6, max: 2.3, scale: "linear", digits: 4 },
  { key: "space.baseCost", min: 6_000, max: 16_000, scale: "log", integer: 100 },
  { key: "space.growth", min: 1.6, max: 2.3, scale: "linear", digits: 4 }
]);

export const OPTIMIZER_TARGETS = Object.freeze({
  firstExpansionMinutes: Object.freeze({ min: 20, max: 60 }),
  firstRubyMinutes: Object.freeze({ min: 60, max: 120 }),
  minimumDailyCasualGem: "Peridot",
  minimumDailyBuyerGem: "Peridot",
  minimumManualBuyerGem: "Peridot",
  maximumRecoverableBoardLockMinutes: 15,
  maximumStressEarnings: 1_000_000_000
});

const GEM_INDEX = new Map(GEMS.map((gem, index) => [gem.name, index]));
const round = (value, digits = 2) => Number(value.toFixed(digits));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function shuffledIndices(length, random) {
  const values = Array.from({ length }, (_, index) => index);
  for (let index = values.length - 1; index > 0; index--) {
    const swap = Math.floor(random() * (index + 1));
    [values[index], values[swap]] = [values[swap], values[index]];
  }
  return values;
}

function sampleDimension(dimension, fraction) {
  const raw = dimension.scale === "log"
    ? Math.exp(Math.log(dimension.min) + (Math.log(dimension.max) - Math.log(dimension.min)) * fraction)
    : dimension.min + (dimension.max - dimension.min) * fraction;
  if (dimension.integer) return Math.round(raw / dimension.integer) * dimension.integer;
  return Number(raw.toFixed(dimension.digits ?? 4));
}

function cloneRules(baseRules = CURRENT_RULES) {
  return {
    ...baseRules,
    upgrades: Object.fromEntries(
      Object.entries(baseRules.upgrades).map(([id, upgrade]) => [id, { ...upgrade }])
    )
  };
}

export function buildCandidateRules(values, baseRules = CURRENT_RULES) {
  const rules = cloneRules(baseRules);
  for (const [key, value] of Object.entries(values)) {
    if (!Number.isFinite(value)) throw new TypeError("Candidate parameter " + key + " must be finite.");
    if (key.includes(".")) {
      const [upgradeId, property] = key.split(".");
      if (!rules.upgrades[upgradeId] || !(property in rules.upgrades[upgradeId])) {
        throw new RangeError("Unknown candidate parameter: " + key);
      }
      rules.upgrades[upgradeId][property] = value;
      if (key === "tap.clickPowerStep") rules.clickPowerStep = value;
    } else {
      if (!(key in rules)) throw new RangeError("Unknown candidate parameter: " + key);
      rules[key] = value;
    }
  }
  return rules;
}

function extractConfiguration(rules) {
  return {
    economy: {
      baseCrateIntervalMs: rules.baseCrateIntervalMs,
      minCrateIntervalMs: rules.minCrateIntervalMs,
      startingClickPower: rules.startingClickPower,
      maxClickPower: rules.maxClickPower,
      clickPowerStep: rules.clickPowerStep,
      startingCapacity: rules.startingCapacity,
      maxCapacity: rules.maxCapacity,
      offlineCapSeconds: rules.offlineCapSeconds
    },
    upgrades: Object.fromEntries(
      Object.entries(rules.upgrades).map(([id, upgrade]) => [id, {
        baseCost: upgrade.baseCost,
        growth: upgrade.growth,
        maxLevel: upgrade.maxLevel,
        ...(upgrade.intervalMultiplier === undefined ? {} : { intervalMultiplier: upgrade.intervalMultiplier }),
        ...(upgrade.clickPowerStep === undefined ? {} : { clickPowerStep: upgrade.clickPowerStep }),
        ...(upgrade.multiplier === undefined ? {} : { multiplier: upgrade.multiplier })
      }])
    )
  };
}

export function generateCandidates({ count = 24, seed = 20261226, baseRules = CURRENT_RULES } = {}) {
  if (!Number.isInteger(count) || count < 0 || count > 256) {
    throw new RangeError("Candidate count must be an integer from 0 to 256.");
  }
  if (!Number.isInteger(seed)) throw new TypeError("Seed must be an integer.");
  const random = mulberry32(seed);
  const columns = SEARCH_SPACE.map(dimension => shuffledIndices(count, random));
  const candidates = [{
    id: "baseline",
    label: "Current v1-next economy",
    values: Object.fromEntries(SEARCH_SPACE.map(dimension => [
      dimension.key,
      dimension.key.includes(".")
        ? baseRules.upgrades[dimension.key.split(".")[0]][dimension.key.split(".")[1]]
        : baseRules[dimension.key]
    ])),
    rules: cloneRules(baseRules)
  }];

  for (let row = 0; row < count; row++) {
    const values = {};
    SEARCH_SPACE.forEach((dimension, column) => {
      const fraction = (columns[column][row] + random()) / Math.max(1, count);
      values[dimension.key] = sampleDimension(dimension, fraction);
    });
    candidates.push({
      id: "candidate-" + String(row + 1).padStart(3, "0"),
      label: "Seeded Latin-hypercube candidate " + (row + 1),
      values,
      rules: buildCandidateRules(values, baseRules)
    });
  }
  return candidates;
}

function validateCandidateRules(rules) {
  const errors = [];
  if (!(rules.baseCrateIntervalMs > rules.minCrateIntervalMs)) errors.push("base crate interval must exceed the minimum interval");
  if (!(rules.startingClickPower > 0 && rules.startingClickPower < rules.maxClickPower)) errors.push("starting tap strength must be between zero and the maximum");
  if (Math.abs(rules.clickPowerStep - rules.upgrades.tap.clickPowerStep) > 1e-9) errors.push("shared tap power step must match the tap upgrade effect");
  const penultimateTapPower = rules.startingClickPower + rules.upgrades.tap.clickPowerStep * (rules.upgrades.tap.maxLevel - 1);
  if (penultimateTapPower >= rules.maxClickPower - 1e-9) errors.push("tap upgrades reach the power cap before their configured maximum level");
  const penultimateSpeedInterval = rules.baseCrateIntervalMs * rules.upgrades.speed.intervalMultiplier ** (rules.upgrades.speed.maxLevel - 1);
  if (penultimateSpeedInterval <= rules.minCrateIntervalMs) errors.push("speed upgrades reach the minimum crate interval before the final level");
  for (const [id, upgrade] of Object.entries(rules.upgrades)) {
    if (!(upgrade.baseCost > 0) || !(upgrade.growth > 1) || !Number.isInteger(upgrade.maxLevel) || upgrade.maxLevel < 1) {
      errors.push(id + " upgrade has an invalid price ladder");
    }
    const costs = Array.from({ length: upgrade.maxLevel }, (_, level) => upgradeCost(rules, id, level));
    if (costs.some((cost, index) => !Number.isFinite(cost) || (index > 0 && cost <= costs[index - 1]))) {
      errors.push(id + " upgrade costs are not strictly increasing");
    }
  }
  return errors;
}

function createProfiles({ hours, days }) {
  return [
    {
      key: "dailyCasual",
      name: "Daily casual — 5 minutes/day, 12 board actions/min",
      hours: days * 24,
      activity: "session",
      sessionMinutes: 5,
      interactionMode: "manual",
      actionsPerMinute: 12,
      tapsPerMinute: 0
    },
    {
      key: "dailyBuyer",
      name: "Daily buyer — 5 minutes/day, purchases enabled",
      hours: days * 24,
      activity: "session",
      sessionMinutes: 5,
      interactionMode: "manual",
      actionsPerMinute: 18,
      tapsPerMinute: 0,
      purchaseOrder: ["space", "speed", "income", "tap"],
      purchasesPerMinute: 1
    },
    {
      key: "continuousManual",
      name: "Continuous manual — 30 board actions/min, no upgrades",
      hours,
      activity: "continuous",
      interactionMode: "manual",
      actionsPerMinute: 30,
      tapsPerMinute: 0
    },
    {
      key: "manualBuyer",
      name: "Continuous manual buyer — upgrades enabled",
      hours,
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
      hours,
      activity: "continuous",
      interactionMode: "auto",
      tapsPerMinute: 0,
      purchaseOrder: ["speed", "income", "space"],
      purchasesPerMinute: 6
    },
    {
      key: "autoTapBuyer",
      name: "Auto-handler upper bound — buyer, 30 generator taps/min",
      hours,
      activity: "continuous",
      interactionMode: "auto",
      tapsPerMinute: 30,
      purchaseOrder: ["speed", "tap", "income", "space"],
      purchasesPerMinute: 6
    },
    {
      key: "stress",
      name: "Stress — auto-handler, 300 generator taps/min",
      hours,
      activity: "continuous",
      interactionMode: "auto",
      tapsPerMinute: 300,
      purchaseOrder: ["speed", "tap", "income", "space"],
      purchasesPerMinute: 6
    }
  ];
}

function summarizeScenario(result) {
  const highestGemIndex = GEM_INDEX.get(result.highestGem) ?? -1;
  const firstSpace = result.purchaseEvents.find(event => event.upgrade === "space");
  return {
    name: result.name,
    highestGem: result.highestGem,
    highestGemIndex,
    firstRubyMinutes: result.firstDiscoveryMinutes.Ruby ?? null,
    firstSpaceMinutes: firstSpace?.minute ?? null,
    firstBlockedFullMinute: result.firstBlockedFullMinute,
    cratesSpawned: result.cratesSpawned,
    cratesOpened: result.cratesOpened,
    merges: result.merges,
    capacity: result.capacity,
    occupied: result.occupied,
    blockedFullMinutes: result.blockedFullMinutes,
    maxBlockedFullStreakMinutes: result.maxBlockedFullStreakMinutes,
    incomePerSecond: result.incomePerSecond,
    coins: result.coins,
    totalEarned: result.totalEarned,
    totalSpent: result.totalSpent,
    multiplier: result.multiplier,
    crateIntervalSeconds: result.crateIntervalSeconds,
    clickPower: result.clickPower,
    upgradePurchases: result.upgradePurchases,
    nonFiniteDetected: result.nonFiniteDetected
  };
}

function addCheck(checks, name, passed, penalty, detail) {
  checks.push({ name, passed: Boolean(passed), penalty: passed ? 0 : penalty, detail });
}

function rangeCheck(checks, name, value, range, penalty) {
  const passed = Number.isFinite(value) && value >= range.min && value <= range.max;
  const distance = value === null || !Number.isFinite(value)
    ? 1
    : value < range.min ? (range.min - value) / (range.max - range.min)
      : value > range.max ? (value - range.max) / (range.max - range.min)
        : 0;
  addCheck(
    checks,
    name,
    passed,
    Math.round(penalty * (1 + distance)),
    value === null ? "not reached" : round(value, 2) + " minutes; target " + range.min + "–" + range.max
  );
}

export function evaluateCandidate(candidate, { hours = 2, days = 7 } = {}) {
  if (!(hours > 0) || !Number.isFinite(hours)) throw new RangeError("Simulation hours must be a positive finite number.");
  if (!Number.isInteger(days) || days < 1 || days > 14) throw new RangeError("Daily simulation days must be an integer from 1 to 14.");

  const rules = candidate.rules ?? buildCandidateRules(candidate.values ?? {});
  const configurationErrors = validateCandidateRules(rules);
  const rawResults = {};
  for (const profile of createProfiles({ hours, days })) {
    rawResults[profile.key] = simulateScenario({ ...profile, rules });
  }
  const scenarios = Object.fromEntries(
    Object.entries(rawResults).map(([key, result]) => [key, summarizeScenario(result)])
  );
  const checks = [];
  addCheck(checks, "configuration-valid", configurationErrors.length === 0, 1000, configurationErrors.join("; ") || "all candidate bounds and upgrade price ladders are valid");

  const allFinite = Object.values(scenarios).every(result =>
    !result.nonFiniteDetected && Number.isFinite(Number(result.coins)) && Number.isFinite(Number(result.totalEarned))
  );
  addCheck(checks, "finite-economy", allFinite, 1000, allFinite ? "all seven profiles remained finite" : "a profile produced a non-finite currency or multiplier");

  const auto = scenarios.autoBuyer;
  rangeCheck(checks, "first-expansion-window", auto.firstSpaceMinutes, OPTIMIZER_TARGETS.firstExpansionMinutes, 70);
  rangeCheck(checks, "first-ruby-window", auto.firstRubyMinutes, OPTIMIZER_TARGETS.firstRubyMinutes, 90);

  const dailyCasualTarget = GEM_INDEX.get(OPTIMIZER_TARGETS.minimumDailyCasualGem);
  const dailyBuyerTarget = GEM_INDEX.get(OPTIMIZER_TARGETS.minimumDailyBuyerGem);
  const manualBuyerTarget = GEM_INDEX.get(OPTIMIZER_TARGETS.minimumManualBuyerGem);
  addCheck(
    checks,
    "daily-casual-progression",
    scenarios.dailyCasual.highestGemIndex >= dailyCasualTarget,
    55,
    scenarios.dailyCasual.highestGem + " after " + days + " days; target " + OPTIMIZER_TARGETS.minimumDailyCasualGem + "+"
  );
  addCheck(
    checks,
    "daily-buyer-progression",
    scenarios.dailyBuyer.highestGemIndex >= dailyBuyerTarget && scenarios.dailyBuyer.capacity > rules.startingCapacity,
    55,
    scenarios.dailyBuyer.highestGem + ", capacity " + scenarios.dailyBuyer.capacity + "; target " + OPTIMIZER_TARGETS.minimumDailyBuyerGem + "+ and at least one expansion"
  );
  addCheck(
    checks,
    "manual-buyer-progression",
    scenarios.manualBuyer.highestGemIndex >= manualBuyerTarget && scenarios.manualBuyer.capacity > rules.startingCapacity,
    55,
    scenarios.manualBuyer.highestGem + ", capacity " + scenarios.manualBuyer.capacity + "; target " + OPTIMIZER_TARGETS.minimumManualBuyerGem + "+ and at least one expansion"
  );

  const manualLock = scenarios.manualBuyer.capacity < rules.maxCapacity
    && scenarios.manualBuyer.maxBlockedFullStreakMinutes > OPTIMIZER_TARGETS.maximumRecoverableBoardLockMinutes;
  const autoLock = scenarios.autoBuyer.capacity < rules.maxCapacity
    && scenarios.autoBuyer.maxBlockedFullStreakMinutes > OPTIMIZER_TARGETS.maximumRecoverableBoardLockMinutes;
  addCheck(
    checks,
    "manual-board-lock",
    !manualLock,
    45,
    manualLock
      ? "manual buyer stayed full without a merge or expansion for " + scenarios.manualBuyer.maxBlockedFullStreakMinutes + " minutes"
      : "no prolonged recoverable full-board lock detected"
  );
  addCheck(
    checks,
    "auto-board-lock",
    !autoLock,
    35,
    autoLock
      ? "auto buyer stayed full without a merge or expansion for " + scenarios.autoBuyer.maxBlockedFullStreakMinutes + " minutes"
      : "no prolonged recoverable full-board lock detected"
  );

  const speedUseful = auto.upgradePurchases.speed > 0 && auto.crateIntervalSeconds < rules.baseCrateIntervalMs / 1000;
  const incomeUseful = auto.upgradePurchases.income > 0 && auto.multiplier > rules.incomeMultiplierStart;
  const spaceUseful = auto.upgradePurchases.space > 0 && auto.capacity > rules.startingCapacity;
  const tapUseful = scenarios.autoTapBuyer.upgradePurchases.tap > 0
    && scenarios.autoTapBuyer.clickPower > rules.startingClickPower;
  addCheck(checks, "speed-upgrade-useful", speedUseful, 20, speedUseful ? "speed purchases reduced crate interval" : "speed upgrade produced no purchased effect");
  addCheck(checks, "income-upgrade-useful", incomeUseful, 20, incomeUseful ? "income purchases raised the active multiplier" : "income upgrade produced no purchased effect");
  addCheck(checks, "space-upgrade-useful", spaceUseful, 20, spaceUseful ? "space purchases increased usable board capacity" : "space upgrade produced no purchased effect");
  addCheck(checks, "tap-upgrade-useful", tapUseful, 20, tapUseful ? "tap purchases increased generator progress per tap" : "tap upgrade produced no purchased effect");

  const maxIncomeMultiplier = rules.incomeMultiplierStart * rules.upgrades.income.multiplier ** rules.upgrades.income.maxLevel;
  const stress = scenarios.stress;
  const stressSafe = stress.totalEarned <= OPTIMIZER_TARGETS.maximumStressEarnings
    && stress.multiplier <= round(maxIncomeMultiplier, 3) + 0.001
    && stress.crateIntervalSeconds >= rules.minCrateIntervalMs / 1000 - 1e-6
    && stress.clickPower <= rules.maxClickPower + 1e-6;
  addCheck(
    checks,
    "stress-and-exploit-guard",
    stressSafe,
    120,
    stressSafe
      ? "high-input stress case stayed within configured income, speed, tap, and currency bounds"
      : "stress case exceeded a configured cap or the " + OPTIMIZER_TARGETS.maximumStressEarnings + " coin earnings guardrail"
  );

  const penalty = checks.reduce((total, check) => total + check.penalty, 0);
  return {
    id: candidate.id,
    label: candidate.label,
    score: round(1000 - penalty, 2),
    passed: checks.every(check => check.passed),
    penalty,
    configuration: extractConfiguration(rules),
    configurationErrors,
    checks,
    scenarios
  };
}

export function createOptimizerReport({
  count = 24,
  seed = 20261226,
  hours = 2,
  days = 7,
  baseRules = CURRENT_RULES
} = {}) {
  const candidates = generateCandidates({ count, seed, baseRules });
  const ranked = candidates
    .map(candidate => evaluateCandidate(candidate, { hours, days }))
    .sort((left, right) => right.score - left.score || left.id.localeCompare(right.id));
  const best = ranked[0];
  return {
    schemaVersion: 1,
    search: {
      algorithm: "seeded Latin-hypercube sampling",
      seed: seed >>> 0,
      sampledCandidates: count,
      totalCandidates: candidates.length,
      dimensions: SEARCH_SPACE.map(({ key, min, max, scale }) => ({ key, min, max, scale })),
      continuousHours: hours,
      dailyDays: days,
      comparison: "Every candidate uses the same deterministic player profiles and simulation horizons."
    },
    targets: OPTIMIZER_TARGETS,
    best,
    rankedCandidates: ranked
  };
}

function parseArguments(args) {
  const options = { count: 24, seed: 20261226, hours: 2, days: 7, out: "tools/reports/economy-optimizer-best.json", json: false, help: false };
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === "--json") options.json = true;
    else if (argument === "--help" || argument === "-h") options.help = true;
    else if (["--count", "--seed", "--hours", "--days", "--out"].includes(argument)) {
      const value = args[++index];
      if (value === undefined || value.startsWith("--")) throw new Error("Missing value for " + argument);
      if (argument === "--out") options.out = value;
      else if (argument === "--count") options.count = Number(value);
      else if (argument === "--seed") options.seed = Number(value);
      else if (argument === "--hours") options.hours = Number(value);
      else options.days = Number(value);
    } else {
      throw new Error("Unknown argument: " + argument);
    }
  }
  if (!Number.isInteger(options.count) || options.count < 0 || options.count > 256) throw new RangeError("--count must be an integer from 0 to 256.");
  if (!Number.isInteger(options.seed)) throw new TypeError("--seed must be an integer.");
  if (!(options.hours > 0) || !Number.isFinite(options.hours)) throw new RangeError("--hours must be a positive finite number.");
  if (!Number.isInteger(options.days) || options.days < 1 || options.days > 14) throw new RangeError("--days must be an integer from 1 to 14.");
  return options;
}

function textReport(report) {
  const lines = [
    "# Merge Gems multi-variable economy search",
    "",
    "Seed: " + report.search.seed + " | sampled candidates: " + report.search.sampledCandidates + " | total including baseline: " + report.search.totalCandidates,
    "Profiles: " + report.search.continuousHours + " continuous hours; " + report.search.dailyDays + " daily sessions",
    "",
    "| Rank | Candidate | Score | Result | First expansion | First Ruby | Daily casual | Daily buyer | Manual buyer |",
    "| ---: | --- | ---: | --- | ---: | ---: | --- | --- | --- |"
  ];
  report.rankedCandidates.slice(0, 12).forEach((candidate, index) => {
    const profiles = candidate.scenarios;
    lines.push("| " + (index + 1)
      + " | " + candidate.id
      + " | " + candidate.score
      + " | " + (candidate.passed ? "PASS" : "REVIEW")
      + " | " + (profiles.autoBuyer.firstSpaceMinutes ?? "—")
      + " | " + (profiles.autoBuyer.firstRubyMinutes ?? "—")
      + " | " + profiles.dailyCasual.highestGem
      + " | " + profiles.dailyBuyer.highestGem
      + " | " + profiles.manualBuyer.highestGem
      + " |");
  });
  lines.push("", "## Best candidate review notes", "");
  lines.push("Candidate: " + report.best.id + " (" + report.best.label + ")");
  lines.push("Score: " + report.best.score + " / 1000; passed all checks: " + report.best.passed);
  lines.push("");
  report.best.checks.forEach(check => {
    lines.push("- [" + (check.passed ? "x" : " ") + "] " + check.name + ": " + check.detail);
  });
  lines.push("", "Full per-profile results and the proposed configuration are saved in the JSON report.");
  lines.push("The candidate is for review only. The optimizer never changes src/js/data/economy.js.");
  return lines.join("\n");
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
    console.log("Usage: node tools/economy-optimize.mjs [--count 24] [--seed 20261226] [--hours 2] [--days 7] [--out path] [--json]");
    return;
  }

  const report = createOptimizerReport(options);
  const outputPath = resolve(process.cwd(), options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(options.json ? JSON.stringify(report, null, 2) : textReport(report));
  console.log("\nSaved review candidate: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
