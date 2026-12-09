// Native HTTP bridge for the installed Android app.
// CapacitorHttp is bundled in @capacitor/core and has a real Android
// implementation. Do not use registerPlugin() for a made-up plugin name:
// that would compile but fail at runtime because no native plugin exists.

import { CapacitorHttp } from "@capacitor/core";

// fetch() compatible with the action client: it needs Response.ok, status,
// json(), and text(). The native helper bypasses WebView CORS restrictions.
export async function nativeFetch(input: unknown, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string"
    ? input
    : String((input as { url?: unknown })?.url ?? input);
  const headers: Record<string, string> = {};
  const rawHeaders = init?.headers as
    | Record<string, string>
    | [string, string][]
    | Headers
    | undefined;

  if (rawHeaders) {
    if (Array.isArray(rawHeaders)) {
      for (const [key, value] of rawHeaders) headers[key] = value;
    } else if (typeof (rawHeaders as Headers).forEach === "function") {
      (rawHeaders as Headers).forEach((value, key) => { headers[key] = value; });
    } else {
      Object.assign(headers, rawHeaders as Record<string, string>);
    }
  }

  const body = typeof init?.body === "string" ? init.body : undefined;
  const result = await CapacitorHttp.request({
    url,
    method: init?.method ?? "GET",
    headers,
    data: body,
    responseType: "text",
    connectTimeout: 15000,
    readTimeout: 30000,
  });

  const responseHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(result.headers ?? {})) {
    responseHeaders[key.toLowerCase()] = String(value);
  }
  if (!responseHeaders["content-type"]) responseHeaders["content-type"] = "application/json";

  const responseBody = typeof result.data === "string"
    ? result.data
    : JSON.stringify(result.data ?? null);

  return new Response(responseBody, { status: result.status, headers: responseHeaders });
}
