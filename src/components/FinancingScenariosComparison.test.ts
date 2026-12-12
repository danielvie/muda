import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";
import type { FinancingState } from "../financingControls.ts";
import { createScenarioSnapshot, scenarioInstallments } from "../financingScenarios.ts";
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
const { default: FinancingScenariosComparison, YearlyPayments } = await import("./FinancingScenariosComparison.tsx");
hooks.deregister();

const noopProps: Omit<FinancingScenariosComparisonProps, "scenarios"> = {
  storageError: null,
  pair: ["", ""],
  onPairChange: () => {},
  onEditScenario: () => {},
  onDuplicateScenario: () => {},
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

function version(id: string, patch: Partial<FinancingState> = {}) {
  const snapshot = createScenarioSnapshot({
    id, name: id, state: { ...baseState, ...patch }, includeFgts: true, now,
  });
  assert.ok(snapshot.ok);
  return snapshot.scenario;
}

test("empty and single-version states never compare a version to itself", () => {
  const empty = render({ storageError: "Falha de armazenamento" });
  assert.match(empty, /Falha de armazenamento/);
  assert.match(empty, /simula/i);
  assert.doesNotMatch(empty, /Inverter/);

  const single = render({ scenarios: [version("Inicial")] });
  assert.match(single, /Editar/);
  assert.match(single, /Duplicar/);
  assert.doesNotMatch(single, /Inverter/);
});

test("duel uses only the chosen pair and reverses the signed differences", () => {
  const scenarios = [
    version("Outra", { property: 999000 }),
    version("Menor", { entry: 120000 }),
    version("Maior", { entry: 160000 }),
  ];
  const forward = render({ scenarios, pair: ["Menor", "Maior"] });
  const reverse = render({ scenarios, pair: ["Maior", "Menor"] });
  assert.match(forward, /Editar B/);
  assert.match(forward, /Editar C/);
  assert.match(forward, /Inverter/);
  assert.match(forward, /Resumo/);
  assert.match(forward, /Diferença/);
  assert.match(forward, /Prestações/);
  assert.doesNotMatch(forward, /Ano 1</);
  assert.match(forward, /\+\s*R\$\s*40\.000/);
  assert.match(reverse, /[−-]\s*R\$\s*40\.000/);
  assert.doesNotMatch(forward, /999\.000|15\.000/);
  for (const label of ["Entrada", "Parcela média", "Juros totais", "Quitação", "FGTS", "Total do bolso"]) {
    assert.ok(forward.includes(label), label);
  }
});

test("the duel shows the payment before settlement and skips differences when it does not exist", () => {
  const price = version("Price", { method: "PRICE" });
  const noDebt = version("Quitado", { entry: baseState.property });
  const html = render({ scenarios: [price, noDebt] });
  const row = html.split("Penúltima parcela</th>")[1]?.split("</tr>")[0];
  assert.ok(row);
  assert.ok(row.includes(Math.round(price.results.firstPayment).toLocaleString("pt-BR")));
  assert.equal(row.match(/Não se aplica/g)?.length, 2);
});

test("PRICE with term reduction keeps the payment until settlement when toggling FGTS", () => {
  const saved = version("PRICE", { method: "PRICE", fgtsMode: "PRAZO" });
  const off = scenarioInstallments(saved, false);
  assert.ok(off);
  const on = scenarioInstallments(off, true);
  assert.ok(on);
  assert.equal(off.results.fgtsUsed, 0);
  assert.ok(on.payments.length > 24 && on.payments.length < off.payments.length);
  assert.ok(on.payments.slice(0, -1).every(payment => payment === off.payments[0]));
  assert.deepEqual(on.results, saved.results);
});

test("yearly payments show the original amount struck out only after payoff, without changing saved inputs", () => {
  const saved = version("SAC", { termMonths: 36, fgtsSalary: 200000 });
  const a = scenarioInstallments(saved, true);
  const b = scenarioInstallments(version("PRICE", { termMonths: 48, method: "PRICE", fgtsMode: "PRESTACAO" }), false);
  assert.ok(a && b);
  assert.equal(saved.inputs.fgtsMode, "PRAZO");
  assert.equal(a.inputs.fgtsMode, "PRAZO");
  assert.equal(a.payments.length, 24);
  assert.equal(b.payments.length, 48);
  const reduced = scenarioInstallments(b, true);
  assert.ok(reduced);
  assert.equal(reduced.payments[23], b.payments[23]);
  assert.ok(reduced.payments[24] < b.payments[24]);
  assert.equal(b.results.fgtsUsed, 0);
  const html = renderToStaticMarkup(createElement(YearlyPayments, { base: a, option: b, letters: ["A", "B"] }));
  assert.match(html, /Ano 4</);
  assert.doesNotMatch(html, /Diferença/);
  assert.equal(html.match(/<th scope="col">/g)?.length, 3);
  assert.equal(html.match(/<s>/g)?.length, 1);
  assert.match(html, /<s>R\$[^<]+<\/s><small>Quitado<\/small>/);
  assert.doesNotMatch(html, /200\.000/);
});

test("annual ranges use only actual payments and show a fixed installment once", () => {
  const plan = scenarioInstallments(version("SAC", { termMonths: 24 }), false);
  assert.ok(plan);
  const base = { ...plan, payments: [...Array(12).fill(2000), 1500, 1800, 1200] };
  const option = { ...plan, id: "B", payments: Array(12).fill(2500) };
  const html = renderToStaticMarkup(createElement(YearlyPayments, { base, option, letters: ["A", "B"] }));
  const ranges = [...html.matchAll(/<small class="scenarios-payment-range">([^<]+)<\/small>/g)];
  assert.deepEqual(ranges.map(match => match[1]), ["R$ 2.000", "R$ 2.500", "R$ 1.200 a R$ 1.800"]);
});

test("equal versions report a tie rather than savings", () => {
  const html = render({ scenarios: [version("Um"), version("Dois")] });
  assert.match(html, /Igual/i);
  assert.doesNotMatch(html, /a menos|a mais/);
});
