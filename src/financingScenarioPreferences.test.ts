import test from "node:test";
import assert from "node:assert/strict";
import type { FinancingState } from "./financingControls.ts";
import {
  createScenarioSnapshot,
  duplicateScenario,
  updateScenarioStrategy,
  type FinancingScenario,
} from "./financingScenarios.ts";
import {
  addFinancingScenario,
  clearFinancingScenarios,
  FINANCING_SCENARIOS_KEY,
  FINANCING_SCENARIOS_LEGACY_KEY,
  readFinancingScenarios,
  removeFinancingScenario,
  renameFinancingScenario,
  saveFinancingScenarios,
  updateFinancingScenario,
} from "./financingScenarioPreferences.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  let writes = 0;
  return {
    getItem(key: string) { return data.get(key) ?? null; },
    setItem(key: string, value: string) { writes += 1; data.set(key, value); },
    get writes() { return writes; },
    raw(key: string) { return data.get(key) ?? null; },
  };
}

const sampleState: FinancingState = {
  property: 600000,
  entry: 120000,
  financingRate: 9.5,
  termMonths: 360,
  fgtsSalary: 12000,
  fgtsSalaryGrowth: 2,
  fgtsMode: "PRAZO",
  method: "SAC",
};

const fixedDate = new Date(2026, 11, 9);

function makeScenario(id: string, patch: Partial<FinancingState> = {}, includeFgts = true, name?: string): FinancingScenario {
  const snap = createScenarioSnapshot({
    state: { ...sampleState, ...patch },
    includeFgts,
    id,
    name,
    now: fixedDate,
  });
  if (!snap.ok) throw new Error(snap.error);
  return snap.scenario;
}

test("old snapshots recover the penultimate payment without overwriting the final settlement or storage", () => {
  const scenario = makeScenario("old", { method: "PRICE" });
  const expected = scenario.results.penultimatePayment;
  assert.ok(expected && expected > scenario.results.lastPayment);
  delete scenario.results.penultimatePayment;
  const storage = memoryStorage({
    [FINANCING_SCENARIOS_KEY]: JSON.stringify({ version: 2, scenarios: [scenario] }),
  });
  const [restored] = readFinancingScenarios(storage);
  assert.deepEqual(restored.results, { ...scenario.results, penultimatePayment: expected });
  assert.equal(storage.writes, 0);
});

test("reading empty storage returns [] without writing", () => {
  const storage = memoryStorage();
  assert.deepEqual(readFinancingScenarios(storage), []);
  assert.equal(storage.writes, 0);
});

test("add, read, update, duplicate-after, rename, remove and clear persist v2 scenarios in localStorage", () => {
  const storage = memoryStorage();
  const s1 = makeScenario("s1", { method: "SAC" }, true);
  const s2 = makeScenario("s2", { method: "PRICE" }, false);

  const added1 = addFinancingScenario(s1, storage);
  assert.equal(added1.ok, true);
  const added2 = addFinancingScenario(s2, storage);
  assert.equal(added2.ok, true);

  const raw = JSON.parse(storage.raw(FINANCING_SCENARIOS_KEY) ?? "null") as { version: number; scenarios: FinancingScenario[] };
  assert.equal(raw.version, 2);
  assert.equal(raw.scenarios.length, 2);

  const restored = readFinancingScenarios(storage);
  assert.deepEqual(restored, [s1, s2]);

  // Duplicate s1 right after s1
  const s1Copy = duplicateScenario(s1, [s1.name, s2.name], { id: "s1-copy", now: fixedDate });
  const inserted = addFinancingScenario(s1Copy, storage, { afterId: "s1" });
  assert.equal(inserted.ok, true);
  if (inserted.ok) {
    assert.deepEqual(inserted.scenarios.map(s => s.id), ["s1", "s1-copy", "s2"]);
  }

  // Update strategy of s1-copy in place
  const updatedStrategy = updateScenarioStrategy(s1Copy, { method: "PRICE", amortizationStrategy: "monthly" }, {
    existingNames: [s1.name, s2.name],
    now: fixedDate,
  });
  assert.equal(updatedStrategy.ok, true);
  if (!updatedStrategy.ok) return;
  const persistedUpdate = updateFinancingScenario(updatedStrategy.scenario, storage);
  assert.equal(persistedUpdate.ok, true);
  if (persistedUpdate.ok) {
    assert.deepEqual(persistedUpdate.scenarios.map(s => s.id), ["s1", "s1-copy", "s2"]);
    assert.equal(persistedUpdate.scenarios[1].inputs.amortizationStrategy, "monthly");
    assert.equal(persistedUpdate.scenarios[1].name, "PRICE · 30 anos · amortizar mensal · com FGTS");
    assert.equal(persistedUpdate.scenarios[1].customName, false);
  }

  // Rename valid sets customName = true
  const renamed = renameFinancingScenario("s1", "  Banco A · SAC  ", storage);
  assert.equal(renamed.ok, true);
  if (renamed.ok) {
    assert.equal(renamed.scenarios[0].name, "Banco A · SAC");
    assert.equal(renamed.scenarios[0].customName, true);
    assert.equal(renamed.scenarios[2].name, s2.name);
    assert.equal(renamed.scenarios[2].customName, false);
  }

  // Rename blank or unknown id fails without changing saved scenarios
  const writesBeforeInvalid = storage.writes;
  const blank = renameFinancingScenario("s1", "   ", storage);
  assert.equal(blank.ok, false);
  const missing = renameFinancingScenario("does-not-exist", "Outro", storage);
  assert.equal(missing.ok, false);
  const missingUpdate = updateFinancingScenario({ ...s1, id: "nope" }, storage);
  assert.equal(missingUpdate.ok, false);
  assert.equal(storage.writes, writesBeforeInvalid);

  // Remove one
  const removed = removeFinancingScenario("s1", storage);
  assert.equal(removed.ok, true);
  if (removed.ok) {
    assert.deepEqual(removed.scenarios.map(s => s.id), ["s1-copy", "s2"]);
  }

  // Clear all
  const cleared = clearFinancingScenarios(storage);
  assert.equal(cleared.ok, true);
  assert.deepEqual(readFinancingScenarios(storage), []);
});

