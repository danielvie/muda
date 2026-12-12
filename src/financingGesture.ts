import { MONEY_TICK, minimumEntry, snapFinancingValue, type Bounds, type FinancingField, type FinancingState } from "./financingControls.ts";

export const FINANCING_FIELDS = [
  { key: "property", label: "Valor do imóvel", short: "Imóvel", unit: "R$", step: MONEY_TICK, monetary: true },
  { key: "entry", label: "Entrada", short: "Entrada", unit: "R$", step: MONEY_TICK, monetary: true },
  { key: "financingRate", label: "Taxa efetiva anual", short: "Juros", unit: "% a.a.", step: 0.1, monetary: false },
  { key: "termMonths", label: "Prazo", short: "Prazo", unit: "anos", step: 1, monetary: false },
] as const;
export type ControlRanges = Record<FinancingField, Bounds>;
export const DEFAULT_CONTROL_RANGES: ControlRanges = {
  property: { min: 0, max: 2000000 }, entry: { min: 0, max: 800000 },
  financingRate: { min: 0, max: 20 }, termMonths: { min: 1, max: 40 },
};
export type ControlSpec = { value: number; min: number; max: number; step: number; monetary: boolean; focusHalfWidth?: number };
const MAX = Number.MAX_SAFE_INTEGER;
const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, n));
const clean = (n: number) => Number(n.toFixed(8));
export function controlSpec(field: FinancingField, state: FinancingState, automatic: boolean): ControlSpec {
  const spec = FINANCING_FIELDS.find(item => item.key === field)!;
  return {
    value: field === "termMonths" ? state.termMonths / 12 : state[field],
    min: field === "entry" && automatic ? minimumEntry(state.property) : field === "termMonths" ? 1 : 0,
    max: field === "entry" ? Math.max(state.property, state.entry) : field === "financingRate" ? 20 : field === "termMonths" ? 40 : MAX,
    step: spec.step, monetary: spec.monetary,
  };
}
export function rulerSteps(spec: ControlSpec) {
  return spec.monetary ? [100000, 10000, 1000] : spec.step === 1 ? [5, 2, 1] : [1, 0.1, 0.01];
}

// Fine zoom is independent of the ruler tick. Count rates in hundredths of a point.
export function fineRange(spec: ControlSpec, width = spec.monetary ? 20000 : spec.step === 1 ? 20 : 2, zoom = 1): Bounds {
  const scale = spec.monetary || spec.step === 1 ? 1 : 100;
  // A narrower saved range must never grow when zooming in.
  const minimum = Math.min(width, 4 / scale);
  const target = zoom < 1 ? Math.max(minimum, Math.floor(clean(width * scale * zoom)) / scale) : width * zoom;
  const size = Math.min(spec.max - spec.min, target);
  const start = spec.value - Math.floor(clean(size * scale / 2)) / scale;
  const min = clamp(spec.step === 1 ? Math.floor(start) : clean(start), spec.min, spec.max - size);
  return { min: clean(min), max: clean(min + size) };
}

export function fineStep(spec: ControlSpec, bounds: Bounds) {
  const scale = spec.monetary || spec.step === 1 ? 1 : 100;
  return Math.max(1, Math.ceil(clean((bounds.max - bounds.min) * scale / 200))) / scale;
}

