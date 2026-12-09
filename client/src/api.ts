import { Actions } from "../../server/src/actions";
import { isSaleoAndroidRuntime } from "./platform";
import { dispatchLocalAction } from "./local-engine/dispatcher";

export const SERVER_URL_KEY = "brnmj-server-url";
export function savedServerUrl(): string | null {
  try { const u = localStorage.getItem(SERVER_URL_KEY); return u?.trim() ? u.trim().replace(/\/+$/, "") : null; }
  catch { return null; }
}
function isNative(): boolean { return isSaleoAndroidRuntime(); }
let currentSessionToken = "";
export function setSessionToken(token: string): void { currentSessionToken = token; }

type ActionMap = typeof Actions;
type OptionalSessionToken<T> = T extends { sessionToken: infer Token }
  ? Omit<T, "sessionToken"> & { sessionToken?: Token }
  : T;
export type ApiRequest<TName extends keyof ActionMap> = OptionalSessionToken<Parameters<ActionMap[TName]["handler"]>[1]>;
export type ApiResponse<TApi, TName extends keyof ActionMap> = TApi extends unknown
  ? Awaited<ReturnType<ActionMap[TName]["handler"]>>
  : never;

type ApiSurface = { [K in keyof ActionMap]: (args: ApiRequest<K>) => Promise<ApiResponse<unknown, K>> };

async function callAction<TName extends keyof ActionMap>(name: TName, args: ApiRequest<TName>): Promise<ApiResponse<unknown, TName>> {
  const actionArgs = {
    ...(currentSessionToken ? { sessionToken: currentSessionToken } : {}),
    ...(args as object),
  };
  if (isNative()) {
    if (name === "getState") console.info("[SALEO_ACTION_ROUTE] local SQLite");
    return await dispatchLocalAction(name as string, actionArgs) as ApiResponse<unknown, TName>;
  }

  if (name === "getState") console.error("[SALEO_ACTION_ROUTE] HTTP server fallback", window.location.href);
  const response = await fetch("/actions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: name, args: actionArgs }),
  });
  const payload = await response.json() as ApiResponse<unknown, TName> & { error?: string };
  if (!response.ok || (payload && typeof payload === "object" && "error" in payload)) {
    throw new Error(payload?.error ?? `Server error (${response.status})`);
  }
  return payload;
}

export const api: ApiSurface = new Proxy({} as ApiSurface, {
  get(_target, prop) {
    if (typeof prop !== "string") return undefined;
    return (args: unknown = {}) => callAction(prop as keyof ActionMap, args as ApiRequest<keyof ActionMap>);
  },
});
