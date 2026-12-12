import { useState } from "react";
import {
  CENT_TOLERANCE,
  scenarioInstallments,
  type ScenarioInstallments,
  describeStrategy,
  formatPayoffDate,
  formatTermShort,
  type FinancingScenario,
  usesFgtsInScenario,
} from "../financingScenarios.ts";
import { brl, formatMonths } from "../format.ts";
import "./FinancingScenariosComparison.css";

export type FinancingScenariosComparisonProps = {
  scenarios: readonly FinancingScenario[];
  storageError: string | null;
  pair: readonly [string, string];
  onPairChange: (pair: [string, string]) => void;
  onEditScenario: (id: string) => void;
  onDuplicateScenario: (id: string) => void;
  onRemoveScenario: (id: string) => void;
  onClearScenarios: () => void;
  onGoToSimulator: () => void;
};

export function scenarioLetter(index: number): string {
  if (!Number.isInteger(index) || index < 0) return "";
  let letter = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    letter = String.fromCharCode(65 + (n - 1) % 26) + letter;
  }
  return letter;
}

const COLORS = ["#296b9f", "#ac572d", "#0a7c70", "#785ba2", "#8c4365", "#50637b"];
const ICON_PATHS = {
  plus: "M12 5v14M5 12h14",
  grid: "M3 4h18v16H3zM3 10h18M3 15h18M10 10v10",
  list: "M8 5h13M8 12h13M8 19h13M3 5h.2M3 12h.2M3 19h.2",
  down: "M6 9l6 6 6-6",
  edit: "m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15l-1 6Z",
  swap: "M4 7h16m-4-4 4 4-4 4M20 17H4m4-4-4 4 4 4",
  info: "M12 11v6m0-10h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0",
};

function Icon({ name }: { name: keyof typeof ICON_PATHS }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={ICON_PATHS[name]} /></svg>;
}

const reais = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 0 });
function money(value: number): string {
  return value > 0 && value < 1 ? brl(value) : `R$ ${reais.format(value)}`;
}

function moneyChange(value: number): string {
  return Math.abs(value) < CENT_TOLERANCE
    ? "o mesmo valor"
    : `${money(Math.abs(value))} a ${value < 0 ? "menos" : "mais"}`;
}

const METRICS = [
  { key: "entry", label: "Entrada" },
  { key: "firstPayment", label: "1ª parcela" },
  { key: "averagePayment", label: "Parcela média" },
  { key: "penultimatePayment", label: "Penúltima parcela" },
  { key: "totalInterest", label: "Juros totais" },
  { key: "fgtsUsed", label: "FGTS usado" },
  { key: "payoffMonths", label: "Quitação" },
  { key: "totalOutOfPocket", label: "Total do bolso" },
] as const;

function metricValue(scenario: FinancingScenario, key: typeof METRICS[number]["key"]) {
  return key === "entry" ? scenario.inputs.entry : scenario.results[key];
}

function ScenarioCard({
  scenario, scenarios, side, onSelect, onEdit,
}: {
  scenario: FinancingScenario;
  scenarios: readonly FinancingScenario[];
  side: "Base" | "Opção";
  onSelect: (id: string) => void;
  onEdit: (id: string) => void;
}) {
  const index = scenarios.findIndex(item => item.id === scenario.id);
  const letter = scenarioLetter(index);
  const { inputs } = scenario;
  const color = COLORS[index % COLORS.length];
  return (
    <article className="scenarios-paper scenarios-card" aria-label={`Versão ${letter}`}>
      <div className="scenarios-picker">
        <span className="scenarios-letter" style={{ backgroundColor: color }}>{letter}</span>
        <select aria-label={side} value={scenario.id} onChange={event => onSelect(event.currentTarget.value)}>
          {scenarios.map((item, index) => <option key={item.id} value={item.id}>{scenarioLetter(index)} · {item.name}</option>)}
        </select>
        <button type="button" className="scenarios-edit" aria-label={`Editar ${letter}: ${scenario.name}`} onClick={() => onEdit(scenario.id)}>
          <Icon name="edit" /><span>Editar</span>
        </button>
      </div>
      <strong className="scenarios-total" title={brl(scenario.results.totalOutOfPocket)}>
        <span className="sr-only">Total do bolso: </span>{money(scenario.results.totalOutOfPocket)}
      </strong>
      <p className="scenarios-description">{inputs.method} · {formatTermShort(inputs.termMonths)}{usesFgtsInScenario(inputs) && (inputs.fgtsMode === "PRAZO" ? " · FGTS reduz prazo" : " · FGTS reduz prestação")}</p>
    </article>
  );
}

