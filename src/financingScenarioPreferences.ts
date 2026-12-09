import type {
  AmortizationStrategy,
  FinancingScenario,
  PayoffYearMonth,
  ScenarioInputs,
  ScenarioResults,
} from "./financingScenarios.ts";

export const FINANCING_SCENARIOS_KEY = "muda.financing.scenarios.v1";

export type FinancingScenarioPreferenceResult =
  | { ok: true; scenarios: FinancingScenario[] }
  | { ok: false; error: string };

type PreferenceStorage = Pick<Storage, "getItem" | "setItem">;

const isFiniteNonNegative = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

function isAmortizationStrategy(value: unknown): value is AmortizationStrategy {
  return value === "standard" || value === "monthly" || value === "crossing";
}

function isPayoffDate(value: unknown): value is PayoffYearMonth | null {
  if (value === null) return true;
  if (!value || typeof value !== "object") return false;
  const candidate = value as Partial<PayoffYearMonth>;
  return (
    typeof candidate.year === "number" &&
    Number.isInteger(candidate.year) &&
    candidate.year >= 1900 &&
    candidate.year <= 9999 &&
    typeof candidate.month === "number" &&
    Number.isInteger(candidate.month) &&
    candidate.month >= 1 &&
    candidate.month <= 12
  );
}

function isValidInputs(value: unknown): value is ScenarioInputs {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<ScenarioInputs>;
  return (
    isFiniteNonNegative(candidate.property) &&
    isFiniteNonNegative(candidate.entry) &&
    isFiniteNonNegative(candidate.financingRate) &&
    candidate.financingRate <= 100 &&
    typeof candidate.termMonths === "number" &&
    Number.isInteger(candidate.termMonths) &&
    candidate.termMonths >= 1 &&
    candidate.termMonths <= 600 &&
    (candidate.method === "SAC" || candidate.method === "PRICE") &&
    isAmortizationStrategy(candidate.amortizationStrategy) &&
    typeof candidate.includeFgts === "boolean" &&
    (candidate.fgtsMode === "PRAZO" || candidate.fgtsMode === "PRESTACAO") &&
    isFiniteNonNegative(candidate.fgtsSalary) &&
    isFiniteNonNegative(candidate.fgtsSalaryGrowth) &&
    (candidate.investmentRate === null || (isFiniteNonNegative(candidate.investmentRate) && candidate.investmentRate <= 100))
  );
}

function isValidResults(value: unknown): value is ScenarioResults {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<ScenarioResults>;
  return (
    isFiniteNonNegative(candidate.financedAmount) &&
    isFiniteNonNegative(candidate.totalOutOfPocket) &&
    isFiniteNonNegative(candidate.fgtsUsed) &&
    isFiniteNonNegative(candidate.totalInterest) &&
    isFiniteNonNegative(candidate.firstPayment) &&
    isFiniteNonNegative(candidate.lastPayment) &&
    isFiniteNonNegative(candidate.averagePayment) &&
    typeof candidate.payoffMonths === "number" &&
    Number.isInteger(candidate.payoffMonths) &&
    candidate.payoffMonths >= 0 &&
    isPayoffDate(candidate.payoffDate)
  );
}

export function isValidFinancingScenario(value: unknown): value is FinancingScenario {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as Partial<FinancingScenario>;
  return (
    typeof candidate.id === "string" &&
    candidate.id.trim().length > 0 &&
    typeof candidate.name === "string" &&
    candidate.name.trim().length > 0 &&
    typeof candidate.createdAt === "string" &&
    candidate.createdAt.trim().length > 0 &&
    isValidInputs(candidate.inputs) &&
    isValidResults(candidate.results)
  );
}

function decode(raw: string | null): FinancingScenario[] {
  try {
    const data: unknown = JSON.parse(raw ?? "null");
    if (!data || typeof data !== "object" || !("version" in data) || data.version !== 1 || !("scenarios" in data)) {
      return [];
    }
    const scenarios = (data as { scenarios: unknown }).scenarios;
    if (!Array.isArray(scenarios)) return [];
    const seen = new Set<string>();
    const valid: FinancingScenario[] = [];
    for (const item of scenarios) {
      if (!isValidFinancingScenario(item) || seen.has(item.id)) continue;
      seen.add(item.id);
      valid.push({
        id: item.id,
        name: item.name.trim(),
        createdAt: item.createdAt,
        inputs: { ...item.inputs },
        results: {
          ...item.results,
          payoffDate: item.results.payoffDate ? { ...item.results.payoffDate } : null,
        },
      });
    }
    return valid;
  } catch {
    return [];
  }
}

