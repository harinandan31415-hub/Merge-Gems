#!/usr/bin/env node
/**
 * Research-only study of partial paid Space investment combined with
 * Crystal-Dust-funded capacity expansion.
 *
 * Purchase level caps are opt-in simulator policy controls. They do not change
 * live upgrade definitions, pricing, purchase rules, or player-facing behavior.
 */
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildProgressionGemCatalog } from "./economy-progression-research.mjs";
import { CURRENT_RULES, simulateScenario } from "./economy-sim.mjs";
import { LONG_HORIZON_PROFILES } from "./economy-long-horizon.mjs";

export const SPACE_TIER_CAP_PROFILE_KEYS = Object.freeze([
  "dailyCasual",
  "dailyCasual15",
  "dailyCasual30"
]);

export const SPACE_TIER_CAP_VALUES = Object.freeze([0, 1, 2, 4, 6, 8]);

export const SPACE_TIER_CAP_STRATEGIES = Object.freeze([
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
  }),
  Object.freeze({
    id: "speed-income-space",
    label: "Speed → Income → Space",
    order: Object.freeze(["speed", "income", "space"]),
    purchasesPerMinute: 1
  })
]);

export const SPACE_TIER_CAP_EXPANSIONS = Object.freeze([
  Object.freeze({ id: "no-expansion", label: "No Dust expansion", policy: null }),
  Object.freeze({
    id: "dust-space-25",
    label: "25 Dust fixed",
    policy: Object.freeze({ costDust: 25, costGrowth: 1 })
  })
]);

export const SPACE_TIER_CAP_EXTENSION_DEPTHS = Object.freeze([0, 4]);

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

function validateSpaceCaps(spaceCaps) {
  if (!Array.isArray(spaceCaps) || spaceCaps.length === 0
    || spaceCaps.some(level => !Number.isInteger(level)
      || level < 0
      || level > CURRENT_RULES.upgrades.space.maxLevel)
    || new Set(spaceCaps).size !== spaceCaps.length) {
    throw new RangeError("Space level caps must be unique integers from 0 to " + CURRENT_RULES.upgrades.space.maxLevel + ".");
  }
}

