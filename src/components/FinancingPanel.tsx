import { useEffect, useId, useState } from "react";
import { minimumEntry, formatFinancingNumber, parseFinancingNumber, snapFinancingValue, type Bounds, type FinancingField, type FinancingState } from "../financingControls.ts";
import { FINANCING_FIELDS, controlSpec, fineRange } from "../financingGesture.ts";
import "./FinancingPanel.css";
import FinancingAdjustment, { PanelIcon } from "./FinancingAdjustment.tsx";
import FinancingCrossing from "./FinancingCrossing.tsx";
import FinancingRangePreferences from "./FinancingRangePreferences.tsx";
import FinancingValuePreference from "./FinancingValuePreference.tsx";
import type { ValuePreferences, ValuePreferenceResult } from "../financingValuePreferences.ts";
import type { RangePreferences, PreferenceResult } from "../financingRangePreferences.ts";
import { formatMonths } from "../format.ts";
import type { AmortizationStrategy, ScenarioResults } from "../financingScenarios.ts";

export type ScenarioActions = {
  editing: { letter: string; name: string; preview: ScenarioResults | null } | null;
  onSaveScenario: (name: string, copy: boolean) => { ok: true } | { ok: false; error: string };
  onOpenComparison: () => void;
};

type Props = ScenarioActions & {
  valuePreferences: ValuePreferences;
  methodMemoryError: string | null;
  onSaveValuePreference: (field: FinancingField) => ValuePreferenceResult;
  onRemoveValuePreference: (field: FinancingField) => ValuePreferenceResult;
  rangePreferences: RangePreferences;
  onSaveRangePreference: (field: FinancingField, bounds: Bounds) => PreferenceResult;
  onRestoreRangePreference: (field: FinancingField) => PreferenceResult;
  state: FinancingState;
  result: { financingPayment: number; penultimatePayment: number | undefined; financedAmount: number; totalInterest: number; fgtsAmortization: number };
  includeFgts: boolean;
  investmentRate: string;
  equalizationMonth: number | null;
  update: (patch: Partial<FinancingState>) => void;
  ranges: RangePreferences;
  onRangeChange: (field: FinancingField, bounds: Bounds) => void;
  saveStudy: () => void;
  amortizationStrategy: AmortizationStrategy;
  onAmortizationStrategyChange: (strategy: AmortizationStrategy) => void;
};
const money = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL", maximumFractionDigits: 0 });
function fieldValue(key: FinancingField, state: FinancingState) { return key === "termMonths" ? state.termMonths / 12 : state[key]; }
function display(key: FinancingField, value: number) {
  return key === "property" || key === "entry" ? money(value) : `${value.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} ${key === "termMonths" ? "anos" : "% a.a."}`;
}

