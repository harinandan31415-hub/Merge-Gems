#!/usr/bin/env node
/**
 * Deterministic, dependency-free economy simulator for Merge Gems.
 *
 * Usage:
 *   node tools/economy-sim.mjs
 *   node tools/economy-sim.mjs --hours 8 --json
 *
 * This models economic/game rules, not animation timing. Active players are
 * assumed to open every available crate and merge every available pair as
 * soon as possible. This is an explicit optimistic interaction bound.
 */
import { GEMS, STARTING_GEM } from "../src/js/data/gems.js";
import { ECONOMY, UPGRADES } from "../src/js/data/economy.js";
import { buyUpgrade as applyUpgrade, getUpgradeCost } from "../src/js/core/economy.js";

export const CURRENT_RULES = Object.freeze({ ...ECONOMY, upgrades: UPGRADES });

function createGemCatalog(gemDefinitions = GEMS, startingGem = STARTING_GEM) {
  if (!Array.isArray(gemDefinitions) || gemDefinitions.length === 0) {
    throw new TypeError("Gem definitions must be a non-empty array.");
  }
  const gemById = new Map();
  for (const gem of gemDefinitions) {
    if (!gem || typeof gem.id !== "string" || !gem.id
      || typeof gem.name !== "string" || !gem.name
      || !Number.isFinite(gem.coinsPerSecond) || gem.coinsPerSecond < 0
      || !(gem.mergeInto === null || typeof gem.mergeInto === "string")) {
      throw new TypeError("Every gem needs an id, name, finite non-negative income, and a merge target or null.");
    }
    if (gemById.has(gem.id)) throw new RangeError("Gem ids must be unique.");
    gemById.set(gem.id, gem);
  }
  if (!gemById.has(startingGem)) throw new RangeError("The starting gem must exist in the gem catalog.");
  for (const gem of gemDefinitions) {
    if (gem.mergeInto !== null && !gemById.has(gem.mergeInto)) {
      throw new RangeError("Unknown merge target for " + gem.id + ": " + gem.mergeInto);
    }
    const visited = new Set([gem.id]);
    let next = gem.mergeInto;
    while (next !== null) {
      if (visited.has(next)) throw new RangeError("Gem merge progression must not contain cycles.");
      visited.add(next);
      next = gemById.get(next).mergeInto;
    }
  }
  return {
    gemDefinitions,
    gemById,
    gemIndex: new Map(gemDefinitions.map((gem, index) => [gem.id, index])),
    startingGem
  };
}

function catalogIncome(cells, multiplier, gemById) {
  let total = 0;
  for (const item of cells) {
    if (!item || item.type === "crate") continue;
    total += gemById.get(item.type)?.coinsPerSecond ?? 0;
  }
  return total * multiplier;
}

const DEFAULT_GEM_CATALOG = createGemCatalog();
export const CHECKPOINT_MINUTES = Object.freeze([5, 15, 30, 60, 120, 240, 480, 1440, 4320, 10080, 20160, 43200]);
const round = (value, digits = 2) => Number(value.toFixed(digits));
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function getDustExpansionCost(costDust, costGrowth = 1, expansionsBought = 0) {
  if (!Number.isInteger(costDust) || costDust < 1
    || !Number.isFinite(costGrowth) || costGrowth < 1 || costGrowth > 4
    || !Number.isInteger(expansionsBought) || expansionsBought < 0) {
    throw new RangeError("Dust expansion cost requires a positive integer base, growth from 1 to 4, and a non-negative integer expansion count.");
  }
  return Math.ceil(costDust * costGrowth ** expansionsBought);
}

export function upgradeCost(rules, id, level) {
  return getUpgradeCost(id, level, rules.upgrades);
}

export function boardIncome(cells, multiplier = 1, gemDefinitions = GEMS) {
  const catalog = createGemCatalog(gemDefinitions, gemDefinitions[0]?.id ?? STARTING_GEM);
  return catalogIncome(cells, multiplier, catalog.gemById);
}

export function mergeAllPairs(cells, gemDefinitions = GEMS) {
  const catalog = createGemCatalog(gemDefinitions, gemDefinitions[0]?.id ?? STARTING_GEM);
  const board = cells.map(cell => cell ? { ...cell } : null);
  let merges = 0;
  let changed = true;
  while (changed) {
    changed = false;
    for (const gem of catalog.gemDefinitions) {
      if (!gem.mergeInto) continue;
      const pair = [];
      for (let index = 0; index < board.length; index++) {
        if (board[index]?.type === gem.id) pair.push(index);
        if (pair.length === 2) break;
      }
      if (pair.length === 2) {
        board[pair[0]] = null;
        board[pair[1]] = { type: gem.mergeInto };
        merges++;
        changed = true;
        break;
      }
    }
  }
  return { cells: board.filter(Boolean), merges };
}

function createScenarioState(rules) {
  return {
    timeSeconds: 0,
    coins: 0,
    peakCoins: 0,
    peakCoinsAtSecond: 0,
    totalEarned: 0,
    totalSpent: 0,
    dust: 0,
    dustSpent: 0,
    dustExpansionSpent: 0,
    dustExpansions: 0,
    dustExpansionCostHistory: [],
    lastDustExpansionSecond: null,
    maxCapacity: rules.maxCapacity,
    recycledGems: 0,
    recycledGemCounts: {},
    lastBoardRecoverySecond: null,
    cells: [],
    capacity: rules.startingCapacity,
    crateProgressMs: 0,
    crateInterval: rules.baseCrateIntervalMs,
    clickPower: rules.startingClickPower,
    incomeMultiplier: rules.incomeMultiplierStart,
    upgradeLevels: { speed: 0, tap: 0, income: 0, space: 0 },
    upgradePurchases: { speed: 0, tap: 0, income: 0, space: 0 },
    selectedGem: null,
    actionFraction: 0,
    boardActions: 0,
    cratesSpawned: 0,
    cratesOpened: 0,
    merges: 0,
    maxOccupancy: 0,
    boardFullSeconds: 0,
    blockedFullSeconds: 0,
    blockedFullStreakSeconds: 0,
    maxBlockedFullStreakSeconds: 0,
    firstBlockedFullSecond: null,
    milestones: {},
    checkpoints: [],
    nonFiniteDetected: false,
    incomeMultiplierCapReached: false,
    purchaseEvents: [],
    purchasePolicyReserveSkips: 0,
    adaptivePolicyDecisionCount: 0,
    adaptivePolicyModeSwitches: 0,
    adaptivePolicyLastModeSwitchDecision: 0,
    adaptivePolicyMode: null,
    adaptivePolicyModeCounts: {},
    adaptivePolicyModeSwitchEvents: [],
    sessionCount: 0,
    activeSeconds: 0,
    offlineProcessedSeconds: 0,
    offlineCappedSeconds: 0,
    lastInteractionSecond: null,
    lastBoardProgressSecond: null,
    lastProgressSecond: null,
    lastProgressActiveSeconds: null,
    lastUpgradePurchaseSecond: null,
    firstAllUpgradesMaxedSecond: null
  };
}

function isFull(state) {
  return state.cells.length >= state.capacity;
}

