import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import FinancingScenariosComparison from "./FinancingScenariosComparison.tsx";
import { calculate, calculateSacPriceScenario, type Calculation } from "../financingProjection.ts";
import { buildFinancingDetailRows } from "../financingDetails.ts";
import FinancingPanel from "./FinancingPanel.tsx";
import { updateFinancing, type Bounds, type FinancingField, type FinancingState } from "../financingControls.ts";
import { normalizeControlRanges, type ControlRanges } from "../financingGesture.ts";
import { readRangePreferences, resolveRangePreferences, saveRangePreference, restoreRangePreference, type RangePreferences, type PreferenceResult } from "../financingRangePreferences.ts";
import InvestmentProjection from "./InvestmentProjection.tsx";
import { readEnvironmentPreference, saveEnvironmentPreference, type Environment } from "../environmentPreference.ts";
import { readValuePreferences, resolveValuePreferences, saveValuePreference, removeValuePreference, type ValuePreferences, type ValuePreferenceResult } from "../financingValuePreferences.ts";
import { readFinancingMethod, saveFinancingMethod } from "../financingMethodPreference.ts";
import FinancingComparison, { type FinancingComparisonScenario } from "./FinancingComparison.tsx";
import { compareAmortization, parseInvestmentRate, type AmortizationComparison } from "../amortizationComparison.ts";
import { readInvestmentRate, saveInvestmentRate } from "../investmentRatePreference.ts";
import { readFgtsPreferences, saveFgtsPreferences, clearSavedFgtsSalary, type FgtsPreferences } from "../fgtsPreferences.ts";
import SimulationExportPanel from "./SimulationExportPanel.tsx";
import type { ProgramInputs } from "../simulationExport.ts";
import { useMemory } from "../memory.tsx";
import { readFinanceVsInvestFields } from "../financeVsInvestPreferences.ts";
import {
  createScenarioSnapshot,
  duplicateScenario,
  updateScenarioStrategy,
  type AmortizationStrategy,
  type FinancingScenario,
  type ScenarioStrategyPatch,
} from "../financingScenarios.ts";
import {
  addFinancingScenario,
  clearFinancingScenarios,
  readFinancingScenarios,
  removeFinancingScenario,
  renameFinancingScenario,
  updateFinancingScenario,
} from "../financingScenarioPreferences.ts";
import {
  buildFgtsComparisonFromCalculations,
  FGTS_USE_INTERVAL_MONTHS,
  FGTS_DEPOSIT_RATE,
  type FgtsComparison as FgtsComparisonData,
} from "../fgtsSchedule.ts";


// Mobile financing with a simple slider and a focus handle for adjusting each field's range.
// Palette C: financing and comparisons in blue, investment in green.


type Method = "SAC" | "PRICE";
type SliderKey =
  | "property"
  | "entry"
  | "financingRate"
  | "termMonths";

type Study = {
  id: number;
  label: string;
  state: FinancingState;
  payment: number;
};

type QuickAction = {
  label: string;
  detail: string;
  onClick: () => void;
  disabled?: boolean;
};

type LayoutProps = {
  programInputs: ProgramInputs;
  salaryHidden: boolean;
  onToggleSalaryVisibility: () => void;
  onClearFgtsSalary: () => boolean;
  fgtsMemoryFeedback: { ok: boolean; message: string } | null;
  valuePreferences: ValuePreferences;
  methodMemoryError: string | null;
  onSaveValuePreference: (field: FinancingField) => ValuePreferenceResult;
  onRemoveValuePreference: (field: FinancingField) => ValuePreferenceResult;
  rangePreferences: RangePreferences;
  onSaveRangePreference: (field: FinancingField, bounds: Bounds) => PreferenceResult;
  onRestoreRangePreference: (field: FinancingField) => PreferenceResult;
  ranges: ControlRanges;
  onRangeChange: (field: FinancingField, bounds: Bounds) => void;
  state: FinancingState;
  result: Calculation;
  referenceResult: Calculation;
  fgtsComparison: FgtsComparisonData | null;
  comparisonScenario: FinancingComparisonScenario;
  investmentRate: string;
  investmentRateStorageError: string | null;
  onInvestmentRateChange: (value: string) => void;
  amortizationComparison: AmortizationComparison | null;
  includeFgts: boolean;
  onIncludeFgtsChange: (enabled: boolean) => void;
  update: (patch: Partial<FinancingState>) => void;
  studies: Study[];
  saveStudy: (label?: string) => void;
  loadStudy: (id: number) => void;
  removeStudy: (id: number) => void;
  clearStudies: () => void;
  amortizationStrategy: AmortizationStrategy;
  onAmortizationStrategyChange: (strategy: AmortizationStrategy) => void;
  scenarioCount: number;
  onAddToComparison: () => { ok: true; name: string } | { ok: false; error: string };
  onOpenComparison: () => void;
};

type SliderSpec = {
  key: SliderKey;
  label: string;
  short: string;
  min: number;
  max: number;
  step: number;
  get: (state: FinancingState) => number;
  patch: (value: number) => Partial<FinancingState>;
  format: (value: number) => string;
};

type FieldInteractionProps = {
  activeKey?: SliderKey;
  onFocusSlider?: (key: SliderKey) => void;
  onSelectSlider?: (key: SliderKey) => void;
};

