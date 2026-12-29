import { useEffect, useMemo, useState } from "react";
import { cachedProducts, configured, fetchProducts, signIn, SignedOutError } from "../data/fourcaster";
import { getKv, getSettings, saveLabel, setKv, type ProductCache } from "../data/store";
import { STRINGS } from "../model/strings";
import { createLabel, MAX_TRIM_MM, MIN_TRIM_MM, SIZES } from "../model/template";
import { parseNumber } from "../model/fields";
import { LOCALES, type Locale, type ProductSnapshot } from "../model/types";
import { normalise } from "../rules/content";
import { formatTime } from "../ui/dates";
import { Frame } from "../ui/Shell";

export function NewLabel({ onBack, onCreated }: { onBack: () => void; onCreated: (id: string) => void }) {
  const [product, setProduct] = useState<ProductSnapshot>();
  return (
    <Frame title="New label" out={product && configured ? "Back to products" : "All labels"} onOut={() => (product ? setProduct(undefined) : onBack())}>
      {product ? <Setup product={product} onCreated={onCreated} /> : <PickProduct onPick={setProduct} />}
    </Frame>
  );
}

/** `typed`: a product that is not in 4caster can be typed in too. `chosen`: several can be picked, and these are, by id. `without`: one that is not offered. */
export function PickProduct({ onPick, typed: own = true, chosen, without }: { onPick: (p: ProductSnapshot) => void; typed?: boolean; chosen?: ReadonlyMap<string, ProductSnapshot>; without?: string | undefined }) {
  const [cache, setCache] = useState<ProductCache>();
  const [state, setState] = useState<"loading" | "signed-out" | "ready">(configured ? "loading" : "ready");
  const [problem, setProblem] = useState<string>();
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");

  const load = async () => {
    setProblem(undefined);
    setCache(await cachedProducts().catch(() => undefined));
    try {
      setCache(await fetchProducts());
      setState("ready");
    } catch (e) {
      if (e instanceof SignedOutError) setState("signed-out");
      else {
        setState("ready");
        setProblem(navigator.onLine ? (e as Error).message : "You are offline. These are the products from the last time you were connected, if there were any.");
      }
    }
  };
  useEffect(() => { if (configured) void load(); }, []);

  const shown = useMemo(() => {
    const words = normalise(query).split(/\s+/).filter(Boolean);
    return (cache?.products ?? []).filter((p) => {
      if (without && p.id === without) return false;
      const hay = normalise([p.name, p.brand, p.sku, p.ean, ...Object.values(p.translations).map((t) => t?.name)].join(" "));
      return words.every((w) => hay.includes(w));
    });
  }, [cache, query, without]);

  const typed = () => onPick({ source: "manual", fetchedAt: new Date().toISOString(), name: name.trim(), translations: {} });
  return (
    <div className="stack">
      {configured && state === "signed-out" && <SignIn onDone={() => { setState("loading"); void load(); }} />}
      {configured && state !== "signed-out" && (
        <section className="stack" aria-label="Products from 4caster">
          <label className="field-tag"><span className="field-name">Find a product in 4caster</span>
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, brand, SKU or EAN" autoComplete="off" />
          </label>
          {problem && <p className="bad" role="alert">{problem}</p>}
          {state === "loading" && !cache && <p className="muted">Loading products…</p>}
          <ul className="products">
            {shown.map((p) => (
              <li key={p.id}>
                <button type="button" aria-pressed={chosen && chosen.has(p.id!)} onClick={() => onPick(p)}>
                  <strong>{p.name}</strong>
                  <span className="muted">{[p.brand, p.ean, LOCALES.filter((l) => p.translations[l]?.ingredients).map((l) => STRINGS[l].language).join(", ") || "no ingredients yet"].filter(Boolean).join(", ")}</span>
                </button>
              </li>
            ))}
          </ul>
          {cache && !shown.length && <p className="muted">No product matches “{query}”.</p>}
          {cache && <p className="muted small">{cache.products.length} products, loaded {formatTime(cache.at)}.</p>}
        </section>
      )}
      {own && <form className="stack typed" onSubmit={(e) => { e.preventDefault(); if (name.trim()) typed(); }}>
        <label className="field-tag"><span className="field-name">{configured ? "Or type a new one" : "What is the product called?"}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name of the food" autoComplete="off" />
        </label>
        <button className={configured ? "btn" : "btn primary"} disabled={!name.trim()}>Continue</button>
      </form>}
    </div>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  return (
    <form className="stack card" onSubmit={(e) => {
      e.preventDefault();
      setBusy(true);
      setProblem(undefined);
      signIn(email, password).then(onDone, (err: Error) => setProblem(err.message)).finally(() => setBusy(false));
    }}>
      <h2>Sign in to 4caster</h2>
      <p className="muted">Use your 4caster login. The studio reads products and never changes them.</p>
      <label className="field-tag"><span className="field-name">Email</span><input type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></label>
      <label className="field-tag"><span className="field-name">Password</span><input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></label>
      {problem && <p className="bad" role="alert">{problem}</p>}
      <button className="btn primary" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
    </form>
  );
}

function Setup({ product, onCreated }: { product: ProductSnapshot; onCreated: (id: string) => void }) {
  const has = LOCALES.filter((l) => product.translations[l]?.ingredients);
  const [locale, setLocale] = useState<Locale>(has[0] ?? "en");
  const [size, setSize] = useState<string>(SIZES[0]!.name);
  const [custom, setCustom] = useState<[string, string]>(["120", "80"]);
  const [small, setSmall] = useState(false);
  const [problem, setProblem] = useState<string>();
  useEffect(() => { void getKv<Locale>("lastLocale").then((l) => { if (l && (!has.length || has.includes(l))) setLocale(l); }, () => undefined); }, []);

  const own = custom.map(parseNumber);
  const trim = size === "custom" ? own : SIZES.find((s) => s.name === size)!.trim;
  const ok = trim.every((n) => n !== undefined && n >= MIN_TRIM_MM && n <= MAX_TRIM_MM);
  const create = async () => {
    try {
      const { company } = await getSettings();
      const doc = createLabel({ product, trim: trim as [number, number], locale, smallPack: small, ...(company ? { company } : {}) });
      await saveLabel(doc);
      await setKv("lastLocale", locale);
      onCreated(doc.id);
    } catch {
      setProblem("The label could not be saved on this device.");
    }
  };
  return (
    <div className="stack">
      <p className="chosen"><strong>{product.name}</strong></p>
      <fieldset className="field-tag">
        <legend className="field-name">Finished size</legend>
        <div className="sizes">
          {SIZES.map((s) => (
            <label key={s.name} className="size">
              <input type="radio" name="size" checked={size === s.name} onChange={() => setSize(s.name)} />
              <span className="size-shape" aria-hidden="true"><span style={{ width: s.trim[0] * 0.42, height: s.trim[1] * 0.42 }} /></span>
              <span>{s.name}</span><span className="muted">{s.trim[0]} × {s.trim[1]} mm</span>
            </label>
          ))}
          <label className="size">
            <input type="radio" name="size" checked={size === "custom"} onChange={() => setSize("custom")} />
            <span className="size-shape" aria-hidden="true">?</span>
            <span>Another size</span><span className="muted">{MIN_TRIM_MM} to {MAX_TRIM_MM} mm</span>
          </label>
        </div>
      </fieldset>
      {size === "custom" && (
        <span className="row">
          <input aria-label="Width in mm" inputMode="decimal" value={custom[0]} onChange={(e) => setCustom([e.target.value, custom[1]])} />
          <span aria-hidden="true">×</span>
          <input aria-label="Height in mm" inputMode="decimal" value={custom[1]} onChange={(e) => setCustom([custom[0], e.target.value])} />
          <span>mm</span>
        </span>
      )}
      <label className="field-tag"><span className="field-name">Label language</span>
        <select value={locale} onChange={(e) => setLocale(e.target.value as Locale)}>
          {LOCALES.map((l) => <option key={l} value={l}>{STRINGS[l].language}{product.source === "4caster" && !has.includes(l) ? " (no ingredients in 4caster)" : ""}</option>)}
        </select>
      </label>
      <label className="check">
        <input type="checkbox" checked={small} onChange={(e) => setSmall(e.target.checked)} />
        <span>The pack’s largest side is under 80 cm², so smaller text is allowed</span>
      </label>
      {problem && <p className="bad" role="alert">{problem}</p>}
      <button type="button" className="btn primary" disabled={!ok} onClick={() => void create()}>Create label</button>
    </div>
  );
}
