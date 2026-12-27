import test from "node:test";
import assert from "node:assert/strict";
import { GEMS } from "../src/js/data/gems.js";
import { ECONOMY } from "../src/js/data/economy.js";
import { boardIncome, mergeAllPairs, simulateScenario } from "./economy-sim.mjs";
import {
  POST_RUBY_GEMS,
  PROGRESSION_EXTENSION_DEPTHS,
  PROGRESSION_RESEARCH_PROFILE_KEYS,
  buildProgressionGemCatalog,
  createProgressionResearchReport
} from "./economy-progression-research.mjs";

test("research catalogs extend Ruby by 0, 2, 4, or 6 valid doubled-income tiers", () => {
  for (const depth of PROGRESSION_EXTENSION_DEPTHS) {
    const catalog = buildProgressionGemCatalog(depth);
    assert.equal(catalog.gemDefinitions.length, GEMS.length + depth);
    assert.equal(catalog.addedGems.length, depth);
    assert.equal(catalog.gemDefinitions[GEMS.length - 1].mergeInto, depth ? POST_RUBY_GEMS[0].id : null);
    for (let index = 0; index < depth; index++) {
      const gem = catalog.gemDefinitions[GEMS.length + index];
      const previous = catalog.gemDefinitions[GEMS.length + index - 1] ?? GEMS[GEMS.length - 1];
      assert.equal(gem.mergeInto, index + 1 < depth ? POST_RUBY_GEMS[index + 1].id : null);
      assert.equal(gem.coinsPerSecond, previous.coinsPerSecond * 2);
      assert.equal(gem.researchOnly, true);
    }
    assert.equal(catalog.gemDefinitions.at(-1).mergeInto, null);
  }
});

test("extended gems preserve doubled-income merging and board-income accounting", () => {
  const catalog = buildProgressionGemCatalog(2).gemDefinitions;
  const ruby = catalog.find(gem => gem.id === "ruby");
  const diamond = catalog.find(gem => gem.id === "diamond");
  const alexandrite = catalog.find(gem => gem.id === "alexandrite");
  assert.equal(ruby.coinsPerSecond * 2, diamond.coinsPerSecond);
  assert.equal(diamond.coinsPerSecond * 2, alexandrite.coinsPerSecond);
  assert.equal(boardIncome([{ type: "diamond" }, { type: "alexandrite" }], 1, catalog),
    diamond.coinsPerSecond + alexandrite.coinsPerSecond);
  const merged = mergeAllPairs([{ type: "ruby" }, { type: "ruby" }], catalog);
  assert.deepEqual(merged, { cells: [{ type: "diamond" }], merges: 1 });
  assert.equal(boardIncome([{ type: "ruby" }, { type: "ruby" }]),
    boardIncome([{ type: "ruby" }, { type: "ruby" }], 1, GEMS));
});

test("simulator rejects malformed research catalogs before advancing a scenario", () => {
  const invalidCatalogs = [
    [{ id: "quartz", name: "Quartz", coinsPerSecond: 1, mergeInto: "missing" }],
    [
      { id: "quartz", name: "Quartz", coinsPerSecond: 1, mergeInto: "amethyst" },
      { id: "amethyst", name: "Amethyst", coinsPerSecond: 2, mergeInto: "quartz" }
    ],
    [
      { id: "quartz", name: "Quartz", coinsPerSecond: 1, mergeInto: null },
      { id: "quartz", name: "Duplicate", coinsPerSecond: 1, mergeInto: null }
    ],
    [{ id: "quartz", name: "Quartz", coinsPerSecond: Infinity, mergeInto: null }]
  ];
  for (const gemDefinitions of invalidCatalogs) {
    assert.throws(() => simulateScenario({ hours: 0.01, gemDefinitions }));
  }
});

test("research catalog validation rejects unsupported extension depths", () => {
  for (const depth of [-1, 1, 3, 8, "2", null]) {
    assert.throws(() => buildProgressionGemCatalog(depth), /extension depth/);
  }
});

test("custom gem catalogs preserve original game discovery timings and do not mutate live data", () => {
  const originalGems = structuredClone(GEMS);
  const catalog = buildProgressionGemCatalog(2);
  const baseline = simulateScenario({
    hours: 8,
    activity: "continuous",
    interactionMode: "auto",
    purchaseOrder: ["speed", "income", "space"],
    purchasesPerMinute: 6
  });
  const extended = simulateScenario({
    hours: 8,
    activity: "continuous",
    interactionMode: "auto",
    purchaseOrder: ["speed", "income", "space"],
    purchasesPerMinute: 6,
    gemDefinitions: catalog.gemDefinitions
  });
  for (const gem of GEMS) {
    assert.equal(extended.firstDiscoverySeconds[gem.name], baseline.firstDiscoverySeconds[gem.name]);
  }
  assert.ok(extended.firstDiscoverySeconds.Diamond > 0);
  assert.deepEqual(GEMS, originalGems);
  assert.equal(GEMS.length, 10);
  assert.equal(GEMS.at(-1).mergeInto, null);
  assert.equal(ECONOMY.maxCapacity, 16);
});

test("progression research report is deterministic and compares activity profiles without live mutations", () => {
  const options = { days: 1, profileKeys: ["dailyCasual", "autoBuyer"] };
  const first = createProgressionResearchReport(options);
  const second = createProgressionResearchReport(options);
  assert.deepEqual(first, second);
  assert.equal(first.experiment.liveEconomyMutated, false);
  assert.equal(first.experiment.liveGemDataMutated, false);
  assert.equal(first.experiment.playerFacingBehaviourChanged, false);
  assert.deepEqual(first.experiment.extensionDepths, [0, 2, 4, 6]);
  assert.deepEqual(Object.keys(first.candidates[0].profiles), options.profileKeys);
  assert.equal(first.experiment.currentGemCount, 10);
  assert.equal(first.candidates[0].totalGemCount, 10);
  assert.equal(first.comparisons["2"].preRubyTimingsUnchanged, true);
  assert.equal(first.comparisons["4"].preRubyTimingsUnchanged, true);
  assert.equal(first.comparisons["6"].preRubyTimingsUnchanged, true);
  assert.equal(first.comparisons["2"].firstRubyTimingsUnchanged, true);
  assert.ok(first.candidates.find(candidate => candidate.extensionDepth === 2)
    .profiles.autoBuyer.progression.discoveredAddedGemCount > 0);
});

test("progression report validates horizons, profiles, and extension controls", () => {
  assert.throws(() => createProgressionResearchReport({ days: 0 }), /1 to 60/);
  assert.throws(() => createProgressionResearchReport({ profileKeys: [] }), /Profile keys/);
  assert.throws(() => createProgressionResearchReport({ profileKeys: ["unknown"] }), /Profile keys/);
  assert.throws(() => createProgressionResearchReport({ profileKeys: ["dailyBuyer", "dailyBuyer"] }), /Profile keys/);
  assert.throws(() => createProgressionResearchReport({ extensionDepths: [2, 4] }), /include the current zero-extension control/);
  assert.equal(PROGRESSION_RESEARCH_PROFILE_KEYS.length, 10);
});