function hasMergeablePair(state, catalog = DEFAULT_GEM_CATALOG) {
  const counts = new Map();
  for (const item of state.cells) {
    if (!item) continue;
    const id = item.type === "crate" ? catalog.startingGem : item.type;
    if (!catalog.gemById.get(id)?.mergeInto) continue;
    const count = (counts.get(id) ?? 0) + 1;
    if (count >= 2) return true;
    counts.set(id, count);
  }
  return false;
}

function openAndMerge(state, catalog) {
  let opened = 0;
  for (const cell of state.cells) {
    if (cell?.type === "crate") {
      cell.type = catalog.startingGem;
      opened++;
    }
  }
  state.cratesOpened += opened;
  if (opened && !state.milestones[catalog.startingGem]) {
    state.milestones[catalog.startingGem] = state.timeSeconds;
  }
  if (opened) {
    state.lastInteractionSecond = state.timeSeconds;
    state.lastBoardProgressSecond = state.timeSeconds;
    state.lastProgressSecond = state.timeSeconds;
    state.lastProgressActiveSeconds = state.activeSeconds;
  }
  const result = mergeAllPairs(state.cells, catalog.gemDefinitions);
  state.cells = result.cells;
  state.merges += result.merges;
  state.dust += result.merges;
  if (result.merges > 0) {
    state.lastInteractionSecond = state.timeSeconds;
    state.lastBoardProgressSecond = state.timeSeconds;
    state.lastProgressSecond = state.timeSeconds;
    state.lastProgressActiveSeconds = state.activeSeconds;
  }
  for (const cell of state.cells) {
    const index = catalog.gemIndex.get(cell.type);
    if (index === undefined) continue;
    for (let level = 1; level <= index; level++) {
      const id = catalog.gemDefinitions[level].id;
      if (!state.milestones[id]) state.milestones[id] = state.timeSeconds;
    }
  }
}

function performBoardAction(state, catalog, reclaimPolicy = null, dustExpansionPolicy = null) {
  // One simulated board click: open the oldest crate first; once no crates
  // remain, select a matching gem (first click) and merge it (second click).
  const crateIndex = state.cells.findIndex(cell => cell?.type === "crate");
  if (crateIndex >= 0) {
    state.cells[crateIndex] = { type: catalog.startingGem };
    state.cratesOpened++;
    state.selectedGem = null;
    if (!state.milestones[catalog.startingGem]) state.milestones[catalog.startingGem] = state.timeSeconds;
    state.lastBoardProgressSecond = state.timeSeconds;
    state.lastProgressSecond = state.timeSeconds;
    state.lastProgressActiveSeconds = state.activeSeconds;
    return "open";
  }

  for (const gem of catalog.gemDefinitions) {
    if (!gem.mergeInto) continue;
    const indices = [];
    for (let index = 0; index < state.cells.length; index++) {
      if (state.cells[index]?.type === gem.id) indices.push(index);
      if (indices.length === 2) break;
    }
    if (indices.length < 2) continue;
    if (state.selectedGem !== gem.id) {
      state.selectedGem = gem.id;
      return "select";
    }

    state.cells[indices[0]] = null;
    state.cells[indices[1]] = { type: gem.mergeInto };
    state.cells = state.cells.filter(Boolean);
    state.selectedGem = null;
    state.merges++;
    state.dust++;
    const nextIndex = catalog.gemIndex.get(gem.mergeInto);
    for (let level = 1; level <= nextIndex; level++) {
      const id = catalog.gemDefinitions[level].id;
      if (!state.milestones[id]) state.milestones[id] = state.timeSeconds;
    }
    state.lastBoardProgressSecond = state.timeSeconds;
    state.lastProgressSecond = state.timeSeconds;
    state.lastProgressActiveSeconds = state.activeSeconds;
    return "merge";
  }
  if (dustExpansionPolicy && isFull(state) && !hasMergeablePair(state, catalog)
    && state.capacity < state.maxCapacity) {
    const cost = getDustExpansionCost(
      dustExpansionPolicy.costDust,
      dustExpansionPolicy.costGrowth,
      state.dustExpansions
    );
    if (state.dust >= cost) {
      state.capacity++;
      state.dust -= cost;
      state.dustExpansionSpent += cost;
      state.dustExpansionCostHistory.push(cost);
      state.dustExpansions++;
      state.lastDustExpansionSecond = state.timeSeconds;
      state.selectedGem = null;
      return "expand";
    }
  }

  if (reclaimPolicy && isFull(state) && !hasMergeablePair(state, catalog)
    && state.dust >= reclaimPolicy.costDust) {
    const candidates = state.cells.map((cell, index) => ({
      index,
      id: cell?.type,
      tier: catalog.gemIndex.get(cell?.type) ?? -1
    })).filter(candidate => candidate.id && candidate.id !== "crate");
    if (candidates.length) {
      const selected = candidates.reduce((best, candidate) => {
        if (!best) return candidate;
        const higher = reclaimPolicy.strategy === "highest-tier";
        return (higher ? candidate.tier > best.tier : candidate.tier < best.tier)
          ? candidate
          : best;
      }, null);
      state.cells.splice(selected.index, 1);
      state.dust -= reclaimPolicy.costDust;
      state.dustSpent += reclaimPolicy.costDust;
      state.recycledGems++;
      state.recycledGemCounts[selected.id] = (state.recycledGemCounts[selected.id] ?? 0) + 1;
      state.lastBoardRecoverySecond = state.timeSeconds;
      state.selectedGem = null;
      return "recycle";
    }
  }
  state.selectedGem = null;
  return "none";
}

function spawnCrate(state, active, catalog) {
  if (isFull(state)) return false;
  state.cells.push({ type: "crate" });
  state.cratesSpawned++;
  if (active) openAndMerge(state, catalog);
  return true;
}

function purchaseUpgrade(state, rules, id) {
  const before = {
    crateInterval: state.crateInterval,
    clickPower: state.clickPower,
    incomeMultiplier: state.incomeMultiplier,
    capacity: state.capacity
  };
  const result = applyUpgrade(state, id, { economy: rules, upgrades: rules.upgrades });
  if (!result.success) return false;
  state.totalSpent += result.cost;
  state.upgradePurchases[id]++;
  state.lastInteractionSecond = state.timeSeconds;
  state.lastUpgradePurchaseSecond = state.timeSeconds;
  state.lastProgressSecond = state.timeSeconds;
  state.lastProgressActiveSeconds = state.activeSeconds;
  const allUpgradesMaxed = Object.entries(rules.upgrades)
    .every(([upgradeId, upgrade]) => (state.upgradeLevels[upgradeId] ?? 0) >= upgrade.maxLevel);
  if (allUpgradesMaxed && state.firstAllUpgradesMaxedSecond === null) {
    state.firstAllUpgradesMaxedSecond = state.timeSeconds;
  }
  const after = {
    crateInterval: state.crateInterval,
    clickPower: state.clickPower,
    incomeMultiplier: state.incomeMultiplier,
    capacity: state.capacity
  };
  state.purchaseEvents.push({
    timeSeconds: state.timeSeconds,
    minute: round(state.timeSeconds / 60, 2),
    minuteExact: round(state.timeSeconds / 60, 4),
    elapsedHours: round(state.timeSeconds / 3600, 4),
    upgrade: id,
    level: result.level,
    cost: result.cost,
    balance: round(state.coins),
    before,
    after
  });
  return true;
}