/** Keep incomplete typing local; focusing an automatic entry must not round it away. */
function AmountInput({ id, value, min, max, step, monetary, onChange }: { id: string; value: number; min: number; max: number; step: number; monetary: boolean; onChange: (value: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const parsed = parseFinancingNumber(draft);
    setDraft(null);
    if (Number.isFinite(parsed)) onChange(snapFinancingValue(parsed, step, min, max));
  };
  return <input id={id} type="text" inputMode="decimal" autoComplete="off" spellCheck={false} value={draft ?? formatFinancingNumber(value, monetary)} onChange={e => setDraft(e.target.value)} onBlur={commit} onKeyDown={e => { if (e.key === "Enter") e.currentTarget.blur(); }} />;
}

export default function FinancingPanel(props: Props) {
  const { state, result, includeFgts, update } = props;
  const preview = props.editing?.preview;
  const penultimate = props.editing ? preview?.penultimatePayment : result.penultimatePayment;
  const [selected, setSelected] = useState<FinancingField>("property");
  const [savedState, setSavedState] = useState<FinancingState | null>(null);
  const [name, setName] = useState(props.editing?.name ?? "");
  const [feedback, setFeedback] = useState<ReturnType<ScenarioActions["onSaveScenario"]> | null>(null);
  const save = (copy = false) => setFeedback(props.onSaveScenario(name.trim(), copy));
  const [showPaymentInfo, setShowPaymentInfo] = useState(false);
  useEffect(() => {
    setFeedback(null);
  }, [state, includeFgts, props.amortizationStrategy, props.investmentRate, name]);
  useEffect(() => {
    if (!feedback?.ok) return;
    const timeout = window.setTimeout(() => setFeedback(null), 2500);
    return () => window.clearTimeout(timeout);
  }, [feedback]);
  const field = FINANCING_FIELDS.find(candidate => candidate.key === selected)!;
  const spec = controlSpec(selected, state, false);
  const fit = (range?: Bounds) => {
    if (!range || range.min === range.max) return fineRange(spec);
    if (range.min <= spec.value && range.max >= spec.value && range.max <= spec.max) return range;
    return fineRange(spec, range.max - range.min);
  };
  const bounds = fit(props.ranges[selected]);
  const saved = props.rangePreferences[selected];
  const defaults = fit(saved);
  const setRange = (range: Bounds) => props.onRangeChange(selected, range);
  const format = (value: number) => spec.monetary && !Number.isInteger(value) ? `R$ ${formatFinancingNumber(value, true)}` : display(selected, value);
  const id = useId();
  const paymentInfoId = `${id}-payment-info`;
  const floor = minimumEntry(state.property);
  const change = (value: number, originalEntry?: number) => {
    if (selected === "property" && originalEntry !== undefined) update({ property: value, entry: originalEntry });
    else update({ [selected]: selected === "termMonths" ? value * 12 : value });
  };
  return <section className="financing-panel">
    {props.editing ? (
      <div className="fc-edit-heading">
        <h1>Editar versão {props.editing.letter}</h1>
        <button type="button" onClick={props.onOpenComparison}>Cancelar</button>
      </div>
    ) : <h1>Quanto fica a parcela?</h1>}
    <div className="fc-card">
      <div className="fc-payment">
        <div className="fc-payment-heading">
          <span>Primeira prestação estimada · {state.method}</span>
          <button
            type="button"
            className="fc-info-button"
            aria-label="Mostrar informações sobre a estimativa"
            aria-expanded={showPaymentInfo}
            aria-controls={paymentInfoId}
            onClick={() => setShowPaymentInfo(previous => !previous)}
          >
            i
          </button>
        </div>
        <output aria-live="polite">{props.editing && !preview ? "R$ …" : money(preview?.firstPayment ?? result.financingPayment)}</output>
        {props.editing && !preview && <small>Confira a estratégia e a rentabilidade.</small>}
        {penultimate !== undefined && <small>Penúltima parcela de {money(penultimate)}</small>}
        {showPaymentInfo && <div id={paymentInfoId} className="fc-payment-info">
          <p><FinancingCrossing month={props.equalizationMonth} /></p>
          <p>Principal e juros, {includeFgts && result.fgtsAmortization > 0.005 ? `com FGTS no modo ${state.fgtsMode === "PRAZO" ? "reduzir prazo" : "reduzir prestação"}` : "sem FGTS"}, sem TR ou outro indexador, seguros e tarifas. Taxa efetiva anual. Não é cotação CAIXA; confira a simulação contratual.</p>
        </div>}
        <div className="fc-method">
          <div role="group" aria-label="Sistema de amortização">
            {(["SAC", "PRICE"] as const).map(method => <button type="button" key={method} aria-pressed={state.method === method} onClick={() => update({ method })}>{method}</button>)}
          </div>
          {state.method === "PRICE" && <select aria-label="Estratégia de amortização para comparação" value={props.amortizationStrategy}
            onChange={event => props.onAmortizationStrategyChange(event.target.value as AmortizationStrategy)}>
            <option value="standard">Padrão</option>
            <option value="monthly">Amortizar mensal</option>
            <option value="crossing">Acumular no cruzamento</option>
          </select>}
        </div>
        {props.methodMemoryError && <p className="fc-method-error" role="alert">{props.methodMemoryError}</p>}
        <div className="fc-comparison-cta">
          {!props.editing && <button type="button" className="fc-save-study" aria-label="Salvar estudo" aria-live="polite" onClick={() => { props.saveStudy(); setSavedState(state); }}>
            <PanelIcon name="save" />{savedState === state ? "Salvo" : "Estudo"}
          </button>}
          <button type="button" className="fc-add-comparison" aria-live="polite" onClick={() => save()}>
            {props.editing ? "Salvar alterações" : feedback?.ok ? "Adicionado" : <><PanelIcon name="add" />Adicionar</>}
          </button>
          {props.editing ? (
            <button type="button" className="fc-open-comparison" onClick={() => save(true)}>Salvar cópia</button>
          ) : (
            <button type="button" className="fc-open-comparison" onClick={props.onOpenComparison}><PanelIcon name="compare" />Comparar</button>
          )}
        </div>
        {feedback && !feedback.ok && <p className="fc-comparison-feedback-error" role="alert">{feedback.error}</p>}
      </div>
      <div className="fc-card-body">
        <div className="fc-targets" role="group" aria-label="Escolha o que ajustar">
          {FINANCING_FIELDS.map(candidate => candidate.key === "entry" ? (
            <div className={`fc-entry-target${state.entry < floor ? " fc-entry-target-under" : ""}`} key={candidate.key}>
              <button type="button" className="fc-target-entry" aria-pressed={selected === candidate.key} onClick={() => setSelected(candidate.key)}>
                <span>{candidate.short}</span>
                <strong>{display(candidate.key, fieldValue(candidate.key, state))}</strong>
              </button>
              <button
                type="button"
                className={`fc-entry-shortcut${state.entry < floor ? " fc-entry-shortcut-needed" : ""}`}
                aria-label={`Aplicar entrada de 20%: ${money(floor)}`}
                title={`Aplicar entrada de 20%: ${money(floor)}`}
                onClick={() => update({ entry: floor })}
              >
                <span>20%</span>
              </button>
            </div>
          ) : (
            <button type="button" key={candidate.key} aria-pressed={selected === candidate.key} onClick={() => setSelected(candidate.key)}>
              <span>{candidate.short}</span>
              <strong>{display(candidate.key, fieldValue(candidate.key, state))}</strong>
            </button>
          ))}
        </div>
        {state.entry > state.property && <p role="status" className="fc-warning">A entrada supera o valor do imóvel. Não há saldo a financiar; ajuste a entrada se necessário.</p>}
        <FinancingAdjustment key={selected} id={id} label={field.label} unit={field.unit} entry={state.entry} spec={spec}
          bounds={bounds} defaults={defaults} format={format} onChange={change} onRangeChange={setRange}>
          <AmountInput id={id} value={spec.value} min={spec.min} max={spec.max} step={selected === "termMonths" ? 1 : 0.01} monetary={field.monetary}
            onChange={value => { change(value); setRange(fineRange({ ...spec, value }, bounds.max - bounds.min)); }} />
        </FinancingAdjustment>
        <details className="fc-preferences">
          <summary><PanelIcon name="settings" />Nome e preferências</summary>
          <label className="fc-version-name">Nome da versão
            <input value={name} onChange={event => setName(event.target.value)} placeholder="Automático" />
          </label>
          <FinancingValuePreference key={selected} label={field.label} value={state[selected]} saved={props.valuePreferences[selected]}
            format={value => display(selected, selected === "termMonths" ? value / 12 : value)}
            onSave={() => props.onSaveValuePreference(selected)} onRemove={() => props.onRemoveValuePreference(selected)}
            render={(action, details) => <>{action}{details}</>} />
          {selected === "entry" && props.valuePreferences.entry !== undefined && props.valuePreferences.entry > state.property && <p className="fc-help">Ao abrir a calculadora, a entrada fica limitada ao valor inicial do imóvel. O padrão salvo é preservado.</p>}
          <FinancingRangePreferences key={`preferences-${selected}`} field={selected} label={field.label} unit={field.unit} monetary={field.monetary} current={bounds} saved={saved ?? defaults} applied={defaults} customized={saved !== undefined} format={format}
            onSave={next => props.onSaveRangePreference(selected, next)}
            onRestore={() => props.onRestoreRangePreference(selected)} />
        </details>
      </div>
      <dl className="fc-costs">
        <div><dt>Financiado</dt><dd>{money(result.financedAmount)}</dd></div>
        <div><dt>Juros totais</dt><dd>{props.editing && !preview ? "…" : money(preview?.totalInterest ?? result.totalInterest)}</dd></div>
        {preview && <>
          <div><dt>Total do bolso</dt><dd>{money(preview.totalOutOfPocket)}</dd></div>
          <div><dt>Quitação</dt><dd>{formatMonths(preview.payoffMonths)}</dd></div>
        </>}
      </dl>
    </div>
    <p className="fc-note">Estimativa sem seguros, tarifas ou outros custos do banco.</p>
  </section>;
}
