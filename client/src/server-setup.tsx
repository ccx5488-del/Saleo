// First-run screen of the installed Android app: asks once for the
// central server address, tests it, saves it, and opens the program.
// Shown only inside the installed app when no server address is saved
// yet. This file exists ONLY in the installable-packaging copy.

import { useState } from "react";
import { SERVER_URL_KEY } from "./api";
import { SalesHttp } from "./native-http";

export function ServerSetupScreen() {
  const [url, setUrl] = useState("");
  const [status, setStatus] = useState("");
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);

  async function testConnection(target: string): Promise<boolean> {
    try {
      const res = await SalesHttp.request({
        url: `${target.replace(/\/+$/, "")}/health`,
        method: "GET",
      });
      return res.status === 200;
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
    <div
      dir="rtl"
      style={{
        minHeight: "100vh",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        background: "#f6f7f9",
        color: "#1c2333",
        fontFamily: "system-ui, Tahoma, Arial, sans-serif",
        padding: 20,
      }}
    >
      <div style={{ width: "100%", maxWidth: 480, background: "#fff", borderRadius: 16, padding: 24 }}>
        <h1 style={{ fontSize: 22, margin: "0 0 8px" }}>Saleo — ساليو</h1>
        <p style={{ fontSize: 15, lineHeight: 1.9, color: "#444", margin: "0 0 8px" }}>
          أهلاً بك في النسخة المستقلة من Saleo — ساليو. أدخل رابط الخادم مرة واحدة، وسيتذكره البرنامج
          على هذا التليفون.
        </p>
        <p style={{ fontSize: 14, lineHeight: 1.9, color: "#666", margin: "0 0 16px" }}>
          من أين تأخذ الرابط؟ بعد نشر خادم ساليو المستقل، ضع عنوانه هنا مرة واحدة.
        </p>
        <label style={{ display: "block", fontWeight: "bold", marginBottom: 6, fontSize: 15 }}>
          رابط الخادم
        </label>
        <input
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="https://..."
          inputMode="url"
          style={{
            width: "100%",
            padding: 12,
            fontSize: 16,
            border: "1px solid #c8ccd4",
            borderRadius: 8,
            direction: "ltr",
            textAlign: "left",
            boxSizing: "border-box",
          }}
        />
        <button
          type="button"
          onClick={onSave}
          disabled={busy}
          style={{
            width: "100%",
            marginTop: 16,
            padding: 13,
            fontSize: 16,
            fontWeight: "bold",
            background: "#0b7a45",
            color: "#fff",
            border: 0,
            borderRadius: 8,
            cursor: "pointer",
          }}
        >
          {busy ? "جارٍ الاختبار..." : "حفظ وفتح البرنامج"}
        </button>
        <button
          type="button"
          onClick={() => window.location.reload()}
          style={{
            width: "100%",
            marginTop: 10,
            padding: 11,
            fontSize: 14,
            background: "#e4e7ec",
            color: "#222",
            border: 0,
            borderRadius: 8,
            cursor: "pointer",
          }}
        >
          متابعة دون اتصال
        </button>
        <p style={{ marginTop: 14, fontSize: 15, minHeight: 24, color: ok ? "#0b7a45" : "#b3261e" }}>
          {status}
        </p>
      </div>
    </div>
  );
}