function getActivity(scenario, second) {
  if (scenario.activity === "continuous") return true;
  if (scenario.activity === "idle") return false;
  const secondsPerDay = 24 * 60 * 60;
  const dayIndex = Math.floor((second - 1) / secondsPerDay);
  const weekday = dayIndex % 7;
  const sessionDays = scenario.sessionDays ?? [0, 1, 2, 3, 4, 5, 6];
  if (!sessionDays.includes(weekday)) return false;
  const secondOfDay = (second - 1) % secondsPerDay;
  const sessionStartSecond = (scenario.sessionStartHour ?? 0) * 60 * 60;
  const sessionEndSecond = sessionStartSecond + scenario.sessionMinutes * 60;
  return secondOfDay >= sessionStartSecond && secondOfDay < sessionEndSecond;
}

function shouldTap(scenario, state, second) {
  if (!scenario.tapsPerMinute) return 0;
  const targetClicks = scenario.tapsPerMinute / 60;
  state.tapFraction = (state.tapFraction ?? 0) + targetClicks;
  const clicks = Math.floor(state.tapFraction + 1e-9);
  state.tapFraction -= clicks;
  return clicks;
}

export function calculateSpaceReserve(rules, spaceLevel, fraction) {
  if (!Number.isFinite(fraction) || fraction < 0 || fraction > 1) {
    throw new RangeError("Space reserve fraction must be between 0 and 1.");
  }
  const spaceUpgrade = rules?.upgrades?.space;
  if (!spaceUpgrade) throw new RangeError("Rules must define the space upgrade.");
  if (!Number.isInteger(spaceLevel) || spaceLevel < 0) {
    throw new RangeError("Space upgrade level must be a non-negative integer.");
  }
  if (fraction === 0 || spaceLevel >= spaceUpgrade.maxLevel) return 0;
  const nextExpansionCost = upgradeCost(rules, "space", spaceLevel);
  return Number.isFinite(nextExpansionCost) ? Math.ceil(nextExpansionCost * fraction) : 0;
}

function validatePurchaseOrder(order, rules, label = "Purchase order") {
  if (!Array.isArray(order)) throw new TypeError(label + " must be an array.");
  if (new Set(order).size !== order.length) throw new RangeError(label + " cannot contain duplicate upgrades.");
  if (order.some(id => !Object.hasOwn(rules.upgrades, id))) throw new RangeError(label + " contains an unknown upgrade.");
  return [...order];
}

function resolvePurchasePolicy({ purchaseOrder, purchasePolicy, purchasesPerMinute }, rules, activityContext = {}) {
  if (purchasePolicy !== null && (typeof purchasePolicy !== "object" || Array.isArray(purchasePolicy))) {
    throw new TypeError("Purchase policy must be an object or null.");
  }
  const order = validatePurchaseOrder(purchasePolicy?.order ?? purchaseOrder, rules);
  const reserveSpaceFraction = purchasePolicy?.reserveSpaceFraction ?? 0;
  if (!Number.isFinite(reserveSpaceFraction) || reserveSpaceFraction < 0 || reserveSpaceFraction > 1) {
    throw new RangeError("Space reserve fraction must be between 0 and 1.");
  }
  const maxLevelsConfig = purchasePolicy?.maxLevels ?? null;
  if (maxLevelsConfig !== null && (typeof maxLevelsConfig !== "object" || Array.isArray(maxLevelsConfig))) {
    throw new TypeError("Purchase level caps must be an object or null.");
  }
  const maxLevels = {};
  for (const [id, level] of Object.entries(maxLevelsConfig ?? {})) {
    const upgrade = rules.upgrades[id];
    if (!upgrade) throw new RangeError("Purchase level caps contain an unknown upgrade: " + id);
    if (!Number.isInteger(level) || level < 0 || level > upgrade.maxLevel) {
      throw new RangeError("Purchase level cap for " + id + " must be an integer between 0 and " + upgrade.maxLevel + ".");
    }
    maxLevels[id] = level;
  }
  const rate = purchasePolicy?.purchasesPerMinute ?? purchasesPerMinute;
  if (!Number.isFinite(rate) || rate < 0) throw new RangeError("Purchases per minute must be a non-negative finite number.");
  let adaptive = null;
  if (purchasePolicy?.adaptive !== undefined && purchasePolicy.adaptive !== null) {
    const config = purchasePolicy.adaptive;
    if (typeof config !== "object" || Array.isArray(config)) throw new TypeError("Adaptive purchase settings must be an object.");
    const occupancyThreshold = config.occupancyThreshold;
    if (!Number.isFinite(occupancyThreshold) || occupancyThreshold <= 0 || occupancyThreshold > 1) {
      throw new RangeError("Adaptive occupancy threshold must be greater than 0 and no greater than 1.");
    }
    const highPressureOrder = validatePurchaseOrder(config.highPressureOrder, rules, "High-pressure purchase order");
    const optionalOrderKeys = ["expansionOrder", "lowFrequencyOrder", "tapIntensiveOrder"];
    const optionalOrders = {};
    for (const key of optionalOrderKeys) {
      if (config[key] !== undefined) optionalOrders[key] = validatePurchaseOrder(config[key], rules, key);
    }
    const contextualModes = [
      "expansionOccupancyThreshold",
      "lowFrequencyWeeklyMinutesThreshold",
      "tapActivityThreshold"
    ].some(key => config[key] !== undefined);
    const stabilityConfigured = config.occupancyHysteresis !== undefined
      || config.minimumModeHoldPurchases !== undefined;
    const contextual = contextualModes || stabilityConfigured;
    if (contextualModes && (!optionalOrders.expansionOrder || !optionalOrders.lowFrequencyOrder || !optionalOrders.tapIntensiveOrder)) {
      throw new TypeError("Contextual priority modes require expansion, low-frequency, and tap-intensive orders.");
    }
    const expansionOccupancyThreshold = config.expansionOccupancyThreshold;
    if (expansionOccupancyThreshold !== undefined
      && (!Number.isFinite(expansionOccupancyThreshold) || expansionOccupancyThreshold <= 0 || expansionOccupancyThreshold > 1)) {
      throw new RangeError("Expansion occupancy threshold must be greater than 0 and no greater than 1.");
    }
    const lowFrequencyWeeklyMinutesThreshold = config.lowFrequencyWeeklyMinutesThreshold;
    if (lowFrequencyWeeklyMinutesThreshold !== undefined
      && (!Number.isFinite(lowFrequencyWeeklyMinutesThreshold) || lowFrequencyWeeklyMinutesThreshold < 0)) {
      throw new RangeError("Low-frequency weekly activity threshold must be non-negative and finite.");
    }
    const tapActivityThreshold = config.tapActivityThreshold;
    if (tapActivityThreshold !== undefined
      && (!Number.isFinite(tapActivityThreshold) || tapActivityThreshold <= 0)) {
      throw new RangeError("Tap activity threshold must be positive and finite.");
    }
    const occupancyHysteresis = config.occupancyHysteresis ?? 0;
    if (!Number.isFinite(occupancyHysteresis) || occupancyHysteresis < 0 || occupancyHysteresis >= occupancyThreshold) {
      throw new RangeError("Occupancy hysteresis must be non-negative and smaller than the pressure threshold.");
    }
    const minimumModeHoldPurchases = config.minimumModeHoldPurchases ?? 1;
    if (!Number.isInteger(minimumModeHoldPurchases) || minimumModeHoldPurchases < 1 || minimumModeHoldPurchases > 20) {
      throw new RangeError("Minimum mode hold must be an integer from 1 to 20 purchase decisions.");
    }
    adaptive = {
      occupancyThreshold,
      highPressureOrder,
      ...optionalOrders,
      ...(expansionOccupancyThreshold === undefined ? {} : { expansionOccupancyThreshold }),
      ...(lowFrequencyWeeklyMinutesThreshold === undefined ? {} : { lowFrequencyWeeklyMinutesThreshold }),
      ...(tapActivityThreshold === undefined ? {} : { tapActivityThreshold }),
      ...(contextual ? {
        occupancyHysteresis,
        minimumModeHoldPurchases,
        contextual: true
      } : {})
    };
  }
  return {
    order,
    reserveSpaceFraction,
    maxLevels: Object.keys(maxLevels).length ? maxLevels : null,
    purchasesPerMinute: rate,
    adaptive,
    activityContext: { ...activityContext }
  };
}

