// The program's own local storage unit for timed alerts.
//
// While the program is online, every successful state sync copies the
// server's timed-alert plan (scheduled owner messages, subscription payment
// reminders, update-deadline reminders) into this local store. A timer in
// the app then fires each alert at its exact scheduled time — even if the
// program is offline at that moment — because the alert is already stored
// inside the program itself.

export type StoredAlert = {
  key: string;
  kind: "message" | "subscription" | "update";
  title: string;
  body: string;
  deliverAt: number;
  messageId: number | null;
};

export type AlertStore = {
  alerts: StoredAlert[];
  fired: string[];
};

const STORE_KEY = "brnmj-scheduled-alerts-v1";
const EMPTY: AlertStore = { alerts: [], fired: [] };

export function loadAlertStore(): AlertStore {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<AlertStore>;
    const alerts = Array.isArray(parsed.alerts)
      ? parsed.alerts.filter(
          (a): a is StoredAlert =>
            !!a &&
            typeof a.key === "string" &&
            typeof a.title === "string" &&
            typeof a.body === "string" &&
            typeof a.deliverAt === "number",
        )
      : [];
    const fired = Array.isArray(parsed.fired)
      ? parsed.fired.filter((k): k is string => typeof k === "string")
      : [];
    return { alerts, fired };
  } catch {
    return EMPTY;
  }
}

function saveAlertStore(store: AlertStore): void {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(store));
  } catch {
    // Storage full/blocked: alerts simply fall back to the online path.
  }
}

// Replace the stored plan with the server's latest plan. Fired marks are
// kept only for alerts still present in the plan, so a renewed subscription
// (new end date, new keys) starts its reminder schedule fresh.
export function syncAlertStore(
  prev: AlertStore,
  serverAlerts: StoredAlert[],
): AlertStore {
  const keys = new Set(serverAlerts.map((a) => a.key));
  const next: AlertStore = {
    alerts: [...serverAlerts].sort((a, b) => a.deliverAt - b.deliverAt),
    fired: prev.fired.filter((k) => keys.has(k)),
  };
  const same =
    JSON.stringify(next.alerts) === JSON.stringify(prev.alerts) &&
    JSON.stringify(next.fired) === JSON.stringify(prev.fired);
  if (!same) saveAlertStore(next);
  return same ? prev : next;
}

export function markAlertFired(prev: AlertStore, key: string): AlertStore {
  if (prev.fired.includes(key)) return prev;
  const next: AlertStore = { alerts: prev.alerts, fired: [...prev.fired, key] };
  saveAlertStore(next);
  return next;
}

// The earliest alert whose time has come and that has not been shown yet.
export function dueAlert(store: AlertStore, now: number): StoredAlert | null {
  const fired = new Set(store.fired);
  return (
    store.alerts.find((a) => a.deliverAt <= now && !fired.has(a.key)) ?? null
  );
}

// Same as dueAlert, but subscription payment reminders are held back
// unless the caller allows them: they may surface ONLY after login, inside
// the program, at the sales invoice (point of sale) — never on the login
// screen, the main interface, or any other page. A held-back subscription
// reminder does not block a later non-subscription alert behind it, and it
// is not marked fired, so it still appears once the user reaches the POS.
export function dueAlertGated(
  store: AlertStore,
  now: number,
  allowSubscription: boolean,
): StoredAlert | null {
  const fired = new Set(store.fired);
  return (
    store.alerts.find(
      (a) =>
        a.deliverAt <= now &&
        !fired.has(a.key) &&
        (allowSubscription || a.kind !== "subscription"),
    ) ?? null
  );
}

// Alerts still waiting for their time (for the inbox "stored alerts" list).
export function upcomingAlerts(
  store: AlertStore,
  now: number,
): StoredAlert[] {
  const fired = new Set(store.fired);
  return store.alerts.filter((a) => a.deliverAt > now && !fired.has(a.key));
}
