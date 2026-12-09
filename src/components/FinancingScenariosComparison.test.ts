import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import type { FinancingState } from "../financingControls.ts";
import { createScenarioSnapshot, formatPayoffDate } from "../financingScenarios.ts";
import { brl, formatMonths } from "../format.ts";
import type { FinancingScenariosComparisonProps } from "./FinancingScenariosComparison.tsx";

const hooks = registerHooks({
  load(url, context, nextLoad) {
    if (url.endsWith(".css")) return { format: "module", source: "export {};", shortCircuit: true };
    if (url.endsWith(".tsx")) {
      return {
        format: "module",
        shortCircuit: true,
        source: ts.transpileModule(readFileSync(new URL(url), "utf8"), {
          compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
        }).outputText,
      };
    }
    return nextLoad(url, context);
  },
});
const { default: FinancingScenariosComparison } = await import("./FinancingScenariosComparison.tsx");
hooks.deregister();

const noopProps: Omit<FinancingScenariosComparisonProps, "scenarios"> = {
  storageError: null,
  onRenameScenario: () => ({ ok: true }),
  onRemoveScenario: () => {},
  onClearScenarios: () => {},
  onGoToSimulator: () => {},
};

const baseState: FinancingState = {
  property: 800000,
  entry: 160000,
  financingRate: 10,
  termMonths: 360,
  fgtsSalary: 15000,
  fgtsSalaryGrowth: 3,
  fgtsMode: "PRAZO",
  method: "SAC",
};

const now = new Date(2026, 11, 9);

function render(props: Partial<FinancingScenariosComparisonProps> = {}) {
  return renderToStaticMarkup(createElement(FinancingScenariosComparison, {
    scenarios: [],
    ...noopProps,
    ...props,
  }));
}

test("empty state explains how to add scenarios and links back to simulator", () => {
  const html = render({ scenarios: [] });
  assert.match(html, /Nenhum cenário salvo ainda/);
  assert.match(html, /Adicionar à comparação/);
  assert.match(html, /Ir para o simulador/);
  assert.doesNotMatch(html, /<table/);
  assert.doesNotMatch(html, /<svg/);
});

test("comparison table displays all financing rows, payoff date, top summary and best-value highlights without charts or net worth", () => {
  const sacFgts = createScenarioSnapshot({
    state: { ...baseState, method: "SAC" },
    includeFgts: true,
    id: "sac-fgts",
    now,
  });
  const priceNoFgts = createScenarioSnapshot({
    state: { ...baseState, method: "PRICE" },
    includeFgts: false,
    id: "price-no-fgts",
    now,
  });
  const priceMonthly = createScenarioSnapshot({
    state: { ...baseState, method: "PRICE" },
    includeFgts: true,
    amortizationStrategy: "monthly",
    id: "price-monthly",
    now,
  });
  assert.equal(sacFgts.ok && priceNoFgts.ok && priceMonthly.ok, true);
  if (!sacFgts.ok || !priceNoFgts.ok || !priceMonthly.ok) return;

  const scenarios = [sacFgts.scenario, priceNoFgts.scenario, priceMonthly.scenario];
  const html = render({ scenarios });

  // Top summary present
  assert.match(html, /Qual a melhor escolha de financiamento\?/);
  assert.match(html, /Menor total do bolso/);
  assert.match(html, /Menos juros pagos/);
  assert.match(html, /Parcela inicial mais leve/);
  assert.match(html, /Quita mais rápido/);

  // Required rows present
  assert.match(html, /Total do bolso/);
  assert.match(html, /inclui entrada, sem FGTS/);
  assert.match(html, /Estratégia/);
  assert.match(html, /Primeira parcela/);
  assert.match(html, /Última parcela/);
  assert.match(html, /Parcela média/);
  assert.match(html, /Juros totais pagos/);
  assert.match(html, /Prazo até quitar/);
  assert.match(html, /FGTS usado/);

  // Values & payoff dates & strategy details rendered
  for (const scenario of scenarios) {
    assert.ok(html.includes(scenario.name));
    assert.ok(html.includes(brl(scenario.results.totalOutOfPocket)));
    assert.ok(html.includes(brl(scenario.results.totalInterest)));
    assert.ok(html.includes(brl(scenario.results.fgtsUsed)));
    assert.ok(html.includes(formatMonths(scenario.results.payoffMonths)));
    assert.ok(html.includes(`Quita em ${formatPayoffDate(scenario.results.payoffDate)}`));
  }
  assert.match(html, /Amortizar mensalmente/);
  assert.match(html, /Com FGTS · Reduzir prazo/);
  assert.match(html, /Sem FGTS/);

  // Subtle best highlights present
  assert.match(html, /class="scenario-cell-best"/);

  // Rename and remove controls present
  assert.match(html, /aria-label="Renomear cenário SAC · 30 anos · com FGTS"/);
  assert.match(html, /aria-label="Remover cenário SAC · 30 anos · com FGTS"/);

  // No charts or net worth / rent comparison in this tab
  assert.doesNotMatch(html, /<svg/);
  assert.doesNotMatch(html, /Patrimônio|Aluguel mensal|Financiar ou investir/i);
});

test("single scenario shows table with prompt to add another scenario and no best-value highlight", () => {
  const sac = createScenarioSnapshot({ state: baseState, includeFgts: true, id: "only-one", now });
  assert.equal(sac.ok, true);
  if (!sac.ok) return;
  const html = render({ scenarios: [sac.scenario] });
  assert.match(html, /1 cenário salvo/);
  assert.match(html, /<table/);
  assert.doesNotMatch(html, /scenario-cell-best/);
  assert.doesNotMatch(html, /Qual a melhor escolha de financiamento\?/);
});