export function selectPurchasePolicyOrder(state, policy, rules = CURRENT_RULES, catalog = DEFAULT_GEM_CATALOG) {
  if (!state || !Array.isArray(state.cells) || !(state.capacity > 0)) {
    throw new TypeError("Purchase-order selection requires board cells and positive capacity.");
  }
  if (!policy || !Array.isArray(policy.order)) throw new TypeError("A resolved purchase policy is required.");
  const occupancyRatio = state.cells.length / state.capacity;
  if (!policy.adaptive) return { order: policy.order, mode: "fixed", occupancyRatio };

  const adaptive = policy.adaptive;
  const context = policy.activityContext ?? {};
  const boardBlocked = isFull(state) && !hasMergeablePair(state, catalog);
  const wasHighPressure = state.adaptivePolicyMode === "high-pressure";
  const pressureThreshold = adaptive.occupancyThreshold
    - (adaptive.contextual && wasHighPressure ? adaptive.occupancyHysteresis : 0);
  const highPressure = occupancyRatio + 1e-9 >= pressureThreshold || boardBlocked;
  const spaceLevel = state.upgradeLevels?.space ?? 0;
  const spaceLevelCap = policy.maxLevels?.space ?? rules.upgrades.space.maxLevel;
  const spaceCost = spaceLevel < spaceLevelCap ? upgradeCost(rules, "space", spaceLevel) : Infinity;
  const spaceAffordable = Number.isFinite(spaceCost) && state.coins + 1e-9 >= spaceCost;
  const affordableUpgradeIds = Object.keys(rules.upgrades).filter(id => {
    const level = state.upgradeLevels?.[id] ?? 0;
    const levelCap = policy.maxLevels?.[id] ?? rules.upgrades[id].maxLevel;
    if (level >= levelCap) return false;
    const cost = upgradeCost(rules, id, level);
    return Number.isFinite(cost) && state.coins + 1e-9 >= cost;
  });

  let requestedMode;
  if (!adaptive.contextual) {
    requestedMode = highPressure ? "high-pressure" : "normal";
  } else if (highPressure) {
    requestedMode = "high-pressure";
  } else if (spaceAffordable && occupancyRatio + 1e-9 >= adaptive.expansionOccupancyThreshold) {
    requestedMode = "expansion-ready";
  } else if (context.tapsPerMinute >= adaptive.tapActivityThreshold) {
    requestedMode = "tap-intensive";
  } else if (context.activity === "session"
    && context.weeklyActiveMinutes <= adaptive.lowFrequencyWeeklyMinutesThreshold) {
    requestedMode = "low-frequency";
  } else {
    requestedMode = "normal";
  }

  const decisionCount = (state.adaptivePolicyDecisionCount ?? 0) + 1;
  state.adaptivePolicyDecisionCount = decisionCount;
  const previousMode = state.adaptivePolicyMode ?? null;
  let mode = requestedMode;
  const emergencyPressure = boardBlocked;
  const lastModeSwitchDecision = state.adaptivePolicyLastModeSwitchDecision ?? 0;
  const holdCount = adaptive.minimumModeHoldPurchases ?? 1;
  if (previousMode && previousMode !== requestedMode && !emergencyPressure
    && decisionCount - lastModeSwitchDecision < holdCount) {
    mode = previousMode;
  }

  const switched = previousMode !== null && previousMode !== mode;
  if (switched) {
    state.adaptivePolicyModeSwitches = (state.adaptivePolicyModeSwitches ?? 0) + 1;
    state.adaptivePolicyModeSwitchEvents ??= [];
    state.adaptivePolicyModeSwitchEvents.push({
      decision: decisionCount,
      timeSeconds: state.timeSeconds ?? 0,
      from: previousMode,
      to: mode,
      requested: requestedMode,
      emergency: emergencyPressure
    });
    state.adaptivePolicyLastModeSwitchDecision = decisionCount;
  } else if (previousMode === null) {
    state.adaptivePolicyLastModeSwitchDecision = decisionCount;
  }

  state.adaptivePolicyMode = mode;
  state.adaptivePolicyModeCounts ??= {};
  state.adaptivePolicyModeCounts[mode] = (state.adaptivePolicyModeCounts[mode] ?? 0) + 1;

  const orders = {
    normal: policy.order,
    "high-pressure": adaptive.highPressureOrder,
    "expansion-ready": adaptive.expansionOrder ?? policy.order,
    "low-frequency": adaptive.lowFrequencyOrder ?? policy.order,
    "tap-intensive": adaptive.tapIntensiveOrder ?? policy.order
  };
  return {
    order: orders[mode] ?? policy.order,
    mode,
    requestedMode,
    modeChanged: switched,
    occupancyRatio,
    capacity: state.capacity,
    boardBlocked,
    spaceAffordable,
    affordableUpgradeIds,
    weeklyActiveMinutes: context.weeklyActiveMinutes ?? null,
    tapsPerMinute: context.tapsPerMinute ?? 0
  };
}

