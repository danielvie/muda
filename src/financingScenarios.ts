import { compareAmortization } from "./amortizationComparison.ts";
import type { FgtsMode } from "./fgtsPolicy.ts";
import type { FinancingState } from "./financingControls.ts";
import { calculate } from "./financingProjection.ts";
import { formatMonths } from "./format.ts";

export const CENT_TOLERANCE = 0.005;

export type AmortizationStrategy = "standard" | "monthly" | "crossing";

export type PayoffYearMonth = {
  year: number;
  month: number; // 1..12
};

export type ScenarioInputs = {
  property: number;
  entry: number;
  financingRate: number;
  termMonths: number;
  method: "SAC" | "PRICE";
  amortizationStrategy: AmortizationStrategy;
  includeFgts: boolean;
  fgtsMode: FgtsMode;
  fgtsSalary: number;
  fgtsSalaryGrowth: number;
  investmentRate: number | null;
};

export type ScenarioResults = {
  financedAmount: number;
  totalOutOfPocket: number;
  fgtsUsed: number;
  totalInterest: number;
  firstPayment: number;
  lastPayment: number;
  averagePayment: number;
  payoffMonths: number;
  payoffDate: PayoffYearMonth | null;
};

export type FinancingScenario = {
  id: string;
  name: string;
  createdAt: string;
  inputs: ScenarioInputs;
  results: ScenarioResults;
};

export type ScenarioSnapshotResult =
  | { ok: true; scenario: FinancingScenario }
  | { ok: false; error: string };

export type BestRowMetric =
  | "totalOutOfPocket"
  | "firstPayment"
  | "lastPayment"
  | "averagePayment"
  | "totalInterest"
  | "payoffMonths";

export type ScenarioBestByRow = Record<BestRowMetric, string[]>;

export type MetricLeader = {
  ids: string[];
  names: string[];
  value: number;
  advantageVsWorst: number;
};

export type ScenarioComparisonSummary = {
  lowestOutOfPocket: MetricLeader;
  lowestInterest: MetricLeader;
  lightestFirstPayment: MetricLeader;
  fastestPayoff: MetricLeader;
  headline: string;
};

const MONTH_ABBR = [
  "jan", "fev", "mar", "abr", "mai", "jun",
  "jul", "ago", "set", "out", "nov", "dez",
] as const;

export function usesFgtsInScenario(inputs: Pick<ScenarioInputs, "includeFgts" | "fgtsSalary">): boolean {
  return inputs.includeFgts && inputs.fgtsSalary > 0;
}

export function computePayoffDate(startDate: Date, payoffMonths: number): PayoffYearMonth | null {
  if (!Number.isFinite(payoffMonths) || payoffMonths <= 0) return null;
  const wholeMonths = Math.round(payoffMonths);
  const totalMonths = startDate.getFullYear() * 12 + startDate.getMonth() + wholeMonths;
  return {
    year: Math.floor(totalMonths / 12),
    month: (totalMonths % 12) + 1,
  };
}

export function formatPayoffDate(date: PayoffYearMonth | null): string {
  if (!date || date.month < 1 || date.month > 12) return "Sem dívida";
  return `${MONTH_ABBR[date.month - 1]}/${date.year}`;
}

export function formatTermShort(termMonths: number): string {
  if (termMonths > 0 && termMonths % 12 === 0) {
    const years = termMonths / 12;
    return `${years} ${years === 1 ? "ano" : "anos"}`;
  }
  return formatMonths(termMonths);
}

