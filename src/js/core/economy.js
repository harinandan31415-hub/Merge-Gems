import { GEMS, STARTING_GEM } from "../data/gems.js";
import { ECONOMY, UPGRADES } from "../data/economy.js";

const GEM_BY_ID = new Map(GEMS.map(gem => [gem.id, gem]));
const finite = (value, fallback) => value !== null && value !== undefined && value !== "" && Number.isFinite(Number(value))
  ? Number(value)
  : fallback;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

export function normalizeSavedIncomeMultiplier(value, { economy = ECONOMY } = {}) {
  // Preserve the pre-balance save loader's 1000x ceiling for existing players.
  // New purchases are separately restricted by the finite upgrade-level cap.
  return clamp(finite(value, economy.incomeMultiplierStart), economy.incomeMultiplierStart,
    economy.legacyIncomeMultiplierCeiling);
}

export function calculateIncome(cells, multiplier = 1) {
  let total = 0;
  for (const item of cells) {
    if (!item || item.type === "crate") continue;
    total += GEM_BY_ID.get(item.type)?.coinsPerSecond ?? 0;
  }
  return total * multiplier;
}

export function getNextGemId(firstGemId, secondGemId) {
  if (firstGemId !== secondGemId) return null;
  return GEM_BY_ID.get(firstGemId)?.mergeInto ?? null;
}

export function hasMergeablePair(cells, { countCratesAsStartingGems = true } = {}) {
  const counts = new Map();
  for (const item of cells) {
    if (!item) continue;
    const id = item.type === "crate" && countCratesAsStartingGems ? STARTING_GEM : item.type;
    if (!GEM_BY_ID.get(id)?.mergeInto) continue;
    const count = (counts.get(id) ?? 0) + 1;
    if (count >= 2) return true;
    counts.set(id, count);
  }
  return false;
}

export function getUpgradeCost(id, level, upgrades = UPGRADES) {
  const upgrade = upgrades[id];
  if (!upgrade || !Number.isInteger(level) || level < 0 || level >= upgrade.maxLevel) return Infinity;
  return Math.ceil(upgrade.baseCost * upgrade.growth ** level);
}

export function buyUpgrade(state, id, {
  economy = ECONOMY,
  upgrades = UPGRADES
} = {}) {
  const upgrade = upgrades[id];
  if (!upgrade) return { success: false, reason: "unknown-upgrade" };
  const level = state.upgradeLevels?.[id] ?? 0;
  if (level >= upgrade.maxLevel) return { success: false, reason: "max-level" };
  const cost = getUpgradeCost(id, level, upgrades);
  if (!Number.isFinite(cost) || !Number.isFinite(state.coins) || state.coins < cost) {
    return { success: false, reason: "insufficient-coins" };
  }
  if (id === "speed" && state.crateInterval <= economy.minCrateIntervalMs) {
    return { success: false, reason: "no-effect" };
  }
  if (id === "tap" && state.clickPower >= economy.maxClickPower) {
    return { success: false, reason: "no-effect" };
  }
  if (id === "space" && state.capacity >= economy.maxCapacity) {
    return { success: false, reason: "no-effect" };
  }

  state.coins -= cost;
  state.upgradeLevels[id] = level + 1;

  switch (id) {
    case "speed":
      state.crateInterval = Math.max(economy.minCrateIntervalMs, state.crateInterval * upgrade.intervalMultiplier);
      break;
    case "tap":
      state.clickPower = Math.min(economy.maxClickPower, state.clickPower + upgrade.clickPowerStep);
      break;
    case "income":
      state.incomeMultiplier = Math.min(
        economy.incomeMultiplierStart * upgrade.multiplier ** upgrade.maxLevel,
        state.incomeMultiplier * upgrade.multiplier
      );
      break;
    case "space":
      state.capacity = Math.min(economy.maxCapacity, state.capacity + 1);
      break;
  }

  return { success: true, cost, level: level + 1 };
}

/** Infer purchase levels for saves made before upgradeLevels was persisted. */
export function inferUpgradeLevels({
  savedUpgradeLevels,
  crateInterval,
  clickPower,
  incomeMultiplier,
  capacity,
  economy = ECONOMY,
  upgrades = UPGRADES
}) {
  const max = id => upgrades[id].maxLevel;
  const savedLevels = savedUpgradeLevels && typeof savedUpgradeLevels === "object"
    ? {
        speed: Math.floor(clamp(finite(savedUpgradeLevels.speed, 0), 0, max("speed"))),
        tap: Math.floor(clamp(finite(savedUpgradeLevels.tap, 0), 0, max("tap"))),
        income: Math.floor(clamp(finite(savedUpgradeLevels.income, 0), 0, max("income"))),
        space: Math.floor(clamp(finite(savedUpgradeLevels.space, 0), 0, max("space")))
      }
    : null;

  let speedLevel = 0;
  for (let level = 1; level <= max("speed"); level++) {
    const expected = Math.max(economy.minCrateIntervalMs,
      economy.baseCrateIntervalMs * upgrades.speed.intervalMultiplier ** level);
    const previous = Math.max(economy.minCrateIntervalMs,
      economy.baseCrateIntervalMs * upgrades.speed.intervalMultiplier ** (level - 1));
    if (Math.abs(crateInterval - expected) < Math.abs(crateInterval - previous)) speedLevel = level;
  }

  const inferred = {
    speed: speedLevel,
    tap: Math.floor(clamp(Math.round((clickPower - economy.startingClickPower) / upgrades.tap.clickPowerStep), 0, max("tap"))),
    income: Math.floor(clamp(Math.round(Math.log(Math.max(1, incomeMultiplier)) / Math.log(upgrades.income.multiplier)), 0, max("income"))),
    space: Math.floor(clamp(capacity - economy.startingCapacity, 0, max("space")))
  };
  if (!savedLevels) return inferred;
  return Object.fromEntries(Object.keys(inferred).map(id => [id, Math.max(inferred[id], savedLevels[id])]));
}
