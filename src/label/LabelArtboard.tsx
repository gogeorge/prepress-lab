import { Artboard, Barcode, defaultRules, InkProvider, Line, MandatoryText, minXHeightMm, Panel, type ArtboardHandle, type Issue } from "@crasi/prepress";
import { useLayoutEffect, useMemo, useRef, type CSSProperties, type ReactNode, type Ref } from "react";
import { formatGrams, formatNet, formatNumber, resolve } from "../model/fields";
import { joinNames, STRINGS } from "../model/strings";
import type { Block, LabelDoc, Nutrient, PanelDoc } from "../model/types";
import { emphasise, type Segment } from "../rules/allergens";
import { contentRules } from "../rules/content";
import type { OtherPack } from "../rules/sharedCode";
import { LABEL_FONT, X_HEIGHT } from "./fonts";

/** Tight line spacing lets descenders hang below the last line; keep them inside the panel. */
const DESCENDERS = "0.4mm";
/** Any value under 80 cm² selects the smaller minimum; see the smallPack setting. */
const SMALL_PACK_CM2 = 79;
const MM_PER_PT = 25.4 / 72;

/** Smallest legal size in Manrope, in points, rounded up to a tenth. */
export const minSizePt = (smallPack: boolean) => Math.ceil((minXHeightMm(smallPack ? SMALL_PACK_CM2 : undefined) / X_HEIGHT / MM_PER_PT) * 10) / 10;

/**
 * Text as the PDF will draw it: linear widths, and none of the ligatures or
 * contextual alternates that a whole-font embed leaves out. Without this,
 * Safari and Chrome could break lines differently from each other.
 */
const TYPE: CSSProperties = { fontFamily: LABEL_FONT, textRendering: "geometricPrecision", fontVariantLigatures: "none", fontKerning: "normal", hyphens: "manual", overflowWrap: "break-word" };

const Rich = ({ segments }: { segments: Segment[] }) => segments.map((s, i) => (s.bold ? <strong key={i} style={{ fontWeight: 700 }}>{s.text}</strong> : <span key={i}>{s.text}</span>));

const GROW: Record<string, number> = { info: 1.2, table: 1.1 };
/** Sizes go in steps, so that browsers settle on the same one. */
const STEP = 0.02;

/**
 * A panel whose text shrinks together until it fits, but never below the legal
 * minimum. The factor is found by measuring, through a CSS variable, so it
 * settles in one go without extra renders. What still does not fit is reported
 * by prepress as layout.overflow.
 */
function FitPanel({ panel, children }: { panel: PanelDoc; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = inner.current;
    const box = el?.parentElement;
    if (!el || !box) return;
    const fits = (step: number) => {
      el.style.setProperty("--fit", (step * STEP).toFixed(2));
      return el.getBoundingClientRect().height <= box.getBoundingClientRect().height + 0.01 && el.scrollWidth <= el.clientWidth + 1;
    };
    // With little text the lists may grow a little: easier to read, and less empty paper.
    let high = Math.round((GROW[panel.name] ?? 1) / STEP);
    if (fits(high)) return;
    let low = Math.round(0.3 / STEP);
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2);
      if (fits(mid)) low = mid;
      else high = mid;
    }
    fits(low);
  });
  return (
    <Panel name={panel.name} x={panel.x} y={panel.y} width={panel.width} height={panel.height} face="label" style={{ justifyContent: panel.justify === "end" ? "flex-end" : "flex-start" }}>
      <div ref={inner} style={{ display: "flex", flexDirection: "column", gap: `calc(${panel.gap ?? 0}mm * max(0.4, var(--fit, 1)))`, width: "100%", flex: "none", ...(panel.name === "code" ? {} : { paddingBottom: DESCENDERS }) }}>
        {children}
      </div>
    </Panel>
  );
}

const ROWS: Array<{ id: Exclude<Nutrient, "energyKcal">; indent?: boolean }> = [
  { id: "energyKj" }, { id: "fat" }, { id: "saturates", indent: true }, { id: "carbohydrate" }, { id: "sugars", indent: true },
  { id: "polyols", indent: true }, { id: "fibre" }, { id: "protein" }, { id: "salt" },
];

interface Props {
  doc: LabelDoc;
  selected?: string | undefined;
  guides?: boolean;
  onIssues?: (issues: Issue[]) => void;
  /** The other labels and drawings on this device, to compare the barcode with. */
  others?: readonly OtherPack[] | undefined;
  ref?: Ref<ArtboardHandle>;
}