export function defaultScenarioName(
  inputs: Pick<ScenarioInputs, "method" | "termMonths" | "amortizationStrategy" | "includeFgts" | "fgtsSalary">,
  existingNames: readonly string[] = [],
): string {
  const parts = [
    inputs.method,
    formatTermShort(inputs.termMonths),
  ];
  if (inputs.amortizationStrategy === "monthly") parts.push("amortizar mensal");
  else if (inputs.amortizationStrategy === "crossing") parts.push("acumular no cruzamento");
  parts.push(usesFgtsInScenario(inputs) ? "com FGTS" : "sem FGTS");

  const base = parts.join(" · ");
  const taken = new Set(existingNames.map(name => name.trim().toLocaleLowerCase("pt-BR")));
  if (!taken.has(base.toLocaleLowerCase("pt-BR"))) return base;

  let suffix = 2;
  while (taken.has(`${base} (${suffix})`.toLocaleLowerCase("pt-BR"))) suffix += 1;
  return `${base} (${suffix})`;
}

export function describeStrategy(inputs: ScenarioInputs): {
  system: string;
  amortization: string;
  fgts: string;
} {
  const amortization = inputs.amortizationStrategy === "monthly"
    ? "Amortizar mensalmente"
    : inputs.amortizationStrategy === "crossing"
      ? inputs.investmentRate !== null
        ? `Acumular e amortizar no cruzamento (${inputs.investmentRate.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% a.a.)`
        : "Acumular e amortizar no cruzamento"
      : "Padrão";

  const fgts = usesFgtsInScenario(inputs)
    ? `Com FGTS · ${inputs.fgtsMode === "PRAZO" ? "Reduzir prazo" : "Reduzir prestação"}`
    : "Sem FGTS";

  return { system: inputs.method, amortization, fgts };
}

