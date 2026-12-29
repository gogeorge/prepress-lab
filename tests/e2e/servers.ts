import { existsSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { chromium } from "playwright";
import { preview } from "vite";
import { rows } from "../fixtures";

export const LOGIN = { email: "test@example.com", password: "correct-horse" };

/** Stands in for 4caster's Supabase project: the two endpoints the studio uses. */
export function mock4caster() {
  const state = { rows: structuredClone(rows), requests: [] as Array<{ method: string; url: string }> };
  const user = { id: "u1", aud: "authenticated", role: "authenticated", email: LOGIN.email, app_metadata: {}, user_metadata: {}, created_at: "2026-01-01T00:00:00Z" };
  const jwt = [{ alg: "HS256", typ: "JWT" }, { sub: "u1", exp: 4102444800 }].map((o) => Buffer.from(JSON.stringify(o)).toString("base64url")).join(".") + ".c2ln";
  const server: Server = createServer((req, res) => {
    const cors = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
    if (req.method === "OPTIONS") return void res.writeHead(204, cors).end();
    const url = new URL(req.url!, "http://x");
    state.requests.push({ method: req.method!, url: req.url! });
    let body = "";
    req.on("data", (c) => (body += c)).on("end", () => {
      const json = (status: number, v: unknown) => res.writeHead(status, { ...cors, "content-type": "application/json" }).end(JSON.stringify(v));
      if (url.pathname === "/auth/v1/token") {
        const b = JSON.parse(body) as { password?: string };
        return b.password === LOGIN.password
          ? json(200, { access_token: jwt, refresh_token: "r", token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, user })
          : json(400, { error_code: "invalid_credentials", msg: "Invalid login credentials" });
      }
      if (url.pathname === "/rest/v1/products") {
        // Like row-level security: nothing without a signed-in person.
        if (req.headers.authorization !== `Bearer ${jwt}`) return json(200, []);
        const id = url.searchParams.get("id")?.replace("eq.", "");
        const all = id ? state.rows.filter((r) => r.id === id) : state.rows;
        const from = Number(url.searchParams.get("offset") ?? 0);
        // Like the real one, never more than 1000 rows at a time.
        return json(200, all.slice(from, from + Math.min(1000, Number(url.searchParams.get("limit") ?? 1000))));
      }
      return json(404, {});
    });
  });
  return { state, server };
}

const CHROMIUM = process.env.CHROMIUM_PATH ?? "/opt/pw-browsers/chromium";
/** Uses a preinstalled browser where there is one (CHROMIUM_PATH points to it), else Playwright's own. */
export const launch = () => chromium.launch(existsSync(CHROMIUM) ? { executablePath: CHROMIUM } : {});

/** Serves the built app. Each suite has its own port, so they can run side by side. */
export async function serve(port: number) {
  const server = await preview({ build: { outDir: "node_modules/.e2e" }, preview: { port, strictPort: true }, logLevel: "error" });
  return { url: `http://localhost:${port}`, stop: () => server.close() };
}

export async function start4caster() {
  const mock = mock4caster();
  await new Promise<void>((r) => mock.server.listen(4181, () => r()));
  return { ...mock, stop: () => { mock.server.close(); mock.server.closeAllConnections(); } };
}

/** Runs in the page: keeps the next saved file's bytes instead of downloading it. */
export const CAPTURE = `
  window.__saved = undefined;
  if (!window.__create) window.__create = URL.createObjectURL.bind(URL);
  URL.createObjectURL = (b) => { if (b instanceof File) b.arrayBuffer().then((a) => { let s = ""; const u = new Uint8Array(a); for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192)); window.__saved = { name: b.name, data: btoa(s) }; }); return window.__create(b); };
`;