function validateStrategies(strategies) {
  if (!Array.isArray(strategies) || strategies.length === 0
    || strategies.some(strategy => !strategy || typeof strategy.id !== "string" || !strategy.id
      || typeof strategy.label !== "string" || !strategy.label
      || !Array.isArray(strategy.order)
      || new Set(strategy.order).size !== strategy.order.length
      || strategy.order.some(id => !UPGRADE_IDS.includes(id))
      || !strategy.order.includes("space")
      || !Number.isFinite(strategy.purchasesPerMinute)
      || strategy.purchasesPerMinute <= 0)) {
    throw new RangeError("Purchase strategies require unique supported upgrade orders containing Space and a positive finite purchase rate.");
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

function summarize(result, profile, strategy, spaceCap, extensionDepth, expansion, gemDefinitions) {
  const purchaseCounts = Object.fromEntries(UPGRADE_IDS.map(id => [id, 0]));
  const coinsSpentByUpgrade = Object.fromEntries(UPGRADE_IDS.map(id => [id, 0]));
  const purchaseEventsByUpgrade = Object.fromEntries(UPGRADE_IDS.map(id => [id, []]));

  for (const event of result.purchaseEvents) {
    purchaseCounts[event.upgrade]++;
    coinsSpentByUpgrade[event.upgrade] += event.cost;
    purchaseEventsByUpgrade[event.upgrade].push({
      minute: event.minute,
      level: event.level,
      cost: event.cost,
      balanceAfterPurchase: event.balance
    });
  }

  const firstPurchaseMinutes = Object.fromEntries(UPGRADE_IDS.map(id => [
    id, purchaseEventsByUpgrade[id][0]?.minute ?? null
  ]));
  const lastPurchaseMinutes = Object.fromEntries(UPGRADE_IDS.map(id => [
    id, purchaseEventsByUpgrade[id].at(-1)?.minute ?? null
  ]));

  const capEvents = Object.fromEntries(["income", "speed"].map(id => {
    const maxLevel = CURRENT_RULES.upgrades[id].maxLevel;
    return [id, result.purchaseEvents.find(event => event.upgrade === id && event.level === maxLevel) ?? null];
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
      afterCapsEvents.filter(event => event.upgrade === id).reduce((sum, event) => sum + event.cost, 0)
    ]));
  const gemRank = new Map(gemDefinitions.map((gem, index) => [gem.name, index]));
  const furthestDiscovered = getFurthestDiscoveredGem(result.firstDiscoveryMinutes, gemDefinitions);

  return {
    id: [extensionDepth, strategy.id, spaceCap, profile.key, expansion.id].join("|"),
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
    spaceLevelCap: spaceCap,
    expansion: { id: expansion.id, label: expansion.label, policy: expansion.policy },
    progression: {
      highestGemOnBoardAtEnd: result.highestGem,
      highestGemOnBoardAtEndRank: gemRank.get(result.highestGem) ?? -1,
      furthestDiscoveredGem: furthestDiscovered.name,
      furthestDiscoveredGemRank: furthestDiscovered.name === "None" ? -1 : gemRank.get(furthestDiscovered.name),
      furthestDiscoveredMinute: furthestDiscovered.minute,
      firstRubyMinute: result.firstDiscoveryMinutes.Ruby ?? null,
      firstDiscoveryMinutes: result.firstDiscoveryMinutes,
      lastProgressMinute: result.lastProgressMinute,
      activeMinutesSinceLastProgress: result.activeMinutesSinceLastProgress
    },
    board: {
      occupied: result.occupied,
      maxOccupancy: result.maxOccupancy,
      capacity: result.capacity,
      paidSpaceCapacity: CURRENT_RULES.startingCapacity + result.upgradeLevels.space,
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
      purchaseEventsByUpgrade,
      incomeCappedMinute: capEvents.income?.minute ?? null,
      speedCappedMinute: capEvents.speed?.minute ?? null,
      bothIncomeAndSpeedCappedMinute: bothCapsReachedSecond === null
        ? null
        : Number((bothCapsReachedSecond / 60).toFixed(2)),
      spendingAfterIncomeAndSpeedCappedByUpgrade: afterCapsSpendByUpgrade,
      coinsSpentAfterIncomeAndSpeedCapped: afterCapsEvents === null
        ? null
        : afterCapsEvents.reduce((sum, event) => sum + event.cost, 0),
      firstAllUpgradesMaxedMinute: result.firstAllUpgradesMaxedMinute,
      allUpgradesMaxed: result.allUpgradesMaxed,
      nextUpgradeCosts: result.nextUpgradeCosts
    }
  };
}

function compareScenario(control, candidate) {
  return {
    highestGemOnBoardAtEndBefore: control.progression.highestGemOnBoardAtEnd,
    highestGemOnBoardAtEndAfter: candidate.progression.highestGemOnBoardAtEnd,
    furthestDiscoveredGemBefore: control.progression.furthestDiscoveredGem,
    furthestDiscoveredGemAfter: candidate.progression.furthestDiscoveredGem,
    progressionRankDifference: candidate.progression.furthestDiscoveredGemRank
      - control.progression.furthestDiscoveredGemRank,
    furthestDiscoveryMinuteDifference: control.progression.furthestDiscoveredMinute === null
      || candidate.progression.furthestDiscoveredMinute === null
      ? null
      : roundDifference(candidate.progression.furthestDiscoveredMinute, control.progression.furthestDiscoveredMinute),
    firstRubyMinuteDifference: control.progression.firstRubyMinute === null
      || candidate.progression.firstRubyMinute === null
      ? null
      : roundDifference(candidate.progression.firstRubyMinute, control.progression.firstRubyMinute),
    blockedFullMinutesReduction: roundDifference(control.board.blockedFullMinutes, candidate.board.blockedFullMinutes),
    capacityDifference: candidate.board.capacity - control.board.capacity,
    dustExpansionCount: candidate.dust.expansionCount,
    dustSpent: candidate.dust.expansionSpent,
    coinsEarnedDifference: roundDifference(candidate.economy.totalEarned, control.economy.totalEarned),
    coinsSpentDifference: roundDifference(candidate.economy.totalSpent, control.economy.totalSpent),
    endingCoinsDifference: roundDifference(candidate.economy.endingCoins, control.economy.endingCoins),
    upgradeLevelChanges: Object.fromEntries(UPGRADE_IDS.map(id => [
      id,
      candidate.economy.upgradeLevels[id] - control.economy.upgradeLevels[id]
    ]))
  };
}

export function createSpaceTierCapReport({
  days = 30,
  profileKeys = SPACE_TIER_CAP_PROFILE_KEYS,
  strategies = SPACE_TIER_CAP_STRATEGIES,
  spaceCaps = SPACE_TIER_CAP_VALUES,
  expansionCandidates = SPACE_TIER_CAP_EXPANSIONS,
  extensionDepths = SPACE_TIER_CAP_EXTENSION_DEPTHS
} = {}) {
  if (!Number.isInteger(days) || days < 1 || days > 60) {
    throw new RangeError("Research days must be an integer from 1 to 60.");
  }
  validateUniqueKeys(profileKeys, SPACE_TIER_CAP_PROFILE_KEYS, "Profile keys");
  validateStrategies(strategies);
  validateSpaceCaps(spaceCaps);
  validateExpansionCandidates(expansionCandidates);
  if (!Array.isArray(extensionDepths) || extensionDepths.length === 0
    || extensionDepths.some(depth => !SPACE_TIER_CAP_EXTENSION_DEPTHS.includes(depth))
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
      for (const spaceCap of spaceCaps) {
        for (const key of profileKeys) {
          const profile = PROFILE_BY_KEY.get(key);
          const hours = profile.duration === "days" ? days * 24 : profile.hours;
          const pairedResults = [];

          for (const expansion of expansionCandidates) {
            const result = simulateScenario({
              ...profile,
              hours,
              name: profile.name + " / " + strategy.id + " / Space cap " + spaceCap + " / " + expansion.id,
              gemDefinitions: catalog.gemDefinitions,
              purchasePolicy: {
                order: strategy.order,
                purchasesPerMinute: strategy.purchasesPerMinute,
                maxLevels: { space: spaceCap }
              },
              dustExpansionPolicy: expansion.policy
            });
            const summary = summarize(result, profile, strategy, spaceCap, extensionDepth, expansion, catalog.gemDefinitions);
            results.push(summary);
            pairedResults.push(summary);
          }

          const control = pairedResults.find(item => item.expansion.id === "no-expansion");
          for (const candidate of pairedResults.filter(item => item.expansion.id !== "no-expansion")) {
            comparisons[candidate.id] = compareScenario(control, candidate);
          }
        }
      }
    }
  }

  return {
    schemaVersion: 1,
    experiment: {
      name: "Partial paid Space levels × Crystal Dust capacity expansion",
      algorithm: "Crosses six paid Space upgrade-level caps, three existing purchase priorities, three casual daily-session profiles, no-expansion/fixed-25-Dust policies, and current/+4 research gem catalogs over identical deterministic 30-day horizons.",
      days,
      profileKeys: [...profileKeys],
      strategies: strategies.map(strategy => ({
        id: strategy.id,
        label: strategy.label,
        order: [...strategy.order],
        purchasesPerMinute: strategy.purchasesPerMinute
      })),
      spaceCaps: [...spaceCaps],
      expansions: expansionCandidates.map(candidate => ({
        id: candidate.id,
        label: candidate.label,
        policy: candidate.policy
      })),
      extensionDepths: [...extensionDepths],
      catalogs: catalogSnapshots,
      expectedSimulationCount: profileKeys.length * strategies.length * spaceCaps.length
        * expansionCandidates.length * extensionDepths.length,
      economyFingerprintSha256: createHash("sha256").update(JSON.stringify(CURRENT_RULES)).digest("hex"),
      liveEconomyMutated: false,
      liveGemDataMutated: false,
      playerFacingBehaviourChanged: false,
      purchaseRulesMutated: false,
      simulatorPolicyMutated: false,
      purchaseLevelCapsAreResearchOnly: true
    },
    results,
    comparisons
  };
}

export function formatSpaceTierCapReport(report) {
  const lines = [
    "# Merge Gems partial Space-level and Crystal Dust expansion research",
    "",
    "Research-only. The optional Space purchase-level cap is a simulator control; no live upgrade or purchase behavior is changed.",
    "",
    "| Catalog | Profile | Priority | Paid Space cap | Dust policy | Furthest discovered | Highest gem on end board | Discovery min | Ruby min | Blocked min | Capacity | Paid Space levels | Space coins spent | Coins earned | Coins spent | Ending coins | Dust spent |",
    "| ---: | --- | --- | ---: | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |"
  ];

  for (const row of report.results) {
    lines.push("| +" + row.extensionDepth
      + " | " + row.profile.key
      + " | " + row.strategy.id
      + " | " + row.spaceLevelCap
      + " | " + row.expansion.id
      + " | " + row.progression.furthestDiscoveredGem
      + " | " + row.progression.highestGemOnBoardAtEnd
      + " | " + (row.progression.furthestDiscoveredMinute ?? "—")
      + " | " + (row.progression.firstRubyMinute ?? "—")
      + " | " + row.board.blockedFullMinutes
      + " | " + row.board.capacity
      + " | " + row.economy.upgradeLevels.space
      + " | " + row.economy.coinsSpentByUpgrade.space
      + " | " + row.economy.totalEarned
      + " | " + row.economy.totalSpent
      + " | " + row.economy.endingCoins
      + " | " + (row.dust.otherSpent + row.dust.expansionSpent) + " |");
  }

  lines.push(
    "",
    "## Interpretation",
    "",
    "- Compare Dust expansion only with the no-expansion control for the same catalog, profile, purchase priority, and paid Space cap.",
    "- A paid Space cap is a maximum upgrade level, not a price change. A cap of 0 defers paid Space; a cap of 8 permits the existing full 16-cell upgrade path.",
    "- Dust expansion can add capacity beyond the paid Space level cap when a full board has no mergeable pair and sufficient Dust is available.",
    "- Furthest discovered is derived from the ordered catalog and historical firstDiscoveryMinutes; highest gem on the end board is a separate end-state measure and can be lower.",
    "- Purchase order, per-upgrade costs/times, post-Income/Speed-cap spending, coin balances, Dust balances, historical progression milestones, and board pressure are retained in the JSON report.",
    "- This is a deterministic simulator study, not player telemetry or a recommendation to change live economy rules."
  );

  return lines.join("\n") + "\n";
}

function parseArguments(args) {
  const options = { days: 30, out: "space-tier-cap-research.json", json: false, help: false };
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
    console.log("Usage: node tools/economy-space-tier-cap-research.mjs [--days 30] [--out report.json] [--json]");
    return;
  }
  const report = createSpaceTierCapReport({ days: options.days });
  const outputPath = resolve(options.out);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, JSON.stringify(report, null, 2) + "\n", "utf8");
  console.log(options.json ? JSON.stringify(report, null, 2) : formatSpaceTierCapReport(report));
  console.log("\nSaved partial Space-level research report: " + outputPath);
}

if (process.argv[1] && resolve(fileURLToPath(import.meta.url)) === resolve(process.argv[1])) {
  main().catch(error => {
    console.error(error);
    process.exitCode = 1;
  });
}