function buyAccordingToPolicy(state, rules, policy, catalog) {
  if (!policy.order.length || policy.purchasesPerMinute === 0) return;
  state.purchaseFraction = (state.purchaseFraction ?? 0) + policy.purchasesPerMinute / 60;
  if (state.purchaseFraction < 1) return;
  state.purchaseFraction -= Math.floor(state.purchaseFraction);
  const decision = selectPurchasePolicyOrder(state, policy, rules, catalog);
  for (const id of decision.order) {
    const currentLevel = state.upgradeLevels[id] ?? 0;
    const levelCap = policy.maxLevels?.[id] ?? rules.upgrades[id].maxLevel;
    if (currentLevel >= levelCap) continue;
    const cost = upgradeCost(rules, id, currentLevel);
    if (!Number.isFinite(cost)) continue;
    const reserveForSpace = id === "space"
      ? 0
      : calculateSpaceReserve(rules, state.upgradeLevels.space ?? 0, policy.reserveSpaceFraction);
    if (reserveForSpace > 0 && state.coins >= cost && state.coins - cost + 1e-9 < reserveForSpace) {
      state.purchasePolicyReserveSkips++;
      continue;
    }
    if (purchaseUpgrade(state, rules, id)) {
      const event = state.purchaseEvents[state.purchaseEvents.length - 1];
      if (reserveForSpace > 0) event.reservedForSpaceCoins = reserveForSpace;
      if (policy.adaptive) {
        event.policyMode = decision.mode;
        event.requestedPolicyMode = decision.requestedMode;
        event.policyModeChanged = decision.modeChanged;
        event.boardOccupancyRatioAtPurchase = round(decision.occupancyRatio, 3);
        event.boardCapacityAtPurchase = decision.capacity;
        event.boardBlockedAtPurchase = decision.boardBlocked;
        event.spaceUpgradeAffordableAtDecision = decision.spaceAffordable;
        event.affordableUpgradeIdsAtDecision = decision.affordableUpgradeIds;
        event.weeklyActiveMinutes = decision.weeklyActiveMinutes;
        event.tapsPerMinute = decision.tapsPerMinute;
        event.highPressureOverride = decision.mode === "high-pressure";
      }
      return;
    }
  }
}

function recordCheckpoint(state, minute, rules, catalog) {
  const gemCounts = Object.fromEntries(catalog.gemDefinitions.map(gem => [gem.name, 0]));
  for (const cell of state.cells) {
    if (cell?.type && cell.type !== "crate") {
      const name = catalog.gemById.get(cell.type)?.name;
      if (name) gemCounts[name]++;
    }
  }
  const highestGem = [...state.cells]
    .filter(cell => cell && cell.type !== "crate")
    .map(cell => catalog.gemIndex.get(cell.type))
    .reduce((best, value) => Math.max(best, value), -1);
  const elapsedHours = minute / 60;
  const firstDiscoveryMinutes = Object.fromEntries(
    Object.entries(state.milestones).map(([id, seconds]) => [catalog.gemById.get(id).name, round(seconds / 60, 2)])
  );
  const discoveryTimeline = Object.entries(state.milestones)
    .map(([id, timeSeconds]) => ({
      gem: catalog.gemById.get(id).name,
      timeSeconds,
      minute: round(timeSeconds / 60, 2),
      hours: round(timeSeconds / 3600, 4)
    }))
    .sort((left, right) => left.timeSeconds - right.timeSeconds);
  const nextUpgradeCosts = Object.fromEntries(
    Object.keys(state.upgradeLevels).map(id => {
      const cost = upgradeCost(rules, id, state.upgradeLevels[id]);
      return [id, Number.isFinite(cost) ? cost : null];
    })
  );
  state.checkpoints.push({
    minute,
    timeSeconds: minute * 60,
    elapsedHours: round(elapsedHours, 4),
    elapsedDays: round(elapsedHours / 24, 4),
    crates: state.cratesSpawned,
    opened: state.cratesOpened,
    highestGem: highestGem < 0 ? "None" : catalog.gemDefinitions[highestGem].name,
    occupied: state.cells.length,
    capacity: state.capacity,
    occupancyRatio: round(state.cells.length / state.capacity, 3),
    maxOccupancy: state.maxOccupancy,
    boardFull: isFull(state),
    boardFullMinutes: round(state.boardFullSeconds / 60, 2),
    blockedFullMinutes: round(state.blockedFullSeconds / 60, 2),
    firstBlockedFullMinute: state.firstBlockedFullSecond === null ? null : round(state.firstBlockedFullSecond / 60, 2),
    maxBlockedFullStreakMinutes: round(state.maxBlockedFullStreakSeconds / 60, 2),
    incomePerSecond: round(catalogIncome(state.cells, state.incomeMultiplier, catalog.gemById), 3),
    coins: round(state.coins),
    totalEarned: round(state.totalEarned),
    totalSpent: round(state.totalSpent),
    netCoinsCreated: round(state.totalEarned - state.totalSpent),
    earnedPerSimulatedHour: round(state.totalEarned / elapsedHours, 2),
    peakCoins: round(state.peakCoins),
    peakCoinsAtSecond: state.peakCoinsAtSecond,
    multiplier: round(state.incomeMultiplier, 3),
    crateIntervalSeconds: round(state.crateInterval / 1000, 2),
    clickPower: round(state.clickPower, 3),
    upgradeLevels: { ...state.upgradeLevels },
    upgradePurchases: { ...state.upgradePurchases },
    nextUpgradeCosts,
    activeMinutes: round(state.activeSeconds / 60, 2),
    sessionCount: state.sessionCount,
    offlineProcessedHours: round(state.offlineProcessedSeconds / 3600, 3),
    offlineCappedHours: round(state.offlineCappedSeconds / 3600, 3),
    lastProgressMinute: state.lastProgressSecond === null ? null : round(state.lastProgressSecond / 60, 2),
    firstAllUpgradesMaxedMinute: state.firstAllUpgradesMaxedSecond === null ? null : round(state.firstAllUpgradesMaxedSecond / 60, 2),
    nextUpgradeCosts,
    firstDiscoveryMinutes,
    discoveryTimeline,
    gemCounts
  });
}

