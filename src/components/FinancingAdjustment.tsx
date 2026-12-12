import { useRef, useState, type ReactNode } from "react";
import { fineRange, fineStep, rulerSteps, type ControlSpec } from "../financingGesture.ts";
import type { Bounds } from "../financingControls.ts";
import "./FinancingAdjustment.css";

const paths = {
  rule: "M3 6h18v12H3zM7 6v5m5-5v3m5-3v5",
  zoom: "M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0M15 15l6 6M7 10h6M10 7v6",
  reset: "M4 4v6h6M4 10a8 8 0 1 1 1 7",
  edit: "M15 5l4 4M4 20l5-1L21 7l-4-4L5 15z",
  center: "M12 2v4m0 12v4M2 12h4m12 0h4M19 12a7 7 0 1 1-14 0 7 7 0 0 1 14 0M12 12h.1",
  save: "M6 4Q6 3 7 3H17Q18 3 18 4V21L12 17L6 21Z",
  add: "M5 12h14M12 5v14",
  compare: "M3 5h7v14H3zM14 5h7v14h-7z",
  settings: "M4 7h3m5 0h8M4 17h8m5 0h3M7 4h5v6H7zM12 14h5v6h-5z",
};
export function PanelIcon({ name }: { name: keyof typeof paths }) {
  return <svg aria-hidden="true" width="17" height="17" viewBox="0 0 24 24" stroke="currentColor" fill="none" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>;
}

type Props = {
  id: string; label: string; unit: string; spec: ControlSpec; entry: number;
  bounds: Bounds; defaults: Bounds; format: (value: number) => string;
  onChange: (value: number, originalEntry?: number) => void;
  onRangeChange: (bounds: Bounds) => void;
  children: ReactNode;
};

const clean = (value: number) => Number(value.toFixed(2));
const number = (value: number) => value.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

