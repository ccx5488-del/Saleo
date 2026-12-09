import { saleoQueryClient } from "./query-client";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import "./theme.css";

const rootEl = document.querySelector<HTMLElement>("[data-saleo-root]");
if (!rootEl) {
  throw new Error("missing generated space root element");
}

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={saleoQueryClient}>
      <div className="saleo-app-root" data-saleo-app-root>
        <App />
      </div>
    </QueryClientProvider>
  </StrictMode>,
);