export function simulateScenario({
  rules = CURRENT_RULES,
  hours = 8,
  activity = "continuous",
  sessionMinutes = 5,
  sessionDays = [0, 1, 2, 3, 4, 5, 6],
  sessionStartHour = 0,
  tapsPerMinute = 0,
  interactionMode = "auto",
  actionsPerMinute = 0,
  purchaseOrder = [],
  purchasePolicy = null,
  purchasesPerMinute = 1,
  name = "scenario",
  gemDefinitions = GEMS,
  startingGem = STARTING_GEM,
  reclaimPolicy = null,
  dustExpansionPolicy = null
} = {}) {
  if (!["continuous", "idle", "session"].includes(activity)) {
    throw new RangeError("Activity must be continuous, idle, or session.");
  }
  if (activity === "session" && (!(sessionMinutes > 0) || !Number.isFinite(sessionMinutes) || sessionMinutes > 24 * 60)) {
    throw new RangeError("Session minutes must be a positive finite value no greater than 1440.");
  }
  if (activity === "session" && (!Array.isArray(sessionDays) || sessionDays.length < 1
    || sessionDays.some(day => !Number.isInteger(day) || day < 0 || day > 6)
    || new Set(sessionDays).size !== sessionDays.length)) {
    throw new RangeError("Session days must contain unique weekday indices from 0 to 6.");
  }
  if (!Number.isInteger(sessionStartHour) || sessionStartHour < 0 || sessionStartHour > 23
    || (activity === "session" && sessionStartHour * 60 + sessionMinutes > 24 * 60)) {
    throw new RangeError("Session start hour must fit the selected session within a day.");
  }

  const weeklyActiveMinutes = activity === "continuous"
    ? 7 * 24 * 60
    : activity === "session"
      ? sessionMinutes * (sessionDays ?? [0, 1, 2, 3, 4, 5, 6]).length
      : 0;
  const resolvedPurchasePolicy = resolvePurchasePolicy({
    purchaseOrder, purchasePolicy, purchasesPerMinute
  }, rules, { activity, weeklyActiveMinutes, tapsPerMinute });
  const catalog = createGemCatalog(gemDefinitions, startingGem);
  let resolvedReclaimPolicy = null;
  if (reclaimPolicy !== null) {
    if (!reclaimPolicy || typeof reclaimPolicy !== "object" || Array.isArray(reclaimPolicy)
      || !Number.isInteger(reclaimPolicy.costDust) || reclaimPolicy.costDust < 1
      || !["highest-tier", "lowest-tier"].includes(reclaimPolicy.strategy)) {
      throw new RangeError("Reclaim policy requires a positive integer Dust cost and a highest-tier or lowest-tier strategy.");
    }
    resolvedReclaimPolicy = {
      costDust: reclaimPolicy.costDust,
      strategy: reclaimPolicy.strategy
    };
  }
  let resolvedDustExpansionPolicy = null;
  if (dustExpansionPolicy !== null) {
    if (!dustExpansionPolicy || typeof dustExpansionPolicy !== "object" || Array.isArray(dustExpansionPolicy)
      || !Number.isInteger(dustExpansionPolicy.costDust) || dustExpansionPolicy.costDust < 1) {
      throw new RangeError("Dust expansion policy requires a positive integer Dust cost.");
    }
    const costGrowth = dustExpansionPolicy.costGrowth ?? 1;
    getDustExpansionCost(dustExpansionPolicy.costDust, costGrowth, 0);
    resolvedDustExpansionPolicy = {
      costDust: dustExpansionPolicy.costDust,
      costGrowth
    };
  }
  const state = createScenarioState(rules);
  const duration = Math.max(1, Math.floor(hours * 60 * 60));
  const checkpointSeconds = new Map(CHECKPOINT_MINUTES.map(minute => [minute * 60, minute]));
  let previousActive = false;
  let offlineBudget = 0;
  state.tapFraction = 0;
  state.purchaseFraction = 0;

  for (let second = 1; second <= duration; second++) {
    state.timeSeconds = second;
    const active = getActivity({ activity, sessionMinutes, sessionDays, sessionStartHour }, second);
    if (active && !previousActive) {
      state.sessionCount++;
      offlineBudget = 0;
      if (interactionMode === "auto") openAndMerge(state, catalog);
      else state.selectedGem = null;
    }

    // Offline earnings and crate progress both stop after the configured cap.
    const offlineCanProcess = active || offlineBudget < rules.offlineCapSeconds;
    if (active) state.activeSeconds++;
    else if (offlineCanProcess) state.offlineProcessedSeconds++;
    else state.offlineCappedSeconds++;
    if (offlineCanProcess) {
      const earned = catalogIncome(state.cells, state.incomeMultiplier, catalog.gemById);
      state.coins += earned;
      state.totalEarned += earned;
      if (state.coins > state.peakCoins) {
        state.peakCoins = state.coins;
        state.peakCoinsAtSecond = second;
      }
    }

    if (active) {
      const clicks = shouldTap({ tapsPerMinute }, state, second);
      for (let click = 0; click < clicks; click++) {
        if (isFull(state)) break;
        state.crateProgressMs += state.crateInterval * state.clickPower;
        if (state.crateProgressMs >= state.crateInterval) {
          state.crateProgressMs -= state.crateInterval;
          spawnCrate(state, interactionMode === "auto", catalog);
        }
      }
      if (interactionMode === "manual" && actionsPerMinute > 0) {
        state.actionFraction += actionsPerMinute / 60;
        const actions = Math.floor(state.actionFraction + 1e-9);
        state.actionFraction -= actions;
        for (let action = 0; action < actions; action++) {
          const result = performBoardAction(state, catalog, resolvedReclaimPolicy, resolvedDustExpansionPolicy);
          if (result !== "none") {
            state.boardActions++;
            state.lastInteractionSecond = second;
          }
        }
      }
      buyAccordingToPolicy(state, rules, resolvedPurchasePolicy, catalog);
    }

    // Offline time elapses even when the board is full; full boards only pause crates.
    if (!active) offlineBudget++;
    if (!isFull(state) && offlineCanProcess) {
      state.crateProgressMs += 1000;
      if (state.crateProgressMs >= state.crateInterval) {
        state.crateProgressMs -= state.crateInterval;
        spawnCrate(state, active && interactionMode === "auto", catalog);
      }
    }

    if (isFull(state)) {
      state.boardFullSeconds++;
      if (!hasMergeablePair(state, catalog)) {
        state.blockedFullSeconds++;
        state.blockedFullStreakSeconds++;
        state.maxBlockedFullStreakSeconds = Math.max(state.maxBlockedFullStreakSeconds, state.blockedFullStreakSeconds);
        if (state.firstBlockedFullSecond === null) state.firstBlockedFullSecond = second;
      } else {
        state.blockedFullStreakSeconds = 0;
      }
    } else {
      state.blockedFullStreakSeconds = 0;
    }
    state.maxOccupancy = Math.max(state.maxOccupancy, state.cells.length);

    if (!Number.isFinite(state.coins) || !Number.isFinite(state.totalEarned) || !Number.isFinite(state.incomeMultiplier)) {
      state.nonFiniteDetected = true;
      break;
    }
    if (state.incomeMultiplier > 1000) state.incomeMultiplierCapReached = true;

    if (checkpointSeconds.has(second)) recordCheckpoint(state, checkpointSeconds.get(second), rules, catalog);
    previousActive = active;
  }

  const finalGemCounts = Object.fromEntries(catalog.gemDefinitions.map(gem => [gem.name, 0]));
  for (const cell of state.cells) {
    if (cell?.type && cell.type !== "crate") {
      const name = catalog.gemById.get(cell.type)?.name;
      if (name) finalGemCounts[name]++;
    }
  }
  const highestGem = [...state.cells]
    .filter(cell => cell && cell.type !== "crate")
    .map(cell => catalog.gemIndex.get(cell.type))
    .reduce((best, value) => Math.max(best, value), -1);

  return {
    name,
    hours,
    activity,
    sessionMinutes: activity === "session" ? sessionMinutes : null,
    sessionDays: activity === "session" ? [...sessionDays] : null,
    sessionStartHour: activity === "session" ? sessionStartHour : null,
    sessionCount: state.sessionCount,
    activeMinutes: round(state.activeSeconds / 60, 2),
    offlineProcessedHours: round(state.offlineProcessedSeconds / 3600, 3),
    offlineCappedHours: round(state.offlineCappedSeconds / 3600, 3),
    lastInteractionMinute: state.lastInteractionSecond === null ? null : round(state.lastInteractionSecond / 60, 2),
    lastBoardProgressMinute: state.lastBoardProgressSecond === null ? null : round(state.lastBoardProgressSecond / 60, 2),
    lastProgressMinute: state.lastProgressSecond === null ? null : round(state.lastProgressSecond / 60, 2),
    minutesSinceLastProgress: state.lastProgressSecond === null ? null : round((state.timeSeconds - state.lastProgressSecond) / 60, 2),
    activeMinutesSinceLastProgress: state.lastProgressActiveSeconds === null ? null : round((state.activeSeconds - state.lastProgressActiveSeconds) / 60, 2),
    lastUpgradePurchaseMinute: state.lastUpgradePurchaseSecond === null ? null : round(state.lastUpgradePurchaseSecond / 60, 2),
    firstAllUpgradesMaxedMinute: state.firstAllUpgradesMaxedSecond === null ? null : round(state.firstAllUpgradesMaxedSecond / 60, 2),
    allUpgradesMaxed: Object.entries(rules.upgrades)
      .every(([id, upgrade]) => (state.upgradeLevels[id] ?? 0) >= upgrade.maxLevel),
    tapsPerMinute,
    interactionMode,
    actionsPerMinute: interactionMode === "manual" ? actionsPerMinute : null,
    boardActions: state.boardActions,
    recycledGems: state.recycledGems,
    recycledGemCounts: { ...state.recycledGemCounts },
    dustSpent: state.dustSpent,
    dustExpansions: state.dustExpansions,
    dustExpansionSpent: state.dustExpansionSpent,
    dustExpansionCostHistory: [...state.dustExpansionCostHistory],
    lastDustExpansionMinute: state.lastDustExpansionSecond === null ? null : round(state.lastDustExpansionSecond / 60, 2),
    lastBoardRecoveryMinute: state.lastBoardRecoverySecond === null ? null : round(state.lastBoardRecoverySecond / 60, 2),
    highestGem: highestGem < 0 ? "None" : catalog.gemDefinitions[highestGem].name,
    firstDiscoveryMinutes: Object.fromEntries(Object.entries(state.milestones).map(([id, seconds]) => [catalog.gemById.get(id).name, round(seconds / 60, 2)])),
    firstDiscoverySeconds: Object.fromEntries(Object.entries(state.milestones).map(([id, seconds]) => [catalog.gemById.get(id).name, seconds])),
    discoveryTimeline: Object.entries(state.milestones)
      .map(([id, timeSeconds]) => ({
        gem: catalog.gemById.get(id).name,
        timeSeconds,
        minute: round(timeSeconds / 60, 2),
        hours: round(timeSeconds / 3600, 4)
      }))
      .sort((left, right) => left.timeSeconds - right.timeSeconds),
    cratesSpawned: state.cratesSpawned,
    cratesOpened: state.cratesOpened,
    merges: state.merges,
    dust: state.dust,
    capacity: state.capacity,
    occupied: state.cells.length,
    maxOccupancy: state.maxOccupancy,
    boardFullMinutes: round(state.boardFullSeconds / 60, 2),
    blockedFullMinutes: round(state.blockedFullSeconds / 60, 2),
    firstBlockedFullMinute: state.firstBlockedFullSecond === null ? null : round(state.firstBlockedFullSecond / 60, 2),
    maxBlockedFullStreakMinutes: round(state.maxBlockedFullStreakSeconds / 60, 2),
    incomePerSecond: round(catalogIncome(state.cells, state.incomeMultiplier, catalog.gemById), 3),
    coins: Number.isFinite(state.coins) ? round(state.coins) : String(state.coins),
    peakCoins: Number.isFinite(state.peakCoins) ? round(state.peakCoins) : String(state.peakCoins),
    peakCoinsAtSecond: state.peakCoinsAtSecond,
    totalEarned: Number.isFinite(state.totalEarned) ? round(state.totalEarned) : String(state.totalEarned),
    totalSpent: round(state.totalSpent),
    multiplier: Number.isFinite(state.incomeMultiplier) ? round(state.incomeMultiplier, 3) : String(state.incomeMultiplier),
    crateIntervalSeconds: round(state.crateInterval / 1000, 2),
    clickPower: round(state.clickPower, 3),
    upgradeLevels: { ...state.upgradeLevels },
    upgradePurchases: { ...state.upgradePurchases },
    nextUpgradeCosts: Object.fromEntries(Object.keys(state.upgradeLevels).map(id => {
      const cost = upgradeCost(rules, id, state.upgradeLevels[id]);
      return [id, Number.isFinite(cost) ? cost : null];
    })),
    purchaseEvents: state.purchaseEvents,
    purchasePolicy: resolvedPurchasePolicy.order.length ? {
      order: [...resolvedPurchasePolicy.order],
      reserveSpaceFraction: resolvedPurchasePolicy.reserveSpaceFraction,
      ...(resolvedPurchasePolicy.maxLevels ? { maxLevels: { ...resolvedPurchasePolicy.maxLevels } } : {}),
      purchasesPerMinute: resolvedPurchasePolicy.purchasesPerMinute,
      ...(resolvedPurchasePolicy.adaptive ? {
        adaptive: {
          ...resolvedPurchasePolicy.adaptive,
          highPressureOrder: [...resolvedPurchasePolicy.adaptive.highPressureOrder],
          ...(resolvedPurchasePolicy.adaptive.expansionOrder
            ? { expansionOrder: [...resolvedPurchasePolicy.adaptive.expansionOrder] } : {}),
          ...(resolvedPurchasePolicy.adaptive.lowFrequencyOrder
            ? { lowFrequencyOrder: [...resolvedPurchasePolicy.adaptive.lowFrequencyOrder] } : {}),
          ...(resolvedPurchasePolicy.adaptive.tapIntensiveOrder
            ? { tapIntensiveOrder: [...resolvedPurchasePolicy.adaptive.tapIntensiveOrder] } : {})
        },
        activityContext: { ...resolvedPurchasePolicy.activityContext }
      } : {})
    } : null,
    purchasePolicyReserveSkips: state.purchasePolicyReserveSkips,
    policyModeTelemetry: resolvedPurchasePolicy.adaptive ? {
      decisionCount: state.adaptivePolicyDecisionCount,
      modeSwitches: state.adaptivePolicyModeSwitches,
      switchRate: state.adaptivePolicyDecisionCount
        ? round(state.adaptivePolicyModeSwitches / state.adaptivePolicyDecisionCount, 5)
        : 0,
      modeCounts: { ...state.adaptivePolicyModeCounts },
      switchEvents: state.adaptivePolicyModeSwitchEvents.map(event => ({ ...event }))
    } : null,
    finalGemCounts,
    checkpoints: state.checkpoints,
    nonFiniteDetected: state.nonFiniteDetected,
    incomeMultiplierCapReached: state.incomeMultiplierCapReached
  };
}