function ConfigurationDetails({ scenarios, letters }: { scenarios: readonly FinancingScenario[]; letters: readonly string[] }) {
  const rows: { label: string; value: (scenario: FinancingScenario) => string }[] = [
    { label: "Imóvel", value: scenario => money(scenario.inputs.property) },
    { label: "Entrada", value: scenario => money(scenario.inputs.entry) },
    { label: "Financiado", value: scenario => money(scenario.results.financedAmount) },
    { label: "Taxa efetiva", value: scenario => `${scenario.inputs.financingRate.toLocaleString("pt-BR", { maximumFractionDigits: 2 })}% a.a.` },
    { label: "Prazo contratado", value: scenario => formatTermShort(scenario.inputs.termMonths) },
    { label: "Sistema", value: scenario => scenario.inputs.method },
    { label: "Amortização", value: scenario => describeStrategy(scenario.inputs).amortization },
    { label: "Uso do FGTS", value: scenario => describeStrategy(scenario.inputs).fgts },
  ];
  return (
    <details className="scenarios-paper scenarios-settings">
      <summary>{scenarios.length === 1 ? `Configuração de ${letters[0]}` : `Configurações de ${letters.join(" e ")}`}</summary>
      <table className="scenarios-config-table" aria-label="Configurações das versões">
        <thead><tr><th scope="col">Configuração</th>{letters.map(letter => <th scope="col" key={letter}>{letter}</th>)}</tr></thead>
        <tbody>{rows.map(row => <tr key={row.label}><th scope="row">{row.label}</th>{scenarios.map(scenario => <td key={scenario.id}>{row.value(scenario)}</td>)}</tr>)}</tbody>
      </table>
    </details>
  );
}

function PaymentDifference({ value }: { value: number }) {
  if (Math.abs(value) < CENT_TOLERANCE) return <span className="scenarios-equal">Igual</span>;
  return <span className={value < 0 ? "scenarios-less" : "scenarios-more"}>{value < 0 ? "−" : "+"} {money(Math.abs(value))}</span>;
}

function yearTotal(payments: number[], start: number) {
  return payments.slice(start, start + 12).reduce((sum, value) => sum + value, 0);
}

function PaymentAmount({ plan, index, annual }: { plan: ScenarioInstallments; index: number; annual?: number }) {
  if (index >= plan.payments.length) {
    const original = annual === undefined ? plan.original[index] : yearTotal(plan.original, index);
    return <>{original > 0 && <s>{money(original)}</s>}<small>Quitado</small></>;
  }
  if (annual !== undefined) {
    const payments = plan.payments.slice(index, index + 12);
    const min = money(Math.min(...payments));
    const max = money(Math.max(...payments));
    return <>{money(annual)}<small className="scenarios-payment-range">{min === max ? min : `${min} a ${max}`}</small></>;
  }
  return <>{money(plan.payments[index])}{index + 1 === plan.payments.length && <small>Quitação</small>}</>;
}

export function YearlyPayments({ base, option, letters }: {
  base: ScenarioInstallments; option: ScenarioInstallments; letters: string[];
}) {
  const [expanded, setExpanded] = useState([0]);
  const months = Math.max(base.original.length, option.original.length);
  const years = Array.from({ length: Math.ceil(months / 12) }, (_, index) => index);
  const hasOpen = years.some(year => expanded.includes(year));
  const plans = [base, option];
  if (!months) return <p>Não há prestações a pagar.</p>;
  return (
    <div className="scenarios-paper scenarios-years">
      <div className="scenarios-years-title">
        <strong>Total das prestações por ano</strong>
        <button type="button" className="scenarios-link" onClick={() => setExpanded(hasOpen ? [] : years)}>{hasOpen ? "Recolher todos" : "Abrir todos"}</button>
      </div>
      <div className="scenarios-year-grid scenarios-year-head">
        <span>Ano</span>{plans.map((plan, i) => <span key={plan.id}>{letters[i]} · {plan.inputs.method}</span>)}<span>Diferença</span>
      </div>
      {years.map(year => {
        const start = year * 12;
        const end = Math.min(months, start + 12);
        const totals = plans.map(plan => yearTotal(plan.payments, start));
        const open = expanded.includes(year);
        return (
          <div key={year}>
            <button type="button" className="scenarios-year-grid" aria-expanded={open} onClick={() => setExpanded(open ? expanded.filter(item => item !== year) : [...expanded, year])}>
              <span><Icon name="down" />Ano {year + 1}</span>
              {plans.map((plan, i) => <span key={plan.id}><PaymentAmount plan={plan} index={start} annual={totals[i]} /></span>)}
              <PaymentDifference value={totals[1] - totals[0]} />
            </button>
            {open && <table aria-label={`Prestações do ano ${year + 1}`}>
              <thead><tr><th scope="col">Mês</th>{plans.map((plan, i) => <th scope="col" key={plan.id}>{letters[i]} · {plan.inputs.method}</th>)}<th scope="col">Diferença</th></tr></thead>
              <tbody>{Array.from({ length: end - start }, (_, offset) => {
                const index = start + offset;
                return (
                  <tr key={index}>
                    <th scope="row">{index + 1}</th>
                    {plans.map(plan => <td key={plan.id}><PaymentAmount plan={plan} index={index} /></td>)}
                    <td><PaymentDifference value={(option.payments[index] ?? 0) - (base.payments[index] ?? 0)} /></td>
                  </tr>
                );
              })}</tbody>
            </table>}
          </div>
        );
      })}
    </div>
  );
}

