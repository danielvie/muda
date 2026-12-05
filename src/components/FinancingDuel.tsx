import { useMemo, useState } from "react";
import { compareAmortization, parseInvestmentRate, type AmortizationComparison } from "../amortizationComparison.ts";
import type { FinancingState } from "../financingControls.ts";
import { calculate, type Calculation, type SacPriceScenarioCalculation } from "../financingProjection.ts";
import { brl, formatMonths } from "../format.ts";

const strategies = ["SAC padrão", "PRICE padrão", "PRICE: amortizar todo mês", "PRICE: investir e amortizar"];
const scenarios = ["Sem FGTS", "Com FGTS"];
type Outcome = { total: number; months: number } | { message: string };

type Props = {
  state: FinancingState;
  scenario: SacPriceScenarioCalculation;
  comparison: AmortizationComparison | null;
  includeFgts: boolean;
  investmentRate: string;
};

function summarize(entry: number, sac: Calculation, price: Calculation, comparison: AmortizationComparison | null): Outcome[] {
  const standard = [sac, price].map(loan => loan.schedule.length
    ? { total: entry + loan.totalPaid + loan.fgtsAmortization, months: loan.schedule.length }
    : { message: "Sem dívida a financiar." });
  const monthly = comparison?.status === "ready" || comparison?.status === "needs-rate" ? comparison.amortize.payoff : null;
  const later = comparison?.status === "ready" ? comparison.invest.payoff : null;
  const unavailable = comparison?.status === "no-debt" ? "Sem dívida a financiar."
    : comparison?.status === "no-crossing" ? "Sem cruzamento de SAC e PRICE no prazo."
    : comparison ? "Quitação não ocorre no prazo simulado." : "Aguardando os dados do financiamento.";
  return [...standard,
    monthly ? { total: monthly.cashApplied + monthly.fgtsUsed, months: monthly.month } : { message: unavailable },
    later ? { total: later.cashApplied + later.fgtsUsed, months: later.month }
      : { message: comparison?.status === "needs-rate" ? "Informe a rentabilidade nas configurações." : unavailable },
  ];
}

export default function FinancingDuel({ state, scenario, comparison, includeFgts, investmentRate }: Props) {
  const [a, setA] = useState(2);
  const [b, setB] = useState(3);
  const results = useMemo(() => {
    const rate = parseInvestmentRate(investmentRate);
    const without = summarize(state.entry, scenario.sacReference, scenario.priceReference,
      includeFgts ? compareAmortization(state, false, rate) : comparison);
    if (!scenario.sacReference.schedule.length) return [without, without];
    const withFgts = state.fgtsSalary > 0
      ? summarize(state.entry,
        includeFgts ? scenario.sac : calculate({ ...state, method: "SAC" }, true),
        includeFgts ? scenario.price : calculate({ ...state, method: "PRICE" }, true),
        includeFgts ? comparison : compareAmortization(state, true, rate))
      : strategies.map(() => ({ message: "Informe o salário nas configurações." }));
    return [without, withFgts];
  }, [state, scenario, comparison, includeFgts, investmentRate]);

  return <>
    <div className="financing-duel">
      {([a, b] as const).map((selected, side) => <article className="duel-card" key={side}>
        <label>Estratégia {side ? "B" : "A"}
          <select value={selected} onChange={event => (side ? setB : setA)(Number(event.currentTarget.value))}>
            {strategies.map((name, index) => <option key={name} value={index}>{name}</option>)}
          </select>
        </label>
        <div className="duel-outcomes">
          {results.map((group, i) => {
            const outcome = group[selected];
            return <div key={scenarios[i]} className="duel-outcome">
              <h3>{scenarios[i]}</h3>
              {"message" in outcome ? <p className="comparison-note">{outcome.message}</p> : <>
                <strong>{brl(outcome.total)}</strong>
                <p className="comparison-note">Quita em {formatMonths(outcome.months)}</p>
              </>}
            </div>;
          })}
        </div>
      </article>)}
    </div>
    <div className="duel-verdict" aria-live="polite">
      {a === b ? <p className="comparison-note">Escolha duas estratégias diferentes para comparar.</p>
        : results.map((group, i) => {
          const first = group[a], second = group[b];
          if ("message" in first || "message" in second) return null;
          const cost = Math.round(second.total * 100) - Math.round(first.total * 100);
          const months = second.months - first.months;
          return <p className="comparison-note" key={scenarios[i]}><strong>{scenarios[i]}:</strong>{" "}
            {cost ? `${cost > 0 ? "A" : "B"} usa ${brl(Math.abs(cost) / 100)} a menos` : "Mesmo total"};{" "}
            {months ? `${months > 0 ? "A" : "B"} quita ${formatMonths(Math.abs(months))} antes` : "mesmo prazo"}.
          </p>;
        })}
    </div>
  </>;
}
