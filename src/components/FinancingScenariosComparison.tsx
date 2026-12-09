import { useMemo, useState } from "react";
import { parseInvestmentRate } from "../amortizationComparison.ts";
import {
  describeStrategy,
  findBestByRow,
  formatPayoffDate,
  rankScenariosByMetric,
  summarizeScenarioComparison,
  usesFgtsInScenario,
  type AmortizationStrategy,
  type BestRowMetric,
  type FinancingScenario,
  type MetricLeader,
  type ScenarioStrategyPatch,
} from "../financingScenarios.ts";
import { brl, formatMonths } from "../format.ts";
import "./FinancingScenariosComparison.css";

export type MobileComparisonView = "cards" | "metric";

export type FinancingScenariosComparisonProps = {
  scenarios: readonly FinancingScenario[];
  storageError: string | null;
  defaultInvestmentRate?: number | null;
  initialMobileView?: MobileComparisonView;
  onUpdateScenarioStrategy: (id: string, patch: ScenarioStrategyPatch) => { ok: boolean; error?: string };
  onDuplicateScenario: (id: string) => { ok: boolean; error?: string };
  onRenameScenario: (id: string, name: string) => { ok: boolean; error?: string };
  onRemoveScenario: (id: string) => void;
  onClearScenarios: () => void;
  onGoToSimulator: () => void;
};

type MetricOption = {
  key: BestRowMetric;
  shortLabel: string;
  label: string;
  bestBadge: string;
  perMonth?: boolean;
  isMonths?: boolean;
};

const METRIC_OPTIONS: readonly MetricOption[] = [
  { key: "totalOutOfPocket", shortLabel: "Total do bolso", label: "Total do bolso (inclui entrada, sem FGTS)", bestBadge: "Menor" },
  { key: "firstPayment", shortLabel: "1ª parcela", label: "Primeira parcela", bestBadge: "Menor", perMonth: true },
  { key: "totalInterest", shortLabel: "Juros totais", label: "Juros totais pagos", bestBadge: "Menor" },
  { key: "payoffMonths", shortLabel: "Prazo", label: "Prazo até quitar", bestBadge: "Mais rápido", isMonths: true },
  { key: "averagePayment", shortLabel: "Parcela média", label: "Parcela média até quitar", bestBadge: "Menor", perMonth: true },
  { key: "lastPayment", shortLabel: "Última parcela", label: "Última parcela", bestBadge: "Menor", perMonth: true },
];

function compactMoney(value: number): string {
  if (Math.abs(value) >= 1_000_000) {
    return `R$ ${(value / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} mi`;
  }
  if (Math.abs(value) >= 1_000) {
    return `R$ ${(value / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mil`;
  }
  return brl(value);
}

function formatMoneyDelta(delta: number, perMonth = false): string {
  const suffix = perMonth ? "/mês" : "";
  if (delta >= 1_000_000) {
    return `+R$ ${(delta / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} mi${suffix} vs melhor`;
  }
  if (delta >= 10_000) {
    return `+R$ ${(delta / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mil${suffix} vs melhor`;
  }
  return `+${brl(delta)}${suffix} vs melhor`;
}

function formatMetricDelta(metric: BestRowMetric, delta: number): string | null {
  if (delta <= 0) return null;
  if (metric === "payoffMonths") return `+${formatMonths(delta)} vs melhor`;
  const perMonth = metric === "firstPayment" || metric === "lastPayment" || metric === "averagePayment";
  return formatMoneyDelta(delta, perMonth);
}

function formatMetricValue(metric: BestRowMetric, value: number): string {
  return metric === "payoffMonths" ? formatMonths(value) : brl(value);
}

function leaderNamesText(leader: MetricLeader): string {
  if (leader.names.length === 0) return "Empate entre os cenários";
  if (leader.names.length === 1) return leader.names[0];
  return `Empate: ${leader.names.join(" · ")}`;
}

function formatRateDraft(rate: number | null): string {
  if (rate === null) return "";
  return rate.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
}

function BestCell({
  isBest,
  badge = "Melhor",
  primary,
  secondary,
  deltaText,
}: {
  isBest: boolean;
  badge?: string;
  primary: string;
  secondary?: string;
  deltaText?: string | null;
}) {
  return (
    <td className={isBest ? "scenario-cell-best" : undefined}>
      <div className="scenario-cell-value">
        <strong>{primary}</strong>
        {isBest && <span className="scenario-best-badge">{badge}</span>}
      </div>
      {!isBest && deltaText && <small className="scenario-delta-sub">{deltaText}</small>}
      {secondary && <small className="scenario-cell-sub">{secondary}</small>}
    </td>
  );
}

