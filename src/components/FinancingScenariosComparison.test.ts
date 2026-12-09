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
  defaultInvestmentRate: 10,
  onUpdateScenarioStrategy: () => ({ ok: true }),
  onDuplicateScenario: () => ({ ok: true }),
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

test("comparison view displays desktop table, mobile cards, inline strategy controls, duplicate action and top summary without charts or net worth", () => {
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

  // Inline strategy controls rendered (SAC/PRICE, PRICE amortization, FGTS)
  assert.match(html, /Sistema de amortização de SAC · 30 anos · com FGTS/);
  assert.match(html, /Estratégia de amortização de PRICE · 30 anos · amortizar mensal · com FGTS/);
  assert.match(html, /Uso e modo do FGTS de PRICE · 30 anos · sem FGTS/);
  assert.match(html, /Acumular no cruzamento/);
  assert.match(html, /Prestação/);

  // Best highlights & deltas vs best rendered
  assert.match(html, /class="scenario-cell-best"/);
  assert.match(html, /vs melhor/);

  // Mobile card view & view mode switcher present
  assert.match(html, /class="scenarios-mobile-view"/);
  assert.match(html, /class="scenarios-card-list"/);
  assert.match(html, /Por cenário/);
  assert.match(html, /Por métrica/);

  // Rename, duplicate and remove controls present
  assert.match(html, /aria-label="Renomear cenário SAC · 30 anos · com FGTS"/);
  assert.match(html, /aria-label="Duplicar cenário SAC · 30 anos · com FGTS"/);
  assert.match(html, /aria-label="Remover cenário SAC · 30 anos · com FGTS"/);

  // No charts or net worth / rent comparison in this tab
  assert.doesNotMatch(html, /<svg/);
  assert.doesNotMatch(html, /Patrimônio|Aluguel mensal|Financiar ou investir/i);
});

test("mobile metric view ranks scenarios with explicit differences vs best and no charts", () => {
  const sac = createScenarioSnapshot({
    state: { ...baseState, method: "SAC" },
    includeFgts: true,
    id: "sac",
    now,
  });
  const price = createScenarioSnapshot({
    state: { ...baseState, method: "PRICE" },
    includeFgts: false,
    id: "price",
    now,
  });
  assert.equal(sac.ok && price.ok, true);
  if (!sac.ok || !price.ok) return;

  const html = render({
    scenarios: [price.scenario, sac.scenario],
    initialMobileView: "metric",
  });

  assert.match(html, /class="scenarios-metric-view"/);
  assert.match(html, /class="scenario-ranking-list"/);
  assert.match(html, /1º/);
  assert.match(html, /2º/);
  assert.match(html, /vs melhor/);
  assert.match(html, /Escolher métrica para ranquear/);
  assert.doesNotMatch(html, /<svg/);
  assert.doesNotMatch(html, /Patrimônio|Aluguel mensal|Financiar ou investir/i);
});

test("crossing scenario renders inline rate input and scenario without FGTS salary disables FGTS options", () => {
  const crossingNoSalary = createScenarioSnapshot({
    state: { ...baseState, method: "PRICE", fgtsSalary: 0 },
    includeFgts: false,
    amortizationStrategy: "crossing",
    investmentRate: 11.5,
    id: "cross-no-sal",
    now,
  });
  assert.equal(crossingNoSalary.ok, true);
  if (!crossingNoSalary.ok) return;

  const html = render({ scenarios: [crossingNoSalary.scenario] });
  assert.match(html, /Rentabilidade \(% a\.a\.\)/);
  assert.match(html, /value="11,5"/);
  assert.match(html, /Salário FGTS não informado neste cenário/);
  assert.match(html, /disabled=""/);
});

test("single scenario shows duplicate CTA, prompt to add another scenario and no best-value highlight", () => {
  const sac = createScenarioSnapshot({ state: baseState, includeFgts: true, id: "only-one", now });
  assert.equal(sac.ok, true);
  if (!sac.ok) return;
  const html = render({ scenarios: [sac.scenario] });
  assert.match(html, /1 cenário salvo/);
  assert.match(html, /Duplicar cenário/);
  assert.match(html, /<table/);
  assert.match(html, /class="scenario-card"/);
  assert.doesNotMatch(html, /scenario-cell-best/);
  assert.doesNotMatch(html, /Qual a melhor escolha de financiamento\?/);
});

test("CSS enforces mobile-first card layout without table and >= 44px touch targets on mobile", () => {
  const css = readFileSync(new URL("./FinancingScenariosComparison.css", import.meta.url), "utf8");
  assert.match(css, /\.scenarios-table-section\s*\{[^}]*display:\s*none;/);
  assert.match(css, /@media\s*\(min-width:\s*768px\)/);
  assert.match(css, /\.scenario-pill-btn\s*\{[^}]*min-height:\s*44px;/);
  assert.match(css, /\.scenario-card-action-btn\s*\{[^}]*min-height:\s*44px;/);
  assert.match(css, /\.scenarios-mobile-tab\s*\{[^}]*min-height:\s*44px;/);
});