function money(value: number, compact = false) {
  if (compact && Math.abs(value) >= 1_000_000)
    return `R$ ${(value / 1_000_000).toFixed(2).replace(".", ",")} mi`;
  if (compact && Math.abs(value) >= 1_000)
    return `R$ ${Math.round(value / 1_000)} mil`;
  return new Intl.NumberFormat("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  }).format(value);
}

function decimal(value: number) {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
}

function duration(months: number) {
  const years = Math.floor(months / 12);
  const rest = months % 12;
  if (!years) return `${rest} ${rest === 1 ? "mês" : "meses"}`;
  return `${years} ${years === 1 ? "ano" : "anos"}${rest ? ` e ${rest} ${rest === 1 ? "mês" : "meses"}` : ""}`;
}

const SLIDER_SPECS: Record<SliderKey, SliderSpec> = {
  property: {
    key: "property",
    label: "Valor do imóvel",
    short: "Imóvel",
    min: 250000,
    max: 1500000,
    step: 10000,
    get: (state) => state.property,
    patch: (value) => ({ property: value }),
    format: (value) => money(value, true),
  },
  entry: {
    key: "entry",
    label: "Entrada",
    short: "Entrada",
    min: 0,
    max: 600000,
    step: 10000,
    get: (state) => state.entry,
    patch: (value) => ({ entry: value }),
    format: (value) => money(value, true),
  },
  financingRate: {
    key: "financingRate",
    label: "Taxa efetiva anual",
    short: "Juros",
    min: 4,
    max: 18,
    step: 0.5,
    get: (state) => state.financingRate,
    patch: (value) => ({ financingRate: value }),
    format: (value) => `${decimal(value)}% a.a.`,
  },

  termMonths: {
    key: "termMonths",
    label: "Prazo do financiamento",
    short: "Prazo",
    min: 5,
    max: 40,
    step: 1,
    get: (state) => state.termMonths / 12,
    patch: (value) => ({ termMonths: value * 12 }),
    format: (value) => `${value} anos`,
  },

};

const PRIMARY_SLIDER_KEYS: SliderKey[] = [
  "property",
  "entry",
  "financingRate",
  "termMonths",
];

function clampSliderValue(spec: SliderSpec, value: number) {
  const stepped =
    spec.min + Math.round((value - spec.min) / spec.step) * spec.step;
  return Math.min(spec.max, Math.max(spec.min, stepped));
}

function sliderValue(key: SliderKey, state: FinancingState) {
  const spec = SLIDER_SPECS[key];
  return clampSliderValue(spec, spec.get(state));
}

function Brand() {
  return (
    <div className="flex shrink-0 items-center gap-1.75 text-(--lp-heading)">
      <svg
        className="size-7.5 shrink-0"
        viewBox="0 0 64 64"
        aria-hidden="true"
      >
        <path d="M9 24 32 6l23 18M14 22v37h36V22" fill="none" stroke="currentColor" strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />
        <rect x="21" y="27" width="22" height="8" rx="1" fill="currentColor" />
        <circle cx="23" cy="43" r="3" fill="currentColor" />
        <circle cx="32" cy="43" r="3" fill="currentColor" />
        <circle cx="41" cy="43" r="3" fill="currentColor" />
        <circle cx="23" cy="52" r="3" fill="currentColor" />
        <circle cx="32" cy="52" r="3" fill="currentColor" />
        <circle cx="41" cy="52" r="3" fill="currentColor" />
      </svg>
      <span className="text-[21px] font-black tracking-[-.07em]">muda</span>
    </div>
  );
}

function TopBar({ caption, action }: { caption: string; action?: ReactNode }) {
  return (
    <div className="flex min-h-15.5 items-center gap-2.5 px-3.5 py-2.5">
      <Brand />
      <span className="min-w-0 flex-1 overflow-hidden text-(--lp-muted) font-mono text-[9px] text-ellipsis whitespace-nowrap max-[420px]:text-[8px]">
        {caption}
      </span>
      <div className="flex shrink-0 items-center gap-1.5">
        {action ?? (
          <button
            type="button"
            className="min-h-10 min-w-10 border-0 bg-transparent p-1.25 text-inherit text-[20px] leading-none"
          >
            ⋯
          </button>
        )}
      </div>
    </div>
  );
}


function NumberField({
  label,
  value,
  onChange,
  suffix,
  step = 1,
  sliderKey,
  activeKey,
  onFocusSlider,
  onSelectSlider,
  headerAction,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
  suffix: string;
  step?: number;
  sliderKey: SliderKey;
  headerAction?: ReactNode;
} & FieldInteractionProps) {
  const active = activeKey === sliderKey;
  return (
    <div className="grid min-w-0 gap-1.25">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <label htmlFor={`financing-${sliderKey}`} className="min-w-0 overflow-hidden text-ellipsis whitespace-nowrap text-(--lp-muted) text-[9px] font-extrabold">{label}</label>
        {headerAction}
      </div>
      <div
        className={`flex min-h-12 min-w-0 items-center rounded-[5px] border border-(--lp-line) bg-[color-mix(in_srgb,var(--lp-paper)_76%,transparent)] transition-[border-color,box-shadow] duration-150 ease-[ease]${active ? " border-(--lp-accent)!" : ""}`}
      >
        <input
          id={`financing-${sliderKey}`}
          type="number"
          inputMode="decimal"
          value={value}
          step={step}
          className="w-full min-w-0 border-0 bg-transparent p-[10px_5px_10px_10px] text-(--lp-ink) font-mono text-[13px] font-extrabold outline-0 focus:shadow-[inset_0_0_0_2px_var(--lp-accent)] max-[420px]:text-[12px]"
          onFocus={() => onFocusSlider?.(sliderKey)}
          onChange={(event) => onChange(Number(event.currentTarget.value) || 0)}
        />
        <small className="whitespace-nowrap pr-1.75 text-(--lp-muted) text-[8px] max-[420px]:pr-1 max-[420px]:text-[7px]">{suffix}</small>
        {onSelectSlider && (
          <button
            type="button"
            className="grid h-7.5 w-7.75 shrink-0 place-items-center border-0 border-l border-(--lp-line) bg-transparent pr-0 text-(--lp-muted) text-[15px] leading-none hover:text-(--lp-accent) aria-pressed:text-(--lp-accent)"
            aria-label={`Ajustar ${label} na barra`}
            aria-pressed={active}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              onSelectSlider(sliderKey);
            }}
          >
            ↕
          </button>
        )}
      </div>
    </div>
  );
}

function MethodToggle({
  value,
  onChange,
}: {
  value: Method;
  onChange: (value: Method) => void;
}) {
  return (
    <div className="mt-4.25 flex items-center gap-1.25 border-t border-(--lp-line) pt-3.5">
      <span className="flex-1 text-(--lp-muted) text-[9px]">Sistema de amortização</span>
      <button
        type="button"
        className={`min-h-9 rounded-[6px] border border-(--lp-line) bg-transparent px-2.5 text-(--lp-muted) text-[9px] font-black ${
          value === "SAC"
            ? "border-(--lp-ink)! bg-(--lp-ink)! text-white!"
            : ""
        }`}
        onClick={() => onChange("SAC")}
      >
        SAC
      </button>
      <button
        type="button"
        className={`min-h-9 rounded-[6px] border border-(--lp-line) bg-transparent px-2.5 text-(--lp-muted) text-[9px] font-black ${
          value === "PRICE"
            ? "border-(--lp-ink)! bg-(--lp-ink)! text-white!"
            : ""
        }`}
        onClick={() => onChange("PRICE")}
      >
        PRICE
      </button>
    </div>
  );
}