export default function FinancingAdjustment({ id, label, unit, spec, entry, bounds, defaults, format, onChange, onRangeChange, children }: Props) {
  const [fine, setFine] = useState(false);
  const [scale, setScale] = useState(1);
  const [shift, setShift] = useState(0);
  const drag = useRef<{ id: number; x: number; value: number; entry: number; spacing: number } | null>(null);
  const ticks = rulerSteps(spec);
  const tick = ticks[scale];
  const { min, max } = bounds;
  const width = clean(max - min);
  const step = fineStep(spec, bounds);
  const increment = (n: number) => spec.monetary ? format(n) : unit === "anos" ? `${n} ${n === 1 ? "ano" : "anos"}` : `${number(n)} p.p.`;
  const move = (value: number, originalEntry?: number) => {
    const next = Math.min(spec.max, Math.max(spec.min, clean(value)));
    if (next === spec.value) return;
    onRangeChange(fine && next >= min && next <= max ? bounds : fineRange({ ...spec, value: next }, width));
    onChange(next, originalEntry);
  };
  const closer = fineRange(spec, width, 0.5);
  const zoom = (factor: number) => onRangeChange(fineRange(spec, width, factor));
  const percent = width > 0 ? (spec.value - min) / width * 100 : 0;
  return <div className="fc-adjustment">
    <div className="fc-input-label">
      <label htmlFor={id}>{label}</label>
      <button type="button" className="fc-reset" onClick={() => { setScale(1); onRangeChange(defaults); }}><PanelIcon name="reset" />Restaurar escala</button>
    </div>
    <div className="fc-number-row"><span aria-hidden="true">{unit}</span>{children}<label htmlFor={id} aria-hidden="true"><PanelIcon name="edit" /></label></div>
    <div className="fc-segment" role="group" aria-label="Modo de ajuste">
      <button type="button" aria-pressed={!fine} onClick={() => { if (fine) zoom(1); setFine(false); }}><PanelIcon name="rule" />Régua</button>
      <button type="button" aria-pressed={fine} onClick={() => setFine(true)}><PanelIcon name="zoom" />Ajuste fino</button>
    </div>
    {!fine ? <>
      <div className="fc-tick-label"><strong>Valor por traço</strong><span>Arraste a régua</span></div>
      <div className="fc-segment fc-ticks" role="group" aria-label="Valor por traço">
        {ticks.map((value, i) => <button type="button" key={value} aria-pressed={scale === i} onClick={() => setScale(i)}>{increment(value)}</button>)}
      </div>
      <div className="fc-ruler" role="slider" tabIndex={0} aria-label={`Régua de ${label}`} aria-valuemin={spec.min} aria-valuemax={spec.max} aria-valuenow={spec.value} aria-valuetext={format(spec.value)}
        onKeyDown={event => {
          const direction = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1 }[event.key];
          if (direction) { event.preventDefault(); move(spec.value + direction * tick); }
        }}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          const el = event.currentTarget;
          el.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, value: spec.value, entry, spacing: el.clientWidth / 14 };
        }}
        onPointerMove={event => {
          const start = drag.current;
          if (!start || start.id !== event.pointerId) return;
          const distance = start.x - event.clientX;
          const count = Math.round(distance / start.spacing);
          const value = clean(start.value + count * tick);
          const offset = value < spec.min || value > spec.max ? 0 : count * start.spacing - distance;
          event.currentTarget.style.setProperty("--offset", `${offset}px`);
          setShift(value < spec.min || value > spec.max ? 0 : count);
          move(value, start.entry);
        }}
        onPointerCancel={() => { if (drag.current) move(drag.current.value, drag.current.entry); }}
        onLostPointerCapture={event => { drag.current = null; setShift(0); event.currentTarget.style.removeProperty("--offset"); }}>
        {Array.from({ length: 15 }, (_, i) => {
          const value = clean(spec.value + (i - 7) * tick);
          if (value < spec.min || value > spec.max) return null;
          return <span aria-hidden="true" key={i} style={{ left: `${i / 14 * 100}%` }}>{(i - 7 + shift) % 4 === 0 && i > 1 && i < 13 && number(value)}</span>;
        })}
      </div>
    </> : <>
      <div className="fc-zoom">
        <button type="button" disabled={width >= spec.max - spec.min} onClick={() => zoom(2)}>− Afastar</button>
        <button type="button" disabled={width <= clean(closer.max - closer.min)} onClick={() => onRangeChange(closer)}>+ Aproximar</button>
      </div>
      <input className="fc-slider" type="range" aria-label={`Ajuste fino de ${label}`} aria-valuetext={format(spec.value)} min={min} max={max} value={spec.value} step="any" disabled={width === 0}
        style={{ background: `linear-gradient(to right, var(--lp-accent) ${percent}%, var(--lp-line) ${percent}%) center / 100% 6px no-repeat` }}
        onChange={event => {
          const raw = event.currentTarget.valueAsNumber;
          const origin = unit === "anos" ? Math.floor((min + max) / 2) : clean((min + max) / 2);
          move(raw === min || raw === max ? raw : Math.max(min, Math.min(max, origin + Math.round((raw - origin) / step) * step)));
        }}
        onKeyDown={event => {
          const direction = { ArrowLeft: -1, ArrowRight: 1, ArrowDown: -1, ArrowUp: 1, PageUp: 10, PageDown: -10 }[event.key];
          if (direction) { event.preventDefault(); move(Math.max(min, Math.min(max, spec.value + direction * step))); }
        }} />
      <div className="fc-limits"><span>{format(min)}</span><span>{format(max)}</span></div>
      <div className="fc-steps">
        <button type="button" disabled={spec.value <= spec.min} onClick={() => move(spec.value - step)}>− {increment(step)}</button>
        <button type="button" aria-label="Centralizar no valor atual" title="Centralizar no valor atual" onClick={() => zoom(1)}><PanelIcon name="center" /></button>
        <button type="button" disabled={spec.value >= spec.max} onClick={() => move(spec.value + step)}>+ {increment(step)}</button>
      </div>
    </>}
  </div>;
}
