/** Pictures into shapes: areas of one colour, their edges followed and fitted with curves. */
import { smooth } from "./curves";
import { rgbToCmyk } from "./colour";
import { areaOf } from "./offset";
import type { Pt, Seg } from "./model";

export interface TraceOptions { mode: "black" | "colours"; /** Black: how dark counts, 0 to 1. */ threshold: number; colours: number; /** 0 (few points) to 1 (every detail). */ detail: number; /** Leaves out what is nearly white. */ paper: boolean }
export interface Pixels { data: Uint8ClampedArray; width: number; height: number }

/** The lines where a field crosses `level`, as closed outlines with the higher side always on the same hand. Outside the picture it is 0. */
export function contours(f: Float32Array, w: number, h: number, level: number): Pt[][] {
  const W = w + 2;
  const H = h + 2;
  const v = (x: number, y: number) => (x < 1 || y < 1 || x > w || y > h ? 0 : f[(y - 1) * w + x - 1]!);
  // Each edge of the grid between a high and a low point is crossed once. `next` leads from one crossing to the following.
  const next = new Int32Array(2 * W * H).fill(-1);
  const top = (x: number, y: number) => 2 * (y * W + x);
  const left = (x: number, y: number) => 2 * (y * W + x) + 1;
  for (let y = 0; y < H - 1; y++) for (let x = 0; x < W - 1; x++) {
    const [a, b, c, d] = [v(x, y), v(x + 1, y), v(x + 1, y + 1), v(x, y + 1)];
    const k = (a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0);
    if (!k || k === 15) continue;
    const [T, R, B, L] = [top(x, y), left(x + 1, y), top(x, y + 1), left(x, y)];
    const go = (p: number, q: number) => { next[p] = q; };
    switch (k) {
      case 1: go(L, T); break; case 2: go(T, R); break; case 3: go(L, R); break; case 4: go(R, B); break; case 6: go(T, B); break; case 7: go(L, B); break;
      case 8: go(B, L); break; case 9: go(B, T); break; case 11: go(B, R); break; case 12: go(R, L); break; case 13: go(R, T); break; case 14: go(T, L); break;
      case 5: if ((a + b + c + d) / 4 > level) { go(L, B); go(R, T); } else { go(L, T); go(R, B); } break;
      case 10: if ((a + b + c + d) / 4 > level) { go(T, L); go(B, R); } else { go(T, R); go(B, L); } break;
    }
  }
  const place = (e: number): Pt => {
    const i = e >> 1;
    const [x, y] = [i % W, Math.floor(i / W)];
    const [p, q] = e & 1 ? [v(x, y), v(x, y + 1)] : [v(x, y), v(x + 1, y)];
    const t = Math.min(0.999, Math.max(0.001, (level - p) / (q - p)));
    // Points of the field lie in the middle of their pixel.
    return e & 1 ? { x: x - 0.5, y: y - 0.5 + t } : { x: x - 0.5 + t, y: y - 0.5 };
  };
  const out: Pt[][] = [];
  for (let s = 0; s < next.length; s++) {
    if (next[s]! < 0) continue;
    const l: Pt[] = [];
    for (let e = s; next[e]! >= 0; ) { l.push(place(e)); const n = next[e]!; next[e] = -1; e = n; }
    out.push(l);
  }
  return out;
}