function FinancingAdjustmentPanel({
  state,
  update,
  interaction = {},
}: {
  state: FinancingState;
  update: (patch: Partial<FinancingState>) => void;
  interaction?: FieldInteractionProps;
}) {
  const fieldProps = { ...interaction };
  const activeKey = interaction.activeKey ?? "termMonths";
  const onChangeActive = interaction.onSelectSlider ?? (() => undefined);
  const spec = SLIDER_SPECS[activeKey];
  const value = sliderValue(activeKey, state);
  const change = (nextValue: number) => update(spec.patch(clampSliderValue(spec, nextValue)));
  const nudge = (direction: number) => change(value + direction * spec.step);
  const financed = Math.max(0, state.property - state.entry);

  return (
    <section className="grid gap-3.25 rounded-[14px] border border-(--lp-line) bg-(--lp-paper) p-4.25 max-[420px]:p-3.75">
      <header className="flex items-start justify-between gap-3.5">
        <div>
          <span className="text-(--lp-muted) text-[9px] font-black tracking-[.14em] uppercase">CALCULADORA DE FINANCIAMENTO</span>
          <strong className="mt-1 block text-(--lp-accent) font-mono text-[19px] font-black">{money(financed, true)}</strong>
          <span className="text-(--lp-muted) text-[9px]">valor financiado estimado</span>
        </div>
        <span className="grid size-7 place-items-center rounded-full bg-(--lp-accent) text-(--lp-accent-ink) font-mono text-[10px] font-black">01</span>
      </header>

      <div className="grid grid-cols-2 gap-2.5 min-[700px]:grid-cols-4">
        <NumberField
          label="Valor do imóvel"
          value={state.property}
          onChange={(property) => update({ property })}
          suffix="R$"
          step={10000}
          sliderKey="property"
          {...fieldProps}
        />
        <NumberField
          label="Entrada"
          value={state.entry}
          onChange={(entry) => update({ entry })}
          suffix="R$"
          step={10000}
          sliderKey="entry"
          headerAction={
            <button
              type="button"
              className="shrink-0 px-0.5 text-(--lp-accent) text-[8px] font-black underline decoration-dotted underline-offset-2 hover:text-(--lp-ink)"
              aria-label="Aplicar entrada de 20% do valor do imóvel"
              title="Aplicar entrada de 20% do valor do imóvel"
              onClick={(event) => {
                event.preventDefault();
                update({ entry: Math.round(state.property * 0.2) });
                interaction.onSelectSlider?.("entry");
              }}
            >
              Aplicar 20%
            </button>
          }
          {...fieldProps}
        />
        <NumberField
          label="Juros do financiamento"
          value={state.financingRate}
          onChange={(financingRate) => update({ financingRate })}
          suffix="% a.a."
          step={0.5}
          sliderKey="financingRate"
          {...fieldProps}
        />
        <NumberField
          label="Prazo do financiamento"
          value={Math.round(state.termMonths / 12)}
          onChange={(years) => update({ termMonths: years * 12 })}
          suffix="anos"
          step={1}
          sliderKey="termMonths"
          {...fieldProps}
        />
      </div>

      <MethodToggle
        value={state.method}
        onChange={(method) => update({ method })}
      />

      <div className="grid gap-3 border-t border-(--lp-line) pt-3.5">
        <header className="flex items-start justify-between gap-3.5">
          <div>
            <span className="text-(--lp-muted) text-[9px] font-black tracking-[.14em] uppercase">BARRA DE AJUSTE</span>
            <p className="mt-1.25 max-w-70 text-(--lp-muted) text-[10px] leading-[1.35]">Selecione um cartão ou ajuste o valor diretamente.</p>
          </div>
          <output className="shrink-0 text-(--lp-accent) font-mono text-[15px] font-black text-right">{spec.format(value)}</output>
        </header>
        <SliderTargets
          state={state}
          activeKey={activeKey}
          onChange={onChangeActive}
          keys={PRIMARY_SLIDER_KEYS}
        />
        <div className="flex items-baseline justify-between gap-2.5 rounded-[7px] bg-[color-mix(in_srgb,var(--lp-accent)_10%,transparent)] px-2.75 py-2.25 text-(--lp-muted) text-[9px]">
          <span>Ajustando</span>
          <strong className="text-(--lp-ink) text-[10px]">{spec.label}</strong>
        </div>
        <SliderControl spec={spec} value={value} onChange={change} />
        <div className="-mt-2 flex justify-between gap-2.5 text-(--lp-muted) font-mono text-[8px]">
          <span>{spec.format(spec.min)}</span>
          <span>{spec.format(spec.max)}</span>
        </div>
        <div className="-mt-0.5 flex items-center justify-center gap-3">
          <button
            type="button"
            className="grid size-14 place-items-center rounded-[7px] border border-(--lp-line) bg-(--lp-paper) text-(--lp-ink) text-[24px] leading-none active:scale-[.96]"
            onClick={() => nudge(-1)}
            aria-label={`Diminuir ${spec.label}`}
          >
            −
          </button>
          <span className="min-w-25 text-(--lp-muted) font-mono text-[8px] text-center">{spec.format(spec.step)} por toque</span>
          <button
            type="button"
            className="grid size-14 place-items-center rounded-[7px] border border-(--lp-line) bg-(--lp-paper) text-(--lp-ink) text-[24px] leading-none active:scale-[.96]"
            onClick={() => nudge(1)}
            aria-label={`Aumentar ${spec.label}`}
          >
            +
          </button>
        </div>
      </div>
    </section>
  );
}


function StudyShelf({
  studies,
  currentPayment,
  loadStudy,
  removeStudy,
  clearStudies,
}: {
  studies: Study[];
  currentPayment: number;
  loadStudy: (id: number) => void;
  removeStudy: (id: number) => void;
  clearStudies: () => void;
}) {
  return (
    <div className="grid gap-2 border-t border-(--lp-line) pt-3">
      <header className="flex items-center justify-between gap-3">
        <span className="text-(--lp-muted) text-[9px] font-black tracking-[.14em] uppercase">COMPARAR ESTUDOS</span>
        <button
          type="button"
          className="min-h-7 rounded-[5px] border-0 bg-transparent px-1.75 text-(--lp-muted) text-[8px] font-black hover:text-(--lp-accent)"
          onClick={clearStudies}
        >
          Limpar
        </button>
      </header>
      <div className="grid gap-1.5">
        {[...studies].reverse().map((study) => {
          const difference = study.payment - currentPayment;
          const differenceLabel =
            Math.abs(difference) < 1
              ? "igual ao atual"
              : `${difference > 0 ? "+" : "−"}${money(Math.abs(difference))} vs atual`;
          return (
            <article className="flex min-w-0 items-stretch rounded-[5px] border border-(--lp-line) bg-(--lp-paper)" key={study.id}>
              <button
                type="button"
                className="grid min-w-0 flex-1 grid-cols-[1fr_auto] gap-x-2.5 gap-y-1 border-0 bg-transparent p-2.5 text-(--lp-ink) text-left"
                onClick={() => loadStudy(study.id)}
              >
                <span className="row-start-1 row-span-2 grid min-w-0 gap-1">
                  <b className="overflow-hidden text-[9px] text-ellipsis whitespace-nowrap">{study.label}</b>
                  <small className="text-(--lp-muted) text-[8px]">
                    {money(study.state.property, true)} · {study.state.method}
                  </small>
                </span>
                <strong className="text-(--lp-accent) font-mono text-[11px] text-right">{money(study.payment)}</strong>
                <em
                  className={`text-[8px] not-italic text-right ${
                    difference > 0
                      ? "text-(--lp-orange)"
                      : difference < 0
                        ? "text-(--lp-positive)"
                        : "text-(--lp-muted)"
                  }`}
                >
                  {differenceLabel}
                </em>
              </button>
              <button
                type="button"
                className="w-7.75 shrink-0 border-0 border-l border-(--lp-line) bg-transparent text-(--lp-muted) text-[16px] hover:text-(--lp-orange)"
                aria-label={`Remover ${study.label}`}
                onClick={() => removeStudy(study.id)}
              >
                ×
              </button>
            </article>
          );
        })}
      </div>
      <p className="text-(--lp-muted) text-[8px] leading-[1.35]">
        Toque em um estudo para carregá-lo. A diferença compara a prestação
        salva com a atual.
      </p>
    </div>
  );
}

function QuickActionButton({
  action,
  className = "",
  paired = false,
}: {
  action: QuickAction;
  className?: string;
  paired?: boolean;
}) {
  return (
    <button
      type="button"
      className={`group relative grid min-h-18.5 content-start gap-1.75 rounded-[5px] border border-(--lp-tab-financing) bg-(--lp-tab-financing) p-3 text-(--lp-accent-ink) text-left transition-[transform,border-color,background] duration-150 ease-[ease] hover:border-(--lp-tab-financing) hover:bg-[color-mix(in_srgb,var(--lp-tab-financing)_88%,black)] hover:-translate-y-px focus-visible:outline-2 focus-visible:outline-(--lp-tab-financing) focus-visible:outline-offset-2 active:translate-y-px max-[699px]:pr-8.5! disabled:cursor-not-allowed disabled:opacity-[.48] disabled:transform-none ${paired ? "min-h-18.5 rounded-none! [border:0]! bg-(--lp-tab-financing) hover:bg-[color-mix(in_srgb,var(--lp-tab-financing)_88%,black)]" : ""} ${className}`}
      disabled={action.disabled}
      onClick={action.onClick}
    >
      <span className={`pr-4 ${paired ? "text-[9px]" : "text-[10px]"} font-black`}>{action.label}</span>
      <small className={`max-w-32.5 text-[color-mix(in_srgb,var(--lp-accent-ink)_76%,transparent)] ${paired ? "text-[7px]" : "text-[8px]"} leading-tight`}>{action.detail}</small>
      <b className="absolute right-2.5 bottom-2.25 grid size-5.25 place-items-center rounded-[5px] border border-(--lp-accent-ink) text-(--lp-accent-ink) text-[13px] font-black leading-none group-hover:bg-(--lp-accent-ink) group-hover:text-(--lp-tab-financing)">→</b>
    </button>
  );
}

