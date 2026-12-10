import { saleoQueryClient } from "./query-client";
import { isSaleoAndroidRuntime } from "./platform";
import { QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, Suspense, lazy, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./theme.css";

const App = lazy(() => import("./App").then((module) => ({ default: module.App })));

function AppBootstrap() {
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    let native = false;
    try { native = isSaleoAndroidRuntime(); } catch { native = false; }

    console.info("[SALEO_BOOT] bootstrap started", {
      native, href: window.location.href, userAgent: window.navigator.userAgent,
    });

    if (!native) {
      setReady(true);
      return () => { active = false; };
    }

    console.info("[SALEO_BOOT] loading local engine");
    void import("./local-engine/dispatcher")
      .then(({ initializeLocalEngine }) => initializeLocalEngine())
      .then(() => {
        console.info("[SALEO_BOOT] local SQLite engine ready");
        if (active) setReady(true);
      })
      .catch((reason: unknown) => {
        console.error("[SALEO_BOOT] local SQLite initialization failed", reason);
        if (!active) return;
        setError(reason instanceof Error ? reason.message : "تعذر تجهيز قاعدة بيانات SALEO المحلية");
      });

    return () => { active = false; };
  }, []);

  if (error) {
    return (
      <div dir="rtl" style={{ minHeight: "100vh", display: "grid", placeContent: "center", gap: 12, padding: 24, background: "#f6f7f9", color: "#1c2333", fontFamily: "system-ui, Tahoma, Arial, sans-serif", textAlign: "center" }}>
        <h1 style={{ fontSize: 22, fontWeight: 800 }}>تعذر تشغيل قاعدة بيانات SALEO</h1>
        <p style={{ maxWidth: 420, lineHeight: 1.8 }}>{error}</p>
        <button type="button" onClick={() => window.location.reload()} style={{ padding: "12px 18px", border: 0, borderRadius: 8, background: "#0b7a45", color: "#fff", fontWeight: 700 }}>إعادة المحاولة</button>
      </div>
    );
  }

  if (!ready) {
    return (
      <div dir="rtl" style={{ minHeight: "100vh", display: "grid", placeContent: "center", background: "#f6f7f9", color: "#1c2333", fontFamily: "system-ui, Tahoma, Arial, sans-serif", textAlign: "center" }}>
        <h1 style={{ fontSize: 24, fontWeight: 800 }}>SALEO — ساليو</h1>
        <p style={{ lineHeight: 1.8 }}>جارٍ تجهيز قاعدة البيانات المحلية...</p>
      </div>
    );
  }

  return (
    <Suspense fallback={<div dir="rtl" style={{ minHeight: "100vh", display: "grid", placeContent: "center" }}>جارٍ تحميل SALEO...</div>}>
      <App />
    </Suspense>
  );
}

const rootEl = document.querySelector<HTMLElement>("[data-saleo-root]");
if (!rootEl) throw new Error("missing generated space root element");

createRoot(rootEl).render(
  <StrictMode>
    <QueryClientProvider client={saleoQueryClient}>
      <div className="saleo-app-root" data-saleo-app-root><AppBootstrap /></div>
    </QueryClientProvider>
  </StrictMode>,
);
