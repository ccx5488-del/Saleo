import { Database } from "bun:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { drizzle } from "drizzle-orm/bun-sqlite";
import { migrate } from "drizzle-orm/bun-sqlite/migrator";
import * as schema from "./schema";
import { Actions } from "./actions";
import type { ActionContext } from "./runtime/sdk-compat";
import { createRateLimiter } from "./security/rate-limit.mjs";

const port = Number(Bun.env.PORT ?? 8787);
const sensitiveLimiters = new Map([
  ["login", createRateLimiter({ limit: 8, windowMs: 15 * 60_000 })],
  ["bindShopDevice", createRateLimiter({ limit: 8, windowMs: 15 * 60_000 })],
  ["verifyOwnerAccessCode", createRateLimiter({ limit: 5, windowMs: 15 * 60_000 })],
  ["setupOwnerPassword", createRateLimiter({ limit: 5, windowMs: 15 * 60_000 })],
]);
const databasePath = Bun.env.SALEO_DATABASE_PATH ?? "./data/saleo.sqlite";
mkdirSync(dirname(databasePath), { recursive: true });
const sqlite = new Database(databasePath, { create: true, strict: true });
sqlite.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
const db = drizzle(sqlite, { schema });
// Apply the packaged Drizzle migrations before accepting requests. This keeps
// fresh portable installs usable without a separate manual database command.
const migrationsFolder = Bun.env.SALEO_MIGRATIONS_FOLDER ?? "./drizzle";
try {
  migrate(db, { migrationsFolder });
  console.log(`SALEO database migrations applied from ${migrationsFolder}`);
} catch (error) {
  console.error("SALEO database migration failed:", error);
  sqlite.close();
  process.exit(1);
}

const ctx: ActionContext = {
  db: <T>() => db as T,
  invalidateQueries: () => {},
  inference: {
    complete: async () => {
      throw new Error("خدمة الذكاء الاصطناعي غير مهيأة في الخادم المستقل بعد");
    },
  },
};

const corsHeaders: Record<string, string> = {
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type, authorization",
};
if (Bun.env.SALEO_CORS_ORIGIN) corsHeaders["access-control-allow-origin"] = Bun.env.SALEO_CORS_ORIGIN;

Bun.serve({
  port,
  maxRequestBodySize: 2 * 1024 * 1024,
  async fetch(req, server) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
    const securityHeaders = { ...corsHeaders, "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "cache-control": "no-store" };
    if (url.pathname === "/health") return Response.json({ ok: true, service: "saleo", database: "sqlite" }, { headers: securityHeaders });
    if (url.pathname !== "/actions" || req.method !== "POST") {
      const relative = url.pathname === "/" ? "client/index.html" : `client${decodeURIComponent(url.pathname)}`;
      const file = Bun.file(relative);
      if (await file.exists()) return new Response(file);
      return Response.json({ error: "Not found" }, { status: 404, headers: corsHeaders });
    }
    try {
      const body = await req.json() as { action?: string; args?: unknown };
      const name = body.action ?? "";
      const clientAddress = server.requestIP(req)?.address ?? "unknown";
      const limiter = sensitiveLimiters.get(name);
      const limiterKey = `${name}:${clientAddress}`;
      if (limiter) {
        const attempt = limiter.consume(limiterKey);
        if (!attempt.allowed) return Response.json({ error: "محاولات كثيرة. حاول مرة أخرى لاحقًا." }, { status: 429, headers: { ...securityHeaders, "retry-after": String(attempt.retryAfterSeconds) } });
      }
      if (!Object.hasOwn(Actions, name)) {
        return Response.json({ error: `Unknown action: ${name}` }, { status: 404, headers: corsHeaders });
      }
      const action = Actions[name as keyof typeof Actions] as {
        request: { parse: (input: unknown) => any };
        response: { parse: (input: unknown) => any };
        handler: (context: ActionContext, args: any) => Promise<any> | any;
      };
      const args = action.request.parse(body.args ?? {});
      const result = await action.handler(ctx, args);
      const safeResult = action.response.parse(result);
      if (name === "login" && safeResult && typeof safeResult === "object" && "sessionToken" in safeResult) limiter?.reset(limiterKey);
      return Response.json(safeResult, { headers: securityHeaders });
    } catch (error) {
      const message = error instanceof Error ? error.message : "Internal server error";
      const status = error && typeof error === "object" && "issues" in error ? 400 : 500;
      return Response.json({ error: message }, { status, headers: securityHeaders });
    }
  },
});

console.log(`Saleo independent server listening on :${port}; database=${databasePath}`);
