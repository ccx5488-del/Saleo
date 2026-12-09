// First-run screen for the current Android build. A central server is still
// required; local embedded-server mode is not implemented in this build.

import { useState } from "react";
import { SERVER_URL_KEY } from "./api";
import { CapacitorHttp } from "@capacitor/core";

export function ServerSetupScreen() {
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);

  async function testConnection(target: string): Promise<boolean> {
    try {
      const res = await CapacitorHttp.get({
        url: `${target.replace(/\/+$/, "")}/health`,
        responseType: "json",
        connectTimeout: 10000,
        readTimeout: 15000,
      });
      return res.status === 200 && res.data?.ok === true;
    } catch {
      return false;
    }
  }

  async function onSave() {
    const target = url.trim().replace(/\/+$/, "");
    if (!target) {
      setStatus("اكتب رابط الخادم أولاً");
      setOk(false);
      return;
    }
    setBusy(true);
    setStatus("جارٍ اختبار الاتصال بالخادم...");
    const good = await testConnection(target);
    setBusy(false);
    if (!good) {
      setStatus("تعذر الوصول للخادم — تأكد من الرابط ومن الإنترنت");
      setOk(false);
      return;
    }
    try {
      localStorage.setItem(SERVER_URL_KEY, target);
    } catch {
      setStatus("تعذر حفظ الرابط على هذا الجهاز");
      setOk(false);
      return;
    }
    setStatus("تم الاتصال بالخادم — يُفتح البرنامج...");
    setOk(true);
    setTimeout(() => window.location.reload(), 800);
  }

  return (
    <div dir="rtl" style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "#f6f7f9", color: "#1c2333", fontFamily: "system-ui, Tahoma, Arial, sans-serif", padding: 20 }}>
      <div style={{ width: "100%", maxWidth: 480, background: "#fff", borderRadius: 16, padding: 24 }}>
        <h1 style={{ fontSize: 22, margin: "0 0 8px" }}>Saleo — ساليو</h1>
        <p style={{ fontSize: 15, lineHeight: 1.9, color: "#444", margin: "0 0 8px" }}>أهلاً بك في Saleo — ساليو.</p>
        <p style={{ fontSize: 14, lineHeight: 1.9, color: "#8a3b12", margin: "0 0 16px" }}>تنبيه: هذا الإصدار يحتاج إلى خادم مركزي. التشغيل المحلي الكامل دون إنترنت لم يُدمج في تطبيق Android بعد.</p>
        <label style={{ display: "block", fontWeight: "bold", marginBottom: 6, fontSize: 15 }}>رابط الخادم</label>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://..." inputMode="url" style={{ width: "100%", padding: 12, fontSize: 16, border: "1px solid #c8ccd4", borderRadius: 8, direction: "ltr", textAlign: "left", boxSizing: "border-box" }} />
        <button type="button" onClick={onSave} disabled={busy} style={{ width: "100%", marginTop: 16, padding: 13, fontSize: 16, fontWeight: "bold", background: "#0b7a45", color: "#fff", border: 0, borderRadius: 8, cursor: "pointer" }}>{busy ? "جارٍ الاختبار..." : "حفظ وفتح البرنامج"}</button>
        <p style={{ marginTop: 14, fontSize: 15, minHeight: 24, color: ok ? "#0b7a45" : "#b3261e" }}>{status}</p>
      </div>
    </div>
  );
}
