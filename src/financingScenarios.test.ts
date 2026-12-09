import test from "node:test";
import assert from "node:assert/strict";
import { compareAmortization } from "./amortizationComparison.ts";
import type { FinancingState } from "./financingControls.ts";
import { calculate } from "./financingProjection.ts";
import {
  computePayoffDate,
  createScenarioSnapshot,
  defaultScenarioName,
  describeStrategy,
  findBestByRow,
  formatPayoffDate,
  summarizeScenarioComparison,
} from "./financingScenarios.ts";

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

const fixedDate = new Date(2026, 11, 9); // December 2026

test("defaultScenarioName formats system, term, amortization strategy and FGTS with deduplication", () => {
  assert.equal(
    defaultScenarioName({
      method: "SAC",
      termMonths: 360,
      amortizationStrategy: "standard",
      includeFgts: true,
      fgtsSalary: 15000,
    }),
    "SAC · 30 anos · com FGTS",
  );
  assert.equal(
    defaultScenarioName({
      method: "PRICE",
      termMonths: 300,
      amortizationStrategy: "standard",
      includeFgts: true,
      fgtsSalary: 0,
    }),
    "PRICE · 25 anos · sem FGTS",
  );
  assert.equal(
    defaultScenarioName({
      method: "PRICE",
      termMonths: 360,
      amortizationStrategy: "monthly",
      includeFgts: true,
      fgtsSalary: 12000,
    }),
    "PRICE · 30 anos · amortizar mensal · com FGTS",
  );
  assert.equal(
    defaultScenarioName({
      method: "PRICE",
      termMonths: 360,
      amortizationStrategy: "crossing",
      includeFgts: false,
      fgtsSalary: 12000,
    }),
    "PRICE · 30 anos · acumular no cruzamento · sem FGTS",
  );
  assert.equal(
    defaultScenarioName(
      {
        method: "SAC",
        termMonths: 360,
        amortizationStrategy: "standard",
        includeFgts: true,
        fgtsSalary: 15000,
      },
      ["SAC · 30 anos · com FGTS", "SAC · 30 anos · com FGTS (2)"],
    ),
    "SAC · 30 anos · com FGTS (3)",
  );
});

test("computePayoffDate and formatPayoffDate add calendar months accurately", () => {
  assert.deepEqual(computePayoffDate(new Date(2026, 11, 9), 360), { year: 2056, month: 12 });
  assert.equal(formatPayoffDate({ year: 2056, month: 12 }), "dez/2056");
  assert.deepEqual(computePayoffDate(new Date(2026, 11, 9), 1), { year: 2027, month: 1 });
  assert.equal(formatPayoffDate({ year: 2027, month: 1 }), "jan/2027");
  assert.equal(computePayoffDate(new Date(2026, 11, 9), 0), null);
  assert.equal(formatPayoffDate(null), "Sem dívida");
});

test("standard SAC and PRICE snapshots reuse calculate() without duplicating math", () => {
  for (const method of ["SAC", "PRICE"] as const) {
    for (const includeFgts of [false, true]) {
      for (const fgtsMode of ["PRAZO", "PRESTACAO"] as const) {
        const state: FinancingState = { ...baseState, method, fgtsMode };
        const expected = calculate(state, includeFgts);
        const snap = createScenarioSnapshot({
          state,
          includeFgts,
          amortizationStrategy: "standard",
          now: fixedDate,
          id: `${method}-${includeFgts}-${fgtsMode}`,
        });
        assert.equal(snap.ok, true);
        if (!snap.ok) continue;
        const { inputs, results } = snap.scenario;
        assert.equal(inputs.method, method);
        assert.equal(inputs.includeFgts, includeFgts);
        assert.equal(inputs.fgtsMode, fgtsMode);
        assert.equal(results.financedAmount, expected.financedAmount);
        assert.equal(results.totalOutOfPocket, state.entry + expected.totalPaid);
        assert.equal(results.fgtsUsed, expected.fgtsAmortization);
        assert.equal(results.totalInterest, expected.totalInterest);
        assert.equal(results.firstPayment, expected.financingPayment);
        assert.equal(results.lastPayment, expected.financingPaymentEnd);
        assert.equal(results.averagePayment, expected.totalPaid / expected.schedule.length);
        assert.equal(results.payoffMonths, expected.schedule.length);
        assert.deepEqual(results.payoffDate, computePayoffDate(fixedDate, expected.schedule.length));
      }
    }
  }
});