function QuickActions({
  helper,
  actions,
  studies,
  currentPayment,
  loadStudy,
  removeStudy,
  clearStudies,
}: {
  helper: string;
  actions: QuickAction[];
  studies: Study[];
  currentPayment: number;
  loadStudy: (id: number) => void;
  removeStudy: (id: number) => void;
  clearStudies: () => void;
}) {
  return (
    <section className="grid gap-2.75 rounded-[14px] border border-[color-mix(in_srgb,var(--lp-accent)_30%,var(--lp-line))] bg-[color-mix(in_srgb,var(--lp-paper)_78%,transparent)] p-4">
      <header className="flex items-start justify-between gap-3">
        <div>
          <span className="text-(--lp-muted) text-[9px] font-black tracking-[.14em] uppercase">AÇÕES RÁPIDAS</span>
        </div>
        <span className="whitespace-nowrap rounded-[99px] bg-[color-mix(in_srgb,var(--lp-accent)_12%,transparent)] px-1.75 py-1.25 text-(--lp-accent) font-mono text-[8px] font-black">
          {studies.length ? `${studies.length} salvos` : "sem estudos"}
        </span>
      </header>
      <p className="max-w-112.5 text-(--lp-muted) text-[10px] leading-[1.35]">{helper}</p>
      <div className="grid grid-cols-6 gap-1.75">
        <QuickActionButton action={actions[0]} className="col-span-3" />
        <QuickActionButton action={actions[1]} className="col-span-3" />
        <QuickActionButton action={actions[2]} className="col-span-2" />
        <div className="col-span-4 grid min-w-0 grid-cols-2 overflow-hidden rounded-[5px] border border-(--lp-line) bg-transparent">
          <QuickActionButton action={actions[3]} paired />
          <QuickActionButton
            action={actions[4]}
            paired
            className="[border-left:1px_solid_var(--lp-line)]!"
          />
        </div>
      </div>
      {studies.length > 0 ? (
        <StudyShelf
          studies={studies}
          currentPayment={currentPayment}
          loadStudy={loadStudy}
          removeStudy={removeStudy}
          clearStudies={clearStudies}
        />
      ) : (
        <div className="rounded-lg border border-dashed border-(--lp-line) px-2.75 py-2.5 text-(--lp-muted) text-[9px] leading-[1.35]">
          Salve uma simulação para criar uma referência e comparar outras
          combinações.
        </div>
      )}
    </section>
  );
}

function ResultNumber({
  label,
  value,
  note = "",
  tone = "",
}: {
  label: string;
  value: string;
  note?: string;
  tone?: string;
}) {
  const toneClass =
    tone === "positive"
      ? "text-(--lp-positive)"
      : tone === "warning"
        ? "text-(--lp-orange)"
        : "";
  return (
    <div className="grid min-w-0 gap-1 rounded-[9px] border border-(--lp-line) bg-(--lp-paper) p-3.25">
      <span className="text-(--lp-muted) text-[9px] leading-tight">{label}</span>
      <strong className={`overflow-hidden text-[clamp(16px,5vw,20px)] tracking-[-.06em] text-ellipsis whitespace-nowrap ${toneClass}`}>{value}</strong>
      {note && <small className="text-(--lp-muted) text-[9px] leading-tight">{note}</small>}
    </div>
  );
}

function FinancingSummary({
  result,
  state,
}: {
  result: Calculation;
  state: FinancingState;
}) {
  return (
    <div className="mt-2 grid grid-cols-2 gap-2 min-[700px]:grid-cols-3">
      <ResultNumber
        label="Valor financiado"
        value={money(result.financedAmount, true)}
      />

      <ResultNumber
        label="Juros totais"
        value={money(result.totalInterest, true)}
        note={result.fgtsAmortization > 0.005
          ? `${state.method} · quitação em ${duration(result.schedule.length)}`
          : `${state.method} · ${Math.round(state.termMonths / 12)} anos`}
      />
      <ResultNumber
        label="Saldo no fim do prazo"
        value={money(result.termEndBalance, true)}
        note="deve chegar a zero"
      />
    </div>
  );
}

function InstallmentList({
  result,
  referenceResult,
  fgtsMode,
}: {
  result: Calculation;
  referenceResult: Calculation;
  fgtsMode: FinancingState["fgtsMode"];
}) {
  const [mode, setMode] = useState<"yearly" | "monthly">("yearly");
  const rows = buildFinancingDetailRows(result, referenceResult, fgtsMode);
  const hasFgts = result.fgtsAmortization > 0.005;
  const showReferencePayment = hasFgts && fgtsMode === "PRESTACAO";
  const payoffMonth = result.schedule.at(-1)?.month ?? 0;
  const eliminatedCount = rows.filter(row => row.eliminatedByFgts).length;
  const visibleRows = mode === "monthly"
    ? rows
    : rows.filter(({ month }) => month <= 12 || month % 12 === 0 || month === payoffMonth);
  return (
    <div className="mt-1.25 rounded-b-[14px] border border-(--lp-line) bg-(--lp-paper) px-3.5 pt-3.75 pb-2">
      <header className="mb-3.25 flex items-end justify-between gap-3 max-[420px]:items-start max-[420px]:flex-col">
        <div>
          <span className="text-(--lp-muted) text-[9px] font-black tracking-[.14em] uppercase">DETALHES DO FINANCIAMENTO</span>
          <h3 className="mt-1 text-[16px] tracking-tighter">{mode === "yearly" ? "Resumo anual" : "Todas as parcelas"}</h3>
        </div>
        <div className="flex shrink-0 gap-0.75">
          <button
            type="button"
            className={`min-h-8 rounded-[6px] border border-(--lp-line) bg-transparent px-2 text-(--lp-muted) text-[8px] font-black ${
              mode === "yearly"
                ? "border-(--lp-ink)! bg-(--lp-ink)! text-white!"
                : ""
            }`}
            onClick={() => setMode("yearly")}
          >
            Anual
          </button>
          <button
            type="button"
            className={`min-h-8 rounded-[6px] border border-(--lp-line) bg-transparent px-2 text-(--lp-muted) text-[8px] font-black ${
              mode === "monthly"
                ? "border-(--lp-ink)! bg-(--lp-ink)! text-white!"
                : ""
            }`}
            onClick={() => setMode("monthly")}
          >
            Mensal
          </button>
        </div>
      </header>
      <div className="schedule-table">
        <div className="schedule-head">
          <span>Parcela</span>
          <span>{showReferencePayment ? "Com FGTS" : "Pagamento"}</span>
          <span>Amortização</span>
          <span>Juros</span>
          <span>Saldo</span>
        </div>
        {visibleRows.map(({ month, current, reference, eliminatedByFgts, earlyPayoff, partialPayoff }, index) => {
          const paymentChanged = Math.abs(current.payment - reference.payment) > 0.005;
          return <Fragment key={month}>
            {eliminatedByFgts && !visibleRows[index - 1]?.eliminatedByFgts && <div className="schedule-eliminated-divider">Parcelas originais eliminadas pelo FGTS</div>}
            <div className={`schedule-row${eliminatedByFgts ? " schedule-row-eliminated" : ""}`}>
            <span className="grid gap-0.75">
              <b>{month}</b>
              <small>
                {eliminatedByFgts
                  ? "eliminada pelo FGTS"
                  : earlyPayoff
                    ? current.fgtsApplied > 0.005 ? "quitação com FGTS" : "quitação antecipada"
                    : month <= 12
                      ? "primeiro ano"
                      : `ano ${Math.ceil(month / 12)}`}
              </small>
            </span>
            <span className="schedule-payment">
              <strong>{money(eliminatedByFgts ? reference.payment : current.payment)}</strong>
              {((showReferencePayment && paymentChanged) || partialPayoff) && <small className={partialPayoff ? "schedule-original-payment-eliminated" : ""}>original: {money(reference.payment)}</small>}
            </span>
            <span>{money(eliminatedByFgts ? reference.amortization : current.amortization, true)}</span>
            <span>{money(eliminatedByFgts ? reference.interest : current.interest, true)}</span>
            <span>{money(eliminatedByFgts ? reference.balance : current.balance, true)}</span>
            </div>
          </Fragment>;
        })}
      </div>
      <footer className="mt-2.5 text-(--lp-muted) text-[9px] leading-[1.3]">
        {mode === "monthly"
          ? eliminatedCount > 0
            ? `${result.schedule.length} pagas · ${eliminatedCount} eliminadas pelo FGTS`
            : `${visibleRows.length} parcelas exibidas`
          : `${visibleRows.length} pontos no tempo · troque para Mensal para ver todas`}
      </footer>
    </div>
  );
}

