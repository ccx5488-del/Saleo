/** Muse's actionFields macro only supplied optional HTML hints. Server-side
 * Zod validation remains authoritative; empty hints keep forms functional
 * without shipping a compiler macro or server implementation into the UI.
 */
export function actionFields<T>(): Record<string, Record<string, Record<string, never>>> {
  const empty = Object.freeze({});
  return new Proxy(empty as Record<string, Record<string, never>>, {
    get: () => new Proxy(empty as Record<string, never>, { get: () => empty }),
  });
}