/** Dots inside an area of one colour. Those on an edge are a blend of both sides, not a colour of the picture. */
function flatOnes({ data, width: w, height: h }: Pixels, seen: Uint8Array): Uint8Array {
  const out = new Uint8Array(seen.length);
  let n = 0;
  const off = (i: number, j: number) => !seen[j] || Math.abs(data[4 * i]! - data[4 * j]!) + Math.abs(data[4 * i + 1]! - data[4 * j + 1]!) + Math.abs(data[4 * i + 2]! - data[4 * j + 2]!) > 45;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!seen[i] || (x && off(i, i - 1)) || (x < w - 1 && off(i, i + 1)) || (y && off(i, i - w)) || (y < h - 1 && off(i, i + w))) continue;
    out[i] = 1;
    n++;
  }
  return n > seen.length / 50 ? out : seen;
}
/** The few colours that stand for all others. */
function palette(px: Pixels, n: number, flat: Uint8Array): number[][] {
  const { data } = px;
  const step = Math.max(1, Math.floor(flat.length / 40_000));
  const all: number[][] = [];
  for (let i = 0; i < flat.length; i += step) if (flat[i]) all.push([data[4 * i]!, data[4 * i + 1]!, data[4 * i + 2]!]);
  if (!all.length) return [];
  const far = (a: number[], b: number[]) => 2 * (a[0]! - b[0]!) ** 2 + 4 * (a[1]! - b[1]!) ** 2 + 3 * (a[2]! - b[2]!) ** 2;
  // Start from colours that are far apart, each time weighed by how much of it there is.
  const mean = [0, 1, 2].map((k) => all.reduce((s, c) => s + c[k]!, 0) / all.length);
  let mids = [all.reduce((a, b) => (far(b, mean) > far(a, mean) ? b : a))];
  while (mids.length < n) {
    const d = all.map((c) => Math.min(...mids.map((m) => far(c, m))));
    const sum = d.reduce((a, b) => a + b, 0);
    if (sum / all.length < 30) break;
    let at = (sum * ((mids.length * 0.618) % 1)) || sum / 2;
    let k = 0;
    while (k < d.length - 1 && (at -= d[k]!) > 0) k++;
    mids.push(all[k]!);
  }
  for (let round = 0; round < 14; round++) {
    const sums = mids.map(() => [0, 0, 0, 0]);
    for (const c of all) { let [b, k] = [Infinity, 0]; mids.forEach((m, i) => { const d = far(c, m); if (d < b) [b, k] = [d, i]; }); const s = sums[k]!; s[0]! += c[0]!; s[1]! += c[1]!; s[2]! += c[2]!; s[3]!++; }
    mids = mids.map((m, i) => (sums[i]![3] ? [0, 1, 2].map((k) => sums[i]![k]! / sums[i]![3]!) : m));
  }
  // Two that look the same are one.
  return mids.filter((m, i) => !mids.slice(0, i).some((o) => far(m, o) < 500));
}

/** The connected areas in which this colour itself appears. Other colours elsewhere need nothing under them. */
function touching(w: number, h: number, inside: (i: number) => boolean, own: (i: number) => boolean, least: number): Uint8Array {
  const out = new Uint8Array(w * h);
  const seen = new Uint8Array(w * h);
  const queue = new Int32Array(w * h);
  for (let s = 0; s < seen.length; s++) {
    if (seen[s] || !inside(s)) continue;
    let [at, end, n] = [0, 0, 0];
    queue[end++] = s;
    seen[s] = 1;
    while (at < end) {
      const i = queue[at++]!;
      if (own(i)) n++;
      const x = i % w;
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) if (j >= 0 && j < seen.length && !seen[j] && inside(j)) { seen[j] = 1; queue[end++] = j; }
    }
    if (n >= least) for (let k = 0; k < end; k++) out[queue[k]!] = 1;
  }
  return out;
}
const near = (m: Uint8Array, i: number, w: number) => m[i] || m[i - 1] || m[i + 1] || m[i - w] || m[i + w];