test("monthly and crossing amortization snapshots reuse compareAmortization() and validate required rate", () => {
  const priceState: FinancingState = { ...baseState, method: "PRICE" };
  const monthlySnap = createScenarioSnapshot({
    state: priceState,
    includeFgts: true,
    amortizationStrategy: "monthly",
    now: fixedDate,
    id: "monthly",
  });
  assert.equal(monthlySnap.ok, true);
  if (monthlySnap.ok) {
    const comp = compareAmortization(priceState, true, 0);
    assert.equal(comp.status, "ready");
    if (comp.status === "ready") {
      const payoff = comp.amortize.payoff!;
      const active = comp.amortize.schedule.slice(0, payoff.month);
      assert.equal(monthlySnap.scenario.results.totalOutOfPocket, payoff.cashApplied);
      assert.equal(monthlySnap.scenario.results.fgtsUsed, payoff.fgtsUsed);
      assert.equal(monthlySnap.scenario.results.totalInterest, payoff.totalInterest);
      assert.equal(monthlySnap.scenario.results.payoffMonths, payoff.month);
      assert.equal(monthlySnap.scenario.results.firstPayment, active[0].payment + active[0].extra);
      assert.equal(monthlySnap.scenario.results.lastPayment, active.at(-1)!.payment + active.at(-1)!.extra);
      assert.equal(monthlySnap.scenario.results.averagePayment, (payoff.payments + payoff.extras) / payoff.month);
    }
  }

  const missingRate = createScenarioSnapshot({
    state: priceState,
    includeFgts: false,
    amortizationStrategy: "crossing",
    investmentRate: null,
    now: fixedDate,
  });
  assert.equal(missingRate.ok, false);

  const crossingSnap = createScenarioSnapshot({
    state: priceState,
    includeFgts: false,
    amortizationStrategy: "crossing",
    investmentRate: 12,
    now: fixedDate,
    id: "crossing",
  });
  assert.equal(crossingSnap.ok, true);
  if (crossingSnap.ok) {
    const comp = compareAmortization(priceState, false, 12);
    assert.equal(comp.status, "ready");
    if (comp.status === "ready") {
      const payoff = comp.invest.payoff!;
      assert.equal(crossingSnap.scenario.results.totalOutOfPocket, payoff.cashApplied);
      assert.equal(crossingSnap.scenario.results.totalInterest, payoff.totalInterest);
      assert.equal(crossingSnap.scenario.results.payoffMonths, payoff.month);
      assert.equal(crossingSnap.scenario.inputs.investmentRate, 12);
    }
  }
});

test("zero debt standard snapshot succeeds with zero payments and null payoffDate", () => {
  const noDebt = createScenarioSnapshot({
    state: { ...baseState, entry: baseState.property },
    includeFgts: false,
    now: fixedDate,
    id: "no-debt",
  });
  assert.equal(noDebt.ok, true);
  if (noDebt.ok) {
    assert.equal(noDebt.scenario.results.financedAmount, 0);
    assert.equal(noDebt.scenario.results.totalOutOfPocket, baseState.property);
    assert.equal(noDebt.scenario.results.payoffMonths, 0);
    assert.equal(noDebt.scenario.results.payoffDate, null);
    assert.equal(noDebt.scenario.results.firstPayment, 0);
    assert.equal(noDebt.scenario.results.averagePayment, 0);
  }
});

test("describeStrategy returns system, amortization label and FGTS mode", () => {
  const snap = createScenarioSnapshot({
    state: { ...baseState, method: "PRICE", fgtsMode: "PRESTACAO" },
    includeFgts: true,
    amortizationStrategy: "crossing",
    investmentRate: 11.5,
    now: fixedDate,
  });
  assert.equal(snap.ok, true);
  if (snap.ok) {
    assert.deepEqual(describeStrategy(snap.scenario.inputs), {
      system: "PRICE",
      amortization: "Acumular e amortizar no cruzamento (11,5% a.a.)",
      fgts: "Com FGTS · Reduzir prestação",
    });
  }
});