function ScenarioStrategyControls({
  scenario,
  defaultInvestmentRate,
  compact = false,
  error,
  onApply,
  onClearError,
}: {
  scenario: FinancingScenario;
  defaultInvestmentRate: number | null;
  compact?: boolean;
  error: string | null;
  onApply: (patch: ScenarioStrategyPatch) => { ok: boolean; error?: string };
  onClearError: () => void;
}) {
  const [pendingCrossing, setPendingCrossing] = useState(false);
  const [rateDraft, setRateDraft] = useState(() =>
    formatRateDraft(scenario.inputs.investmentRate ?? defaultInvestmentRate),
  );
  const [rateInputError, setRateInputError] = useState<string | null>(null);

  const desc = describeStrategy(scenario.inputs);
  const usesFgts = usesFgtsInScenario(scenario.inputs);
  const canUseFgts = scenario.inputs.fgtsSalary > 0;
  const isPrice = scenario.inputs.method === "PRICE";
  const isCrossing = scenario.inputs.amortizationStrategy === "crossing";
  const showRateEditor = isPrice && (isCrossing || pendingCrossing);

  const handleMethodClick = (method: "SAC" | "PRICE") => {
    setPendingCrossing(false);
    setRateInputError(null);
    onClearError();
    if (scenario.inputs.method === method) return;
    onApply({ method });
  };

  const handleAmortizationClick = (strategy: AmortizationStrategy) => {
    setRateInputError(null);
    onClearError();
    if (strategy === "crossing") {
      if (isCrossing && !pendingCrossing) return;
      const availableRate = scenario.inputs.investmentRate ?? defaultInvestmentRate;
      if (availableRate === null) {
        setRateDraft("");
        setPendingCrossing(true);
        return;
      }
      setRateDraft(formatRateDraft(availableRate));
      const result = onApply({ method: "PRICE", amortizationStrategy: "crossing", investmentRate: availableRate });
      if (result.ok) setPendingCrossing(false);
      return;
    }
    setPendingCrossing(false);
    if (scenario.inputs.amortizationStrategy === strategy && isPrice) return;
    onApply({ method: "PRICE", amortizationStrategy: strategy });
  };

  const handleApplyCrossingRate = () => {
    const parsed = parseInvestmentRate(rateDraft);
    if (parsed === null) {
      setRateInputError("Informe uma rentabilidade anual válida entre 0% e 100%.");
      return;
    }
    setRateInputError(null);
    const result = onApply({
      method: "PRICE",
      amortizationStrategy: "crossing",
      investmentRate: parsed,
    });
    if (result.ok) {
      setPendingCrossing(false);
      setRateDraft(formatRateDraft(parsed));
    }
  };

  const handleFgtsClick = (includeFgts: boolean, fgtsMode?: "PRAZO" | "PRESTACAO") => {
    setRateInputError(null);
    onClearError();
    if (!includeFgts) {
      if (!scenario.inputs.includeFgts) return;
      onApply({ includeFgts: false });
      return;
    }
    if (usesFgts && scenario.inputs.fgtsMode === fgtsMode) return;
    onApply({ includeFgts: true, fgtsMode });
  };

  return (
    <div className={`scenario-strategy-controls${compact ? " scenario-strategy-controls-compact" : ""}`}>
      <p className="scenario-strategy-summary">
        <span className="scenario-system-pill">{desc.system}</span>
        <span className="scenario-strategy-line">{desc.amortization}</span>
        <small className="scenario-cell-sub">{desc.fgts}</small>
      </p>

      <div className="scenario-control-block">
        <span className="scenario-control-label">Sistema</span>
        <div className="scenario-pill-row scenario-pill-row-2" role="group" aria-label={`Sistema de amortização de ${scenario.name}`}>
          {(["SAC", "PRICE"] as const).map(method => (
            <button
              key={method}
              type="button"
              className="scenario-pill-btn"
              aria-pressed={scenario.inputs.method === method}
              onClick={() => handleMethodClick(method)}
            >
              {method}
            </button>
          ))}
        </div>
      </div>

      {isPrice && (
        <div className="scenario-control-block">
          <span className="scenario-control-label">Amortização (PRICE)</span>
          <div className="scenario-pill-row" role="group" aria-label={`Estratégia de amortização de ${scenario.name}`}>
            {([
              ["standard", "Padrão"],
              ["monthly", "Amortizar mensal"],
              ["crossing", "Acumular no cruzamento"],
            ] as const).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="scenario-pill-btn"
                aria-pressed={key === "crossing" ? (isCrossing || pendingCrossing) : (!pendingCrossing && scenario.inputs.amortizationStrategy === key)}
                onClick={() => handleAmortizationClick(key)}
              >
                {label}
              </button>
            ))}
          </div>

          {showRateEditor && (
            <div className="scenario-rate-editor">
              <label className="scenario-rate-field">
                <span>Rentabilidade (% a.a.)</span>
                <input
                  type="text"
                  inputMode="decimal"
                  value={rateDraft}
                  placeholder="ex.: 10,5"
                  aria-label={`Rentabilidade anual para ${scenario.name}`}
                  onChange={event => {
                    setRateDraft(event.currentTarget.value);
                    if (rateInputError) setRateInputError(null);
                  }}
                  onKeyDown={event => {
                    if (event.key === "Enter") handleApplyCrossingRate();
                  }}
                />
              </label>
              <button type="button" className="scenario-rate-apply" onClick={handleApplyCrossingRate}>
                Aplicar
              </button>
            </div>
          )}
        </div>
      )}

      <div className="scenario-control-block">
        <span className="scenario-control-label">FGTS</span>
        <div className="scenario-pill-row scenario-pill-row-3" role="group" aria-label={`Uso e modo do FGTS de ${scenario.name}`}>
          <button
            type="button"
            className="scenario-pill-btn"
            aria-pressed={!usesFgts}
            onClick={() => handleFgtsClick(false)}
          >
            Sem FGTS
          </button>
          <button
            type="button"
            className="scenario-pill-btn"
            disabled={!canUseFgts}
            aria-pressed={usesFgts && scenario.inputs.fgtsMode === "PRAZO"}
            onClick={() => handleFgtsClick(true, "PRAZO")}
          >
            Prazo
          </button>
          <button
            type="button"
            className="scenario-pill-btn"
            disabled={!canUseFgts}
            aria-pressed={usesFgts && scenario.inputs.fgtsMode === "PRESTACAO"}
            onClick={() => handleFgtsClick(true, "PRESTACAO")}
          >
            Prestação
          </button>
        </div>
        {!canUseFgts && (
          <small className="scenario-control-hint">Salário FGTS não informado neste cenário.</small>
        )}
      </div>

      {(rateInputError || error) && (
        <p className="scenario-inline-error" role="alert">{rateInputError ?? error}</p>
      )}
    </div>
  );
}