/** Layers from the bottom up. Each lies under the ones that follow, so no gaps show between them. Points in pixels, y down. */
export function trace(px: Pixels, o: TraceOptions): Array<{ cmyk: number[]; segs: Seg[] }> {
  const { data, width: w, height: h } = px;
  const n = w * h;
  const tol = 1.6 - 1.1 * o.detail;
  const speck = 3 + 60 * (1 - o.detail) ** 2;
  const lines = (f: Float32Array, level: number): Seg[] => contours(f, w, h, level).filter((l) => l.length > 3 && areaOf(l) > speck).flatMap((pts) => smooth({ pts, closed: true }, tol, 2.5 + 2 * tol));
  const seen = new Uint8Array(n);
  for (let i = 0; i < n; i++) seen[i] = data[4 * i + 3]! > 127 ? 1 : 0;
  if (o.mode === "black") {
    const f = new Float32Array(n);
    for (let i = 0; i < n; i++) { const a = data[4 * i + 3]! / 255; f[i] = a * (1 - (0.299 * data[4 * i]! + 0.587 * data[4 * i + 1]! + 0.114 * data[4 * i + 2]!) / 255); }
    const segs = lines(f, 1 - o.threshold);
    return segs.length ? [{ cmyk: [0, 0, 0, 1], segs }] : [];
  }
  const flat = flatOnes(px, seen);
  const mids = palette(px, o.colours, flat);
  const label = new Uint8Array(n).fill(255);
  const count = mids.map(() => 0);
  const far = (i: number, m: number[]) => 2 * (data[4 * i]! - m[0]!) ** 2 + 4 * (data[4 * i + 1]! - m[1]!) ** 2 + 3 * (data[4 * i + 2]! - m[2]!) ** 2;
  for (let i = 0; i < n; i++) { if (!flat[i]) continue; let [b, k] = [Infinity, 0]; for (let j = 0; j < mids.length; j++) { const d = far(i, mids[j]!); if (d < b) [b, k] = [d, j]; } label[i] = k; count[k]!++; }
  // Edges go to whichever side they look more like, working inwards.
  let edge = Array.from({ length: n }, (_, i) => i).filter((i) => seen[i] && !flat[i]);
  while (edge.length) {
    const set = edge.flatMap((i) => {
      const x = i % w;
      let [b, k] = [Infinity, 255];
      for (const j of [x ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i - w, i + w]) { const l = label[j] ?? 255; if (l === 255) continue; const d = far(i, mids[l]!); if (d < b) [b, k] = [d, l]; }
      return k === 255 ? [] : [[i, k] as const];
    });
    if (!set.length) break;
    for (const [i, k] of set) { label[i] = k; count[k]!++; }
    edge = edge.filter((i) => label[i] === 255);
  }
  for (const i of edge) label[i] = mids.reduce((b, m, k) => (far(i, m) < far(i, mids[b]!) ? k : b), 0);
  // How far each dot on an edge belongs to the other side too: that is where exactly the edge runs.
  const other = new Uint8Array(n).fill(255);
  const part = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    if (!seen[i] || flat[i]) continue;
    const [x, k] = [i % w, label[i]!];
    const a = mids[k]!;
    let best = Infinity;
    for (let dy = -2 * w; dy <= 2 * w; dy += w) for (let dx = Math.max(-2, -x); dx <= Math.min(2, w - 1 - x); dx++) {
      const l = label[i + dy + dx] ?? 255;
      if (l === 255 || l === k) continue;
      const b = mids[l]!;
      const d = [b[0]! - a[0]!, b[1]! - a[1]!, b[2]! - a[2]!];
      const q = [data[4 * i]! - a[0]!, data[4 * i + 1]! - a[1]!, data[4 * i + 2]! - a[2]!];
      const t = Math.min(0.5, Math.max(0, (q[0]! * d[0]! + q[1]! * d[1]! + q[2]! * d[2]!) / (d[0]! ** 2 + d[1]! ** 2 + d[2]! ** 2 || 1)));
      const off = (q[0]! - t * d[0]!) ** 2 + (q[1]! - t * d[1]!) ** 2 + (q[2]! - t * d[2]!) ** 2;
      if (off < best) { best = off; other[i] = l; part[i] = t; }
    }
  }
  const white = (m: number[]) => Math.min(...m) > 243;
  const order = mids.map((_, i) => i).filter((i) => count[i]).sort((a, b) => count[b]! - count[a]!);
  // White paper goes to the bottom, where it can be left out.
  const sorted = [...order.filter((i) => o.paper && white(mids[i]!)), ...order.filter((i) => !(o.paper && white(mids[i]!)))];
  const rank = new Uint8Array(256).fill(255);
  sorted.forEach((k, i) => (rank[k] = i));
  return sorted.flatMap((k, i) => {
    if (o.paper && white(mids[k]!)) return [];
    const f = new Float32Array(n);
    const has = (l: number) => (l !== 255 && rank[l]! >= i ? 1 : 0);
    const mine = touching(w, h, (j) => has(label[j]!) === 1, (j) => label[j] === k, speck);
    for (let j = 0; j < n; j++) f[j] = !near(mine, j, w) ? 0 : part[j] ? has(label[j]!) * (1 - part[j]!) + has(other[j]!) * part[j]! : has(label[j]!);
    const segs = lines(f, 0.5);
    return segs.length ? [{ cmyk: tidyInk(rgbToCmyk(mids[k]!.map((x) => x / 255))), segs }] : [];
  });
}
/** Nearly black is black, and nearly white is white: no traces of other inks. */
const tidyInk = (v: number[]) => (v[3]! > 0.85 ? [0, 0, 0, 1] : v.map((x) => (x < 0.03 ? 0 : Math.round(x * 100) / 100)));
