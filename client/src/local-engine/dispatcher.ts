import { Actions } from "../../../server/src/actions";
import type { BunSQLiteDatabase } from "drizzle-orm/bun-sqlite";
import type { ActionContext } from "../../../server/src/runtime/sdk-compat";
import { createRateLimiter } from "../../../server/src/security/rate-limit.mjs";
import { createLocalDrizzle } from "./drizzle";

const sensitiveLimiters = new Map([
  ["login", createRateLimiter({ limit: 8, windowMs: 15 * 60_000 })],
  ["bindShopDevice", createRateLimiter({ limit: 8, windowMs: 15 * 60_000 })],
  ["verifyOwnerAccessCode", createRateLimiter({ limit: 5, windowMs: 15 * 60_000 })],
  ["setupOwnerPassword", createRateLimiter({ limit: 5, windowMs: 15 * 60_000 })],
]);

let runtimePromise: Promise<ActionContext> | undefined;

async function getActionContext(): Promise<ActionContext> {
  runtimePromise ??= createLocalDrizzle().then((db) => ({
    db: <T extends Record<string, unknown>>() => db as unknown as BunSQLiteDatabase<T>,
    invalidateQueries: () => {
      // React Query is invalidated by the client API layer after each mutation.
    },
    inference: {
      complete: async () => {
        throw new Error("خدمة الذكاء الاصطناعي تحتاج اتصالًا بالإنترنت ولم تُهيأ بعد");
      },
    },
  })).catch((error) => {
    runtimePromise = undefined;
    throw error;
  });
  return runtimePromise;
}

/**
 * Execute the same validated server action contract inside the Android app.
 * This is a local dispatcher, not an HTTP server and never asks for a URL.
 */
export async function dispatchLocalAction(
  name: string,
  input: unknown,
): Promise<unknown> {
  if (!Object.hasOwn(Actions, name)) {
    throw new Error(`أمر غير معروف في SALEO: ${name}`);
  }

  const limiter = sensitiveLimiters.get(name);
  const limiterKey = `android-local:${name}`;
  if (limiter) {
    const attempt = limiter.consume(limiterKey);
    if (!attempt.allowed) {
      throw new Error("محاولات كثيرة. حاول مرة أخرى لاحقًا.");
    }
  }

  const action = Actions[name as keyof typeof Actions] as {
    request: { parse: (value: unknown) => any };
    response: { parse: (value: unknown) => any };
    handler: (context: ActionContext, args: any) => Promise<any> | any;
  };

  const args = action.request.parse(input ?? {});
  const context = await getActionContext();
  const result = await action.handler(context, args);
  const safeResult = action.response.parse(result);

  if (name === "login" && safeResult && typeof safeResult === "object" && "sessionToken" in safeResult) {
    limiter?.reset(limiterKey);
  }
  return safeResult;
}

/** Prepare the native database and schema before the first app screen mounts. */
export async function initializeLocalEngine(): Promise<void> {
  await getActionContext();
}
