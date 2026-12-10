/** Muse's actionFields macro only supplied optional HTML hints. Server-side
 * Zod validation remains authoritative; empty hints keep forms functional
 * without shipping a compiler macro or server implementation into the UI.
 */
import type { z } from "zod";

type EmptyHint = Record<string, never>;
type DeepHint<T> = T extends readonly (infer Item)[]
  ? DeepHint<Item>
  : T extends object
    ? { [K in keyof T]-?: DeepHint<T[K]> }
    : EmptyHint;
type RequestOf<Action> = Action extends { request: infer Request }
  ? Request extends z.ZodType
    ? z.infer<Request>
    : never
  : never;
type ActionFieldHints<T> = {
  [K in keyof T]: DeepHint<RequestOf<T[K]>>;
};

export function actionFields<T>(): ActionFieldHints<T> {
  const empty = Object.freeze({});
  return new Proxy(empty as ActionFieldHints<T>, {
    get: () => new Proxy(empty as EmptyHint, { get: () => empty }),
  });
}
