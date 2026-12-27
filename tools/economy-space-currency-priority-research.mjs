#!/usr/bin/env node
/**
 * Research-only sensitivity study for upgrade spending, partial Space funding,
 * purchase cadence, and Dust-funded capacity expansion.
 *
 * This reuses the existing simulator purchase policy. It never changes live
 * economy values, purchase rules, gem definitions, or player-facing behavior.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { GEMS } from "../src/js/data/gems.js";
import { buildProgressionGemCatalog } from "./economy-progression-research.mjs";
import { CURRENT_RULES, simulateScenario } from "./economy-sim.mjs";
import { LONG_HORIZON_PROFILES } from "./economy-long-horizon.mjs";

export const SPACE_CURRENCY_PRIORITY_PROFILE_KEYS = Object.freeze([
  "dailyCasual",
  "dailyCasual15",
  "dailyCasual30"
]);

export const SPACE_CURRENCY_PRIORITY_STRATEGIES = Object.freeze([
  Object.freeze({ id: "no-purchases", label: "No upgrades", order: Object.freeze([]), reserveSpaceFraction: 0, purchasesPerMinute: 0 }),
  Object.freeze({ id: "income-speed-no-space", label: "Income → Speed (defer Space)", order: Object.freeze(["income", "speed"]), reserveSpaceFraction: 0, purchasesPerMinute: 1 }),
  Object.freeze({ id: "income-speed-space-reserve-0", label: "Income → Speed → Space (no reserve)", order: Object.freeze(["income", "speed", "space"]), reserveSpaceFraction: 0, purchasesPerMinute: 1 }),
  Object.freeze({ id: "income-speed-space-reserve-025", label: "Income → Speed → Space (25% reserve)", order: Object.freeze(["income", "speed", "space"]), reserveSpaceFraction: 0.25, purchasesPerMinute: 1 }),
  Object.freeze({ id: "income-speed-space-reserve-050", label: "Income → Speed → Space (50% reserve)", order: Object.freeze(["income", "speed", "space"]), reserveSpaceFraction: 0.5, purchasesPerMinute: 1 }),
  Object.freeze({ id: "income-speed-space-reserve-075", label: "Income → Speed → Space (75% reserve)", order: Object.freeze(["income", "speed", "space"]), reserveSpaceFraction: 0.75, purchasesPerMinute: 1 }),
  Object.freeze({ id: "space-income-speed", label: "Space → Income → Speed", order: Object.freeze(["space", "income", "speed"]), reserveSpaceFraction: 0, purchasesPerMinute: 1 }),
  Object.freeze({ id: "speed-income-space", label: "Speed → Income → Space", order: Object.freeze(["speed", "income", "space"]), reserveSpaceFraction: 0, purchasesPerMinute: 1 }),
  Object.freeze({ id: "income-speed-tap-space", label: "Income → Speed → Tap → Space", order: Object.freeze(["income", "speed", "tap", "space"]), reserveSpaceFraction: 0, purchasesPerMinute: 1 }),
  Object.freeze({ id: "income-speed-space-tap", label: "Income → Speed → Space → Tap", order: Object.freeze(["income", "speed", "space", "tap"]), reserveSpaceFraction: 0, purchasesPerMinute: 1 }),
  Object.freeze({ id: "income-speed-space-slow", label: "Income → Speed → Space (0.25 purchases/min)", order: Object.freeze(["income", "speed", "space"]), reserveSpaceFraction: 0.5, purchasesPerMinute: 0.25 }),
  Object.freeze({ id: "income-speed-space-fast", label: "Income → Speed → Space (2 purchases/min)", order: Object.freeze(["income", "speed", "space"]), reserveSpaceFraction: 0.5, purchasesPerMinute: 2 })
]);

export const SPACE_CURRENCY_PRIORITY_EXPANSIONS = Object.freeze([
  Object.freeze({ id: "no-expansion", label: "No Dust expansion", policy: null }),
  Object.freeze({ id: "dust-space-25", label: "25 Dust fixed", policy: Object.freeze({ costDust: 25, costGrowth: 1 }) })
]);

export const SPACE_CURRENCY_PRIORITY_EXTENSION_DEPTHS = Object.freeze([0, 4]);

const PROFILE_BY_KEY = new Map(LONG_HORIZON_PROFILES.map(profile => [profile.key, profile]));
const UPGRADE_IDS = Object.freeze(Object.keys(CURRENT_RULES.upgrades));
const roundDifference = (left, right) => Number((left - right).toFixed(2));

function validateUniqueKeys(values, allowed, label) {
  if (!Array.isArray(values) || values.length === 0
    || values.some(value => typeof value !== "string" || !allowed.includes(value))
    || new Set(values).size !== values.length) {
    throw new RangeError(label + " must contain unique supported values.");
  }
}

function validateStrategies(strategies) {
  if (!Array.isArray(strategies) || strategies.length === 0
    || strategies.some(strategy => !strategy || typeof strategy.id !== "string" || !strategy.id
      || typeof strategy.label !== "string" || !strategy.label
      || !Array.isArray(strategy.order)
      || new Set(strategy.order).size !== strategy.order.length
      || strategy.order.some(id => !UPGRADE_IDS.includes(id))
      || !Number.isFinite(strategy.purchasesPerMinute) || strategy.purchasesPerMinute < 0
      || (strategy.purchasesPerMinute === 0 && strategy.order.length > 0)
      || !Number.isFinite(strategy.reserveSpaceFraction ?? 0)
      || (strategy.reserveSpaceFraction ?? 0) < 0
      || (strategy.reserveSpaceFraction ?? 0) > 1
      || ((strategy.reserveSpaceFraction ?? 0) > 0 && !strategy.order.includes("space")))) {
    throw new RangeError("Purchase strategies require unique supported orders, valid rates, and a 0–1 Space reserve used only when Space is in the order.");
  }
  if (new Set(strategies.map(strategy => strategy.id)).size !== strategies.length) {
    throw new RangeError("Purchase strategy ids must be unique.");
  }
}

function validateExpansionCandidates(candidates) {
  if (!Array.isArray(candidates) || candidates.length < 2
    || candidates.filter(candidate => candidate?.id === "no-expansion").length !== 1
    || candidates.some(candidate => !candidate || typeof candidate.id !== "string"
      || typeof candidate.label !== "string"
      || (candidate.policy !== null && (!Number.isInteger(candidate.policy.costDust) || candidate.policy.costDust < 1
        || !Number.isFinite(candidate.policy.costGrowth ?? 1)
        || (candidate.policy.costGrowth ?? 1) < 1
        || (candidate.policy.costGrowth ?? 1) > 4)))
    || new Set(candidates.map(candidate => candidate.id)).size !== candidates.length) {
    throw new RangeError("Expansion candidates must include one control and valid fixed or escalating Dust costs.");
  }
}

export function getFurthestDiscoveredGem(firstDiscoveryMinutes, gemDefinitions) {
  if (!firstDiscoveryMinutes || typeof firstDiscoveryMinutes !== "object"
    || Array.isArray(firstDiscoveryMinutes) || !Array.isArray(gemDefinitions)) {
    throw new TypeError("Furthest-gem discovery requires a milestone object and an ordered gem catalog.");
  }
  for (let index = gemDefinitions.length - 1; index >= 0; index--) {
    const name = gemDefinitions[index]?.name;
    if (typeof name !== "string" || !Object.hasOwn(firstDiscoveryMinutes, name)) continue;
    const minute = firstDiscoveryMinutes[name];
    if (!Number.isFinite(minute) || minute < 0) {
      throw new RangeError("Discovery time for " + name + " must be a finite non-negative number.");
    }
    return { name, minute };
  }
  return { name: "None", minute: null };
}

function summarize(result, profile, strategy, extensionDepth, expansion, gemDefinitions) {
  const purchaseCounts = Object.fromEntries(UPGRADE_IDS.map(id => [id, 0]));
  const coinsSpentByUpgrade = Object.fromEntries(UPGRADE_IDS.map(id => [id, 0]));
  const purchaseMinutesByUpgrade = Object.fromEntries(UPGRADE_IDS.map(id => [id, []]));

  for (const event of result.purchaseEvents) {
    purchaseCounts[event.upgrade]++;
    coinsSpentByUpgrade[event.upgrade] += event.cost;
    purchaseMinutesByUpgrade[event.upgrade].push({
      minute: event.minute,
      level: event.level,
      cost: event.cost,
      balanceAfterPurchase: event.balance
    });
  }

  const firstPurchaseMinutes = Object.fromEntries(UPGRADE_IDS.map(id => [
    id, purchaseMinutesByUpgrade[id][0]?.minute ?? null
  ]));
  const lastPurchaseMinutes = Object.fromEntries(UPGRADE_IDS.map(id => [
    id, purchaseMinutesByUpgrade[id].at(-1)?.minute ?? null
  ]));

  const capEvents = Object.fromEntries(["income", "speed"].map(id => {
    const maxLevel = CURRENT_RULES.upgrades[id].maxLevel;
    const event = result.purchaseEvents.find(item => item.upgrade === id && item.level === maxLevel) ?? null;
    return [id, event];
  }));
  const bothCapsReachedSecond = capEvents.income && capEvents.speed
    ? Math.max(capEvents.income.timeSeconds, capEvents.speed.timeSeconds)
    : null;
  const afterCapsEvents = bothCapsReachedSecond === null
    ? null
    : result.purchaseEvents.filter(event => event.timeSeconds > bothCapsReachedSecond);
  const afterCapsSpendByUpgrade = afterCapsEvents === null
    ? null
    : Object.fromEntries(UPGRADE_IDS.map(id => [
      id,
      afterCapsEvents.filter(event => event.upgrade === id).reduce((total, event) => total + event.cost, 0)
    ]));
  const gemRank = new Map(gemDefinitions.map((gem, index) => [gem.name, index]));
  const furthestDiscovered = getFurthestDiscoveredGem(result.firstDiscoveryMinutes, gemDefinitions);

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
      reserveSpaceFraction: strategy.reserveSpaceFraction ?? 0,
      purchasesPerMinute: strategy.purchasesPerMinute
    },
    expansion: { id: expansion.id, label: expansion.label, policy: expansion.policy },
    progression: {
      highestGemOnBoardAtEnd: result.highestGem,
      highestGemOnBoardAtEndRank: gemRank.get(result.highestGem) ?? -1,
      furthestDiscoveredGem: furthestDiscovered.name,
      furthestDiscoveredGemRank: furthestDiscovered.name === "None" ? -1 : gemRank.get(furthestDiscovered.name),
      furthestDiscoveredMinute: furthestDiscovered.minute,
      lastProgressMinute: result.lastProgressMinute,
      activeMinutesSinceLastProgress: result.activeMinutesSinceLastProgress,
      firstRubyMinute: result.firstDiscoveryMinutes.Ruby ?? null,
      firstDiscoveryMinutes: result.firstDiscoveryMinutes
    },
    board: {
      occupied: result.occupied,
      maxOccupancy: result.maxOccupancy,
      capacity: result.capacity,
      boardFullMinutes: result.boardFullMinutes,
      blockedFullMinutes: result.blockedFullMinutes,
      firstBlockedFullMinute: result.firstBlockedFullMinute,
      maxBlockedFullStreakMinutes: result.maxBlockedFullStreakMinutes
    },
    dust: {
      generated: result.merges,
      ending: result.dust,
      otherSpent: result.dustSpent,
      expansionCount: result.dustExpansions,
      expansionSpent: result.dustExpansionSpent,
      expansionCostHistory: result.dustExpansionCostHistory,
      accountingDifference: result.merges - result.dust - result.dustSpent - result.dustExpansionSpent
    },
    economy: {
      totalEarned: result.totalEarned,
      totalSpent: result.totalSpent,
      endingCoins: result.coins,
      unusedEarnedShare: result.totalEarned > 0 ? Number((result.coins / result.totalEarned).toFixed(5)) : 0,
      accountingDifference: roundDifference(result.totalEarned - result.totalSpent, result.coins),
      incomePerSecond: result.incomePerSecond,
      nonFiniteDetected: result.nonFiniteDetected,
      upgradeLevels: result.upgradeLevels,
      upgradePurchases: result.upgradePurchases,
      purchaseCounts,
      coinsSpentByUpgrade,
      firstPurchaseMinutes,
      lastPurchaseMinutes,
      purchaseMinutesByUpgrade,
      incomeCappedMinute: capEvents.income?.minute ?? null,
      speedCappedMinute: capEvents.speed?.minute ?? null,
      bothIncomeAndSpeedCappedMinute: bothCapsReachedSecond === null ? null : Number((bothCapsReachedSecond / 60).toFixed(2)),
      coinsSpentAfterIncomeAndSpeedCapped: afterCapsEvents === null
        ? null
        : afterCapsEvents.reduce((total, event) => total + event.cost, 0),
      spendingAfterIncomeAndSpeedCappedByUpgrade: afterCapsSpendByUpgrade,
      purchasesAfterIncomeAndSpeedCapped: afterCapsEvents?.map(event => ({
        minute: event.minute,
        upgrade: event.upgrade,
        level: event.level,
        cost: event.cost,
        balanceAfterPurchase: event.balance
      })) ?? null,
      firstAllUpgradesMaxedMinute: result.firstAllUpgradesMaxedMinute,
      allUpgradesMaxed: result.allUpgradesMaxed,
      nextUpgradeCosts: result.nextUpgradeCosts
    }
  };
}

function compareScenario(control, candidate) {
  const upgradeLevelChanges = Object.fromEntries(UPGRADE_IDS.map(id => [
    id, candidate.economy.upgradeLevels[id] - control.economy.upgradeLevels[id]
  ]));
  const postCapSpendDifference = control.economy.coinsSpentAfterIncomeAndSpeedCapped === null
    || candidate.economy.coinsSpentAfterIncomeAndSpeedCapped === null
    ? null
    : candidate.economy.coinsSpentAfterIncomeAndSpeedCapped - control.economy.coinsSpentAfterIncomeAndSpeedCapped;

  return {
    highestGemOnBoardAtEndBefore: control.progression.highestGemOnBoardAtEnd,
    highestGemOnBoardAtEndAfter: candidate.progression.highestGemOnBoardAtEnd,
    furthestDiscoveredGemBefore: control.progression.furthestDiscoveredGem,
    furthestDiscoveredGemAfter: candidate.progression.furthestDiscoveredGem,
    progressionRankDifference: candidate.progression.furthestDiscoveredGemRank
      - control.progression.furthestDiscoveredGemRank,
    firstRubyMinuteDifference: control.progression.firstRubyMinute === null
      || candidate.progression.firstRubyMinute === null
      ? null
      : roundDifference(candidate.progression.firstRubyMinute, control.progression.firstRubyMinute),
    blockedFullMinutesReduction: roundDifference(control.board.blockedFullMinutes, candidate.board.blockedFullMinutes),
    capacityDifference: candidate.board.capacity - control.board.capacity,
    expansionCount: candidate.dust.expansionCount,
    dustSpent: candidate.dust.expansionSpent,
    coinsEarnedDifference: roundDifference(candidate.economy.totalEarned, control.economy.totalEarned),
    coinsSpentDifference: roundDifference(candidate.economy.totalSpent, control.economy.totalSpent),
    endingCoinsDifference: roundDifference(candidate.economy.endingCoins, control.economy.endingCoins),
    postCapSpendDifference,
    upgradeLevelChanges
  };
}

export function createSpaceCurrencyPriorityReport({
  days = 30,
  profileKeys = SPACE_CURRENCY_PRIORITY_PROFILE_KEYS,
  strategies = SPACE_CURRENCY_PRIORITY_STRATEGIES,
  expansionCandidates = SPACE_CURRENCY_PRIORITY_EXPANSIONS,
  extensionDepths = SPACE_CURRENCY_PRIORITY_EXTENSION_DEPTHS
} = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Research days must be an integer from 1 to 60.");
  }
  validateUniqueKeys(profileKeys, SPACE_CURRENCY_PRIORITY_PROFILE_KEYS, "Profile keys");
  validateStrategies(strategies);
  validateExpansionCandidates(expansionCandidates);
  if (!Array.isArray(extensionDepths) || extensionDepths.length === 0
    || extensionDepths.some(depth => !SPACE_CURRENCY_PRIORITY_EXTENSION_DEPTHS.includes(depth))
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
            purchasePolicy: {
              order: strategy.order,
              reserveSpaceFraction: strategy.reserveSpaceFraction ?? 0,
              purchasesPerMinute: strategy.purchasesPerMinute
            },
            dustExpansionPolicy: expansion.policy
          });
          const summary = summarize(result, profile, strategy, extensionDepth, expansion, catalog.gemDefinitions);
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
      name: "Space purchase priority, partial Space reserve, and Crystal Dust expansion",
      algorithm: "Crosses three casual daily-session profiles, 12 purchase priority/reserve/rate strategies, no-expansion and fixed-25-Dust controls, and current/+4 research gem catalogs over the same deterministic horizon.",
      days,
      profileKeys: [...profileKeys],
      strategies: strategies.map(strategy => ({
        id: strategy.id,
        label: strategy.label,
        order: [...strategy.order],
        reserveSpaceFraction: strategy.reserveSpaceFraction ?? 0,
        purchasesPerMinute: strategy.purchasesPerMinute
      })),
      expansionCandidates: expansionCandidates.map(candidate => ({
        id: candidate.id, label: candidate.label, policy: candidate.policy
      })),
      extensionDepths: [...extensionDepths],
      catalogs: catalogSnapshots,
      expectedSimulationCount: profileKeys.length * strategies.length * expansionCandidates.length * extensionDepths.length,
      economyFingerprintSha256: createHash("sha256").update(JSON.stringify(CURRENT_RULES)).digest("hex"),
      liveEconomyMutated: false,
      liveGemDataMutated: false,
      playerFacingBehaviourChanged: false,
      purchaseRulesMutated: false,
      simulatorPolicyMutated: false
    },
    results,
    comparisons
  };
}

export function formatSpaceCurrencyPriorityReport(report) {
  const lines = [
    "# Merge Gems Space-purchase and currency-management research",
    "",
    "Research-only. Existing simulator purchase policies are varied; no live purchase behavior or game economy is changed.",
    "",
    "| Catalog | Profile | Purchase strategy | Dust expansion | Furthest discovered | Highest gem on end board | Discovery min | Ruby min | Blocked min | Capacity | Space | Speed | Income | Tap | Coins earned | Coins spent | Ending coins | Dust generated | Dust spent | Post-cap spend |",
    "| ---: | --- | --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
  ];

  for (const row of report.results) {
    lines.push("| +" + row.extensionDepth
      + " | " + row.profile.key
      + " | " + row.strategy.label
      + " | " + row.expansion.id
      + " | " + row.progression.furthestDiscoveredGem
      + " | " + row.progression.highestGemOnBoardAtEnd
      + " | " + (row.progression.furthestDiscoveredMinute ?? "—")
      + " | " + (row.progression.firstRubyMinute ?? "—")
      + " | " + row.board.blockedFullMinutes
      + " | " + row.board.capacity
      + " | " + row.economy.upgradeLevels.space
      + " | " + row.economy.upgradeLevels.speed
      + " | " + row.economy.upgradeLevels.income
      + " | " + row.economy.upgradeLevels.tap
      + " | " + row.economy.totalEarned
      + " | " + row.economy.totalSpent
      + " | " + row.economy.endingCoins
      + " | " + row.dust.generated
      + " | " + (row.dust.otherSpent + row.dust.expansionSpent)
      + " | " + (row.economy.coinsSpentAfterIncomeAndSpeedCapped ?? "n/a") + " |");
  }

  lines.push(
    "",
    "## Interpretation",
    "",
    "- Compare expansion candidates only with the no-expansion control for the same catalog, profile, and purchase strategy.",
    "- Furthest discovered is derived from the ordered catalog and historical firstDiscoveryMinutes; highest gem on the end board is a separate end-state measure and can be lower.",
    "- The Space reserve holds back a fraction of the next paid Space-upgrade price from non-Space purchases; it is not a new wallet or a live feature.",
    "- Purchase cadence is the simulator's purchase-decision rate. The order decides which affordable upgrade is bought at each decision.",
    "- Per-upgrade purchase times and costs are retained in the JSON report, including purchases after Income and Speed are capped.",
    "- Crystal Dust generation is counted from merges; Dust spent includes both expansion and any other simulator Dust spending.",
    "- Tap is the existing upgrade used to test whether another current upgrade can absorb currency after Income and Speed are capped. No hypothetical currency sink is implemented.",
    "- This is a deterministic interaction-model experiment, not player telemetry or approval to change live game behavior."
  );

  return lines.join("\n") + "\n";
}

function parseArguments(args) {
  const options = { days: 30, out: "space-currency-priority-research.json", json: false, help: false };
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
    console.log("Usage: node tools/economy-space-currency-priority-research.mjs [--days 30] [--out report.json] [--json]");
    return;
  }
  const report = createSpaceCurrencyPriorityReport({ days: options.days });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatSpaceCurrencyPriorityReport(report));
  console.log("\nSaved Space-purchase and currency-priority report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
