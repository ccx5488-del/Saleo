import { saleoQueryClient } from "./query-client";
import { Capacitor } from "@capacitor/core";
import { ServerSetupScreen } from "./server-setup";
import { savedServerUrl } from "./api";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";

// PACKAGING NOTE (installed Android app only): on first launch the owner
// enters the central server address once. Until it is saved, show the
// setup screen instead of the program. On the web this changes nothing.
let needsSetup = false;
try {
  needsSetup = Capacitor.isNativePlatform() && !savedServerUrl();
} catch {
  needsSetup = false;
}

const rootEl = document.querySelector<HTMLElement>("[data-saleo-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={saleoQueryClient}>
      <div className="saleo-app-root" data-saleo-app-root>
        {needsSetup ? <ServerSetupScreen /> : <App />}
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