export function runBaselineSuite(hours = 8) {
  const scenarios = [
    { name: "Hands-off idle (no opening, no taps)", activity: "idle", tapsPerMinute: 0, hours },
    { name: "Daily casual (5-minute session; manual 12 board clicks/min)", activity: "session", sessionMinutes: 5, interactionMode: "manual", actionsPerMinute: 12, tapsPerMinute: 0, hours: 24 * 7 },
    { name: "Daily casual buyer (5-minute session)", activity: "session", sessionMinutes: 5, interactionMode: "manual", actionsPerMinute: 18, tapsPerMinute: 0, hours: 24 * 7, purchaseOrder: ["space", "speed", "income", "tap"], purchasesPerMinute: 1 },
    { name: "Continuous manual (30 board clicks/min)", activity: "continuous", interactionMode: "manual", actionsPerMinute: 30, tapsPerMinute: 0, hours },
    { name: "Continuous auto-handler, no upgrades", activity: "continuous", interactionMode: "auto", tapsPerMinute: 0, hours },
    {
      name: "Continuous auto-handler buyer, no taps",
      activity: "continuous", interactionMode: "auto", tapsPerMinute: 0, hours,
      purchaseOrder: ["speed", "income", "space"], purchasesPerMinute: 6
    },
    {
      name: "Continuous auto-handler buyer, 30 generator taps/min",
      activity: "continuous", interactionMode: "auto", tapsPerMinute: 30, hours,
      purchaseOrder: ["speed", "tap", "income", "space"], purchasesPerMinute: 6
    },
    {
      name: "Auto-handler generator stress, 300 taps/min",
      activity: "continuous", interactionMode: "auto", tapsPerMinute: 300, hours,
      purchaseOrder: ["speed", "tap", "income", "space"], purchasesPerMinute: 6
    }
  ];
  return scenarios.map(scenario => simulateScenario({ ...scenario, name: scenario.name }));
}