export function LabelArtboard({ doc, selected, guides = true, onIssues, others, ref }: Props) {
  const rules = useMemo(() => [...defaultRules, ...contentRules(doc, others)], [doc, others]);
  const min = minSizePt(doc.smallPack);
  const l = doc.locale;
  const s = STRINGS[l];

  const cls = (id: string) => `blk blk-${id}${selected === id ? " blk-on" : ""}`;
  /** Fitted size, unless a size was set by hand. */
  const size = (b: Block & { nominal?: number }): CSSProperties => (b.size !== undefined ? {} : { fontSize: `max(${min}pt, calc(${b.nominal ?? 8}pt * var(--fit, 1)))` });
  const text = (b: Block & { nominal?: number }, id: string, children: ReactNode, o: { weight?: number; align?: "left" | "right"; style?: CSSProperties; role?: string; lineHeight?: number } = {}) => (
    <MandatoryText
      key={id} name={id} role={o.role ?? id} lang={l} className={cls(b.id)} size={b.size ?? b.nominal ?? 8} weight={o.weight ?? 400} lineHeight={o.lineHeight ?? 1.22}
      {...(o.align ? { align: o.align } : {})}
      style={{ ...size(b), ...o.style }}
    >
      {children}
    </MandatoryText>
  );

  const block = (b: Block): ReactNode => {
    switch (b.type) {
      case "text": {
        const v = resolve(doc, b.field).value;
        if (v === undefined) return null;
        if (b.field === "net" && typeof v === "object") {
          const q = v.unit === "pcs" ? {} : { quantity: { value: v.value, unit: v.unit } };
          return (
            <MandatoryText key={b.id} name={b.id} role="netQuantity" className={cls(b.id)} lang={l} size={b.size ?? b.nominal} weight={b.weight ?? 700} align={b.align ?? "right"} lineHeight={1.05} style={{ whiteSpace: "nowrap" }} {...q}>
              {formatNet(v, l)}
            </MandatoryText>
          );
        }
        const lead = b.field === "storage" ? `${s.storage}: ` : b.field === "operator" ? `${s.operator}: ` : "";
        return text(b, b.id, <>{lead}{String(v)}</>, { ...(b.weight ? { weight: b.weight } : {}), ...(b.align ? { align: b.align } : {}), style: { whiteSpace: "pre-line", ...(b.id === "name" ? { paddingBottom: "0.08em" } : {}) }, lineHeight: b.id === "name" ? 1.08 : 1.22 });
      }
      case "ingredients": {
        const v = resolve(doc, "ingredients").value;
        if (!v) return null;
        const may = resolve(doc, "mayContain").value ?? [];
        // Some products carry the heading in the text itself.
        const list = v.trim().replace(new RegExp(`^(?:${s.ingredients}|Ingredients|Ingrediente)\\s*:\\s*`, "i"), "");
        const end = /[.!]$/.test(list) ? "" : ".";
        return text(b, b.id, (
          <>
            <span style={{ fontWeight: 600 }}>{s.ingredients}:</span> <Rich segments={emphasise(list + end, l)} />
            {may.length > 0 && <> <Rich segments={emphasise(s.mayContain(joinNames(may.map((a) => s.allergens[a]), s.and)), l)} /></>}
          </>
        ));
      }
      case "nutrition": {
        const n = resolve(doc, "nutrition").value;
        if (!n) return null;
        const row = (id: string, label: string, value: string, o: { bold?: boolean; indent?: boolean } = {}) => (
          <div key={id} style={{ display: "flex", justifyContent: "space-between", gap: "1.5mm", padding: "0.18mm 0" }}>
            {text(b, `nutrition.${id}`, label, { role: "nutrition", weight: o.bold ? 700 : 400, lineHeight: 1.12, style: { flex: "1 1 0", minWidth: "min-content", ...(o.indent ? { paddingLeft: "1.2mm" } : {}) } })}
            {text(b, `nutrition.${id}.value`, value, { role: "nutrition", weight: o.bold ? 700 : 400, align: "right", lineHeight: 1.12, style: { flex: "0 1 auto" } })}
          </div>
        );
        const rows = ROWS.filter((r) => n.values[r.id] !== undefined || (r.id === "energyKj" && n.values.energyKcal !== undefined));
        const energy = [n.values.energyKj !== undefined && `${formatNumber(n.values.energyKj, l, 0)}\u00a0kJ`, n.values.energyKcal !== undefined && `${formatNumber(n.values.energyKcal, l, 0)}\u00a0kcal`].filter(Boolean).join(" / ");
        return (
          <div key={b.id} style={{ display: "flex", flexDirection: "column" }}>
            {row("title", s.nutrition, s.per[n.basis], { bold: true })}
            <Line thickness={0.75} name="nutrition.rule" />
            {rows.map((r, i) => [
              i > 0 && !r.indent ? <Line key={`${r.id}-line`} thickness={0.3} name={`nutrition.${r.id}.rule`} /> : null,
              row(r.id, s.nutrients[r.id], r.id === "energyKj" ? energy : formatGrams(r.id, n.values[r.id]!, l), r.indent ? { indent: true } : {}),
            ])}
          </div>
        );
      }
      case "barcode": {
        const ean = resolve(doc, "ean").value?.replace(/\s/g, "");
        if (!ean) return null;
        return (
          <div key={b.id} style={{ display: "flex", justifyContent: "flex-end" }}>
            <Barcode type={ean.length <= 8 ? "ean8" : "ean13"} value={ean} magnification={b.magnification} name={b.id} className={cls(b.id)} digitFont={LABEL_FONT} />
          </div>
        );
      }
    }
  };

  return (
    <InkProvider inks={doc.inks} maxInks={4}>
      <Artboard
        ref={ref} id={doc.id} trim={doc.size.trim} bleed={doc.size.bleed} safe={doc.size.safe} rules={rules} guides={guides}
        {...(doc.smallPack ? { largestSurfaceCm2: SMALL_PACK_CM2 } : {})}
        {...(onIssues ? { onPreflight: onIssues } : {})}
        style={TYPE}
      >
        {doc.panels.map((p) => (
          <FitPanel key={p.name} panel={p}>{p.blocks.map(block)}</FitPanel>
        ))}
      </Artboard>
    </InkProvider>
  );
}
