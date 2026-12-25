/** Shared economy and upgrade balance configuration. Keep the simulator and game on these values. */
export const ECONOMY = Object.freeze({
  boardSize: 4,
  startingCapacity: 8,
  maxCapacity: 16,
  baseCrateIntervalMs: 30_000,
  minCrateIntervalMs: 9_000,
  offlineCapSeconds: 8 * 60 * 60,
  startingClickPower: 0.035,
  maxClickPower: 0.35,
  clickPowerStep: 0.025,
  incomeMultiplierStart: 1,
  legacyIncomeMultiplierCeiling: 1000,
  maxIncomeUpgradeLevels: 4
});

/**
 * Upgrade prices use exponential tier costs to prevent unlimited fixed-price
 * purchases. maxLevel is also the UI's hard stop: maxed upgrades are disabled.
 */
export const UPGRADES = Object.freeze({
  speed: Object.freeze({
    id: "speed",
    name: "Quicker deliveries",
    description: "Crates arrive 15% faster.",
    baseCost: 180,
    growth: 1.65,
    maxLevel: 8,
    intervalMultiplier: 0.85
  }),
  tap: Object.freeze({
    id: "tap",
    name: "Gentle nudge",
    description: "Each tap adds more generator progress.",
    baseCost: 120,
    growth: 1.55,
    maxLevel: 13,
    clickPowerStep: ECONOMY.clickPowerStep
  }),
  income: Object.freeze({
    id: "income",
    name: "Crystal knowledge",
    description: "All discovered gems earn 20% more coins.",
    baseCost: 300,
    growth: 2,
    maxLevel: ECONOMY.maxIncomeUpgradeLevels,
    multiplier: 1.2
  }),
  space: Object.freeze({
    id: "space",
    name: "Expand the workbench",
    description: "Unlock one more board cell.",
    baseCost: 10_000,
    growth: 2,
    maxLevel: ECONOMY.maxCapacity - ECONOMY.startingCapacity
  })
});
