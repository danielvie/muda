import test from "node:test";
import assert from "node:assert/strict";
import type { FinancingState } from "./financingControls.ts";
import { createScenarioSnapshot, type FinancingScenario } from "./financingScenarios.ts";
import {
  addFinancingScenario,
  clearFinancingScenarios,
  FINANCING_SCENARIOS_KEY,
  readFinancingScenarios,
  removeFinancingScenario,
  renameFinancingScenario,
  saveFinancingScenarios,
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

function makeScenario(id: string, patch: Partial<FinancingState> = {}, includeFgts = true, name?: string): FinancingScenario {
  const snap = createScenarioSnapshot({
    state: { ...sampleState, ...patch },
    includeFgts,
    id,
    name,
    now: new Date(2026, 11, 9),
  });
  if (!snap.ok) throw new Error(snap.error);
  return snap.scenario;
}

test("reading empty storage returns [] without writing", () => {
  const storage = memoryStorage();
  assert.deepEqual(readFinancingScenarios(storage), []);
  assert.equal(storage.writes, 0);
});

test("add, read, rename, remove and clear persist versioned scenarios in localStorage", () => {
  const storage = memoryStorage();
  const s1 = makeScenario("s1", { method: "SAC" }, true);
  const s2 = makeScenario("s2", { method: "PRICE" }, false);

  const added1 = addFinancingScenario(s1, storage);
  assert.equal(added1.ok, true);
  const added2 = addFinancingScenario(s2, storage);
  assert.equal(added2.ok, true);

  const raw = JSON.parse(storage.raw(FINANCING_SCENARIOS_KEY) ?? "null") as { version: number; scenarios: FinancingScenario[] };
  assert.equal(raw.version, 1);
  assert.equal(raw.scenarios.length, 2);

  const restored = readFinancingScenarios(storage);
  assert.deepEqual(restored, [s1, s2]);

  // Rename valid
  const renamed = renameFinancingScenario("s1", "  Banco A · SAC  ", storage);
  assert.equal(renamed.ok, true);
  if (renamed.ok) {
    assert.equal(renamed.scenarios[0].name, "Banco A · SAC");
    assert.equal(renamed.scenarios[1].name, s2.name);
  }

  // Rename blank or unknown id fails without changing saved scenarios
  const writesBeforeInvalid = storage.writes;
  const blank = renameFinancingScenario("s1", "   ", storage);
  assert.equal(blank.ok, false);
  const missing = renameFinancingScenario("does-not-exist", "Outro", storage);
  assert.equal(missing.ok, false);
  assert.equal(storage.writes, writesBeforeInvalid);

  // Remove one
  const removed = removeFinancingScenario("s1", storage);
  assert.equal(removed.ok, true);
  if (removed.ok) {
    assert.deepEqual(removed.scenarios.map(s => s.id), ["s2"]);
  }

  // Clear all
  const cleared = clearFinancingScenarios(storage);
  assert.equal(cleared.ok, true);
  assert.deepEqual(readFinancingScenarios(storage), []);
});

test("corrupt, unsupported or partially invalid stored documents are ignored safely without writing", () => {
  const valid = makeScenario("valid-1");
  const corrupt = memoryStorage({ [FINANCING_SCENARIOS_KEY]: "{not-json" });
  assert.deepEqual(readFinancingScenarios(corrupt), []);
  assert.equal(corrupt.writes, 0);

  const wrongVersion = memoryStorage({
    [FINANCING_SCENARIOS_KEY]: JSON.stringify({ version: 2, scenarios: [valid] }),
  });
  assert.deepEqual(readFinancingScenarios(wrongVersion), []);
  assert.equal(wrongVersion.writes, 0);

  const mixed = memoryStorage({
    [FINANCING_SCENARIOS_KEY]: JSON.stringify({
      version: 1,
      scenarios: [
        valid,
        { id: "bad-1", name: "", inputs: {}, results: {} },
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
  assert.equal(saveFinancingScenarios([s1], blocked).ok, false);
  assert.equal(renameFinancingScenario("s1", "Novo", blocked).ok, false);
  assert.equal(removeFinancingScenario("s1", blocked).ok, false);
  assert.equal(clearFinancingScenarios(blocked).ok, false);
});