export default function FinancingScenariosComparison({
  scenarios,
  storageError,
  pair,
  onPairChange,
  onEditScenario,
  onDuplicateScenario,
  onRemoveScenario,
  onClearScenarios,
  onGoToSimulator,
}: FinancingScenariosComparisonProps) {
  const [showPayments, setShowPayments] = useState(false);
  const [includeFgts, setIncludeFgts] = useState(true);
  const savedBase = scenarios.find(scenario => scenario.id === pair[0]) ?? scenarios[0];
  const savedOption = scenarios.find(scenario => scenario.id === pair[1] && scenario.id !== savedBase?.id)
    ?? (scenarios.at(-1) === savedBase ? scenarios.at(-2) : scenarios.at(-1));
  const basePlan = showPayments && savedOption ? scenarioInstallments(savedBase, includeFgts) : null;
  const optionPlan = showPayments && savedOption ? scenarioInstallments(savedOption, includeFgts) : null;
  const base = basePlan && optionPlan ? basePlan : savedBase;
  const option = basePlan && optionPlan ? optionPlan : savedOption;
  const selected = base ? option ? [base, option] : [base] : [];
  const letters = selected.map(scenario => scenarioLetter(scenarios.findIndex(item => item.id === scenario.id)));
  const [baseLetter, optionLetter] = letters;

  function selectScenario(side: 0 | 1, id: string) {
    if (!base || !option) return;
    if (id === (side === 0 ? option.id : base.id)) onPairChange([option.id, base.id]);
    else onPairChange(side === 0 ? [id, option.id] : [base.id, id]);
  }

  return (
    <section className="scenarios-comparison" aria-label="Comparação de versões">
      <div className="scenarios-title">
        <h1>Duas versões</h1>
        <button type="button" className="scenarios-primary" onClick={onGoToSimulator}><Icon name="plus" />Nova versão</button>
      </div>
      {storageError && <p className="scenarios-alert" role="alert">{storageError}</p>}
      {!base ? (
        <div className="scenarios-paper scenarios-empty">
          <h3>Nenhuma versão salva</h3>
          <p>Monte uma simulação e adicione à comparação para guardar a primeira versão.</p>
          <button type="button" className="scenarios-primary" onClick={onGoToSimulator}>Criar primeira versão</button>
        </div>
      ) : (
        <>
          {!option && <div className="scenarios-single" role="status"><strong>Uma versão salva.</strong> Duplique esta versão ou crie outra para comparar.</div>}
          <div className={`scenarios-pair${option ? "" : " scenarios-pair-single"}`}>
            {selected.map((scenario, side) => <ScenarioCard key={side} scenario={scenario} scenarios={scenarios} side={side === 0 ? "Base" : "Opção"} onSelect={id => selectScenario(side === 0 ? 0 : 1, id)} onEdit={onEditScenario} />)}
          </div>
          {!option && <div className="scenarios-single-actions"><button type="button" className="scenarios-outline" onClick={() => onDuplicateScenario(base.id)}>Duplicar versão</button></div>}
          {option && (
            <>
              <div className="scenarios-insight">
                <Icon name="info" />
                <p>De <b>{baseLetter}</b> para <b>{optionLetter}</b>, você paga <b>{moneyChange(option.results.totalOutOfPocket - base.results.totalOutOfPocket)}</b> no total e <b>{moneyChange(option.results.firstPayment - base.results.firstPayment)}</b> na primeira parcela.</p>
              </div>
              <div className="scenarios-view" role="group" aria-label="Exibição da comparação">
                <button type="button" aria-pressed={!showPayments} onClick={() => setShowPayments(false)}><Icon name="grid" />Resumo</button>
                <button type="button" aria-pressed={showPayments} onClick={() => setShowPayments(true)}><Icon name="list" />Prestações</button>
              </div>
              {showPayments ? <>
                <div className="scenarios-fgts">
                  <label><input type="checkbox" checked={includeFgts} onChange={event => setIncludeFgts(event.currentTarget.checked)} />Usar FGTS</label>
                  <p className="scenarios-difference-note">A prévia respeita o modo de cada versão e não altera os dados salvos.</p>
                  {selected.some(item => item.inputs.amortizationStrategy !== "standard") && <p className="scenarios-difference-note">Os valores incluem as amortizações extras pagas do bolso.</p>}
                  {includeFgts && selected.some(item => !item.inputs.fgtsSalary) && <p className="scenarios-difference-note" role="status">Sem salário, o FGTS não é aplicado. Use Editar para informar o salário.</p>}
                </div>
                {basePlan && optionPlan ? <YearlyPayments base={basePlan} option={optionPlan} letters={letters} /> : <p role="alert">Não foi possível calcular as prestações. Confira as versões em Editar.</p>}
                <p className="scenarios-difference-note">Diferença = {optionLetter} − {baseLetter}. Os valores riscados são as prestações originais eliminadas. Após a quitação, a prestação conta como R$ 0.</p>
              </> : <>
              <div className="scenarios-paper">
                <table className="scenarios-metrics" role="table" aria-label={`Comparação de ${baseLetter} e ${optionLetter}`}>
                  <thead><tr>
                    <th scope="col"><button type="button" className="scenarios-link" aria-label="Inverter versões" onClick={() => onPairChange([option.id, base.id])}><Icon name="swap" />Inverter</button></th>
                    <th scope="col">{baseLetter} · Base</th><th scope="col">{optionLetter} · Opção</th><th scope="col">Diferença</th>
                  </tr></thead>
                  <tbody>{METRICS.map(metric => {
                    const left = metricValue(base, metric.key);
                    const right = metricValue(option, metric.key);
                    const difference = left === undefined || right === undefined ? undefined : right - left;
                    const equal = difference !== undefined && Math.abs(difference) < CENT_TOLERANCE;
                    const duration = metric.key === "payoffMonths";
                    const format = duration ? formatMonths : money;
                    const neutral = metric.key === "entry" || metric.key === "fgtsUsed";
                    const tone = equal || difference === undefined ? "scenarios-equal" : neutral ? "" : difference < 0 ? "scenarios-less" : "scenarios-more";
                    return (
                      <tr key={metric.key} className={metric.key === "totalOutOfPocket" ? "scenarios-total-row" : undefined}>
                        <th scope="row">{metric.label}</th>
                        {[left, right].map((value, index) => (
                          <td key={selected[index].id} title={duration || value === undefined ? undefined : brl(value)}>
                            <strong>{value === undefined ? "Não se aplica" : format(value)}</strong>
                            {duration && <small>{formatPayoffDate(selected[index].results.payoffDate)}</small>}
                          </td>
                        ))}
                        <td className={tone}><strong>{difference === undefined ? "Não se aplica" : equal ? "Igual" : `${difference < 0 ? "−" : "+"} ${format(Math.abs(difference))}`}</strong></td>
                      </tr>
                    );
                  })}</tbody>
                </table>
              </div>
              <p className="scenarios-difference-note">Diferença = Opção − Base. Na entrada e no FGTS, mais ou menos não indica vantagem.</p>
              </>}
            </>
          )}
          <ConfigurationDetails scenarios={selected} letters={letters} />
          <details className="scenarios-paper scenarios-management">
            <summary>Gerenciar versões <span>{scenarios.length}</span></summary>
            <ul>{scenarios.map((scenario, index) => {
              const label = `${scenarioLetter(index)}: ${scenario.name}`;
              return <li key={scenario.id}>
                <strong>{scenarioLetter(index)} · {scenario.name}</strong>
                <div>
                  <button type="button" aria-label={`Duplicar ${label}`} onClick={() => onDuplicateScenario(scenario.id)}>Duplicar</button>
                  <button type="button" className="scenarios-danger" aria-label={`Remover ${label}`} onClick={() => { if (window.confirm(`Remover a versão ${label}? Esta ação não pode ser desfeita.`)) onRemoveScenario(scenario.id); }}>Remover</button>
                </div>
              </li>;
            })}</ul>
            <div className="scenarios-clear"><button type="button" className="scenarios-danger" onClick={() => { if (window.confirm("Limpar todas as versões? Esta ação não pode ser desfeita.")) onClearScenarios(); }}>Limpar todas as versões</button></div>
          </details>
        </>
      )}
      <p className="scenarios-footnote">O total do bolso inclui a entrada e os pagamentos com recursos próprios. O FGTS aparece à parte. Valores nominais, sem TR, seguros ou tarifas. As versões ficam salvas neste navegador.</p>
    </section>
  );
}
