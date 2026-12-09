import { useMemo, useState } from "react";
import {
  describeStrategy,
  findBestByRow,
  formatPayoffDate,
  summarizeScenarioComparison,
  usesFgtsInScenario,
  type FinancingScenario,
  type MetricLeader,
} from "../financingScenarios.ts";
import { brl, formatMonths } from "../format.ts";
import "./FinancingScenariosComparison.css";

export type FinancingScenariosComparisonProps = {
  scenarios: readonly FinancingScenario[];
  storageError: string | null;
  onRenameScenario: (id: string, name: string) => { ok: boolean; error?: string };
  onRemoveScenario: (id: string) => void;
  onClearScenarios: () => void;
  onGoToSimulator: () => void;
};

function compactMoney(value: number): string {
  if (Math.abs(value) >= 1_000_000) {
    return `R$ ${(value / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 2 })} mi`;
  }
  if (Math.abs(value) >= 1_000) {
    return `R$ ${(value / 1_000).toLocaleString("pt-BR", { maximumFractionDigits: 0 })} mil`;
  }
  return brl(value);
}

function leaderNamesText(leader: MetricLeader): string {
  if (leader.names.length === 0) return "Empate entre os cenários";
  if (leader.names.length === 1) return leader.names[0];
  return `Empate: ${leader.names.join(" · ")}`;
}

function BestCell({
  isBest,
  badge = "Melhor",
  primary,
  secondary,
}: {
  isBest: boolean;
  badge?: string;
  primary: string;
  secondary?: string;
}) {
  return (
    <td className={isBest ? "scenario-cell-best" : undefined}>
      <div className="scenario-cell-value">
        <strong>{primary}</strong>
        {isBest && <span className="scenario-best-badge">{badge}</span>}
      </div>
      {secondary && <small className="scenario-cell-sub">{secondary}</small>}
    </td>
  );
}

export default function FinancingScenariosComparison({
  scenarios,
  storageError,
  onRenameScenario,
  onRemoveScenario,
  onClearScenarios,
  onGoToSimulator,
}: FinancingScenariosComparisonProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState("");
  const [renameError, setRenameError] = useState<string | null>(null);

  const best = useMemo(() => findBestByRow(scenarios), [scenarios]);
  const summary = useMemo(() => summarizeScenarioComparison(scenarios), [scenarios]);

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
            <li>Altere os parâmetros e salve outros cenários para comparar total do bolso, parcelas, juros e prazo lado a lado.</li>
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
            Adicione pelo menos mais um cenário no simulador para comparar os números lado a lado e ver o resumo da melhor escolha.
          </div>
          <button type="button" className="scenarios-secondary-btn" onClick={onGoToSimulator}>
            Adicionar outro cenário
          </button>
        </div>
      )}

      <div className="scenarios-toolbar">
        <div className="scenarios-toolbar-info">
          <h2 id="scenarios-comparison-heading">Tabela comparativa</h2>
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
                            onClick={() => {
                              if (editingId === scenario.id) cancelEditing();
                              onRemoveScenario(scenario.id);
                            }}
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
                  secondary={`inclui entrada de ${brl(scenario.inputs.entry)}`}
                />
              ))}
            </tr>

            <tr>
              <th scope="row">
                <span>Estratégia</span>
                <small>sistema, amortização e FGTS</small>
              </th>
              {scenarios.map(scenario => {
                const desc = describeStrategy(scenario.inputs);
                return (
                  <td key={scenario.id} className="scenario-strategy-cell">
                    <span className="scenario-system-pill">{desc.system}</span>
                    <span className="scenario-strategy-line">{desc.amortization}</span>
                    <small className="scenario-cell-sub">{desc.fgts}</small>
                  </td>
                );
              })}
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

      <p className="scenarios-footnote">
        Modelo simplificado de principal e juros, sem TR ou outro indexador, seguros, tarifas e custos de posse. Os cenários salvos ficam guardados localmente neste navegador.
      </p>
    </section>
  );
}