function FinancingResult({
  result,
  state,
}: {
  result: Calculation;
  state: FinancingState;
}) {
  const [open, setOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const stickyTop = 99;
  const stickySentinelRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const sentinel = stickySentinelRef.current;
    if (!sentinel) return;

    const observer = new IntersectionObserver(
      ([entry]) => setCompact(!entry.isIntersecting),
      { rootMargin: `-${stickyTop}px 0px 0px 0px` },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div ref={stickySentinelRef} className="h-px" aria-hidden="true" />
      <div
        className={`sticky z-20 rounded-[14px] bg-(--lp-hero) text-white transition-[padding] duration-150 ${compact ? "flex items-center gap-3 px-3 py-2.5" : "p-5 max-[420px]:p-3.75"}`}
        style={{ top: stickyTop }}
      >
        {compact ? (
          <>
            <div className="min-w-0 flex-1">
              <span className="text-[color-mix(in_srgb,#fff_68%,transparent)] text-[8px] font-black tracking-[.14em] uppercase">PRESTAÇÃO ESTIMADA</span>
              <p className="mt-0.5 overflow-hidden text-[color-mix(in_srgb,#fff_68%,transparent)] text-[9px] text-ellipsis whitespace-nowrap">{state.method} · primeira parcela</p>
            </div>
            <strong className="shrink-0 text-(--lp-yellow) text-[clamp(24px,7vw,34px)] -tracking-widest leading-none">{money(result.financingPayment)}</strong>
          </>
        ) : (
          <>
            <span className="text-[color-mix(in_srgb,#fff_68%,transparent)] text-[9px] font-black tracking-[.14em] uppercase">PRESTAÇÃO ESTIMADA</span>
            <strong className="mt-2.5 mb-1.5 block text-(--lp-yellow) text-[clamp(38px,12vw,60px)] -tracking-widest leading-[.9]">{money(result.financingPayment)}</strong>
            <p className="text-[color-mix(in_srgb,#fff_68%,transparent)] text-[10px] leading-[1.4]">
              {state.method} · primeira parcela ·{" "}
              {money(result.financingPaymentEnd)} na última parcela do prazo
            </p>
          </>
        )}
        <button
          type="button"
          className={compact ? "grid size-9 shrink-0 place-items-center rounded-[5px] border border-[#3d4847] bg-transparent text-white" : "mt-5 flex min-h-12 w-full items-center justify-between border-0 border-t border-[#3d4847] bg-transparent pt-3 text-[10px] font-black text-white text-left"}
          aria-label={open ? "Fechar lista de parcelas" : "Abrir lista de parcelas"}
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          {!compact && (open ? "Fechar detalhes" : "Abrir lista de parcelas")}
          <b className="text-(--lp-yellow) text-[17px]">{open ? "↑" : "↓"}</b>
        </button>
      </div>
      <section>
        <FinancingSummary result={result} state={state} />
        {open && <InstallmentList result={result} referenceResult={result} fgtsMode={state.fgtsMode} />}
      </section>
    </>
  );
}


function SliderTargets({
  state,
  activeKey,
  onChange,
  keys,
}: {
  state: FinancingState;
  activeKey: SliderKey;
  onChange: (key: SliderKey) => void;
  keys: readonly SliderKey[];
}) {
  return (
    <div
      className="grid grid-cols-2 gap-1.5 -mt-0.5 mb-px min-w-0 px-px pt-0.5 pb-1.25 min-[700px]:grid-cols-4"
      role="tablist"
      aria-label="Variável controlada pela barra"
    >
      {keys.map((key) => {
        const spec = SLIDER_SPECS[key];
        return (
          <button
            type="button"
            key={key}
            className={`grid w-full min-w-0 gap-1 rounded-[5px] border border-(--lp-line) bg-transparent p-[9px_10px] text-(--lp-muted) text-left ${
              activeKey === key
                ? "border-(--lp-accent)! bg-[color-mix(in_srgb,var(--lp-accent)_13%,var(--lp-paper))]! text-(--lp-accent)!"
                : ""
            }`}
            role="tab"
            aria-selected={activeKey === key}
            onClick={() => onChange(key)}
          >
            <span className="text-[9px] font-extrabold">{spec.short}</span>
            <b
              className={`overflow-hidden text-(--lp-ink) font-mono text-[9px] text-ellipsis whitespace-nowrap ${
                activeKey === key ? "text-(--lp-accent)!" : ""
              }`}
            >
              {spec.format(sliderValue(key, state))}
            </b>
          </button>
        );
      })}
    </div>
  );
}

function SliderControl({
  spec,
  value,
  onChange,
}: {
  spec: SliderSpec;
  value: number;
  onChange: (value: number) => void;
}) {
  const percentage = ((value - spec.min) / Math.max(1, spec.max - spec.min)) * 100;

  return (
    <div className="relative mx-3 h-12" aria-label={`${spec.label}: ${value}`}>
      <div className="absolute inset-x-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-(--lp-line)" />
      <div
        className="absolute left-0 top-1/2 h-1.5 -translate-y-1/2 rounded-full bg-(--lp-tab-financing)"
        style={{ width: `${percentage}%` }}
      />
      <input
        className="absolute inset-0 z-10 h-full w-full cursor-grab opacity-0 active:cursor-grabbing"
        type="range"
        min={spec.min}
        max={spec.max}
        step={spec.step}
        value={value}
        aria-label={`Ajustar ${spec.label}`}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
      />
      <span
        className="pointer-events-none absolute top-1/2 border-[3px] border-(--lp-paper) bg-(--lp-tab-financing) shadow-[0_0_0_1px_var(--lp-tab-financing)]"
        style={{
          left: `${percentage}%`,
          width: 36,
          height: 36,
          borderRadius: 10,
          transform: "translate(-50%, -50%)",
        }}
        aria-hidden="true"
      />
    </div>
  );
}


function Heading({
  kicker,
  title,
  description,
}: {
  kicker: string;
  title: ReactNode;
  description: string;
}) {
  return (
    <header className="px-0.5 pt-5.25 pb-4.75">
      <span className="text-(--lp-muted) text-[9px] font-black tracking-[.14em] uppercase">{kicker}</span>
      <h1 className="mt-2.25 text-(--lp-heading) text-[clamp(35px,11vw,58px)] -tracking-widest leading-[.87]">{title}</h1>
      <p className="mt-3.5 max-w-107.5 text-(--lp-muted) text-[13px] leading-[1.42]">{description}</p>
    </header>
  );
}

function EnvironmentTabs({
  value,
  onChange,
  scenarioCount,
}: {
  value: Environment;
  onChange: (value: Environment) => void;
  scenarioCount: number;
}) {
  return (
    <nav
      className="flex gap-1 border-b border-(--lp-line) bg-(--lp-paper) px-3 py-2"
      role="tablist"
      aria-label="Ambientes financeiros"
    >
      <button
        type="button"
        role="tab"
        aria-selected={value === "financing"}
        className={`min-h-9 flex-1 rounded-[7px] border-0 bg-transparent text-(--lp-muted) text-[10px] font-black focus-visible:outline-2 focus-visible:outline-(--lp-accent) focus-visible:outline-offset-2 ${value === "financing" ? "bg-(--lp-tab-financing)! text-(--lp-accent-ink)!" : ""}`}
        onClick={() => onChange("financing")}
      >
        Financiar
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={value === "investment"}
        className={`min-h-9 flex-1 rounded-[7px] border-0 bg-transparent text-(--lp-muted) text-[10px] font-black focus-visible:outline-2 focus-visible:outline-(--lp-accent) focus-visible:outline-offset-2 ${value === "investment" ? "bg-(--lp-tab-investment)! text-(--lp-accent-ink)!" : ""}`}
        onClick={() => onChange("investment")}
      >
        Investir
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={value === "comparison"}
        className={`min-h-9 flex-1 rounded-[7px] border-0 bg-transparent text-(--lp-muted) text-[10px] font-black focus-visible:outline-2 focus-visible:outline-(--lp-accent) focus-visible:outline-offset-2 ${value === "comparison" ? "bg-(--lp-tab-comparison)! text-(--lp-accent-ink)!" : ""}`}
        onClick={() => onChange("comparison")}
      >
        {scenarioCount > 0 ? `Comparar (${scenarioCount})` : "Comparar"}
      </button>
    </nav>
  );
}

function WorkspaceHeader({
  environment,
  onChange,
  scenarioCount,
}: {
  environment: Environment;
  onChange: (value: Environment) => void;
  scenarioCount: number;
}) {
  const caption = environment === "investment"
    ? "investimento de renda fixa"
    : environment === "comparison"
      ? "cenários de financiamento"
      : "financiamento";
  const action = environment === "investment"
    ? <span className="text-(--lp-accent) font-mono text-[8px] font-black tracking-[.08em]">RENDA FIXA</span>
    : environment === "comparison"
      ? <span className="text-(--lp-accent) font-mono text-[8px] font-black tracking-[.08em]">COMPARAÇÃO</span>
      : <span className="text-(--lp-accent) font-mono text-[8px] font-black tracking-[.08em]">FINANCIAMENTO</span>;

  return (
    <header
      data-environment={environment}
      className="sticky top-0 z-30 isolate border-b border-(--lp-line) bg-(--lp-paper)"
    >
      <EnvironmentTabs value={environment} onChange={onChange} scenarioCount={scenarioCount} />
      <TopBar caption={caption} action={action} />
    </header>
  );
}

function InvestmentEnvironment() {
  return (
    <div data-environment="investment" className="min-h-[calc(100vh-99px)] bg-(--lp-bg) text-(--lp-ink)">
      <main className="mx-auto w-[calc(100%-24px)] max-w-170 pt-4.5 pb-15 min-[700px]:w-[calc(100%-48px)] min-[700px]:pt-7 max-[420px]:w-[calc(100%-18px)]">
        <Heading
          kicker="INVESTIR · RENDA FIXA"
          title={
            <>
              Quanto pode
              <br />
              acumular?
            </>
          }
          description="Escolha o que ajustar e use a barra para calcular saldo final, aportes e rendimento."
        />
        <section className="pane">
          <InvestmentProjection />
        </section>
      </main>
    </div>
  );
}

function ComparisonEnvironment({
  scenarios,
  storageError,
  defaultInvestmentRate,
  onUpdateScenarioStrategy,
  onDuplicateScenario,
  onRenameScenario,
  onRemoveScenario,
  onClearScenarios,
  onGoToSimulator,
}: {
  scenarios: readonly FinancingScenario[];
  storageError: string | null;
  defaultInvestmentRate: number | null;
  onUpdateScenarioStrategy: (id: string, patch: ScenarioStrategyPatch) => { ok: boolean; error?: string };
  onDuplicateScenario: (id: string) => { ok: boolean; error?: string };
  onRenameScenario: (id: string, name: string) => { ok: boolean; error?: string };
  onRemoveScenario: (id: string) => void;
  onClearScenarios: () => void;
  onGoToSimulator: () => void;
}) {
  return (
    <div data-environment="comparison" className="min-h-[calc(100vh-99px)] bg-(--lp-bg) text-(--lp-ink)">
      <main className="mx-auto w-[calc(100%-24px)] max-w-240 pt-4.5 pb-15 min-[700px]:w-[calc(100%-48px)] min-[700px]:pt-7 max-[420px]:w-[calc(100%-18px)]">
        <Heading
          kicker="COMPARAR CENÁRIOS"
          title={
            <>
              Qual financiamento
              <br />
              compensa mais?
            </>
          }
          description="Compare seus cenários salvos, teste outras estratégias de amortização ou FGTS direto na comparação e veja qual compensa mais."
        />
        <section className="pane">
          <FinancingScenariosComparison
            scenarios={scenarios}
            storageError={storageError}
            defaultInvestmentRate={defaultInvestmentRate}
            onUpdateScenarioStrategy={onUpdateScenarioStrategy}
            onDuplicateScenario={onDuplicateScenario}
            onRenameScenario={onRenameScenario}
            onRemoveScenario={onRemoveScenario}
            onClearScenarios={onClearScenarios}
            onGoToSimulator={onGoToSimulator}
          />
        </section>
      </main>
    </div>
  );
}

function FinancingView({ props }: { props: LayoutProps }) {
  const { state, result, referenceResult, fgtsComparison, update, studies, saveStudy, loadStudy, removeStudy, clearStudies } = props;

  return (
    <div data-environment="financing" className="min-h-[calc(100vh-99px)] bg-(--lp-bg) text-(--lp-ink)">
      <main className="mx-auto flex w-[calc(100%-24px)] max-w-170 flex-col gap-2 pt-4.5 pb-27.5 min-[700px]:w-[calc(100%-48px)] min-[700px]:pt-7 max-[420px]:w-[calc(100%-18px)]">
        <FinancingPanel {...props} equalizationMonth={props.comparisonScenario.equalizationMonth} />
        <details className="financing-details"><summary>Ver parcelas e custos do financiamento{result.fgtsAmortization > 0.005 ? " com FGTS" : ""}</summary><FinancingSummary result={result} state={state} /><InstallmentList result={result} referenceResult={referenceResult} fgtsMode={state.fgtsMode} /></details>
        <details className="financing-details"><summary>Estudos salvos · {studies.length}</summary>
          <button type="button" className="financing-save" onClick={() => saveStudy()}>Salvar simulação atual</button>
          {studies.length > 0 ? <StudyShelf studies={studies} currentPayment={result.financingPayment} loadStudy={loadStudy} removeStudy={removeStudy} clearStudies={clearStudies} /> : <p className="pb-3 text-sm">Salve uma simulação para comparar outras combinações.</p>}
        </details>
        <FinancingComparison
          state={state}
          scenario={props.comparisonScenario}
          investmentRate={props.investmentRate}
          investmentRateStorageError={props.investmentRateStorageError}
          onInvestmentRateChange={props.onInvestmentRateChange}
          amortizationComparison={props.amortizationComparison}
          fgtsComparison={fgtsComparison}
          salaryHidden={props.salaryHidden}
          onToggleSalaryVisibility={props.onToggleSalaryVisibility}
          onClearFgtsSalary={props.onClearFgtsSalary}
          fgtsMemoryFeedback={props.fgtsMemoryFeedback}
          includeFgts={props.includeFgts}
          onIncludeFgtsChange={props.onIncludeFgtsChange}
          update={update}
          fgtsMonthlyEstimate={state.fgtsSalary * FGTS_DEPOSIT_RATE}
          fgtsIntervalMonths={FGTS_USE_INTERVAL_MONTHS}
        />
        <SimulationExportPanel inputs={props.programInputs} salaryHidden={props.salaryHidden} />

      </main>
    </div>
  );
}

const STUDIES_STORAGE_KEY = "muda.financing.studies.v1";

function isFinancingState(value: unknown): value is FinancingState {
  if (!value || typeof value !== "object") return false;
  const state = value as Partial<FinancingState>;
  return (
    [
      state.property,
      state.entry,
      state.financingRate,
      state.termMonths,
    ].every(Number.isFinite) &&
    (state.method === "SAC" || state.method === "PRICE")
  );
}

function readSavedStudies(): Study[] {
  try {
    const parsed = JSON.parse(
      localStorage.getItem(STUDIES_STORAGE_KEY) ?? "null",
    ) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Study => {
        if (!item || typeof item !== "object") return false;
        const study = item as Partial<Study>;
        return (
          Number.isFinite(study.id) &&
          typeof study.label === "string" &&
          isFinancingState(study.state) &&
          Number.isFinite(study.payment)
        );
      })
      .slice(-8)
      .map(study => ({ ...study, payment: calculate(study.state).financingPayment }));
  } catch {
    return [];
  }
}

