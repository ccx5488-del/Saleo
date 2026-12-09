import { Actions } from "../../server/src/actions";
import { Capacitor } from "@capacitor/core";
import { dispatchLocalAction } from "./local-engine/dispatcher";

export const SERVER_URL_KEY = "brnmj-server-url";
export function savedServerUrl(): string | null {
  try { const u = localStorage.getItem(SERVER_URL_KEY); return u?.trim() ? u.trim().replace(/\/+$/, "") : null; }
  catch { return null; }
}
function isNative(): boolean { try { return Capacitor.isNativePlatform(); } catch { return false; } }
let currentSessionToken = "";
export function setSessionToken(token: string): void { currentSessionToken = token; }

type ActionMap = typeof Actions;
export type ApiRequest<TName extends keyof ActionMap> = Parameters<ActionMap[TName]["handler"]>[1];
export type ApiResponse<TName extends keyof ActionMap> = Awaited<ReturnType<ActionMap[TName]["handler"]>>;

async function callAction<TName extends keyof ActionMap>(name: TName, args: ApiRequest<TName>): Promise<ApiResponse<TName>> {
  const actionArgs = {
    ...(currentSessionToken ? { sessionToken: currentSessionToken } : {}),
    ...(args as object),
  };
  if (isNative()) {
    return await dispatchLocalAction(name as string, actionArgs) as ApiResponse<TName>;
  }

  const response = await fetch("/actions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action: name, args: actionArgs }),
  });
  const payload = await response.json() as ApiResponse<TName> & { error?: string };
  if (!response.ok || (payload && typeof payload === "object" && "error" in payload)) {
    throw new Error(payload?.error ?? `Server error (${response.status})`);
  }
  return payload;
}

export const api = new Proxy({} as { [K in keyof ActionMap]: (args: ApiRequest<K>) => Promise<ApiResponse<K>> }, {
  get(_target, prop) {
    if (typeof prop !== "string") return undefined;
    return (args: unknown = {}) => callAction(prop as keyof ActionMap, args as ApiRequest<keyof ActionMap>);
  },
});