function createScenarioId(now: Date): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `scn-${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function createScenarioSnapshot(params: {
  state: FinancingState;
  includeFgts: boolean;
  amortizationStrategy?: AmortizationStrategy;
  investmentRate?: number | null;
  existingNames?: readonly string[];
  name?: string;
  id?: string;
  now?: Date;
}): ScenarioSnapshotResult {
  const now = params.now ?? new Date();
  const requestedStrategy = params.amortizationStrategy ?? "standard";
  const method: "SAC" | "PRICE" = requestedStrategy === "standard" ? params.state.method : "PRICE";
  const effectiveInvestmentRate = requestedStrategy === "crossing" ? (params.investmentRate ?? null) : null;
  const fgtsActive = params.includeFgts && params.state.fgtsSalary > 0;

  const inputs: ScenarioInputs = {
    property: params.state.property,
    entry: params.state.entry,
    financingRate: params.state.financingRate,
    termMonths: params.state.termMonths,
    method,
    amortizationStrategy: requestedStrategy,
    includeFgts: params.includeFgts,
    fgtsMode: params.state.fgtsMode,
    fgtsSalary: params.state.fgtsSalary,
    fgtsSalaryGrowth: params.state.fgtsSalaryGrowth,
    investmentRate: effectiveInvestmentRate,
  };

  let results: ScenarioResults;

  if (requestedStrategy === "standard") {
    const calc = calculate({ ...params.state, method }, fgtsActive);
    const payoffMonths = calc.schedule.length;
    results = {
      financedAmount: calc.financedAmount,
      totalOutOfPocket: params.state.entry + calc.totalPaid,
      fgtsUsed: calc.fgtsAmortization,
      totalInterest: calc.totalInterest,
      firstPayment: calc.financingPayment,
      lastPayment: calc.financingPaymentEnd,
      averagePayment: payoffMonths > 0 ? calc.totalPaid / payoffMonths : 0,
      payoffMonths,
      payoffDate: computePayoffDate(now, payoffMonths),
    };
  } else if (requestedStrategy === "monthly") {
    const comparison = compareAmortization({ ...params.state, method: "PRICE" }, fgtsActive, 0);
    if (comparison.status === "no-debt") {
      return { ok: false, error: "Sem dívida a financiar para esta estratégia." };
    }
    if (comparison.status === "no-crossing") {
      return { ok: false, error: "Não há cruzamento entre SAC e PRICE neste prazo." };
    }
    if (comparison.status !== "ready" || !comparison.amortize.payoff) {
      return { ok: false, error: "A quitação não ocorre no prazo simulado para amortização mensal." };
    }
    const payoff = comparison.amortize.payoff;
    const activeRows = comparison.amortize.schedule.slice(0, payoff.month);
    const firstRow = activeRows[0];
    const lastRow = activeRows.at(-1);
    results = {
      financedAmount: Math.max(0, params.state.property - params.state.entry),
      totalOutOfPocket: payoff.cashApplied,
      fgtsUsed: payoff.fgtsUsed,
      totalInterest: payoff.totalInterest,
      firstPayment: firstRow ? firstRow.payment + firstRow.extra : 0,
      lastPayment: lastRow ? lastRow.payment + lastRow.extra : 0,
      averagePayment: payoff.month > 0 ? (payoff.payments + payoff.extras) / payoff.month : 0,
      payoffMonths: payoff.month,
      payoffDate: computePayoffDate(now, payoff.month),
    };
  } else {
    if (effectiveInvestmentRate === null) {
      return { ok: false, error: "Informe a rentabilidade anual nas configurações para acumular e amortizar no cruzamento." };
    }
    const comparison = compareAmortization({ ...params.state, method: "PRICE" }, fgtsActive, effectiveInvestmentRate);
    if (comparison.status === "no-debt") {
      return { ok: false, error: "Sem dívida a financiar para esta estratégia." };
    }
    if (comparison.status === "no-crossing") {
      return { ok: false, error: "Não há cruzamento entre SAC e PRICE neste prazo." };
    }
    if (comparison.status !== "ready" || !comparison.invest.payoff) {
      return { ok: false, error: "A quitação não ocorre no prazo simulado para esta estratégia." };
    }
    const payoff = comparison.invest.payoff;
    const activeRows = comparison.invest.schedule.slice(0, payoff.month);
    const firstRow = activeRows[0];
    const lastRow = activeRows.at(-1);
    results = {
      financedAmount: Math.max(0, params.state.property - params.state.entry),
      totalOutOfPocket: payoff.cashApplied,
      fgtsUsed: payoff.fgtsUsed,
      totalInterest: payoff.totalInterest,
      firstPayment: firstRow ? firstRow.payment + firstRow.extra : 0,
      lastPayment: lastRow ? lastRow.payment + lastRow.extra : 0,
      averagePayment: payoff.month > 0 ? (payoff.payments + payoff.extras) / payoff.month : 0,
      payoffMonths: payoff.month,
      payoffDate: computePayoffDate(now, payoff.month),
    };
  }

  const name = params.name?.trim() || defaultScenarioName(inputs, params.existingNames);
  return {
    ok: true,
    scenario: {
      id: params.id ?? createScenarioId(now),
      name,
      createdAt: now.toISOString(),
      inputs,
      results,
    },
  };
}

function findLowestIds(
  scenarios: readonly FinancingScenario[],
  selector: (scenario: FinancingScenario) => number,
  tolerance: number,
): string[] {
  if (scenarios.length < 2) return [];
  let min = Infinity;
  for (const scenario of scenarios) {
    const value = selector(scenario);
    if (value < min) min = value;
  }
  const winners = scenarios
    .filter(scenario => selector(scenario) - min <= tolerance)
    .map(scenario => scenario.id);
  return winners.length === scenarios.length ? [] : winners;
}

export function findBestByRow(scenarios: readonly FinancingScenario[]): ScenarioBestByRow {
  return {
    totalOutOfPocket: findLowestIds(scenarios, s => s.results.totalOutOfPocket, CENT_TOLERANCE),
    firstPayment: findLowestIds(scenarios, s => s.results.firstPayment, CENT_TOLERANCE),
    lastPayment: findLowestIds(scenarios, s => s.results.lastPayment, CENT_TOLERANCE),
    averagePayment: findLowestIds(scenarios, s => s.results.averagePayment, CENT_TOLERANCE),
    totalInterest: findLowestIds(scenarios, s => s.results.totalInterest, CENT_TOLERANCE),
    payoffMonths: findLowestIds(scenarios, s => s.results.payoffMonths, 0),
  };
}

function buildLeader(
  scenarios: readonly FinancingScenario[],
  selector: (scenario: FinancingScenario) => number,
  tolerance: number,
): MetricLeader {
  let min = Infinity;
  let max = -Infinity;
  for (const scenario of scenarios) {
    const value = selector(scenario);
    if (value < min) min = value;
    if (value > max) max = value;
  }
  const winning = scenarios.filter(scenario => selector(scenario) - min <= tolerance);
  const allTied = winning.length === scenarios.length;
  return {
    ids: allTied ? [] : winning.map(s => s.id),
    names: allTied ? [] : winning.map(s => s.name),
    value: min,
    advantageVsWorst: allTied ? 0 : Math.max(0, max - min),
  };
}

function formatNames(names: readonly string[]): string {
  if (names.length === 0) return "";
  if (names.length === 1) return `"${names[0]}"`;
  return `${names.slice(0, -1).map(n => `"${n}"`).join(", ")} e "${names.at(-1)}"`;
}

export function summarizeScenarioComparison(
  scenarios: readonly FinancingScenario[],
): ScenarioComparisonSummary | null {
  if (scenarios.length < 2) return null;

  const lowestOutOfPocket = buildLeader(scenarios, s => s.results.totalOutOfPocket, CENT_TOLERANCE);
  const lowestInterest = buildLeader(scenarios, s => s.results.totalInterest, CENT_TOLERANCE);
  const lightestFirstPayment = buildLeader(scenarios, s => s.results.firstPayment, CENT_TOLERANCE);
  const fastestPayoff = buildLeader(scenarios, s => s.results.payoffMonths, 0);

  let headline: string;
  const singlePocket = lowestOutOfPocket.ids.length === 1 ? lowestOutOfPocket.ids[0] : null;
  const singleInterest = lowestInterest.ids.length === 1 ? lowestInterest.ids[0] : null;
  const singlePayment = lightestFirstPayment.ids.length === 1 ? lightestFirstPayment.ids[0] : null;

  if (singlePocket && singlePocket === singleInterest && singlePocket === singlePayment) {
    headline = `${formatNames(lowestOutOfPocket.names)} lidera em custo do bolso, juros totais e parcela inicial.`;
  } else if (singlePocket && singlePocket === singleInterest && singlePayment) {
    headline = `${formatNames(lowestOutOfPocket.names)} custa menos do bolso e paga menos juros; ${formatNames(lightestFirstPayment.names)} tem a parcela inicial mais leve.`;
  } else if (lowestOutOfPocket.ids.length > 0 && lightestFirstPayment.ids.length > 0 && lowestOutOfPocket.ids.join(",") !== lightestFirstPayment.ids.join(",")) {
    headline = `${formatNames(lowestOutOfPocket.names)} custa menos do bolso; ${formatNames(lightestFirstPayment.names)} começa com a parcela mais leve.`;
  } else if (lowestOutOfPocket.ids.length > 0) {
    headline = `${formatNames(lowestOutOfPocket.names)} apresenta o menor custo total do bolso entre os cenários comparados.`;
  } else if (lowestInterest.ids.length > 0) {
    headline = `${formatNames(lowestInterest.names)} paga menos juros totais entre os cenários comparados.`;
  } else if (lightestFirstPayment.ids.length > 0) {
    headline = `${formatNames(lightestFirstPayment.names)} começa com a parcela mais leve entre os cenários comparados.`;
  } else if (fastestPayoff.ids.length > 0) {
    headline = `${formatNames(fastestPayoff.names)} quita o financiamento mais rápido.`;
  } else {
    headline = "Os cenários comparados empatam nos principais indicadores.";
  }

  return {
    lowestOutOfPocket,
    lowestInterest,
    lightestFirstPayment,
    fastestPayoff,
    headline,
  };
}