function persistStudies(studies: Study[]) {
  try {
    localStorage.setItem(STUDIES_STORAGE_KEY, JSON.stringify(studies));
  } catch {
    // Saving is optional if browser storage is unavailable or full.
  }
}

export default function FinancingWorkspace() {
  const { fields: investmentFields } = useMemory();
  const [financeVsInvestFields] = useState(readFinanceVsInvestFields);
  const [scenarios, setScenarios] = useState<FinancingScenario[]>(readFinancingScenarios);
  const [scenarioStorageError, setScenarioStorageError] = useState<string | null>(null);
  const [amortizationStrategy, setAmortizationStrategy] = useState<AmortizationStrategy>("standard");
  const [rangePreferences, setRangePreferences] = useState<RangePreferences>(readRangePreferences);
  const [controlRanges, setControlRanges] = useState<ControlRanges>(() => resolveRangePreferences(rangePreferences));
  const [environment, setEnvironment] = useState<Environment>(readEnvironmentPreference);
  const [environmentMemoryError, setEnvironmentMemoryError] = useState<string | null>(null);
  const onEnvironmentChange = (next: Environment) => {
    setEnvironment(next);
    const result = saveEnvironmentPreference(next);
    setEnvironmentMemoryError(result.ok ? null : result.error);
  };
  const [valuePreferences, setValuePreferences] = useState<ValuePreferences>(readValuePreferences);
  const [initialFgtsPreferences] = useState(readFgtsPreferences);
  const [state, setState] = useState<FinancingState>(() => ({ ...resolveValuePreferences(valuePreferences), ...initialFgtsPreferences, method: readFinancingMethod() }));
  const [methodMemoryError, setMethodMemoryError] = useState<string | null>(null);
  const rememberMethod = useCallback((method: FinancingState["method"]) => {
    setMethodMemoryError(saveFinancingMethod(method) ? null : "Não foi possível salvar o sistema de amortização neste navegador.");
  }, []);
  const [salaryHidden, setSalaryHidden] = useState(() => (initialFgtsPreferences.fgtsSalary ?? 0) > 0);
  const [fgtsMemoryFeedback, setFgtsMemoryFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [studies, setStudies] = useState<Study[]>(readSavedStudies);
  const nextStudyId = useRef(
    studies.reduce((highest, study) => Math.max(highest, study.id), 0),
  );
  const [includeFgts, setIncludeFgts] = useState(true);
  const [investmentRate, setInvestmentRate] = useState(readInvestmentRate);
  const [investmentRateStorageError, setInvestmentRateStorageError] = useState<string | null>(null);
  const onInvestmentRateChange = (value: string) => {
    setInvestmentRate(value);
    if (value.trim() && parseInvestmentRate(value) === null) {
      setInvestmentRateStorageError(null);
      return;
    }
    const result = saveInvestmentRate(value);
    setInvestmentRateStorageError(result.ok ? null : result.error);
  };
  const comparisonScenario = useMemo(
    () => calculateSacPriceScenario(state, includeFgts),
    [state, includeFgts],
  );
  const amortizationComparison = useMemo(() => {
    const rate = parseInvestmentRate(investmentRate);
    return compareAmortization(state, includeFgts, rate);
  }, [state, includeFgts, investmentRate]);
  const result = state.method === "SAC" ? comparisonScenario.sac : comparisonScenario.price;
  const referenceResult = state.method === "SAC" ? comparisonScenario.sacReference : comparisonScenario.priceReference;
  const fgtsComparison = useMemo(
    () => buildFgtsComparisonFromCalculations({
      valorImovel: state.property,
      entrada: state.entry,
      taxaAnual: state.financingRate / 100,
      prazoMeses: state.termMonths,
      salarioMensal: state.fgtsSalary,
      crescimentoSalarioAnual: state.fgtsSalaryGrowth / 100,
      modo: state.fgtsMode,
    }, comparisonScenario.sac, comparisonScenario.price),
    [state, comparisonScenario],
  );
  const update = useCallback((patch: Partial<FinancingState>) => {
    setState(previous => updateFinancing(previous, patch, false));
    if (patch.method === "SAC") setAmortizationStrategy("standard");
    if (patch.method === "SAC" || patch.method === "PRICE") rememberMethod(patch.method);
    const preferences: FgtsPreferences = {};
    for (const field of ["fgtsSalary", "fgtsSalaryGrowth"] as const) {
      const value = patch[field];
      if (typeof value === "number" && Number.isFinite(value)) preferences[field] = Math.max(0, value);
    }
    if (Object.keys(preferences).length) {
      const result = saveFgtsPreferences(preferences);
      setFgtsMemoryFeedback({ ok: result.ok, message: result.ok ? "Memória do FGTS atualizada neste navegador." : result.error });
    }
  }, [rememberMethod]);
  const onClearFgtsSalary = () => {
    const result = clearSavedFgtsSalary();
    if (result.ok) {
      setState(previous => ({ ...previous, fgtsSalary: 0 }));
      setSalaryHidden(false);
    }
    setFgtsMemoryFeedback({ ok: result.ok, message: result.ok ? "Salário removido deste campo e da memória. Crescimento anual preservado." : result.error });
    return result.ok;
  };
  const ranges = normalizeControlRanges(controlRanges, state, false);
  useEffect(() => {
    setControlRanges(previous => normalizeControlRanges(previous, state, false));
  }, [state]);
  const onRangeChange = (field: FinancingField, next: Bounds) => setControlRanges(previous => ({ ...previous, [field]: next }));
  const onSaveRangePreference = (field: FinancingField, bounds: Bounds) => {
    const result = saveRangePreference(field, bounds);
    if (result.ok) setRangePreferences(result.preferences);
    return result;
  };
  const onRestoreRangePreference = (field: FinancingField) => {
    const result = restoreRangePreference(field);
    if (result.ok) setRangePreferences(result.preferences);
    return result;
  };
  const onSaveValuePreference = (field: FinancingField) => {
    const result = saveValuePreference(field, state[field]);
    if (result.ok) setValuePreferences(result.preferences);
    return result;
  };
  const onRemoveValuePreference = (field: FinancingField) => {
    const result = removeValuePreference(field);
    if (result.ok) setValuePreferences(result.preferences);
    return result;
  };
  const saveStudy = useCallback(
    (label = "Estudo") => {
      nextStudyId.current += 1;
      const id = nextStudyId.current;
      setStudies((previous) =>
        [
          ...previous,
          {
            id,
            label: `${label} ${String(id).padStart(2, "0")}`,
            state,
            payment: result.financingPayment,
          },
        ].slice(-8),
      );
    },
    [result, state, setStudies],
  );
  const loadStudy = useCallback(
    (id: number) => {
      const study = studies.find((candidate) => candidate.id === id);
      if (study) {
        setSalaryHidden((study.state.fgtsSalary ?? 0) > 0);
        setFgtsMemoryFeedback(null);
        rememberMethod(study.state.method);
        setState(updateFinancing({
          ...study.state,
          fgtsSalary: study.state.fgtsSalary ?? 0,
          fgtsSalaryGrowth: study.state.fgtsSalaryGrowth ?? 0,
          fgtsMode: study.state.fgtsMode === "PRESTACAO" ? "PRESTACAO" : "PRAZO",
        }, {}, false));
      }
    },
    [studies, rememberMethod],
  );
  const removeStudy = useCallback(
    (id: number) =>
      setStudies((previous) => previous.filter((study) => study.id !== id)),
    [setStudies],
  );
  const clearStudies = useCallback(() => setStudies([]), [setStudies]);

  useEffect(() => {
    persistStudies(studies);
  }, [studies]);

  const effectiveStrategy: AmortizationStrategy = state.method === "PRICE" ? amortizationStrategy : "standard";
  const onAddToComparison = useCallback((): { ok: true; name: string } | { ok: false; error: string } => {
    const snapshot = createScenarioSnapshot({
      state,
      includeFgts,
      amortizationStrategy: effectiveStrategy,
      investmentRate: parseInvestmentRate(investmentRate),
      existingNames: scenarios.map(scenario => scenario.name),
    });
    if (!snapshot.ok) return snapshot;
    const persisted = addFinancingScenario(snapshot.scenario);
    if (!persisted.ok) {
      setScenarioStorageError(persisted.error);
      return { ok: false, error: persisted.error };
    }
    setScenarios(persisted.scenarios);
    setScenarioStorageError(null);
    return { ok: true, name: snapshot.scenario.name };
  }, [state, includeFgts, effectiveStrategy, investmentRate, scenarios]);

  const parsedInvestmentRate = useMemo(() => parseInvestmentRate(investmentRate), [investmentRate]);

  const onUpdateScenarioStrategy = useCallback((
    id: string,
    patch: ScenarioStrategyPatch,
  ): { ok: boolean; error?: string } => {
    const target = scenarios.find(scenario => scenario.id === id);
    if (!target) return { ok: false, error: "Cenário não encontrado." };
    const otherNames = scenarios.filter(scenario => scenario.id !== id).map(scenario => scenario.name);
    const updated = updateScenarioStrategy(target, patch, {
      existingNames: otherNames,
      fallbackInvestmentRate: parsedInvestmentRate,
    });
    if (!updated.ok) return updated;
    const persisted = updateFinancingScenario(updated.scenario);
    if (!persisted.ok) {
      setScenarioStorageError(persisted.error);
      return { ok: false, error: persisted.error };
    }
    setScenarios(persisted.scenarios);
    setScenarioStorageError(null);
    return { ok: true };
  }, [scenarios, parsedInvestmentRate]);

  const onDuplicateScenario = useCallback((id: string): { ok: boolean; error?: string } => {
    const target = scenarios.find(scenario => scenario.id === id);
    if (!target) return { ok: false, error: "Cenário não encontrado." };
    const copy = duplicateScenario(target, scenarios.map(scenario => scenario.name));
    const persisted = addFinancingScenario(copy, undefined, { afterId: id });
    if (!persisted.ok) {
      setScenarioStorageError(persisted.error);
      return { ok: false, error: persisted.error };
    }
    setScenarios(persisted.scenarios);
    setScenarioStorageError(null);
    return { ok: true };
  }, [scenarios]);

  const onRenameScenario = useCallback((id: string, name: string) => {
    const result = renameFinancingScenario(id, name);
    if (result.ok) {
      setScenarios(result.scenarios);
      setScenarioStorageError(null);
      return { ok: true };
    }
    return { ok: false, error: result.error };
  }, []);

  const onRemoveScenario = useCallback((id: string) => {
    const result = removeFinancingScenario(id);
    if (result.ok) {
      setScenarios(result.scenarios);
      setScenarioStorageError(null);
    } else {
      setScenarioStorageError(result.error);
    }
  }, []);

  const onClearScenarios = useCallback(() => {
    const result = clearFinancingScenarios();
    if (result.ok) {
      setScenarios(result.scenarios);
      setScenarioStorageError(null);
    } else {
      setScenarioStorageError(result.error);
    }
  }, []);

  const props: LayoutProps = {
    salaryHidden,
    onToggleSalaryVisibility: () => setSalaryHidden(previous => !previous),
    onClearFgtsSalary,
    fgtsMemoryFeedback,
    programInputs: {
      financing: state,
      includeFgts,
      priceInvestment: { annualRate: investmentRate },
      investment: investmentFields,
      financeVsInvest: financeVsInvestFields,
    },
    valuePreferences,
    methodMemoryError,
    onSaveValuePreference,
    onRemoveValuePreference,
    rangePreferences,
    onSaveRangePreference,
    onRestoreRangePreference,
    ranges,
    onRangeChange,
    state,
    result,
    referenceResult,
    fgtsComparison,
    comparisonScenario,
    investmentRate,
    investmentRateStorageError,
    onInvestmentRateChange,
    amortizationComparison,
    includeFgts,
    onIncludeFgtsChange: setIncludeFgts,
    update,
    studies,
    saveStudy,
    loadStudy,
    removeStudy,
    clearStudies,
    amortizationStrategy: effectiveStrategy,
    onAmortizationStrategyChange: setAmortizationStrategy,
    scenarioCount: scenarios.length,
    onAddToComparison,
    onOpenComparison: () => onEnvironmentChange("comparison"),
  };
  return (
    <div
      className={`financing-workspace palette-c min-h-screen${environment !== "financing" ? " financing-workspace-secondary" : ""}`}
    >
      <WorkspaceHeader environment={environment} onChange={onEnvironmentChange} scenarioCount={scenarios.length} />
      {environmentMemoryError && <p className="mx-auto max-w-170 px-4 py-2 text-sm" role="alert">{environmentMemoryError}</p>}
      {environment === "financing" ? (
        <FinancingView props={props} />
      ) : environment === "investment" ? (
        <InvestmentEnvironment />
      ) : (
        <ComparisonEnvironment
          scenarios={scenarios}
          storageError={scenarioStorageError}
          defaultInvestmentRate={parsedInvestmentRate}
          onUpdateScenarioStrategy={onUpdateScenarioStrategy}
          onDuplicateScenario={onDuplicateScenario}
          onRenameScenario={onRenameScenario}
          onRemoveScenario={onRemoveScenario}
          onClearScenarios={onClearScenarios}
          onGoToSimulator={() => onEnvironmentChange("financing")}
        />
      )}
    </div>
  );
}
