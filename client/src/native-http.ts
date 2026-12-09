// Native HTTP bridge for the installed Android app.
//
// The WebView cannot call the central server directly: the browser's
// cross-origin rules block fetch() to another origin, and the server
// does not send CORS headers (it is designed to be embedded same-origin).
// So API calls go through this tiny native plugin instead: the Android
// side performs the HTTPS request itself (native requests are not
// subject to CORS) and returns the response to the web app.
//
// This file exists ONLY in the installable-packaging copy of the client.
// The web artifact itself is unchanged.

import { registerPlugin } from "@capacitor/core";

export type SalesHttpResult = {
  status: number;
  body: string;
  headers?: Record<string, string>;
};

export type SalesHttpPlugin = {
  request(options: {
    url: string;
    method: string;
    headers: Record<string, string>;
    body?: string;
  }): Promise<SalesHttpResult>;
};

export const SalesHttp = registerPlugin<SalesHttpPlugin>("SalesHttp");

// fetch() compatible with the SDK's action client: it only needs
// response.ok / .status / .json() / .text().
export async function nativeFetch(input: unknown, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : String((input as { url?: unknown })?.url ?? input);
  const headers: Record<string, string> = {};
  const rawHeaders = init?.headers as
    | Record<string, string>
    | [string, string][]
    | Headers
    | undefined;
  if (rawHeaders) {
    if (Array.isArray(rawHeaders)) {
      for (const [k, v] of rawHeaders) headers[k] = v;
    } else if (typeof (rawHeaders as Headers).forEach === "function") {
      (rawHeaders as Headers).forEach((v, k) => {
        headers[k] = v;
      });
    } else {
      Object.assign(headers, rawHeaders as Record<string, string>);
    }
  }
  const body = typeof init?.body === "string" ? init.body : undefined;
  const res = await SalesHttp.request({
    url,
    method: init?.method ?? "GET",
    headers,
    body,
  });
  const contentType =
    res.headers?.["content-type"] ?? res.headers?.["Content-Type"] ?? "application/json";
  return new Response(res.body, {
    status: res.status,
    headers: { "content-type": contentType },
  });
}