export function runSensitivitySweep(hours = 2) {
  const dimensions = [
    { key: "space.baseCost", values: [5_000, 10_000, 20_000] },
    { key: "speed.baseCost", values: [120, 180, 300] },
    { key: "income.baseCost", values: [200, 300, 500] }
  ];
  const results = [];
  for (const dimension of dimensions) {
    for (const value of dimension.values) {
      const [upgradeId, property] = dimension.key.split(".");
      const upgrades = {
        ...CURRENT_RULES.upgrades,
        [upgradeId]: { ...CURRENT_RULES.upgrades[upgradeId], [property]: value }
      };
      const rules = { ...CURRENT_RULES, upgrades };
      const result = simulateScenario({
        rules,
        hours,
        activity: "continuous",
        tapsPerMinute: 0,
        purchaseOrder: ["speed", "income", "space"],
        purchasesPerMinute: 6,
        name: `${dimension.key}=${value}`
      });
      const firstSpace = result.purchaseEvents.find(event => event.upgrade === "space")?.minute ?? null;
      const rubyMinutes = result.firstDiscoveryMinutes.Ruby ?? null;
      results.push({
        parameter: dimension.key,
        value,
        firstSpaceMinutes: firstSpace,
        rubyMinutes,
        capacityAtEnd: result.capacity,
        totalSpent: result.totalSpent,
        totalEarned: result.totalEarned,
        finite: !result.nonFiniteDetected,
        targetPass: firstSpace !== null && firstSpace >= 20 && firstSpace <= 60 && rubyMinutes !== null && rubyMinutes >= 60 && rubyMinutes <= 120 && !result.nonFiniteDetected
      });
    }
  }
  return results;
}

function sensitivityReport(results) {
  const columns = ["parameter", "value", "firstSpaceMinutes", "rubyMinutes", "capacityAtEnd", "totalSpent", "targetPass"];
  const rows = results.map(result => Object.fromEntries(columns.map(column => [column, result[column]])));
  const widths = Object.fromEntries(columns.map(column => [column, Math.max(column.length, ...rows.map(row => String(row[column]).length))]));
  const line = values => `| ${values.map((value, index) => String(value).padEnd(widths[columns[index]])).join(" | ")} |`;
  return [line(columns), line(columns.map(column => "-".repeat(widths[column]))), ...rows.map(row => line(columns.map(column => row[column])))].join("\n");
}

function compactReport(results) {
  const rows = results.map(result => ({
    Scenario: result.name,
    "Highest gem": result.highestGem,
    "Crates": result.cratesSpawned,
    "Capacity": result.capacity,
    "Income/s": result.incomePerSecond,
    "Coins": result.coins,
    "Income multiplier": result.multiplier,
    "Crate interval": `${result.crateIntervalSeconds}s`,
    "Board full (min)": result.boardFullMinutes,
    "Blocked full (min)": result.blockedFullMinutes,
    "Non-finite": result.nonFiniteDetected ? "YES" : "no"
  }));
  const columns = Object.keys(rows[0]);
  const widths = Object.fromEntries(columns.map(column => [column, Math.max(column.length, ...rows.map(row => String(row[column]).length))]));
  const line = values => `| ${values.map((value, index) => String(value).padEnd(widths[columns[index]])).join(" | ")} |`;
  return [line(columns), line(columns.map(column => "-".repeat(widths[column]))), ...rows.map(row => line(columns.map(column => row[column])))].join("\n");
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const hoursIndex = process.argv.indexOf("--hours");
  const hours = hoursIndex >= 0 ? Number(process.argv[hoursIndex + 1]) : 8;
  if (process.argv.includes("--sweep")) {
    const sweep = runSensitivitySweep(Number.isFinite(hours) && hours > 0 ? hours : 2);
    if (process.argv.includes("--json")) process.stdout.write(`${JSON.stringify(sweep, null, 2)}\n`);
    else {
      console.log(`# Economy parameter sensitivity sweep (${hours}h per candidate)`);
      console.log("\nEach candidate changes one base upgrade price while holding every other rule constant. The auto-handler opens and merges immediately; the priority-policy buyer purchases at most 6 upgrades/minute and does not use generator taps. Target window: first board expansion 20–60 minutes; Ruby discovery 60–120 minutes.\n");
      console.log(sensitivityReport(sweep));
    }
  } else {
    const results = runBaselineSuite(Number.isFinite(hours) && hours > 0 ? hours : 8);
    if (process.argv.includes("--json")) {
      process.stdout.write(`${JSON.stringify(results, null, 2)}\n`);
    } else {
      console.log(`# Merge Gems economy simulation — shared game rules (${hours}h active scenarios)`);
      console.log("\nAuto-handler scenarios optimistically open every crate and merge all possible pairs as soon as possible. Manual scenarios instead model one board click per action: one click opens a crate; two clicks select and merge a matching pair. Daily scenarios use five-minute sessions over seven days. Offline income and crate progress are capped at 8 hours per absence.\n");
      console.log(compactReport(results));
      console.log("\n## First-discovery times (minutes from new save)");
      for (const result of results) console.log(`- **${result.name}:** ${JSON.stringify(result.firstDiscoveryMinutes)}`);
      console.log("\n## Upgrade purchase limits and totals");
      for (const result of results.filter(item => item.purchaseEvents.length)) {
        console.log(`- **${result.name}:** ${JSON.stringify(result.upgradePurchases)}; total spent ${result.totalSpent}; final multiplier ${result.multiplier}; non-finite=${result.nonFiniteDetected}.`);
      }
    }
  }
}
