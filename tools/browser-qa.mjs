#!/usr/bin/env node
/**
 * Dependency-free Chromium integration checks for the Merge Gems UI.
 *
 * The harness inlines the repository's exact HTML/CSS/JS sources into an
 * about:blank test document. This avoids relying on a local HTTP server or
 * file navigation being permitted by the browser environment. Module imports
 * are preserved as isolated module scopes; Node's test suite separately checks
 * the real module graph.
 *
 * Usage: node tools/browser-qa.mjs
 * Optional: CHROME_BIN=/path/to/chromium node tools/browser-qa.mjs
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROFILE = await mkdtemp(path.join(os.tmpdir(), "merge-gems-browser-qa-"));
const CHROME = process.env.CHROME_BIN || "chromium";
const STORAGE_KEY = "merge-gems-save-v1";
let browser;
let port;
let failures = 0;
const results = [];

function check(name, fn) {
  try {
    const detail = fn();
    results.push({ name, status: "PASS", detail: detail ?? "" });
  } catch (error) {
    failures++;
    results.push({ name, status: "FAIL", detail: error.message });
  }
}

function stripImports(source) {
  return source.replace(/^\s*import\s+[^;]+;\s*$/gm, "");
}

async function buildFixture() {
  const [html, css, gems, economy, core, main] = await Promise.all([
    readFile(path.join(ROOT, "index.html"), "utf8"),
    readFile(path.join(ROOT, "src/css/main.css"), "utf8"),
    readFile(path.join(ROOT, "src/js/data/gems.js"), "utf8"),
    readFile(path.join(ROOT, "src/js/data/economy.js"), "utf8"),
    readFile(path.join(ROOT, "src/js/core/economy.js"), "utf8"),
    readFile(path.join(ROOT, "src/js/main.js"), "utf8")
  ]);

  const bundle = [
    "window.__mergeGemsModules = {};",
    `(function(){\n${gems.replace(/^export\s+/gm, "")}\nwindow.__mergeGemsModules.gems={GEMS,STARTING_GEM};\n})();`,
    `(function(){\n${economy.replace(/^export\s+/gm, "")}\nwindow.__mergeGemsModules.economy={ECONOMY,UPGRADES};\n})();`,
    `(function(){\nconst {GEMS,STARTING_GEM}=window.__mergeGemsModules.gems;\nconst {ECONOMY,UPGRADES}=window.__mergeGemsModules.economy;\n${stripImports(core).replace(/^export\s+/gm, "")}\nwindow.__mergeGemsModules.core={calculateIncome,buyUpgrade,inferUpgradeLevels,hasMergeablePair,normalizeSavedIncomeMultiplier};\n})();`,
    `(function(){\nconst {GEMS,STARTING_GEM}=window.__mergeGemsModules.gems;\nconst {ECONOMY,UPGRADES}=window.__mergeGemsModules.economy;\nconst {calculateIncome,buyUpgrade,inferUpgradeLevels,hasMergeablePair,normalizeSavedIncomeMultiplier}=window.__mergeGemsModules.core;\n${stripImports(main)}\n})();`
  ].join("\n\n");

  const withCss = html.replace(
    '<link rel="stylesheet" href="src/css/main.css">',
    `<style>\n${css}\n</style>`
  );
  assert.ok(withCss.includes(`<script type="module" src="src/js/main.js"></script>`), "Expected main module script tag was not found in index.html");
  return withCss.replace(
    '<script type="module" src="src/js/main.js"></script>',
    `<script>\n${bundle}\n</script>`
  );
}

class CDPPage {
  constructor(target) {
    this.target = target;
    this.ws = new WebSocket(target.webSocketDebuggerUrl);
    this.nextId = 0;
    this.pending = new Map();
    this.events = [];
  }

  async connect() {
    await new Promise((resolve, reject) => {
      this.ws.addEventListener("open", resolve, { once: true });
      this.ws.addEventListener("error", reject, { once: true });
    });
    this.ws.addEventListener("message", event => {
      const message = JSON.parse(event.data);
      if (message.id && this.pending.has(message.id)) {
        const pending = this.pending.get(message.id);
        this.pending.delete(message.id);
        if (message.error) pending.reject(new Error(message.error.message));
        else pending.resolve(message.result);
      } else if (message.method) {
        this.events.push(message);
      }
    });
    await this.send("Runtime.enable");
    await this.send("Page.enable");
    await this.send("Log.enable");
  }

  send(method, params = {}) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
      userGesture: true
    });
    if (response.exceptionDetails) {
      const description = response.exceptionDetails.exception?.description || response.exceptionDetails.text;
      throw new Error(description || JSON.stringify(response.exceptionDetails));
    }
    return response.result?.value;
  }

  async load(fixture, seed = null, viewport = { width: 1440, height: 900, mobile: false }) {
    await this.send("Emulation.setDeviceMetricsOverride", {
      width: viewport.width,
      height: viewport.height,
      deviceScaleFactor: 1,
      mobile: viewport.mobile
    });
    const tree = await this.send("Page.getFrameTree");
    const frameId = tree.frameTree.frame.id;
    const seedJson = JSON.stringify(seed ? JSON.stringify(seed) : null);
    await this.evaluate(`(() => {
      const seed = ${seedJson};
      const store = new Map(seed ? [[${JSON.stringify(STORAGE_KEY)}, seed]] : []);
      window.__qaStore = store;
      Object.defineProperty(window, "localStorage", { configurable: true, value: {
        getItem: key => store.has(String(key)) ? store.get(String(key)) : null,
        setItem: (key, value) => store.set(String(key), String(value)),
        removeItem: key => store.delete(String(key)),
        clear: () => store.clear(),
        key: index => [...store.keys()][index] ?? null,
        get length() { return store.size; }
      }});
      window.__qaErrors = [];
      window.addEventListener("error", event => window.__qaErrors.push(event.message || "window error"));
      window.addEventListener("unhandledrejection", event => window.__qaErrors.push(String(event.reason)));
    })()`);
    await this.send("Page.setDocumentContent", { frameId, html: fixture });
    await delay(250);
  }

  async close() {
    await this.send("Page.close").catch(() => {});
    this.ws.close();
  }

  get errors() {
    return this.events
      .filter(event => event.method === "Runtime.exceptionThrown" || (event.method === "Log.entryAdded" && event.params.entry?.level === "error"))
      .map(event => event.params.exceptionDetails?.exception?.description || event.params.entry?.text || "unknown browser error");
  }
}

async function assertNoBrowserErrors(page, label) {
  const inPage = await page.evaluate("window.__qaErrors || []").catch(error => [error.message]);
  const errors = [...inPage, ...page.errors];
  check(`${label} has no browser errors`, () => {
    assert.deepEqual(errors, []);
    return "no uncaught exceptions or console errors";
  });
}

async function createPage(fixture, seed = null, viewport) {
  const response = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" });
  if (!response.ok) throw new Error(`Chromium could not create a test page: HTTP ${response.status}`);
  const page = new CDPPage(await response.json());
  await page.connect();
  await page.load(fixture, seed, viewport);
  return page;
}

function saveSeed({ capacity = 8, cells = Array(16).fill(null), coins = 0, crateProgress = 0, crateInterval = 30_000, clickPower = 0.035, incomeMultiplier = 1, upgradeLevels, discovered = [], tab = "sanctuary" } = {}) {
  return {
    coins, dust: 0, cells, capacity, crateProgress, crateInterval, clickPower,
    incomeMultiplier, ...(upgradeLevels ? { upgradeLevels } : {}), discovered,
    selected: null, tab, lastSeen: Date.now(), totalEarned: 0
  };
}

async function main() {
  const fixture = await buildFixture();
  browser = spawn(CHROME, [
    "--headless=new", "--no-sandbox", "--disable-gpu", "--disable-dev-shm-usage",
    "--remote-debugging-port=0", "--remote-allow-origins=*", `--user-data-dir=${PROFILE}`,
    "about:blank"
  ], { stdio: "ignore" });

  const portFile = path.join(PROFILE, "DevToolsActivePort");
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      const [portLine] = (await readFile(portFile, "utf8")).split(/\r?\n/);
      port = Number(portLine);
      if (Number.isInteger(port) && port > 0) break;
    } catch {}
    if (browser.exitCode !== null) throw new Error(`Chromium exited early with code ${browser.exitCode}`);
    await delay(100);
  }
  if (!port) throw new Error("Timed out waiting for Chromium remote debugging port");

  // Desktop: real app source, first render, and responsive bounds.
  const desktop = await createPage(fixture);
  try {
    const initial = await desktop.evaluate(`({
      title:document.title,
      cells:document.querySelectorAll("#board .cell").length,
      capacity:document.querySelector("#capacity").textContent,
      scrollWidth:document.documentElement.scrollWidth,
      clientWidth:document.documentElement.clientWidth,
      shell:document.querySelector(".game-shell").getBoundingClientRect().toJSON()
    })`);
    check("desktop initial render", () => {
      assert.equal(initial.title, "Merge Gems");
      assert.equal(initial.cells, 16);
      assert.equal(initial.capacity, "8");
      assert.equal(initial.scrollWidth, initial.clientWidth, "desktop has horizontal overflow");
      return `${initial.cells} cells, ${initial.capacity} unlocked, no horizontal overflow`;
    });

    await desktop.evaluate(`document.querySelector('[data-tab="collection"]').click()`);
    const encyclopedia = await desktop.evaluate(`({text:document.querySelector('#tab-content').innerText,count:document.querySelectorAll('#tab-content .collection-item').length})`);
    check("fresh Encyclopedia reveals no undiscovered gems", () => {
      assert.ok(encyclopedia.text.includes("0 of 10 gems discovered"));
      assert.equal(encyclopedia.count, 0);
      return "0/10 discoveries; no locked gem entries are displayed";
    });

    await desktop.send("Emulation.setDeviceMetricsOverride", { width: 1024, height: 600, deviceScaleFactor: 1, mobile: false });
    await delay(100);
    const compact = await desktop.evaluate(`({scrollWidth:document.documentElement.scrollWidth,clientWidth:document.documentElement.clientWidth,scrollHeight:document.documentElement.scrollHeight,clientHeight:document.documentElement.clientHeight,board:document.querySelector("#board").getBoundingClientRect().toJSON()})`);
    check("compact desktop viewport", () => {
      assert.equal(compact.scrollWidth, compact.clientWidth, "1024px desktop has horizontal overflow");
      assert.ok(compact.scrollHeight <= compact.clientHeight, "1024×600 desktop requires page scrolling");
      assert.ok(compact.board.width > 0 && compact.board.height > 0, "board is not visible");
      return `1024×600; board ${Math.round(compact.board.width)}×${Math.round(compact.board.height)}`;
    });

    await desktop.evaluate(`document.querySelector('[data-tab="shop"]').click()`);
    const shop = await desktop.evaluate(`({text:document.querySelector("#tab-content").innerText,buttons:[...document.querySelectorAll("#tab-content .buy-button")].map(b=>({id:b.dataset.id,text:b.innerText,disabled:b.disabled}))})`);
    check("upgrade labels and starting prices", () => {
      for (const [id, price] of [["speed", "180"], ["tap", "120"], ["income", "300"], ["space", "10,000"]]) {
        const button = shop.buttons.find(item => item.id === id);
        assert.ok(button, `missing ${id} upgrade button`);
        assert.ok(button.text.includes(price), `${id} price did not show ${price}: ${button.text}`);
        assert.ok(shop.text.includes("Level 0"), "upgrade levels are not shown");
      }
      return shop.buttons.map(item => `${item.id}: ${item.text}`).join("; ");
    });

    const screenshots = await desktop.send("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    await writeFile(path.join(PROFILE, "desktop-1024x600.png"), Buffer.from(screenshots.data, "base64"));
  } finally {
    await assertNoBrowserErrors(desktop, 'desktop');
    await desktop.close();
  }

  // Purchase path: one space level and four income levels, checking price escalation/caps.
  const purchase = await createPage(fixture, saveSeed({ coins: 1_000_000, tab: "shop", upgradeLevels: { speed: 0, tap: 0, income: 0, space: 0 } }));
  try {
    await purchase.evaluate(`document.querySelector('#tab-content [data-id="space"]').click()`);
    const space = await purchase.evaluate(`({save:JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY)})),button:document.querySelector('#tab-content [data-id="space"]').innerText})`);
    check("space upgrade purchase", () => {
      assert.equal(space.save.capacity, 9);
      assert.equal(space.save.upgradeLevels.space, 1);
      assert.equal(space.save.coins, 990_000);
      assert.ok(space.button.includes("20,000"));
      return `capacity ${space.save.capacity}, next cost ${space.button}`;
    });

    for (let level = 0; level < 4; level++) {
      await purchase.evaluate(`document.querySelector('#tab-content [data-id="income"]').click()`);
    }
    const income = await purchase.evaluate(`({save:JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY)})),button:document.querySelector('#tab-content [data-id="income"]').innerText,disabled:document.querySelector('#tab-content [data-id="income"]').disabled})`);
    check("finite income upgrade levels", () => {
      assert.equal(income.save.upgradeLevels.income, 4);
      assert.ok(Math.abs(income.save.incomeMultiplier - 1.2 ** 4) < 1e-10);
      assert.equal(income.button, "MAX");
      assert.equal(income.disabled, true);
      return `multiplier ${income.save.incomeMultiplier.toFixed(4)}, button MAX/disabled`;
    });
  } finally {
    await assertNoBrowserErrors(purchase, 'purchase flow');
    await purchase.close();
  }

  // Legacy save migration: preserve earned value, infer maxed old upgrade levels.
  const legacy = saveSeed({
    coins: 25_000, cells: Array.from({ length: 16 }, (_, i) => i === 0 ? { type: "quartz", level: 2 } : null),
    capacity: 16, crateInterval: 9_000, clickPower: 0.35, incomeMultiplier: 1000, tab: "shop"
  });
  const old = await createPage(fixture, legacy);
  try {
    await old.evaluate(`document.querySelector('[data-tab="shop"]').click()`);
    const migrated = await old.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY)}))`);
    check("legacy save migration preserves progress", () => {
      assert.equal(migrated.incomeMultiplier, 1000, "legacy income was silently reduced");
      assert.deepEqual(migrated.upgradeLevels, { speed: 8, tap: 13, income: 4, space: 8 });
      assert.equal(migrated.capacity, 16);
      assert.equal(migrated.cells[0].type, "citrine", "legacy gem level 2 did not migrate to Citrine");
      assert.ok(migrated.discovered.includes("amethyst") && migrated.discovered.includes("citrine"));
      return `legacy multiplier preserved at ${migrated.incomeMultiplier}×; gem level 2 became Citrine; old upgrades inferred and maxed`;
    });
    const maxButtons = await old.evaluate(`({buttons:[...document.querySelectorAll('#tab-content .buy-button')].map(b=>({id:b.dataset.id,text:b.innerText,disabled:b.disabled}))})`);
    check("all legacy maxed upgrades disabled", () => {
      assert.equal(maxButtons.buttons.length, 4);
      assert.ok(maxButtons.buttons.every(button => button.text === "MAX" && button.disabled));
      return "all four upgrades display MAX and are disabled";
    });
  } finally {
    await assertNoBrowserErrors(old, 'legacy migration');
    await old.close();
  }

  // Opening crates unlocks Quartz and starts passive income.
  const crateCells = Array(16).fill(null);
  crateCells[0] = { type: "crate" };
  const crate = await createPage(fixture, saveSeed({ cells: crateCells }));
  try {
    await crate.evaluate(`document.querySelectorAll('#board .cell')[0].click()`);
    await delay(1100);
    const opened = await crate.evaluate(`({save:JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY)})),coins:document.querySelector('#coins').textContent})`);
    check("crate opening and passive income", () => {
      assert.equal(opened.save.cells[0].type, "quartz");
      assert.ok(opened.save.discovered.includes("quartz"));
      assert.ok(Number(opened.coins.replace(/,/g, "")) > 0, "Quartz generated no coins after one tick");
      return `crate opened into Quartz; wallet ${opened.coins} after passive income tick`;
    });
    await crate.evaluate(`document.querySelector('[data-tab="collection"]').click()`);
    const unlockedOnly = await crate.evaluate(`({text:document.querySelector('#tab-content').innerText,count:document.querySelectorAll('#tab-content .collection-item').length,gem:document.querySelector('#tab-content .collection-item strong')?.innerText})`);
    check("Encyclopedia reveals only the discovered Quartz", () => {
      assert.equal(unlockedOnly.count, 1);
      assert.equal(unlockedOnly.gem, "Quartz");
      assert.ok(unlockedOnly.text.includes("1 of 10 gems discovered"));
      return "exactly Quartz is visible; nine undiscovered entries remain hidden";
    });
  } finally {
    await assertNoBrowserErrors(crate, "crate opening");
    await crate.close();
  }

  // Merge path: two same-tier gems turn into one different gem and one dust.
  const pairCells = Array(16).fill(null);
  pairCells[0] = { type: "quartz" };
  pairCells[1] = { type: "quartz" };
  const merge = await createPage(fixture, saveSeed({ cells: pairCells, discovered: ["quartz"] }));
  try {
    await merge.evaluate(`document.querySelectorAll('#board .cell')[0].click(); document.querySelectorAll('#board .cell')[1].click()`);
    const merged = await merge.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY)}))`);
    check("two-to-one merge and dust", () => {
      assert.equal(merged.cells.filter(cell => cell?.type === "amethyst").length, 1);
      assert.equal(merged.cells.filter(Boolean).length, 1);
      assert.equal(merged.dust, 1);
      assert.ok(merged.discovered.includes("amethyst"));
      return "2 Quartz → 1 Amethyst, 1 Crystal Dust, Encyclopedia updated";
    });
    await merge.evaluate(`document.querySelector('[data-tab="collection"]').click()`);
    const discoveredAfterMerge = await merge.evaluate(`({count:document.querySelectorAll('#tab-content .collection-item').length,names:[...document.querySelectorAll('#tab-content .collection-item strong')].map(node=>node.innerText)})`);
    check("merged gem becomes an Encyclopedia discovery", () => {
      assert.equal(discoveredAfterMerge.count, 2);
      assert.deepEqual(discoveredAfterMerge.names.sort(), ["Amethyst", "Quartz"]);
      return "Quartz and Amethyst appear; the other eight entries remain hidden";
    });
  } finally {
    await assertNoBrowserErrors(merge, 'merge interaction');
    await merge.close();
  }

  // Full board with no pair: the player must be guided to buy more capacity.
  const distinct = ["quartz", "amethyst", "citrine", "rose-quartz", "garnet", "peridot", "topaz", "sapphire"];
  const fullCells = Array(16).fill(null);
  distinct.forEach((id, index) => { fullCells[index] = { type: id }; });
  const blocked = await createPage(fixture, saveSeed({ cells: fullCells, coins: 20_000, capacity: 8, crateProgress: 7_000, tab: "sanctuary" }));
  try {
    const guidance = await blocked.evaluate(`({hint:document.querySelector('#board-hint').innerText,crateDisabled:document.querySelector('#crate-button').disabled})`);
    check("blocked board explains its recovery route", () => {
      assert.ok(guidance.hint.includes("Expand the workbench"));
      assert.equal(guidance.crateDisabled, true);
      return guidance.hint;
    });
    await delay(1100);
    await blocked.evaluate(`document.querySelector('[data-tab="shop"]').click()`);
    const paused = await blocked.evaluate(`JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY)})).crateProgress`);
    check("full board preserves generator progress", () => {
      assert.equal(paused, 7_000);
      return "crate progress remains exactly 7,000ms while board is full";
    });
    await blocked.evaluate(`document.querySelector('#tab-content [data-id="space"]').click()`);
    const recovered = await blocked.evaluate(`({capacity:JSON.parse(localStorage.getItem(${JSON.stringify(STORAGE_KEY)})).capacity,crateDisabled:document.querySelector('#crate-button').disabled})`);
    check("board resumes after capacity upgrade", () => {
      assert.equal(recovered.capacity, 9);
      assert.equal(recovered.crateDisabled, false);
      return "capacity expanded to 9 and crate generator enabled";
    });
  } finally {
    await assertNoBrowserErrors(blocked, 'blocked-board recovery');
    await blocked.close();
  }

  // Full 16-cell endgame: do not suggest an unavailable capacity upgrade.
  const endgameTypes = ["quartz", "amethyst", "citrine", "rose-quartz", "garnet", "peridot", "topaz", "sapphire", "emerald", ...Array(7).fill("ruby")];
  const endgameCells = endgameTypes.map(type => ({ type }));
  const endgame = await createPage(fixture, saveSeed({ cells: endgameCells, capacity: 16, coins: 1_000_000 }));
  try {
    const terminal = await endgame.evaluate(`({hint:document.querySelector('#board-hint').innerText,label:document.querySelector('#crate-label').innerText,rate:document.querySelector('#crate-rate').innerText,disabled:document.querySelector('#crate-button').disabled})`);
    check("maximum-capacity terminal state is explained", () => {
      assert.ok(terminal.hint.includes("More gem tiers are needed"));
      assert.equal(terminal.label, "Collection complete");
      assert.equal(terminal.rate, "No further space available");
      assert.equal(terminal.disabled, true);
      return "terminal collection state is clear and does not promise an unavailable expansion";
    });
  } finally {
    await assertNoBrowserErrors(endgame, "endgame full board");
    await endgame.close();
  }

  // Responsive mobile layout.
  const mobile = await createPage(fixture, null, { width: 390, height: 844, mobile: true });
  try {
    const metrics = await mobile.evaluate(`({width:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,display:getComputedStyle(document.querySelector('.game-shell')).display,bodyHeight:document.body.scrollHeight,boardWidth:document.querySelector('#board').getBoundingClientRect().width})`);
    check("mobile stacked responsive layout", () => {
      assert.equal(metrics.scrollWidth, metrics.width, "mobile has horizontal overflow");
      assert.equal(metrics.display, "flex");
      assert.ok(metrics.bodyHeight >= 844, "mobile page cannot scroll to full content");
      return `390×844; ${metrics.display} layout; board ${Math.round(metrics.boardWidth)}px wide; vertical content ${metrics.bodyHeight}px`;
    });
  } finally {
    await assertNoBrowserErrors(mobile, 'mobile viewport');
    await mobile.close();
  }

  const narrowMobile = await createPage(fixture, null, { width: 320, height: 568, mobile: true });
  try {
    const metrics = await narrowMobile.evaluate(`({width:document.documentElement.clientWidth,scrollWidth:document.documentElement.scrollWidth,bodyHeight:document.body.scrollHeight,boardWidth:document.querySelector('#board').getBoundingClientRect().width})`);
    check("narrow mobile layout", () => {
      assert.equal(metrics.scrollWidth, metrics.width, "320px mobile has horizontal overflow");
      assert.ok(metrics.bodyHeight > 568, "narrow mobile page has no vertical scroll");
      return `320×568; board ${Math.round(metrics.boardWidth)}px wide; vertical content ${metrics.bodyHeight}px`;
    });
  } finally {
    await assertNoBrowserErrors(narrowMobile, "narrow mobile viewport");
    await narrowMobile.close();
  }

  // Aggregate browser-side uncaught exceptions from pages are checked by each page's
  // event queue; also confirm that the built fixture retains the original CSS/HTML.
  check("fixture preserves source UI structure", () => {
    assert.ok(fixture.includes("Gem board"));
    assert.ok(fixture.includes("MERGE GEMS"));
    assert.ok(fixture.includes("<style>"));
    assert.ok(fixture.includes("window.__mergeGemsModules"));
    return "actual index.html, main.css, and JS modules were inlined for browser execution";
  });

  console.log("# Merge Gems Chromium QA");
  for (const result of results) {
    console.log(`${result.status.padEnd(4)} ${result.name}${result.detail ? ` — ${result.detail}` : ""}`);
  }
  console.log(`\n${results.length - failures}/${results.length} checks passed`);
  if (failures) process.exitCode = 1;
}

try {
  await main();
} finally {
  if (browser && browser.exitCode === null) {
    browser.kill("SIGTERM");
    await Promise.race([
      new Promise(resolve => browser.once("exit", resolve)),
      delay(1500)
    ]);
    if (browser.exitCode === null) {
      browser.kill("SIGKILL");
      await new Promise(resolve => browser.once("exit", resolve));
    }
  }
  await rm(PROFILE, { recursive: true, force: true, maxRetries: 5, retryDelay: 150 });
}
