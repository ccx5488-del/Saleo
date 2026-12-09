/** Muse's actionFields macro only supplied optional HTML hints. Server-side
 * Zod validation remains authoritative; empty hints keep forms functional
 * without shipping a compiler macro or server implementation into the UI.
 */
type FieldHint = Record<string, never>;
type ActionFieldHints<T> = {
  [K in keyof T]: Record<string, FieldHint>;
};

export function actionFields<T>(): ActionFieldHints<T> {
  const empty = Object.freeze({});
  return new Proxy(empty as ActionFieldHints<T>, {
    get: () => new Proxy(empty as Record<string, FieldHint>, {
      get: () => empty,
    }),
  });
}