export function normalizeControlRange(bounds: Bounds, spec: ControlSpec): Bounds {
  let min = clamp(Number.isFinite(bounds.min) ? bounds.min : spec.min, spec.min, spec.value);
  let max = clamp(Number.isFinite(bounds.max) ? bounds.max : spec.max, spec.value, spec.max);
  const minimumWidth = Math.min(spec.max - spec.min, spec.step * (spec.monetary ? 20 : 4));
  if (max - min < minimumWidth) {
    max = Math.min(spec.max, min + minimumWidth);
    min = Math.max(spec.min, max - minimumWidth);
  }
  // Decimal rates such as 9.2 / 0.1 can land just below an integer in floating point.
  // Tolerance prevents repeated normalization from growing the range by one tick each render.
  return {
    min: Math.max(spec.min, Math.min(spec.value, clean(Math.floor(min / spec.step + 1e-9) * spec.step))),
    max: Math.min(spec.max, Math.max(spec.value, clean(Math.ceil(max / spec.step - 1e-9) * spec.step))),
  };
}
export function normalizeControlRanges(ranges: ControlRanges, state: FinancingState, automatic: boolean): ControlRanges {
  return Object.fromEntries(FINANCING_FIELDS.map(({ key }) => [key, normalizeControlRange(ranges[key], controlSpec(key, state, automatic))])) as ControlRanges;
}
export function resetControlRange(field: FinancingField, state: FinancingState, automatic: boolean, defaults: ControlRanges = DEFAULT_CONTROL_RANGES): Bounds {
  return normalizeControlRange(defaults[field], controlSpec(field, state, automatic));
}
export function rangeAroundValue(width: number, spec: ControlSpec): Bounds {
  const size = clamp(Number.isFinite(width) ? width : spec.max - spec.min, 0, spec.max - spec.min);
  const min = clamp(spec.value - size / 2, spec.min, Math.max(spec.min, spec.max - size));
  return normalizeControlRange({ min, max: min + size }, spec);
}
export function cropControlRange(spec: ControlSpec): Bounds {
  return rangeAroundValue(Math.max(spec.monetary ? 100000 : spec.step * 5, spec.value) * 0.2, spec);
}
/** Pointer input snaps to global ticks; exact range endpoints remain reachable. */
export function sliderControlValue(value: number, bounds: Bounds, spec: ControlSpec): number {
  if (!Number.isFinite(value)) return spec.value;
  if (value <= bounds.min) return bounds.min;
  if (value >= bounds.max) return bounds.max;
  if (Math.ceil(bounds.min / spec.step) > Math.floor(bounds.max / spec.step)) return value < (bounds.min + bounds.max) / 2 ? bounds.min : bounds.max;
  return snapFinancingValue(value, spec.step, bounds.min, bounds.max);
}
export function sliderControlKey(key: string, bounds: Bounds, spec: ControlSpec): number | null {
  if (key === "Home") return bounds.min;
  if (key === "End") return bounds.max;
  const direction = ["ArrowRight", "ArrowUp", "PageUp"].includes(key) ? 1 : ["ArrowLeft", "ArrowDown", "PageDown"].includes(key) ? -1 : 0;
  if (!direction) return null;
  const count = key.startsWith("Page") ? 10 : 1;
  const index = direction > 0 ? Math.floor(spec.value / spec.step + 1e-9) : Math.ceil(spec.value / spec.step - 1e-9);
  const value = sliderControlValue(clean((index + direction * count) * spec.step), bounds, spec);
  return direction > 0 ? Math.max(spec.value, value) : Math.min(spec.value, value);
}
export type FinancingGesture = {
  originX: number; originY: number; x: number; y: number;
  rawValue: number; value: number; band: number; scale: number;
  startWidth: number; basePerPixel: number; spec: ControlSpec;
};
export function startFinancingGesture(x: number, y: number, spec: ControlSpec, bounds: Bounds): FinancingGesture {
  const normalized = normalizeControlRange(bounds, spec);
  const width = normalized.max - normalized.min;
  return { originX: x, originY: y, x, y, rawValue: spec.value, value: spec.value, band: 0, scale: 1, startWidth: width, basePerPixel: Math.max(spec.step, width / 200) / 8, spec };
}
/** Integrate horizontal segments. Vertical motion only changes the gain of subsequent segments. */
export function moveFinancingGesture(previous: FinancingGesture, x: number, y: number): FinancingGesture {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return previous;
  const up = previous.originY - y;
  let band = previous.band;
  // A band boundary is 24px from its center; require 8px extra travel to prevent jitter.
  while (band < 2 && up > (band + 0.5) * 48 + 8) band += 1;
  while (band > -2 && up < (band - 0.5) * 48 - 8) band -= 1;
  const scale = Math.pow(2, band);
  const dx = x - previous.x;
  const rawValue = clamp(previous.rawValue + dx * previous.basePerPixel * scale, previous.spec.min, previous.spec.max);
  const value = dx === 0 ? previous.value : snapFinancingValue(rawValue, previous.spec.step, previous.spec.min, previous.spec.max);
  return { ...previous, x, y, rawValue, value, band, scale };
}
export function gestureBounds(gesture: FinancingGesture): Bounds {
  return rangeAroundValue(gesture.startWidth * gesture.scale, { ...gesture.spec, value: gesture.value });
}