export function readFinancingScenarios(storage?: PreferenceStorage): FinancingScenario[] {
  try {
    return decode((storage ?? globalThis.localStorage).getItem(FINANCING_SCENARIOS_KEY));
  } catch {
    return [];
  }
}

function writeScenarios(
  scenarios: readonly FinancingScenario[],
  storage?: PreferenceStorage,
): FinancingScenarioPreferenceResult {
  if (!scenarios.every(isValidFinancingScenario)) {
    return { ok: false, error: "Cenário de financiamento inválido. Os cenários anteriores foram mantidos." };
  }
  const normalized = scenarios.map(scenario => ({
    ...scenario,
    name: scenario.name.trim(),
  }));
  try {
    const store = storage ?? globalThis.localStorage;
    store.setItem(FINANCING_SCENARIOS_KEY, JSON.stringify({ version: 1, scenarios: normalized }));
    return { ok: true, scenarios: normalized };
  } catch {
    return {
      ok: false,
      error: "Não foi possível salvar os cenários neste navegador. Os dados anteriores foram mantidos.",
    };
  }
}

export function saveFinancingScenarios(
  scenarios: readonly FinancingScenario[],
  storage?: PreferenceStorage,
): FinancingScenarioPreferenceResult {
  return writeScenarios(scenarios, storage);
}

export function addFinancingScenario(
  scenario: FinancingScenario,
  storage?: PreferenceStorage,
): FinancingScenarioPreferenceResult {
  if (!isValidFinancingScenario(scenario)) {
    return { ok: false, error: "Cenário de financiamento inválido. Os cenários anteriores foram mantidos." };
  }
  try {
    const store = storage ?? globalThis.localStorage;
    const current = decode(store.getItem(FINANCING_SCENARIOS_KEY));
    const filtered = current.filter(item => item.id !== scenario.id);
    const next = [...filtered, { ...scenario, name: scenario.name.trim() }];
    store.setItem(FINANCING_SCENARIOS_KEY, JSON.stringify({ version: 1, scenarios: next }));
    return { ok: true, scenarios: next };
  } catch {
    return {
      ok: false,
      error: "Não foi possível salvar o cenário neste navegador. Os dados anteriores foram mantidos.",
    };
  }
}

export function renameFinancingScenario(
  id: string,
  name: string,
  storage?: PreferenceStorage,
): FinancingScenarioPreferenceResult {
  const trimmed = name.trim();
  if (!trimmed) {
    return { ok: false, error: "Informe um nome para o cenário." };
  }
  try {
    const store = storage ?? globalThis.localStorage;
    const current = decode(store.getItem(FINANCING_SCENARIOS_KEY));
    if (!current.some(item => item.id === id)) {
      return { ok: false, error: "Cenário não encontrado." };
    }
    const next = current.map(item => (item.id === id ? { ...item, name: trimmed } : item));
    store.setItem(FINANCING_SCENARIOS_KEY, JSON.stringify({ version: 1, scenarios: next }));
    return { ok: true, scenarios: next };
  } catch {
    return {
      ok: false,
      error: "Não foi possível renomear o cenário neste navegador. Os dados anteriores foram mantidos.",
    };
  }
}

export function removeFinancingScenario(
  id: string,
  storage?: PreferenceStorage,
): FinancingScenarioPreferenceResult {
  try {
    const store = storage ?? globalThis.localStorage;
    const current = decode(store.getItem(FINANCING_SCENARIOS_KEY));
    const next = current.filter(item => item.id !== id);
    store.setItem(FINANCING_SCENARIOS_KEY, JSON.stringify({ version: 1, scenarios: next }));
    return { ok: true, scenarios: next };
  } catch {
    return {
      ok: false,
      error: "Não foi possível remover o cenário neste navegador. Os dados anteriores foram mantidos.",
    };
  }
}

export function clearFinancingScenarios(
  storage?: PreferenceStorage,
): FinancingScenarioPreferenceResult {
  return writeScenarios([], storage);
}