test("findBestByRow highlights lowest values, ignores single scenarios and full ties, and handles partial ties", () => {
  const sacFgts = createScenarioSnapshot({
    state: { ...baseState, method: "SAC" },
    includeFgts: true,
    id: "sac-fgts",
    now: fixedDate,
  });
  const priceNoFgts = createScenarioSnapshot({
    state: { ...baseState, method: "PRICE" },
    includeFgts: false,
    id: "price-no-fgts",
    now: fixedDate,
  });
  assert.equal(sacFgts.ok && priceNoFgts.ok, true);
  if (!sacFgts.ok || !priceNoFgts.ok) return;

  // Single scenario has no highlights
  const singleBest = findBestByRow([sacFgts.scenario]);
  assert.deepEqual(singleBest.totalOutOfPocket, []);
  assert.deepEqual(singleBest.totalInterest, []);
  assert.equal(summarizeScenarioComparison([sacFgts.scenario]), null);

  // SAC + FGTS vs PRICE without FGTS
  const best = findBestByRow([sacFgts.scenario, priceNoFgts.scenario]);
  assert.deepEqual(best.totalOutOfPocket, ["sac-fgts"]);
  assert.deepEqual(best.totalInterest, ["sac-fgts"]);
  assert.deepEqual(best.payoffMonths, ["sac-fgts"]);
  assert.deepEqual(best.firstPayment, ["price-no-fgts"]);

  // Full tie returns empty highlights
  const duplicate = { ...sacFgts.scenario, id: "sac-fgts-copy", name: "Cópia" };
  const fullTie = findBestByRow([sacFgts.scenario, duplicate]);
  assert.deepEqual(fullTie.totalOutOfPocket, []);
  assert.deepEqual(fullTie.totalInterest, []);
  assert.deepEqual(fullTie.payoffMonths, []);

  // Partial tie (2 out of 3 tie for best) highlights both winners
  const partialTie = findBestByRow([sacFgts.scenario, duplicate, priceNoFgts.scenario]);
  assert.deepEqual(partialTie.totalOutOfPocket, ["sac-fgts", "sac-fgts-copy"]);
  assert.deepEqual(partialTie.totalInterest, ["sac-fgts", "sac-fgts-copy"]);
  assert.deepEqual(partialTie.firstPayment, ["price-no-fgts"]);
});

test("summarizeScenarioComparison highlights leaders and tradeoff headline", () => {
  const sac = createScenarioSnapshot({
    state: { ...baseState, method: "SAC" },
    includeFgts: true,
    id: "sac",
    name: "SAC com FGTS",
    now: fixedDate,
  });
  const price = createScenarioSnapshot({
    state: { ...baseState, method: "PRICE" },
    includeFgts: false,
    id: "price",
    name: "PRICE sem FGTS",
    now: fixedDate,
  });
  assert.equal(sac.ok && price.ok, true);
  if (!sac.ok || !price.ok) return;

  const summary = summarizeScenarioComparison([sac.scenario, price.scenario]);
  assert.ok(summary);
  assert.deepEqual(summary.lowestOutOfPocket.ids, ["sac"]);
  assert.deepEqual(summary.lowestInterest.ids, ["sac"]);
  assert.deepEqual(summary.lightestFirstPayment.ids, ["price"]);
  assert.deepEqual(summary.fastestPayoff.ids, ["sac"]);
  assert.ok(summary.lowestOutOfPocket.advantageVsWorst > 0);
  assert.match(summary.headline, /SAC com FGTS.*custa menos do bolso e paga menos juros.*PRICE sem FGTS.*parcela inicial mais leve/);

  // Single dominant scenario (much lower interest rate wins every metric)
  const dominant = createScenarioSnapshot({
    state: { ...baseState, method: "PRICE", financingRate: 5 },
    includeFgts: true,
    id: "low-rate",
    name: "Taxa 5%",
    now: fixedDate,
  });
  assert.equal(dominant.ok, true);
  if (!dominant.ok) return;
  const dominantSummary = summarizeScenarioComparison([dominant.scenario, price.scenario]);
  assert.ok(dominantSummary);
  assert.match(dominantSummary.headline, /Taxa 5%.*lidera em custo do bolso, juros totais e parcela inicial/);
});