test("migrates legacy v1 scenarios from muda.financing.scenarios.v1 without data loss and infers customName", () => {
  const autoScenario = makeScenario("v1-auto", { method: "SAC" }, true);
  const customScenario = makeScenario("v1-custom", { method: "PRICE" }, false, "Proposta Caixa");

  // Strip customName to match exact v1 schema persisted by commit a3c1579
  const v1Auto: Record<string, unknown> = { ...autoScenario };
  delete v1Auto.customName;
  const v1Custom: Record<string, unknown> = { ...customScenario };
  delete v1Custom.customName;

  const storage = memoryStorage({
    [FINANCING_SCENARIOS_LEGACY_KEY]: JSON.stringify({
      version: 1,
      scenarios: [v1Auto, v1Custom],
    }),
  });

  // Reading legacy v1 works without mutating storage
  const loaded = readFinancingScenarios(storage);
  assert.equal(storage.writes, 0);
  assert.equal(loaded.length, 2);
  assert.equal(loaded[0].id, "v1-auto");
  assert.equal(loaded[0].customName, false);
  assert.equal(loaded[1].id, "v1-custom");
  assert.equal(loaded[1].name, "Proposta Caixa");
  assert.equal(loaded[1].customName, true);

  // Changing strategy on migrated auto scenario updates name; custom scenario keeps name; writes to v2
  const updatedAuto = updateScenarioStrategy(loaded[0], { method: "PRICE" }, {
    existingNames: [loaded[1].name],
    now: fixedDate,
  });
  assert.equal(updatedAuto.ok, true);
  if (!updatedAuto.ok) return;
  const persisted = updateFinancingScenario(updatedAuto.scenario, storage);
  assert.equal(persisted.ok, true);
  assert.ok(storage.raw(FINANCING_SCENARIOS_KEY) !== null);
  const v2Raw = JSON.parse(storage.raw(FINANCING_SCENARIOS_KEY)!) as { version: number; scenarios: FinancingScenario[] };
  assert.equal(v2Raw.version, 2);
  assert.equal(v2Raw.scenarios.length, 2);
  assert.equal(v2Raw.scenarios[0].name, "PRICE · 30 anos · com FGTS");
  assert.equal(v2Raw.scenarios[0].customName, false);
  assert.equal(v2Raw.scenarios[1].name, "Proposta Caixa");
  assert.equal(v2Raw.scenarios[1].customName, true);

  // Clearing writes empty v2 so legacy v1 does not resurrect deleted scenarios
  const cleared = clearFinancingScenarios(storage);
  assert.equal(cleared.ok, true);
  assert.deepEqual(readFinancingScenarios(storage), []);
});

test("corrupt, unsupported or partially invalid stored documents are ignored safely without writing", () => {
  const valid = makeScenario("valid-1");
  const corrupt = memoryStorage({ [FINANCING_SCENARIOS_KEY]: "{not-json" });
  assert.deepEqual(readFinancingScenarios(corrupt), []);
  assert.equal(corrupt.writes, 0);

  const wrongVersionV2 = memoryStorage({
    [FINANCING_SCENARIOS_KEY]: JSON.stringify({ version: 3, scenarios: [valid] }),
  });
  assert.deepEqual(readFinancingScenarios(wrongVersionV2), []);
  assert.equal(wrongVersionV2.writes, 0);

  const wrongVersionV1 = memoryStorage({
    [FINANCING_SCENARIOS_LEGACY_KEY]: JSON.stringify({ version: 99, scenarios: [valid] }),
  });
  assert.deepEqual(readFinancingScenarios(wrongVersionV1), []);
  assert.equal(wrongVersionV1.writes, 0);

  const mixed = memoryStorage({
    [FINANCING_SCENARIOS_KEY]: JSON.stringify({
      version: 2,
      scenarios: [
        valid,
        { id: "bad-1", name: "", customName: false, inputs: {}, results: {} },
        { ...valid, id: "valid-1" }, // duplicate id ignored
        null,
      ],
    }),
  });
  assert.deepEqual(readFinancingScenarios(mixed), [valid]);
  assert.equal(mixed.writes, 0);
});

test("blocked storage fails safely on read and returns user-facing error on write", () => {
  const blocked = {
    getItem() { throw new Error("blocked"); },
    setItem() { throw new Error("quota exceeded"); },
  };
  assert.deepEqual(readFinancingScenarios(blocked), []);
  const s1 = makeScenario("s1");
  assert.equal(addFinancingScenario(s1, blocked).ok, false);
  assert.equal(updateFinancingScenario(s1, blocked).ok, false);
  assert.equal(saveFinancingScenarios([s1], blocked).ok, false);
  assert.equal(renameFinancingScenario("s1", "Novo", blocked).ok, false);
  assert.equal(removeFinancingScenario("s1", blocked).ok, false);
  assert.equal(clearFinancingScenarios(blocked).ok, false);
});
