/**
 * Read-only connection to 4caster's product database. People sign in with
 * their 4caster login and row-level security applies. The studio only ever
 * selects, only from products and their translations, and never asks for
 * prices.
 */
import type { SupabaseClient } from "@supabase/supabase-js";
import { snapshotFrom, type ProductRow } from "../model/product";
import type { ProductSnapshot } from "../model/types";
import { getKv, setKv, type ProductCache } from "./store";

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

/** Whether this build knows where 4caster is. */
export const configured = !!(URL && KEY);

const COLUMNS =
  "id,sku,name,brand,ean,origin_country,net_quantity,net_unit,weight_label,allergens,may_contain,nutrition,updated_at," +
  "product_translations(locale,name,subtitle,ingredients,storage,updated_at)";

let client: Promise<SupabaseClient> | undefined;
/** Loaded on first use, so it stays out of the start-up bundle. */
const supabase = () => (client ??= import("@supabase/supabase-js").then((m) => m.createClient(URL!, KEY!, { auth: { storageKey: "4caster-auth", detectSessionInUrl: false } })));

export class SignedOutError extends Error {
  constructor() {
    super("Sign in to 4caster to see its products.");
  }
}

/**
 * Who is signed in. An expired login is renewed over the network; failing to
 * reach it is not the same as being signed out, so that throws instead.
 */
export async function signedInAs(): Promise<string | undefined> {
  if (!configured) return undefined;
  if (!navigator.onLine) throw new Error("You are offline.");
  const { data, error } = await (await supabase()).auth.getSession();
  if (error?.name === "AuthRetryableFetchError") throw new Error("4caster could not be reached.");
  return data.session?.user.email;
}

/** The database returns at most this many rows at a time. */
const PAGE = 1000;

export async function signIn(email: string, password: string): Promise<void> {
  const { error } = await (await supabase()).auth.signInWithPassword({ email: email.trim(), password });
  if (error) throw new Error(error.status === 400 ? "Wrong email or password." : `4caster could not be reached: ${error.message}`);
}

export async function signOut(): Promise<void> {
  await (await supabase()).auth.signOut({ scope: "local" });
  await setKv("products", undefined);
}

export const cachedProducts = () => getKv<ProductCache>("products");

/** Every product that is not archived, and keeps a copy for working offline. */
export async function fetchProducts(): Promise<ProductCache> {
  if (!(await signedInAs())) throw new SignedOutError();
  const db = await supabase();
  const rows: ProductRow[] = [];
  for (let page: ProductRow[] | undefined; !page || page.length === PAGE; ) {
    // "id" settles the order of equal names, so no product falls between two pages.
    const { data, error } = await db.from("products").select(COLUMNS).neq("status", "archived").order("name").order("id").range(rows.length, rows.length + PAGE - 1);
    if (error) throw new Error(`4caster did not return its products: ${error.message}`);
    page = data as unknown as ProductRow[];
    rows.push(...page);
  }
  const cache: ProductCache = { at: new Date().toISOString(), products: rows.map((r) => snapshotFrom(r)) };
  await setKv("products", cache);
  return cache;
}

export async function fetchProduct(id: string): Promise<ProductSnapshot | undefined> {
  if (!(await signedInAs())) throw new SignedOutError();
  const { data, error } = await (await supabase()).from("products").select(COLUMNS).eq("id", id).maybeSingle();
  if (error) throw new Error(error.message);
  return data ? snapshotFrom(data as unknown as ProductRow) : undefined;
}
