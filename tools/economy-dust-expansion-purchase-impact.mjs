#!/usr/bin/env node
/**
 * Research-only purchase/currency impact of Dust-funded board expansion.
 * Compares casual purchase priorities without modifying live economy rules.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GEMS } from "../src/js/data/gems.js";
import { buildProgressionGemCatalog } from "./economy-progression-research.mjs";
import { CURRENT_RULES, simulateScenario } from "./economy-sim.mjs";
import { LONG_HORIZON_PROFILES } from "./economy-long-horizon.mjs";

export const DUST_PURCHASE_IMPACT_PROFILE_KEYS = Object.freeze([
  "dailyCasual",
  "dailyCasual15",
  "dailyCasual30"
]);

export const DUST_PURCHASE_IMPACT_STRATEGIES = Object.freeze([
  Object.freeze({
    id: "no-purchases",
    label: "No upgrades",
    order: Object.freeze([]),
    purchasesPerMinute: 0
  }),
  Object.freeze({
    id: "income-speed-no-space",
    label: "Income → Speed (no paid expansion)",
    order: Object.freeze(["income", "speed"]),
    purchasesPerMinute: 1
  }),
  Object.freeze({
    id: "income-speed-space",
    label: "Income → Speed → Space",
    order: Object.freeze(["income", "speed", "space"]),
    purchasesPerMinute: 1
  }),
  Object.freeze({
    id: "space-income-speed",
    label: "Space → Income → Speed",
    order: Object.freeze(["space", "income", "speed"]),
    purchasesPerMinute: 1
  })
]);

export const DUST_PURCHASE_IMPACT_EXPANSIONS = Object.freeze([
  Object.freeze({ id: "no-expansion", label: "No Dust expansion", policy: null }),
  Object.freeze({ id: "dust-space-25", label: "25 Dust fixed", policy: Object.freeze({ costDust: 25, costGrowth: 1 }) }),
  Object.freeze({ id: "dust-space-200", label: "200 Dust fixed", policy: Object.freeze({ costDust: 200, costGrowth: 1 }) }),
  Object.freeze({ id: "dust-space-100-growth-1_5", label: "100 Dust ×1.5 per cell", policy: Object.freeze({ costDust: 100, costGrowth: 1.5 }) })
]);

export const DUST_PURCHASE_IMPACT_EXTENSION_DEPTHS = Object.freeze([0, 4]);

const PROFILE_BY_KEY = new Map(LONG_HORIZON_PROFILES.map(profile => [profile.key, profile]));

function validateUniqueKeys(values, allowed, label) {
  if (!Array.isArray(values) || values.length === 0
    || values.some(value => typeof value !== "string" || !allowed.includes(value))
    || new Set(values).size !== values.length) {
    throw new RangeError(label + " must contain unique supported values.");
  }
}

function validateStrategies(strategies) {
  if (!Array.isArray(strategies) || strategies.length === 0
    || strategies.some(strategy => !strategy || typeof strategy.id !== "string"
      || typeof strategy.label !== "string"
      || !Array.isArray(strategy.order)
      || new Set(strategy.order).size !== strategy.order.length
      || strategy.order.some(id => !["space", "speed", "income", "tap"].includes(id))
      || !Number.isFinite(strategy.purchasesPerMinute) || strategy.purchasesPerMinute < 0
      || (strategy.purchasesPerMinute === 0 && strategy.order.length > 0))) {
    throw new RangeError("Purchase strategies must have unique upgrade orders and non-negative finite purchase rates.");
  }
  if (new Set(strategies.map(strategy => strategy.id)).size !== strategies.length) {
    throw new RangeError("Purchase strategy ids must be unique.");
  }
}

function validateExpansionCandidates(candidates) {
  if (!Array.isArray(candidates) || candidates.length < 2
    || candidates.filter(candidate => candidate?.id === "no-expansion").length !== 1
    || candidates.some(candidate => !candidate || typeof candidate.id !== "string"
      || (candidate.policy !== null && (!Number.isInteger(candidate.policy.costDust) || candidate.policy.costDust < 1
        || !Number.isFinite(candidate.policy.costGrowth ?? 1)
        || (candidate.policy.costGrowth ?? 1) < 1
        || (candidate.policy.costGrowth ?? 1) > 4)))
    || new Set(candidates.map(candidate => candidate.id)).size !== candidates.length) {
    throw new RangeError("Expansion candidates must include one control and valid fixed or escalating Dust costs.");
  }
}

function summarize(result, profile, strategy, extensionDepth, expansion) {
  const purchaseCounts = { space: 0, speed: 0, income: 0, tap: 0 };
  for (const event of result.purchaseEvents) purchaseCounts[event.upgrade]++;
  const firstPurchaseMinutes = Object.fromEntries(["space", "speed", "income", "tap"].map(id => [
    id,
    result.purchaseEvents.find(event => event.upgrade === id)?.minute ?? null
  ]));
  return {
    id: [extensionDepth, strategy.id, profile.key, expansion.id].join("|"),
    extensionDepth,
    profile: {
      key: profile.key,
      name: profile.name,
      sessionMinutes: profile.sessionMinutes,
      sessionDays: profile.sessionDays ?? [0, 1, 2, 3, 4, 5, 6],
      actionsPerMinute: profile.actionsPerMinute
    },
    strategy: {
      id: strategy.id,
      label: strategy.label,
      order: [...strategy.order],
      purchasesPerMinute: strategy.purchasesPerMinute
    },
    expansion: {
      id: expansion.id,
      label: expansion.label,
      policy: expansion.policy
    },
    progression: {
      highestGem: result.highestGem,
      lastProgressMinute: result.lastProgressMinute,
      activeMinutesSinceLastProgress: result.activeMinutesSinceLastProgress,
      firstRubyMinute: result.firstDiscoveryMinutes.Ruby ?? null,
      firstDiscoveryMinutes: result.firstDiscoveryMinutes
    },
    board: {
      occupied: result.occupied,
      capacity: result.capacity,
      boardFullMinutes: result.boardFullMinutes,
      blockedFullMinutes: result.blockedFullMinutes,
      firstBlockedFullMinute: result.firstBlockedFullMinute,
      maxBlockedFullStreakMinutes: result.maxBlockedFullStreakMinutes
    },
    dust: {
      ending: result.dust,
      expansionCount: result.dustExpansions,
      expansionSpent: result.dustExpansionSpent,
      expansionCostHistory: result.dustExpansionCostHistory,
      recycledGems: result.recycledGems
    },
    economy: {
      totalEarned: result.totalEarned,
      totalSpent: result.totalSpent,
      endingCoins: result.coins,
      incomePerSecond: result.incomePerSecond,
      nonFiniteDetected: result.nonFiniteDetected,
      purchaseCounts,
      purchaseEvents: result.purchaseEvents,
      firstPurchaseMinutes,
      upgradeLevels: result.upgradeLevels,
      upgradePurchases: result.upgradePurchases,
      firstAllUpgradesMaxedMinute: result.firstAllUpgradesMaxedMinute
    }
  };
}

function compareScenario(control, candidate) {
  const upgradeLevelChanges = Object.fromEntries(["space", "speed", "income", "tap"].map(id => [
    id,
    candidate.economy.upgradeLevels[id] - control.economy.upgradeLevels[id]
  ]));
  const purchaseCountChanges = Object.fromEntries(["space", "speed", "income", "tap"].map(id => [
    id,
    candidate.economy.purchaseCounts[id] - control.economy.purchaseCounts[id]
  ]));
  return {
    highestGemBefore: control.progression.highestGem,
    highestGemAfter: candidate.progression.highestGem,
    blockedFullMinutesReduction: Number((control.board.blockedFullMinutes - candidate.board.blockedFullMinutes).toFixed(2)),
    capacityDifference: candidate.board.capacity - control.board.capacity,
    expansionCount: candidate.dust.expansionCount,
    dustSpent: candidate.dust.expansionSpent,
    additionalCoinsEarned: Number((candidate.economy.totalEarned - control.economy.totalEarned).toFixed(2)),
    additionalCoinsSpent: Number((candidate.economy.totalSpent - control.economy.totalSpent).toFixed(2)),
    endingCoinsDifference: Number((candidate.economy.endingCoins - control.economy.endingCoins).toFixed(2)),
    upgradeLevelChanges,
    purchaseCountChanges,
    additionalAllUpgradesMaxedMinute: candidate.economy.firstAllUpgradesMaxedMinute === null
      || control.economy.firstAllUpgradesMaxedMinute === null
      ? null
      : Number((candidate.economy.firstAllUpgradesMaxedMinute - control.economy.firstAllUpgradesMaxedMinute).toFixed(2))
  };
}

export function createDustExpansionPurchaseImpactReport({
  days = 30,
  profileKeys = DUST_PURCHASE_IMPACT_PROFILE_KEYS,
  strategies = DUST_PURCHASE_IMPACT_STRATEGIES,
  expansionCandidates = DUST_PURCHASE_IMPACT_EXPANSIONS,
  extensionDepths = DUST_PURCHASE_IMPACT_EXTENSION_DEPTHS
} = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Research days must be an integer from 1 to 60.");
  }
  validateUniqueKeys(profileKeys, DUST_PURCHASE_IMPACT_PROFILE_KEYS, "Profile keys");
  validateStrategies(strategies);
  validateExpansionCandidates(expansionCandidates);
  if (!Array.isArray(extensionDepths) || extensionDepths.length === 0
    || extensionDepths.some(depth => !DUST_PURCHASE_IMPACT_EXTENSION_DEPTHS.includes(depth))
    || new Set(extensionDepths).size !== extensionDepths.length) {
    throw new RangeError("Extension depths must be unique supported values.");
  }

  const results = [];
  const comparisons = {};
  const catalogSnapshots = [];
  for (const extensionDepth of extensionDepths) {
    const catalog = buildProgressionGemCatalog(extensionDepth);
    catalogSnapshots.push({
      extensionDepth,
      totalGemCount: catalog.gemDefinitions.length,
      addedGems: catalog.addedGems.map(gem => ({ id: gem.id, name: gem.name }))
    });
    for (const strategy of strategies) {
      for (const key of profileKeys) {
        const profile = PROFILE_BY_KEY.get(key);
        const hours = profile.duration === "days" ? days * 24 : profile.hours;
        const scenarioResults = [];
        for (const expansion of expansionCandidates) {
          const result = simulateScenario({
            ...profile,
            hours,
            name: profile.name + " / " + strategy.id + " / " + expansion.id,
            gemDefinitions: catalog.gemDefinitions,
            purchaseOrder: strategy.order,
            purchasesPerMinute: strategy.purchasesPerMinute,
            dustExpansionPolicy: expansion.policy
          });
          const summary = summarize(result, profile, strategy, extensionDepth, expansion);
          results.push(summary);
          scenarioResults.push(summary);
        }
        const control = scenarioResults.find(item => item.expansion.id === "no-expansion");
        for (const candidate of scenarioResults.filter(item => item.expansion.id !== "no-expansion")) {
          comparisons[candidate.id] = compareScenario(control, candidate);
        }
      }
    }
  }

  return {
    schemaVersion: 1,
    experiment: {
      name: "Crystal Dust expansion × casual upgrade-purchase behavior",
      algorithm: "Crosses three daily casual session lengths, four purchase priorities, four Dust expansion policies, and current/+4 research gem catalogs over the same deterministic 30-day horizons.",
      days,
      profileKeys: [...profileKeys],
      strategies: strategies.map(strategy => ({
        id: strategy.id,
        label: strategy.label,
        order: [...strategy.order],
        purchasesPerMinute: strategy.purchasesPerMinute
      })),
      expansionCandidates: expansionCandidates.map(candidate => ({
        id: candidate.id,
        label: candidate.label,
        policy: candidate.policy
      })),
      extensionDepths: [...extensionDepths],
      catalogs: catalogSnapshots,
      expectedSimulationCount: profileKeys.length * strategies.length * expansionCandidates.length * extensionDepths.length,
      economyFingerprintSha256: createHash("sha256").update(JSON.stringify(CURRENT_RULES)).digest("hex"),
      liveEconomyMutated: false,
      liveGemDataMutated: false,
      playerFacingBehaviourChanged: false,
      purchaseRulesMutated: false
    },
    results,
    comparisons
  };
}

export function formatDustExpansionPurchaseImpactReport(report) {
  const lines = [
    "# Merge Gems Dust-expansion purchase and currency-impact research",
    "",
    "Research-only. Compares identical casual sessions with different upgrade-purchase priorities and Dust expansion policies.",
    "No live economy, gem catalog, purchase order, save data, or browser behavior is modified.",
    "",
    "| Catalog | Profile | Purchase strategy | Expansion | Highest gem | Blocked min | Capacity | Cells unlocked | Dust spent | Coins earned | Coins spent | Ending coins | Space level | Speed level | Income level |",
    "| ---: | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
  ];
  for (const row of report.results) {
    lines.push("| +" + row.extensionDepth
      + " | " + row.profile.key
      + " | " + row.strategy.label
      + " | " + row.expansion.id
      + " | " + row.progression.highestGem
      + " | " + row.board.blockedFullMinutes
      + " | " + row.board.capacity
      + " | " + row.dust.expansionCount
      + " | " + row.dust.expansionSpent
      + " | " + row.economy.totalEarned
      + " | " + row.economy.totalSpent
      + " | " + row.economy.endingCoins
      + " | " + row.economy.upgradeLevels.space
      + " | " + row.economy.upgradeLevels.speed
      + " | " + row.economy.upgradeLevels.income + " |");
  }
  lines.push("", "## Interpretation", "",
    "- Compare each expansion candidate only with the no-expansion control for the same profile, strategy, and gem-catalog depth.",
    "- Additional earned currency is not equivalent to additional ending balance: purchases may absorb some or all of it.",
    "- The space-first strategy is a purchase-based board-recovery comparator; the no-space strategy isolates whether expansion lets non-capacity upgrades consume the increased earnings.",
    "- Dust expansion is still a manual action, not meaningful gem progress, and never removes a gem.",
    "- This is a deterministic upper-bound model, not player telemetry or a live design approval.");
  return lines.join("\n") + "\n";
}

function parseArguments(args) {
  const options = { days: 30, out: "dust-expansion-purchase-impact.json", json: false, help: false };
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
    console.log("Usage: node tools/economy-dust-expansion-purchase-impact.mjs [--days 30] [--out report.json] [--json]");
    return;
  }
  const report = createDustExpansionPurchaseImpactReport({ days: options.days });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatDustExpansionPurchaseImpactReport(report));
  console.log("\nSaved Dust expansion purchase-impact report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