export default function FinancingScenariosComparison({
  scenarios,
  storageError,
  defaultInvestmentRate = null,
  initialMobileView = "cards",
  onUpdateScenarioStrategy,
  onDuplicateScenario,
  onRenameScenario,
  onRemoveScenario,
  onClearScenarios,
  onGoToSimulator,
}: FinancingScenariosComparisonProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);
  const [strategyErrors, setStrategyErrors] = useState<Record<string, string>>({});
  const [mobileView, setMobileView] = useState<MobileComparisonView>(initialMobileView);
  const [selectedMetric, setSelectedMetric] = useState<BestRowMetric>("totalOutOfPocket");

  const best = useMemo(() => findBestByRow(scenarios), [scenarios]);
  const summary = useMemo(() => summarizeScenarioComparison(scenarios), [scenarios]);

  const deltasByMetric = useMemo(() => {
    const map: Record<BestRowMetric, Map<string, number>> = {
      totalOutOfPocket: new Map(),
      firstPayment: new Map(),
      lastPayment: new Map(),
      averagePayment: new Map(),
      totalInterest: new Map(),
      payoffMonths: new Map(),
    };
    for (const metric of METRIC_OPTIONS) {
      const ranked = rankScenariosByMetric(scenarios, metric.key);
      for (const item of ranked) {
        map[metric.key].set(item.scenario.id, item.allTied ? 0 : item.deltaFromBest);
      }
    }
    return map;
  }, [scenarios]);

  const rankedForSelectedMetric = useMemo(
    () => rankScenariosByMetric(scenarios, selectedMetric),
    [scenarios, selectedMetric],
  );
  const selectedMetricSpec = METRIC_OPTIONS.find(option => option.key === selectedMetric) ?? METRIC_OPTIONS[0];

  const startEditing = (scenario: FinancingScenario) => {
    setEditingId(scenario.id);
    setDraftName(scenario.name);
    setRenameError(null);
  };

  const cancelEditing = () => {
    setEditingId(null);
    setDraftName("");
    setRenameError(null);
  };

  const commitRename = (id: string) => {
    const result = onRenameScenario(id, draftName);
    if (!result.ok) {
      setRenameError(result.error ?? "Não foi possível renomear o cenário.");
      return;
    }
    setEditingId(null);
    setDraftName("");
    setRenameError(null);
  };

  const applyStrategy = (id: string, patch: ScenarioStrategyPatch) => {
    const result = onUpdateScenarioStrategy(id, patch);
    setStrategyErrors(previous => {
      const next = { ...previous };
      if (result.ok) delete next[id];
      else next[id] = result.error ?? "Não foi possível alterar a estratégia deste cenário.";
      return next;
    });
    return result;
  };

  const clearStrategyError = (id: string) => {
    setStrategyErrors(previous => {
      if (!(id in previous)) return previous;
      const next = { ...previous };
      delete next[id];
      return next;
    });
  };

  const handleDuplicate = (id: string) => {
    onDuplicateScenario(id);
  };

  const handleRemove = (id: string) => {
    if (editingId === id) cancelEditing();
    clearStrategyError(id);
    onRemoveScenario(id);
  };

  if (scenarios.length === 0) {
    return (
      <section className="scenarios-comparison scenarios-empty" aria-labelledby="scenarios-empty-title">
        {storageError && <p className="scenarios-alert" role="alert">{storageError}</p>}
        <div className="scenarios-empty-card">
          <span className="scenarios-kicker">COMPARAÇÃO DE FINANCIAMENTO</span>
          <h2 id="scenarios-empty-title">Nenhum cenário salvo ainda</h2>
          <p>
            Monte uma simulação no simulador de financiamento e clique em <strong>Adicionar à comparação</strong> para guardar um retrato completo dos números.
          </p>
          <ol className="scenarios-empty-steps">
            <li>Configure imóvel, entrada, taxa, prazo, sistema (SAC ou PRICE) e FGTS na aba <strong>Financiar</strong>.</li>
            <li>Toque em <strong>Adicionar à comparação</strong> para salvar o primeiro cenário.</li>
            <li>Duplique um cenário ou adicione outros para testar estratégias lado a lado e comparar total do bolso, parcelas, juros e prazo.</li>
          </ol>
          <button type="button" className="scenarios-primary-btn" onClick={onGoToSimulator}>
            Ir para o simulador
          </button>
        </div>
      </section>
    );
  }

  return (
    <section className="scenarios-comparison" aria-labelledby="scenarios-comparison-heading">
      {storageError && <p className="scenarios-alert" role="alert">{storageError}</p>}

      {summary ? (
        <section className="scenarios-summary" aria-labelledby="scenarios-summary-title">
          <div className="scenarios-summary-header">
            <span className="scenarios-kicker">RESUMO DA ESCOLHA</span>
            <h2 id="scenarios-summary-title">Qual a melhor escolha de financiamento?</h2>
            <p className="scenarios-summary-headline">{summary.headline}</p>
          </div>
          <div className="scenarios-summary-grid">
            <article className="scenarios-summary-card">
              <span className="scenarios-summary-label">Menor total do bolso</span>
              <strong className="scenarios-summary-winner">{leaderNamesText(summary.lowestOutOfPocket)}</strong>
              <span className="scenarios-summary-metric">{brl(summary.lowestOutOfPocket.value)}</span>
              {summary.lowestOutOfPocket.advantageVsWorst > 0.005 && (
                <small>até {brl(summary.lowestOutOfPocket.advantageVsWorst)} menos que o mais caro</small>
              )}
            </article>
            <article className="scenarios-summary-card">
              <span className="scenarios-summary-label">Menos juros pagos</span>
              <strong className="scenarios-summary-winner">{leaderNamesText(summary.lowestInterest)}</strong>
              <span className="scenarios-summary-metric">{brl(summary.lowestInterest.value)}</span>
              {summary.lowestInterest.advantageVsWorst > 0.005 && (
                <small>até {brl(summary.lowestInterest.advantageVsWorst)} menos em juros</small>
              )}
            </article>
            <article className="scenarios-summary-card">
              <span className="scenarios-summary-label">Parcela inicial mais leve</span>
              <strong className="scenarios-summary-winner">{leaderNamesText(summary.lightestFirstPayment)}</strong>
              <span className="scenarios-summary-metric">{brl(summary.lightestFirstPayment.value)}</span>
              {summary.lightestFirstPayment.advantageVsWorst > 0.005 && (
                <small>até {brl(summary.lightestFirstPayment.advantageVsWorst)}/mês menor no início</small>
              )}
            </article>
            <article className="scenarios-summary-card">
              <span className="scenarios-summary-label">Quita mais rápido</span>
              <strong className="scenarios-summary-winner">{leaderNamesText(summary.fastestPayoff)}</strong>
              <span className="scenarios-summary-metric">{formatMonths(summary.fastestPayoff.value)}</span>
              {summary.fastestPayoff.advantageVsWorst > 0 && (
                <small>{formatMonths(summary.fastestPayoff.advantageVsWorst)} antes do maior prazo</small>
              )}
            </article>
          </div>
        </section>
      ) : (
        <div className="scenarios-single-banner" role="status">
          <div>
            <strong>1 cenário salvo.</strong>{" "}
            Duplique este cenário para testar outra estratégia lado a lado ou adicione outro no simulador para ver o resumo da melhor escolha.
          </div>
          <div className="scenarios-single-actions">
            <button
              type="button"
              className="scenarios-primary-btn"
              onClick={() => handleDuplicate(scenarios[0].id)}
            >
              Duplicar cenário
            </button>
            <button type="button" className="scenarios-secondary-btn" onClick={onGoToSimulator}>
              Adicionar no simulador
            </button>
          </div>
        </div>
      )}

      <div className="scenarios-toolbar">
        <div className="scenarios-toolbar-info">
          <h2 id="scenarios-comparison-heading">Cenários comparados</h2>
          <span>{scenarios.length} {scenarios.length === 1 ? "cenário" : "cenários"}</span>
        </div>
        <div className="scenarios-toolbar-actions">
          <button type="button" className="scenarios-secondary-btn" onClick={onGoToSimulator}>
            + Novo cenário
          </button>
          {scenarios.length >= 2 && (
            <button type="button" className="scenarios-ghost-btn" onClick={onClearScenarios}>
              Limpar todos
            </button>
          )}
        </div>
      </div>

      {renameError && <p className="scenarios-alert" role="alert">{renameError}</p>}

      {/* Mobile-first layout (< 768px): stacked scenario cards + per-metric ranking (no table, no horizontal scroll) */}
      <div className="scenarios-mobile-view">
        {scenarios.length >= 2 && (
          <div className="scenarios-mobile-tabs" role="tablist" aria-label="Modo de comparação no celular">
            <button
              type="button"
              role="tab"
              aria-selected={mobileView === "cards"}
              className={`scenarios-mobile-tab${mobileView === "cards" ? " scenarios-mobile-tab-active" : ""}`}
              onClick={() => setMobileView("cards")}
            >
              Por cenário
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobileView === "metric"}
              className={`scenarios-mobile-tab${mobileView === "metric" ? " scenarios-mobile-tab-active" : ""}`}
              onClick={() => setMobileView("metric")}
            >
              Por métrica
            </button>
          </div>
        )}

        {mobileView === "metric" && scenarios.length >= 2 ? (
          <div className="scenarios-metric-view">
            <div className="scenario-metric-pills" role="group" aria-label="Escolher métrica para ranquear">
              {METRIC_OPTIONS.map(option => (
                <button
                  key={option.key}
                  type="button"
                  className="scenario-metric-pill"
                  aria-pressed={selectedMetric === option.key}
                  onClick={() => setSelectedMetric(option.key)}
                >
                  {option.shortLabel}
                </button>
              ))}
            </div>

            <div className="scenario-ranking-header">
              <h3>{selectedMetricSpec.label}</h3>
              <small>Ordenado do menor para o maior</small>
            </div>

            <ol className="scenario-ranking-list">
              {rankedForSelectedMetric.map((item, index) => {
                const desc = describeStrategy(item.scenario.inputs);
                const deltaText = formatMetricDelta(selectedMetric, item.deltaFromBest);
                const rankNumber = item.isBest ? 1 : index + 1;
                return (
                  <li
                    key={item.scenario.id}
                    className={`scenario-ranking-item${item.isBest ? " scenario-ranking-item-best" : ""}`}
                  >
                    <span className="scenario-ranking-pos" aria-label={`${rankNumber}º lugar`}>
                      {rankNumber}º
                    </span>
                    <div className="scenario-ranking-body">
                      <div className="scenario-ranking-top">
                        <strong className="scenario-ranking-name">{item.scenario.name}</strong>
                        <span className="scenario-ranking-value">
                          {formatMetricValue(selectedMetric, item.value)}
                        </span>
                      </div>
                      <div className="scenario-ranking-meta">
                        <small>{desc.system} · {desc.amortization} · {desc.fgts}</small>
                        {item.isBest ? (
                          <span className="scenario-best-badge">{selectedMetricSpec.bestBadge}</span>
                        ) : item.allTied ? (
                          <span className="scenario-neutral-badge">Empate</span>
                        ) : deltaText ? (
                          <span className="scenario-delta-badge">{deltaText}</span>
                        ) : null}
                      </div>
                      {selectedMetric === "payoffMonths" && (
                        <small className="scenario-ranking-sub">
                          {item.scenario.results.payoffDate
                            ? `Quita em ${formatPayoffDate(item.scenario.results.payoffDate)}`
                            : "Sem dívida"}
                        </small>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>

            <p className="scenario-ranking-hint">
              Toque em <strong>Por cenário</strong> para editar a estratégia, duplicar ou renomear um cenário.
            </p>
          </div>
        ) : (
          <div className="scenarios-card-list">
            {scenarios.map(scenario => {
              const isEditing = editingId === scenario.id;
              const rateFormatted = scenario.inputs.financingRate.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
              const usesFgts = usesFgtsInScenario(scenario.inputs);
              const pocketBest = best.totalOutOfPocket.includes(scenario.id);
              const firstBest = best.firstPayment.includes(scenario.id);
              const lastBest = best.lastPayment.includes(scenario.id);
              const avgBest = best.averagePayment.includes(scenario.id);
              const interestBest = best.totalInterest.includes(scenario.id);
              const payoffBest = best.payoffMonths.includes(scenario.id);

              const pocketDelta = formatMetricDelta("totalOutOfPocket", deltasByMetric.totalOutOfPocket.get(scenario.id) ?? 0);
              const firstDelta = formatMetricDelta("firstPayment", deltasByMetric.firstPayment.get(scenario.id) ?? 0);
              const interestDelta = formatMetricDelta("totalInterest", deltasByMetric.totalInterest.get(scenario.id) ?? 0);
              const payoffDelta = formatMetricDelta("payoffMonths", deltasByMetric.payoffMonths.get(scenario.id) ?? 0);

              return (
                <article
                  key={scenario.id}
                  className={`scenario-card${pocketBest ? " scenario-card-best" : ""}`}
                >
                  <header className="scenario-card-header">
                    {isEditing ? (
                      <div className="scenario-rename-form">
                        <input
                          type="text"
                          value={draftName}
                          aria-label={`Novo nome para ${scenario.name}`}
                          onChange={event => {
                            setDraftName(event.currentTarget.value);
                            if (renameError) setRenameError(null);
                          }}
                          onKeyDown={event => {
                            if (event.key === "Enter") commitRename(scenario.id);
                            else if (event.key === "Escape") cancelEditing();
                          }}
                          autoFocus
                        />
                        <div className="scenario-rename-actions">
                          <button type="button" onClick={() => commitRename(scenario.id)}>Salvar</button>
                          <button type="button" onClick={cancelEditing}>Cancelar</button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <h3 className="scenario-card-title">{scenario.name}</h3>
                        <p className="scenario-premises">
                          Imóvel {compactMoney(scenario.inputs.property)} · Entrada {compactMoney(scenario.inputs.entry)} · {rateFormatted}% a.a.
                        </p>
                      </>
                    )}
                  </header>

                  <div className={`scenario-card-hero${pocketBest ? " scenario-metric-best" : ""}`}>
                    <div className="scenario-card-hero-top">
                      <span className="scenario-metric-label">Total do bolso</span>
                      {pocketBest ? (
                        <span className="scenario-best-badge">Menor</span>
                      ) : pocketDelta ? (
                        <span className="scenario-delta-badge">{pocketDelta}</span>
                      ) : null}
                    </div>
                    <strong className="scenario-hero-value">{brl(scenario.results.totalOutOfPocket)}</strong>
                    <small className="scenario-cell-sub">
                      inclui entrada de {brl(scenario.inputs.entry)} · sem FGTS
                    </small>
                  </div>

                  <div className="scenario-card-metrics">
                    <div className={`scenario-metric-tile${firstBest ? " scenario-metric-best" : ""}`}>
                      <span className="scenario-metric-label">Primeira parcela</span>
                      <strong className="scenario-metric-value">{brl(scenario.results.firstPayment)}</strong>
                      {firstBest ? (
                        <span className="scenario-best-badge">Menor</span>
                      ) : firstDelta ? (
                        <small className="scenario-delta-sub">{firstDelta}</small>
                      ) : null}
                    </div>

                    <div className={`scenario-metric-tile${interestBest ? " scenario-metric-best" : ""}`}>
                      <span className="scenario-metric-label">Juros totais pagos</span>
                      <strong className="scenario-metric-value">{brl(scenario.results.totalInterest)}</strong>
                      {interestBest ? (
                        <span className="scenario-best-badge">Menor</span>
                      ) : interestDelta ? (
                        <small className="scenario-delta-sub">{interestDelta}</small>
                      ) : null}
                    </div>

                    <div className={`scenario-metric-tile${payoffBest ? " scenario-metric-best" : ""}`}>
                      <span className="scenario-metric-label">Prazo até quitar</span>
                      <strong className="scenario-metric-value">{formatMonths(scenario.results.payoffMonths)}</strong>
                      {payoffBest ? (
                        <span className="scenario-best-badge">Mais rápido</span>
                      ) : payoffDelta ? (
                        <small className="scenario-delta-sub">{payoffDelta}</small>
                      ) : null}
                      <small className="scenario-cell-sub">
                        {scenario.results.payoffDate ? `Quita em ${formatPayoffDate(scenario.results.payoffDate)}` : "Sem dívida"}
                      </small>
                    </div>

                    <div className="scenario-metric-tile">
                      <span className="scenario-metric-label">FGTS usado</span>
                      <strong className="scenario-metric-value">{brl(scenario.results.fgtsUsed)}</strong>
                      <small className="scenario-cell-sub">
                        {usesFgts
                          ? scenario.inputs.fgtsMode === "PRAZO" ? "Reduzir prazo" : "Reduzir prestação"
                          : "Não utilizado"}
                      </small>
                    </div>
                  </div>

                  <div className="scenario-card-secondary">
                    <div className={`scenario-secondary-item${lastBest ? " scenario-metric-best" : ""}`}>
                      <span>Última parcela</span>
                      <div className="scenario-secondary-val">
                        <strong>{brl(scenario.results.lastPayment)}</strong>
                        {lastBest && <span className="scenario-best-badge">Menor</span>}
                      </div>
                    </div>
                    <div className={`scenario-secondary-item${avgBest ? " scenario-metric-best" : ""}`}>
                      <span>Parcela média</span>
                      <div className="scenario-secondary-val">
                        <strong>{brl(scenario.results.averagePayment)}</strong>
                        {avgBest && <span className="scenario-best-badge">Menor</span>}
                      </div>
                    </div>
                  </div>

                  <div className="scenario-card-strategy">
                    <span className="scenarios-kicker">ESTRATÉGIA DO CENÁRIO</span>
                    <ScenarioStrategyControls
                      key={`${scenario.id}-${scenario.inputs.method}-${scenario.inputs.amortizationStrategy}-${scenario.inputs.investmentRate ?? "none"}`}
                      scenario={scenario}
                      defaultInvestmentRate={defaultInvestmentRate}
                      error={strategyErrors[scenario.id] ?? null}
                      onApply={patch => applyStrategy(scenario.id, patch)}
                      onClearError={() => clearStrategyError(scenario.id)}
                    />
                  </div>

                  <footer className="scenario-card-actions">
                    <button
                      type="button"
                      className="scenario-card-action-btn"
                      aria-label={`Renomear cenário ${scenario.name}`}
                      onClick={() => startEditing(scenario)}
                    >
                      Renomear
                    </button>
                    <button
                      type="button"
                      className="scenario-card-action-btn scenario-card-duplicate-btn"
                      aria-label={`Duplicar cenário ${scenario.name}`}
                      onClick={() => handleDuplicate(scenario.id)}
                    >
                      Duplicar
                    </button>
                    <button
                      type="button"
                      className="scenario-card-action-btn scenario-card-remove-btn"
                      aria-label={`Remover cenário ${scenario.name}`}
                      onClick={() => handleRemove(scenario.id)}
                    >
                      Remover
                    </button>
                  </footer>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Desktop layout (>= 768px): side-by-side comparison table */}
      <div className="scenarios-table-section">
        <div className="scenarios-table-scroll" role="region" aria-label="Comparação de cenários de financiamento" tabIndex={0}>
          <table className="scenarios-table">
            <thead>
              <tr>
                <th scope="col" className="scenarios-col-label">Indicador</th>
                {scenarios.map(scenario => {
                  const isEditing = editingId === scenario.id;
                  const rateFormatted = scenario.inputs.financingRate.toLocaleString("pt-BR", { maximumFractionDigits: 2 });
                  return (
                    <th scope="col" key={scenario.id} className="scenarios-col-scenario">
                      {isEditing ? (
                        <div className="scenario-rename-form">
                          <input
                            type="text"
                            value={draftName}
                            aria-label={`Novo nome para ${scenario.name}`}
                            onChange={event => {
                              setDraftName(event.currentTarget.value);
                              if (renameError) setRenameError(null);
                            }}
                            onKeyDown={event => {
                              if (event.key === "Enter") commitRename(scenario.id);
                              else if (event.key === "Escape") cancelEditing();
                            }}
                            autoFocus
                          />
                          <div className="scenario-rename-actions">
                            <button type="button" onClick={() => commitRename(scenario.id)}>Salvar</button>
                            <button type="button" onClick={cancelEditing}>Cancelar</button>
                          </div>
                        </div>
                      ) : (
                        <div className="scenario-header-top">
                          <span className="scenario-name">{scenario.name}</span>
                          <div className="scenario-header-actions">
                            <button
                              type="button"
                              className="scenario-icon-btn"
                              aria-label={`Duplicar cenário ${scenario.name}`}
                              title="Duplicar cenário"
                              onClick={() => handleDuplicate(scenario.id)}
                            >
                              ⧉
                            </button>
                            <button
                              type="button"
                              className="scenario-icon-btn"
                              aria-label={`Renomear cenário ${scenario.name}`}
                              title="Renomear cenário"
                              onClick={() => startEditing(scenario)}
                            >
                              ✎
                            </button>
                            <button
                              type="button"
                              className="scenario-icon-btn scenario-remove-btn"
                              aria-label={`Remover cenário ${scenario.name}`}
                              title="Remover cenário"
                              onClick={() => handleRemove(scenario.id)}
                            >
                              ×
                            </button>
                          </div>
                        </div>
                      )}
                      <p className="scenario-premises">
                        Imóvel {compactMoney(scenario.inputs.property)} · Entrada {compactMoney(scenario.inputs.entry)} · {rateFormatted}% a.a.
                      </p>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              <tr className="scenario-row-emphasis">
                <th scope="row">
                  <span>Total do bolso</span>
                  <small>inclui entrada, sem FGTS</small>
                </th>
                {scenarios.map(scenario => (
                  <BestCell
                    key={scenario.id}
                    isBest={best.totalOutOfPocket.includes(scenario.id)}
                    badge="Menor"
                    primary={brl(scenario.results.totalOutOfPocket)}
                    deltaText={formatMetricDelta("totalOutOfPocket", deltasByMetric.totalOutOfPocket.get(scenario.id) ?? 0)}
                    secondary={`inclui entrada de ${brl(scenario.inputs.entry)}`}
                  />
                ))}
              </tr>

              <tr>
                <th scope="row">
                  <span>Estratégia</span>
                  <small>sistema, amortização e FGTS</small>
                </th>
                {scenarios.map(scenario => (
                  <td key={scenario.id} className="scenario-strategy-cell">
                    <ScenarioStrategyControls
                      key={`table-${scenario.id}-${scenario.inputs.method}-${scenario.inputs.amortizationStrategy}-${scenario.inputs.investmentRate ?? "none"}`}
                      scenario={scenario}
                      defaultInvestmentRate={defaultInvestmentRate}
                      compact
                      error={strategyErrors[scenario.id] ?? null}
                      onApply={patch => applyStrategy(scenario.id, patch)}
                      onClearError={() => clearStrategyError(scenario.id)}
                    />
                  </td>
                ))}
              </tr>

              <tr>
                <th scope="row">
                  <span>Primeira parcela</span>
                  <small>parcela · mês 1</small>
                </th>
                {scenarios.map(scenario => (
                  <BestCell
                    key={scenario.id}
                    isBest={best.firstPayment.includes(scenario.id)}
                    badge="Menor"
                    primary={brl(scenario.results.firstPayment)}
                    deltaText={formatMetricDelta("firstPayment", deltasByMetric.firstPayment.get(scenario.id) ?? 0)}
                  />
                ))}
              </tr>

              <tr>
                <th scope="row">
                  <span>Última parcela</span>
                  <small>parcela · quitação</small>
                </th>
                {scenarios.map(scenario => (
                  <BestCell
                    key={scenario.id}
                    isBest={best.lastPayment.includes(scenario.id)}
                    badge="Menor"
                    primary={brl(scenario.results.lastPayment)}
                    deltaText={formatMetricDelta("lastPayment", deltasByMetric.lastPayment.get(scenario.id) ?? 0)}
                  />
                ))}
              </tr>

              <tr>
                <th scope="row">
                  <span>Parcela média</span>
                  <small>parcela · média até quitar</small>
                </th>
                {scenarios.map(scenario => (
                  <BestCell
                    key={scenario.id}
                    isBest={best.averagePayment.includes(scenario.id)}
                    badge="Menor"
                    primary={brl(scenario.results.averagePayment)}
                    deltaText={formatMetricDelta("averagePayment", deltasByMetric.averagePayment.get(scenario.id) ?? 0)}
                  />
                ))}
              </tr>

              <tr>
                <th scope="row">
                  <span>Juros totais pagos</span>
                  <small>acumulado até quitar</small>
                </th>
                {scenarios.map(scenario => (
                  <BestCell
                    key={scenario.id}
                    isBest={best.totalInterest.includes(scenario.id)}
                    badge="Menor"
                    primary={brl(scenario.results.totalInterest)}
                    deltaText={formatMetricDelta("totalInterest", deltasByMetric.totalInterest.get(scenario.id) ?? 0)}
                  />
                ))}
              </tr>

              <tr>
                <th scope="row">
                  <span>Prazo até quitar</span>
                  <small>duração e data estimada</small>
                </th>
                {scenarios.map(scenario => (
                  <BestCell
                    key={scenario.id}
                    isBest={best.payoffMonths.includes(scenario.id)}
                    badge="Mais rápido"
                    primary={formatMonths(scenario.results.payoffMonths)}
                    deltaText={formatMetricDelta("payoffMonths", deltasByMetric.payoffMonths.get(scenario.id) ?? 0)}
                    secondary={scenario.results.payoffDate ? `Quita em ${formatPayoffDate(scenario.results.payoffDate)}` : "Sem dívida"}
                  />
                ))}
              </tr>

              <tr>
                <th scope="row">
                  <span>FGTS usado</span>
                  <small>abatido do saldo devedor</small>
                </th>
                {scenarios.map(scenario => {
                  const usesFgts = usesFgtsInScenario(scenario.inputs);
                  return (
                    <td key={scenario.id}>
                      <div className="scenario-cell-value">
                        <strong>{brl(scenario.results.fgtsUsed)}</strong>
                      </div>
                      <small className="scenario-cell-sub">
                        {usesFgts
                          ? scenario.inputs.fgtsMode === "PRAZO" ? "Reduzir prazo" : "Reduzir prestação"
                          : "Não utilizado"}
                      </small>
                    </td>
                  );
                })}
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <p className="scenarios-footnote">
        Modelo simplificado de principal e juros, sem TR ou outro indexador, seguros, tarifas e custos de posse. Os cenários salvos ficam guardados localmente neste navegador.
      </p>
    </section>
  );
}
