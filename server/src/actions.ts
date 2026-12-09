import { defineAction, z, type ActionsModule, type Ctx } from "./runtime/sdk-compat";
import { createSessionToken } from "./security/session-token.mjs";
import { and, asc, desc, eq, gte, inArray, lte, sql } from "drizzle-orm";
import * as schema from "./schema";
import { hashPin, isHashedPin, verifyPin } from "./security/pin";

function dbOf(ctx: Ctx) {
  return ctx.db<typeof schema>();
}
type DB = ReturnType<typeof dbOf>;

/** Verify a credential and transparently upgrade legacy plaintext PINs. */
async function verifyUserPin(db: DB, user: typeof schema.users.$inferSelect, candidate: string): Promise<boolean> {
  if (!user.pin) return false;
  if (isHashedPin(user.pin)) return verifyPin(candidate, user.pin);
  if (user.pin !== candidate) return false;
  await db.update(schema.users).set({ pin: await hashPin(candidate) }).where(eq(schema.users.id, user.id));
  return true;
}

const TZ = "Africa/Cairo";

export function todayStr(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

function addDays(dateStr: string, days: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function addMonths(dateStr: string, months: number): string {
  const d = new Date(`${dateStr}T00:00:00`);
  d.setMonth(d.getMonth() + months);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function daysBetween(a: string, b: string): number {
  const da = new Date(`${a}T00:00:00`).getTime();
  const db = new Date(`${b}T00:00:00`).getTime();
  return Math.round((db - da) / 86400000);
}

// Epoch ms of a wall-clock time (default 09:00) on a YYYY-MM-DD date in the
// shop timezone. Scheduled alerts are delivered at this instant: the client
// stores them locally while online and fires them at this time even offline.
function cairoAt(dateStr: string, hour = 9): number {
  const [y = 1970, m = 1, d = 1] = dateStr.split("-").map(Number);
  const guess = Date.UTC(y, m - 1, d, hour, 0, 0);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: TZ,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(guess));
  const p: Record<string, string> = {};
  for (const part of parts) p[part.type] = part.value;
  const wallAsUtc = Date.UTC(
    Number(p.year ?? y),
    Number(p.month ?? m) - 1,
    Number(p.day ?? d),
    Number(p.hour ?? hour) % 24,
    Number(p.minute ?? 0),
    Number(p.second ?? 0),
  );
  return guess - (wallAsUtc - guess);
}

async function getMeta(db: DB, key: string): Promise<string | null> {
  const rows = await db
    .select()
    .from(schema.meta)
    .where(eq(schema.meta.key, key))
    .limit(1);
  return rows[0]?.value ?? null;
}

async function setMeta(db: DB, key: string, value: string): Promise<void> {
  await db
    .insert(schema.meta)
    .values({ key, value })
    .onConflictDoUpdate({ target: schema.meta.key, set: { value } });
}

async function logActivity(
  db: DB,
  actor: string,
  action: string,
  detail = "",
  shopId: number | null = null,
): Promise<void> {
  await db.insert(schema.activityLog).values({
    actor,
    action,
    detail,
    shopId,
    createdAt: Date.now(),
  });
}

// --- Owner session authentication ----------------------------------------
// login verifies the PIN once and issues an opaque session token, stored
// here. Every owner-only action must present that token, and requireOwner
// re-checks it on the server on every call: the token must exist, be
// unexpired, and belong to an active user whose role is "owner". A manager
// or cashier session — or a caller-supplied name claiming to be the owner —
// is rejected by the server itself, not merely hidden by the UI.
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

const ownerAuthField = {
  sessionToken: z.string().trim().min(1).max(128),
};


async function requireOwner(
  ctx: Ctx,
  token: string,
): Promise<typeof schema.users.$inferSelect> {
  const db = ctx.db<typeof schema>();
  const rows = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.token, token))
    .limit(1);
  const s = rows[0];
  if (!s || s.expiresAt <= Date.now()) {
    throw new Error("انتهت جلسة الدخول — سجّل الدخول من جديد كمالك للبرنامج");
  }
  const urows = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, s.userId))
    .limit(1);
  const u = urows[0];
  if (!u || u.active !== 1 || u.role !== "owner") {
    throw new Error("هذا الإجراء خاص بمالك البرنامج فقط");
  }
  return u;
}

// --- Shop tenancy -----------------------------------------------------------
// Every shop is one row in `subscribers`. A shop user belongs to exactly one
// shop (users.shop_id); the program owner belongs to none (shop_id NULL) and
// never touches shop data. Every shop action takes the caller's login
// session token, resolves his shop on the server, and scopes EVERY read and
// write to that shop alone — another shop's users, products, invoices, money
// and messages are never returned, counted or modified, whatever ids the
// caller passes in.
// Optional in the schema only because the client attaches the signed-in
// user's token to every call automatically; requireShopUser below still
// rejects any call whose token is missing, expired or not a shop user's —
// the scoping is enforced on the server either way.
const shopAuthField = {
  sessionToken: z.string().trim().max(128).optional().default(""),
};

type UserRow = typeof schema.users.$inferSelect;

async function userForToken(db: DB, token: string | undefined | null): Promise<UserRow | null> {
  if (!token) return null;
  const rows = await db
    .select()
    .from(schema.sessions)
    .where(eq(schema.sessions.token, token))
    .limit(1);
  const sess = rows[0];
  if (!sess || sess.expiresAt <= Date.now()) return null;
  const urows = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.id, sess.userId))
    .limit(1);
  const u = urows[0];
  if (!u || u.active !== 1) return null;
  return u;
}

async function requireShopUser(
  ctx: Ctx,
  token: string,
): Promise<{ user: UserRow; shopId: number }> {
  const db = ctx.db<typeof schema>();
  const u = await userForToken(db, token);
  if (!u) {
    throw new Error("انتهت جلسة الدخول — سجّل الدخول من جديد");
  }
  if (u.shopId === null) {
    throw new Error("حساب مالك البرنامج منفصل تماماً عن أي نشاط — هذا الإجراء خاص بمستخدمي الأنشطة");
  }
  return { user: u, shopId: u.shopId };
}

async function requireShopManager(
  ctx: Ctx,
  token: string,
): Promise<{ user: UserRow; shopId: number }> {
  const r = await requireShopUser(ctx, token);
  if (r.user.role !== "manager") {
    throw new Error("هذا الإجراء خاص بمدير المكان فقط");
  }
  return r;
}

async function shopSubscriber(db: DB, shopId: number) {
  const rows = await db
    .select()
    .from(schema.subscribers)
    .where(eq(schema.subscribers.id, shopId))
    .limit(1);
  return rows[0] ?? null;
}

// The shop's device-binding token, generating and persisting one on first
// use. A shop's login data (name + users) is served ONLY to a caller that
// presents this token: shop ids are sequential and public knowledge must
// never be enough for a stranger to enumerate another shop's name/users.
async function ensureShopAccessToken(
  db: DB,
  shop: typeof schema.subscribers.$inferSelect,
): Promise<string> {
  if (shop.accessToken) return shop.accessToken;
  const token = createSessionToken();
  await db
    .update(schema.subscribers)
    .set({ accessToken: token })
    .where(eq(schema.subscribers.id, shop.id));
  return token;
}

// Per-shop settings live in meta under a `key:<shopId>` name. The owner's
// own (self) shop predates per-shop keys, so its legacy unprefixed key is
// read as a fallback — for that shop only, never for any other shop.
async function getShopMeta(db: DB, shopId: number, key: string): Promise<string | null> {
  const v = await getMeta(db, `${key}:${shopId}`);
  if (v !== null) return v;
  const self = await selfSubscriber(db);
  if (self && self.id === shopId) return getMeta(db, key);
  return null;
}

async function setShopMeta(db: DB, shopId: number, key: string, value: string): Promise<void> {
  await setMeta(db, `${key}:${shopId}`, value);
}

// --- Business types -------------------------------------------------------
// The shop's business type is chosen by the client himself (at first-run
// setup, and later by the place manager from his own settings). Each type
// tailors the workspace on the client: every section shows only what
// belongs to that business (pharmacy: active ingredient, alternatives,
// health record, pharmacy discount; electronics: warranty tracking;
// supermarket/bookstore: expiry alerts; clothing: size/color; …).
// The picker list is deliberately exhaustive — every trade or service
// that can run on a cashier is listed, each with its own fields, ready
// categories and unit on the client. Anything still missing is covered by
// «نشاط آخر»: the client writes his own field's name (stored as the
// business type itself) and configures its fields from his settings
// (setCustomProfile), so no shop is ever left without its field.
export const BUSINESS_TYPE_VALUES = [
  "إلكترونيات وأجهزة وموبايلات",
  "إكسسوارات موبايل",
  "قطع غيار موبايل وصيانة",
  "سوبر ماركت وبقالة",
  "صيدلية",
  "صيدلية بيطرية",
  "ملابس وأحذية",
  "أحذية وشنط",
  "مكتبة وقرطاسية",
  "مطعم وكافيه",
  "مطعم سمك",
  "مطعم مشويات",
  "مطعم فول وطعمية",
  "مطعم وجبات سريعة",
  "كافيه",
  "مخبز وحلويات",
  "نشاط آيس كريم",
  "جزارة ولحوم",
  "خضار وفاكهة",
  "عطارة وأعشاب",
  "نشاط عسل ومنتجات طبيعية",
  "عطور ومستحضرات تجميل",
  "ذهب ومجوهرات",
  "فضيات وتحف",
  "قطع غيار سيارات",
  "كاوتش وبطاريات سيارات",
  "حدايد وبويات وعدد",
  "أدوات سباكة وكهرباء",
  "أثاث ومفروشات",
  "سجاد وستائر",
  "ألوميتال ومطابخ",
  "سيراميك وأدوات صحية",
  "زجاج ومرايات",
  "ألعاب أطفال",
  "أدوات رياضية",
  "ألبان وأجبان",
  "أسماك",
  "منظفات",
  "ورقيات ومناديل",
  "ساعات ونظارات",
  "أدوات منزلية وكهربائية",
  "محمصات ومكسرات",
  "أعلاف ودواجن",
  "نشاط حلاقة وتجميل",
  "مغسلة ملابس",
  "نشاط عصير",
  "كشك",
  "نشاط ورد وهدايا",
  "مستلزمات حيوانات أليفة",
  "أدوات صيد ورحلات",
  "دراجات وموتوسيكلات",
  "بلاستيكات وخردوات",
  "نشاط تصوير وطباعة",
  "صيانة أجهزة وورشة",
  "بلايستيشن وإنترنت كافيه",
  "أقمشة ومستلزمات خياطة",
  "مصنع أغذية",
  "مصنع ألبان",
  "مصنع ملابس",
  "مصنع أسمدة وكيماويات",
  "مصنع بلاستيك",
  "مصنع أثاث",
  "مصنع أدوية",
  "مصنع ورق وكرتون",
  "مصنع حديد ومعادن",
  "أخرى",
] as const;

// A shop whose field is not in the list stores its own written name as the
// business type, plus the fields it chose for itself here: which specialty
// fields show (warranty / expiry / active ingredient / customer health
// record), its variant-field label, and its own ready categories.
const CUSTOM_PROFILE_KEY = "customProfile";

type CustomProfile = {
  warranty: boolean;
  expiry: boolean;
  activeIngredient: boolean;
  health: boolean;
  variantLabel: string;
  details: string[];
  categories: string[];
};

const DEFAULT_CUSTOM_PROFILE: CustomProfile = {
  warranty: false,
  expiry: false,
  activeIngredient: false,
  health: false,
  variantLabel: "",
  details: [],
  categories: [],
};

async function getCustomProfile(db: DB, shopId?: number): Promise<CustomProfile> {
  try {
    const raw =
      shopId !== undefined
        ? await getShopMeta(db, shopId, CUSTOM_PROFILE_KEY)
        : await getMeta(db, CUSTOM_PROFILE_KEY);
    if (!raw) return DEFAULT_CUSTOM_PROFILE;
    const p = JSON.parse(raw) as Partial<CustomProfile>;
    return {
      warranty: p.warranty === true,
      expiry: p.expiry === true,
      activeIngredient: p.activeIngredient === true,
      health: p.health === true,
      variantLabel: typeof p.variantLabel === "string" ? p.variantLabel : "",
      details: Array.isArray(p.details)
        ? p.details.filter((c): c is string => typeof c === "string").slice(0, 3)
        : [],
      categories: Array.isArray(p.categories)
        ? p.categories.filter((c): c is string => typeof c === "string")
        : [],
    };
  } catch {
    return DEFAULT_CUSTOM_PROFILE;
  }
}

// --- Owner secret access code ---------------------------------------------
// The owner-password setup screen is never shown publicly. It can only be
// summoned from the login screen by entering a secret access code that the
// owner sets himself, from inside his own area, after signing in with his
// current password. There is NO default code: until the owner sets one, no
// code verifies and the setup screen cannot be reached by anyone. Only a
// salted hash of the code is stored (in meta) — the code itself never
// appears in any screen, message or log.
const ACCESS_CODE_HASH_KEY = "ownerAccessCodeHash";
const ACCESS_CODE_FAILS_KEY = "ownerAccessCodeFails";
const ACCESS_CODE_MAX_FAILS = 5;
const ACCESS_CODE_LOCK_MS = 15 * 60 * 1000;

async function sha256Hex(text: string): Promise<string> {
  const c = globalThis.crypto;
  if (c && typeof c.subtle?.digest === "function") {
    const buf = await c.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(text),
    );
    return Array.from(new Uint8Array(buf), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
  }
  // Fallback (non-cryptographic) — still keeps the raw code out of storage.
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 =
    Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^
    Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 =
    Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^
    Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (
    (h2 >>> 0).toString(16).padStart(8, "0") +
    (h1 >>> 0).toString(16).padStart(8, "0")
  );
}

async function accessCodeHash(code: string): Promise<string> {
  return sha256Hex(`owner-access-code:${code}`);
}

async function ownerAccessCodeSet(db: DB): Promise<boolean> {
  return (await getMeta(db, ACCESS_CODE_HASH_KEY)) !== null;
}

// Verifies a candidate access code. Returns only true/false — never a
// reason — so a wrong code is rejected silently with no hint. Failed
// attempts are counted server-side; after ACCESS_CODE_MAX_FAILS failures
// the check locks for a while (still answering plain false).
async function verifyAccessCode(db: DB, code: string): Promise<boolean> {
  const stored = await getMeta(db, ACCESS_CODE_HASH_KEY);
  if (!stored) return false;
  let fails = { count: 0, lockedUntil: 0 };
  try {
    const raw = await getMeta(db, ACCESS_CODE_FAILS_KEY);
    if (raw) fails = JSON.parse(raw) as { count: number; lockedUntil: number };
  } catch {
    fails = { count: 0, lockedUntil: 0 };
  }
  const now = Date.now();
  if (fails.lockedUntil > now) return false;
  const ok = (await accessCodeHash(code)) === stored;
  if (ok) {
    if (fails.count !== 0 || fails.lockedUntil !== 0) {
      await setMeta(
        db,
        ACCESS_CODE_FAILS_KEY,
        JSON.stringify({ count: 0, lockedUntil: 0 }),
      );
    }
    return true;
  }
  const count = fails.count + 1;
  const locked = count >= ACCESS_CODE_MAX_FAILS;
  await setMeta(
    db,
    ACCESS_CODE_FAILS_KEY,
    JSON.stringify({
      count: locked ? 0 : count,
      lockedUntil: locked ? now + ACCESS_CODE_LOCK_MS : 0,
    }),
  );
  return false;
}

const DEFAULT_FEATURES: { key: string; label: string }[] = [
  { key: "pos", label: "نقطة البيع" },
  { key: "purchases", label: "المشتريات وطباعة الباركود" },
  { key: "inventory", label: "الجرد وتسوية المخزون" },
  { key: "customers", label: "العملاء ونقاط الولاء" },
  { key: "warranties", label: "متابعة الضمان" },
  { key: "expiry_alerts", label: "تنبيهات صلاحية المنتجات" },
  { key: "quick_sale", label: "وضع البيع السريع" },
  { key: "reports", label: "التقارير والرسوم البيانية" },
  { key: "credit_sales", label: "البيع الآجل والتقسيط والتحصيل" },
  { key: "branches", label: "الفروع والتحويلات بين الفرع والمخزون العام" },
  { key: "team", label: "فريق العمل: الحضور والرواتب والمهام" },
  { key: "customer_history", label: "السجل الصحي للعملاء وتنبيهات الموانع" },
];

async function ensureFeatures(db: DB): Promise<void> {
  const existing = await db.select().from(schema.featureFlags);
  const have = new Set(existing.map((f) => f.key));
  for (const f of DEFAULT_FEATURES) {
    if (!have.has(f.key)) {
      await db
        .insert(schema.featureFlags)
        .values({ key: f.key, label: f.label, enabled: 1, draftEnabled: null });
    }
  }
}

async function getVatRate(db: DB, shopId?: number): Promise<number> {
  const raw =
    shopId !== undefined
      ? await getShopMeta(db, shopId, "vatRate")
      : await getMeta(db, "vatRate");
  const n = raw === null ? 0 : Number(raw);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : 0;
}

async function selfSubscriber(db: DB) {
  const rows = await db
    .select()
    .from(schema.subscribers)
    .where(eq(schema.subscribers.isSelf, 1))
    .limit(1);
  return rows[0] ?? null;
}

// Public display names: the program owner's personal name is never shown to
// anyone else — he appears only as «صاحب البرنامج» — and the place manager
// appears only as «مدير المكان», with no personal name, on every screen,
// message, notification and receipt a manager, cashier or subscriber can
// see. Only cashiers carry a personal name: their shift name. Stored rows
// keep the real actor name; every read surface maps names through this.
export const OWNER_LABEL = "صاحب البرنامج";
export const MANAGER_LABEL = "مدير المكان";

export function roleDisplayName(u: {
  name: string;
  role: string;
  shiftName: string | null;
}): string {
  if (u.role === "owner") return OWNER_LABEL;
  if (u.role === "manager") return MANAGER_LABEL;
  return u.shiftName ?? u.name;
}

async function publicNameMask(db: DB, shopId?: number): Promise<(name: string) => string> {
  const rows =
    shopId !== undefined
      ? await db
          .select()
          .from(schema.users)
          .where(
            sql`${schema.users.shopId} = ${shopId} OR ${schema.users.role} = 'owner'`,
          )
      : await db.select().from(schema.users);
  const map = new Map<string, string>();
  for (const u of rows) {
    const label =
      u.role === "owner"
        ? OWNER_LABEL
        : u.role === "manager"
          ? MANAGER_LABEL
          : null;
    if (label) {
      map.set(u.name, label);
      if (u.shiftName) map.set(u.shiftName, label);
    }
  }
  return (name: string) => map.get(name) ?? name;
}

function subView(
  s: typeof schema.subscribers.$inferSelect,
  today: string,
) {
  const daysLeft = daysBetween(today, s.endDate);
  let status = s.status as string;
  if (status !== "frozen" && daysLeft < 0) status = "expired";
  return {
    id: s.id,
    shopName: s.shopName,
    managerName: s.managerName,
    phone: s.phone,
    businessType: s.businessType,
    status,
    storedStatus: s.status,
    isSelf: s.isSelf === 1,
    startDate: s.startDate,
    endDate: s.endDate,
    daysLeft,
    pricePerMonth: s.pricePerMonth,
  };
}

const okResponse = z.object({ ok: z.literal(true) });
type Ok = z.infer<typeof okResponse>;

const roleEnum = z.enum(["owner", "manager", "cashier"]);

const subShape = z.object({
  id: z.number(),
  shopName: z.string(),
  managerName: z.string(),
  phone: z.string(),
  businessType: z.string(),
  status: z.string(),
  storedStatus: z.string(),
  isSelf: z.boolean(),
  startDate: z.string(),
  endDate: z.string(),
  daysLeft: z.number(),
  pricePerMonth: z.number(),
});

const stateResponse = z.object({
  setupDone: z.boolean(),
  // NO shop directory is ever exposed — not even names. A signed-out
  // caller learns nothing about any shop: the login screen offers a
  // brand-new client only «تسجيل نشاط جديد», and a returning
  // client reaches ONLY the shop his own device saved (its id in the
  // device's local storage), whose users load via listShopUsers for that
  // one shop alone. Other shops' names, users and data never leave the
  // server for a visitor.
  // The single central owner's user id, so the hidden owner entry on the
  // login screen can offer his login without listing any shop's users.
  ownerUserId: z.number().nullable(),
  // The shop the current session belongs to (null when signed out or when
  // the caller is the program owner, who belongs to no shop).
  myShopId: z.number().nullable(),
  // Whether the single central owner account exists on the server, i.e.
  // the owner's password has been set (once, centrally). Shop setup never
  // creates it; until it is set, the login/setup screens offer the
  // one-time owner-password setup instead of an owner login entry.
  ownerPasswordSet: z.boolean(),
  // Whether the owner has set his secret access code (hash only — the code
  // itself is never returned). Until he does, the hidden owner-password
  // setup cannot be summoned from any login screen by anyone.
  ownerAccessCodeSet: z.boolean(),
  // The self-configured fields of a «نشاط آخر» shop (its own written field
  // name is the businessType). Built-in types ignore this and use their
  // own built-in profile.
  customProfile: z.object({
    warranty: z.boolean(),
    expiry: z.boolean(),
    activeIngredient: z.boolean(),
    health: z.boolean(),
    variantLabel: z.string(),
    details: z.array(z.string()),
    categories: z.array(z.string()),
  }),
  shopName: z.string(),
  businessType: z.string(),
  vatRate: z.number(),
  installedVersion: z.string(),
  users: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      role: z.string(),
      shiftName: z.string().nullable(),
    }),
  ),
  today: z.string(),
  dayOpen: z.boolean(),
  dayOpenedBy: z.string().nullable(),
  selfSubscription: subShape.nullable(),
  latestRelease: z
    .object({
      id: z.number(),
      version: z.string(),
      notes: z.string(),
      graceDays: z.number(),
      price: z.number(),
      publishedAt: z.number(),
      deadline: z.string(),
      daysLeft: z.number(),
      overdue: z.boolean(),
    })
    .nullable(),
  features: z.array(
    z.object({ key: z.string(), label: z.string(), enabled: z.boolean() }),
  ),
  unreadMessages: z.number(),
  pendingPopup: z
    .object({ id: z.number(), title: z.string(), body: z.string() })
    .nullable(),
  // The timed-alert plan for this installation: every alert the program must
  // show at a specific time (scheduled owner messages, subscription payment
  // reminders at 7/3/1/0 days, update-deadline reminders). The client copies
  // this plan into its own local storage on every successful sync and fires
  // each alert at its deliverAt even if it is offline at that moment.
  scheduledAlerts: z.array(
    z.object({
      key: z.string(),
      kind: z.enum(["message", "subscription", "update"]),
      title: z.string(),
      body: z.string(),
      deliverAt: z.number(),
      messageId: z.number().nullable(),
    }),
  ),
});
type StateOut = z.infer<typeof stateResponse>;

async function buildState(db: DB, sessionToken?: string): Promise<StateOut> {
  const today = todayStr();
  await ensureFeatures(db);
  const installedVersion = (await getMeta(db, "installedVersion")) ?? "1.0.0";
  // Who is calling? A valid session token scopes the whole state to that
  // user's shop alone. No token (the public login screen) — or the program
  // owner, who belongs to no shop — gets the public state: platform info
  // only, with NO shop directory and NO shop's name, users, day,
  // subscription, messages or settings inside it.
  const caller = sessionToken ? await userForToken(db, sessionToken) : null;
  const myShopId =
    caller && caller.role !== "owner" ? caller.shopId : null;
  const shop = myShopId !== null ? await shopSubscriber(db, myShopId) : null;
  const shopName = shop?.shopName ?? "";
  const businessType = shop?.businessType ?? "أخرى";
  const ownerRows = await db
    .select()
    .from(schema.users)
    .where(eq(schema.users.role, "owner"))
    .limit(1);
  const shopRows = await db
    .select()
    .from(schema.subscribers)
    .orderBy(asc(schema.subscribers.id));
  const userRows = shop
    ? await db
        .select()
        .from(schema.users)
        .where(
          and(
            eq(schema.users.shopId, shop.id),
            eq(schema.users.active, 1),
          ),
        )
        .orderBy(asc(schema.users.id))
    : [];
  const dayRows = shop
    ? await db
        .select()
        .from(schema.daySessions)
        .where(
          and(
            eq(schema.daySessions.shopId, shop.id),
            eq(schema.daySessions.date, today),
            eq(schema.daySessions.status, "open"),
          ),
        )
        .limit(1)
    : [];
  const self = shop;
  const relRows = await db
    .select()
    .from(schema.releases)
    .orderBy(desc(schema.releases.id))
    .limit(1);
  const rel = relRows[0];
  let latestRelease: StateOut["latestRelease"] = null;
  if (rel && rel.version !== installedVersion) {
    const publishedDate = todayStr(new Date(rel.publishedAt));
    const deadline = addDays(publishedDate, rel.graceDays);
    const daysLeft = daysBetween(today, deadline);
    latestRelease = {
      id: rel.id,
      version: rel.version,
      notes: rel.notes,
      graceDays: rel.graceDays,
      price: rel.price,
      publishedAt: rel.publishedAt,
      deadline,
      daysLeft,
      overdue: daysLeft < 0,
    };
  }
  const flagRows = await db.select().from(schema.featureFlags);
  const now = Date.now();
  const isDue = (deliverAt: number | null) =>
    deliverAt === null || deliverAt <= now;
  let pendingPopup: StateOut["pendingPopup"] = null;
  let unread = 0;
  const scheduledAlerts: StateOut["scheduledAlerts"] = [];
  if (self) {
    const msgs = await db
      .select()
      .from(schema.messages)
      .where(
        sql`${schema.messages.subscriberId} IS NULL OR ${schema.messages.subscriberId} = ${self.id}`,
      )
      .orderBy(desc(schema.messages.id));
    // A scheduled message counts (badge + popup) only once its time comes.
    unread = msgs.filter((m) => m.isRead === 0 && isDue(m.deliverAt)).length;
    const pop = msgs.find(
      (m) => m.kind === "popup" && m.isRead === 0 && isDue(m.deliverAt),
    );
    if (pop) pendingPopup = { id: pop.id, title: pop.title, body: pop.body };
    // Scheduled owner messages join the local timed-alert plan.
    for (const m of msgs) {
      if (m.isRead === 0 && m.deliverAt !== null) {
        scheduledAlerts.push({
          key: `msg-${m.id}`,
          kind: "message",
          title: m.title,
          body: m.body,
          deliverAt: m.deliverAt,
          messageId: m.id,
        });
      }
    }
    // Subscription payment reminders: 7, 3 and 1 days before the end date,
    // on the end date itself, and the morning after expiry — each at 09:00.
    if (self.status !== "frozen") {
      const sv = subView(self, today);
      const dayWord = (n: number) =>
        n === 1 ? "يوم واحد" : n === 2 ? "يومان" : `${n} أيام`;
      for (const d of [7, 3, 1, 0, -1]) {
        const date = addDays(self.endDate, -d);
        // The subscription message always comes from «الإدارة» alone —
        // never in the name of the shop or of any business field/domain,
        // and neither name appears anywhere in its text.
        const body =
          d > 0
            ? `من الإدارة: اشتراكك ينتهي في ${self.endDate} — متبقي ${dayWord(d)}. قيمة الاشتراك ${sv.pricePerMonth} ج.م شهرياً. جدّد الاشتراك قبل الانتهاء حتى لا يتوقف البرنامج.`
            : d === 0
              ? `من الإدارة: اشتراكك ينتهي اليوم (${self.endDate}). قيمة الاشتراك ${sv.pricePerMonth} ج.م شهرياً. جدّد الاشتراك اليوم حتى لا يتوقف البرنامج غداً.`
              : `من الإدارة: انتهى اشتراكك في ${self.endDate}. قيمة الاشتراك ${sv.pricePerMonth} ج.م شهرياً. ادفع الاشتراك ليُعاد تفعيل البرنامج فوراً.`;
        scheduledAlerts.push({
          key: `sub-${self.id}-${self.endDate}-${d}`,
          kind: "subscription",
          title: "تنبيه دفع الاشتراك — من الإدارة",
          body,
          deliverAt: cairoAt(date),
          messageId: null,
        });
      }
    }
  }
  // Update-deadline reminders for a pending release: the day before the
  // deadline and on the deadline day itself, at 09:00.
  if (latestRelease) {
    const priceNote =
      latestRelease.price > 0
        ? ` سعر التحديث ${latestRelease.price} ج.م.`
        : "";
    scheduledAlerts.push({
      key: `upd-${latestRelease.id}-remind`,
      kind: "update",
      title: "تذكير: مهلة التحديث تقترب",
      body: `يوجد تحديث منشور (الإصدار ${latestRelease.version}) وآخر مهلة لتثبيته غداً (${latestRelease.deadline}).${priceNote} حدّث من زر «تحديث الآن من الإنترنت» حتى لا يتوقف البرنامج بعد انتهاء المهلة.`,
      deliverAt: cairoAt(addDays(latestRelease.deadline, -1)),
      messageId: null,
    });
    scheduledAlerts.push({
      key: `upd-${latestRelease.id}-due`,
      kind: "update",
      title: "اليوم آخر مهلة للتحديث",
      body: `اليوم (${latestRelease.deadline}) آخر مهلة لتثبيت تحديث الإصدار ${latestRelease.version}.${priceNote} حدّث الآن من زر «تحديث الآن من الإنترنت» حتى لا يتوقف البرنامج.`,
      deliverAt: cairoAt(latestRelease.deadline),
      messageId: null,
    });
  }
  // The timed-alert plan belongs to a shop: a signed-out caller (or the
  // owner, who has no shop) gets an empty plan, so no shop's reminders or
  // messages can ever leak into another device/shop's local alert store.
  if (!shop) scheduledAlerts.length = 0;
  scheduledAlerts.sort((a, b) => a.deliverAt - b.deliverAt);
  return {
    // "Setup done" now means at least one shop exists on the server. A new
    // device never lands inside anyone's shop and never sees any shop's
    // name: the login screen offers it only «تسجيل نشاط جديد»
    // registration, and a device enters only the shop IT saved for itself,
    // after its own login.
    setupDone: shopRows.length > 0,
    ownerUserId: ownerRows[0]?.id ?? null,
    myShopId: shop ? shop.id : null,
    ownerPasswordSet: !!ownerRows[0],
    ownerAccessCodeSet: await ownerAccessCodeSet(db),
    customProfile: shop
      ? await getCustomProfile(db, shop.id)
      : DEFAULT_CUSTOM_PROFILE,
    shopName,
    businessType,
    vatRate: shop ? await getVatRate(db, shop.id) : 0,
    installedVersion,
    users: userRows.map((u) => ({
      id: u.id,
      name: roleDisplayName(u),
      role: u.role,
      shiftName: u.role === "cashier" ? u.shiftName : null,
    })),
    today,
    dayOpen: !!dayRows[0],
    dayOpenedBy: dayRows[0]
      ? (await publicNameMask(db, shop?.id))(dayRows[0].openedBy)
      : null,
    selfSubscription: self ? subView(self, today) : null,
    latestRelease,
    features: flagRows.map((f) => ({
      key: f.key,
      label: f.label,
      enabled: f.enabled === 1,
    })),
    unreadMessages: unread,
    pendingPopup,
    scheduledAlerts,
  };
}

export const Actions = {
  getState: defineAction({
    description: "Returns the server state. With a valid shop session token it is that shop's own state alone (its users, day, subscription, messages, settings); without one it is the public state: platform info only — NO shop directory, NO shop names, and NO shop's users or data, so a new visitor can never see another client's shop.",
    request: z.object({
      sessionToken: z.string().trim().max(128).optional().default(""),
    }),
    response: stateResponse,
    async handler(ctx, args): Promise<StateOut> {
      return buildState(ctx.db<typeof schema>(), args.sessionToken || undefined);
    },
  }),

  setup: defineAction({
    description: "First-run shop setup for a new installation: creates the place manager account (and optionally a first cashier), the shop profile and a 7-day free trial subscription. It NEVER creates a program-owner account or an owner password — the owner is one central account on the server, set up only through setupOwnerPassword.",
    request: z.object({
      shopName: z.string().trim().min(1).max(80),
      businessType: z.string().trim().min(1).max(40),
      managerName: z.string().trim().min(1).max(60),
      managerPin: z.string().trim().min(4).max(12),
      cashierName: z.string().trim().max(60).default(""),
      cashierPin: z.string().trim().max(12).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const db = ctx.db<typeof schema>();
      // Shop setup runs once per installation, and the owner account is
      // never part of it: no owner row and no owner password can come out
      // of this action, whatever the caller sends.
      const self = await selfSubscriber(db);
      if (self) throw new Error("تم إعداد هذا النشاط من قبل");
      // The type is either one of the listed fields or the client's own
      // written field («نشاط آخر») — any real name is accepted; the client
      // configures a custom field's own fields later from his settings.
      if (args.businessType.trim().length < 2) {
        throw new Error("اختر نوع النشاط من القائمة أو اكتب نشاطك بنفسك");
      }
      if (args.cashierName && args.cashierPin.length < 4) {
        throw new Error(
          "اكتب الرقم السري للكاشير (4 أحرف على الأقل) أو اترك اسم الكاشير فارغاً",
        );
      }
      const now = Date.now();
      const today = todayStr();
      const sub = await db
        .insert(schema.subscribers)
        .values({
          shopName: args.shopName,
          managerName: args.managerName,
          businessType: args.businessType,
          status: "trial",
          isSelf: 1,
          accessToken: createSessionToken(),
          startDate: today,
          endDate: addDays(today, 7),
          pricePerMonth: 70,
          createdAt: now,
        })
        .returning({ id: schema.subscribers.id });
      const shopId = sub[0]?.id ?? 0;
      const newUsers: {
        name: string;
        pin: string;
        role: "manager" | "cashier";
        shopId: number;
        createdAt: number;
      }[] = [
        {
          name: args.managerName,
          pin: await hashPin(args.managerPin),
          role: "manager",
          shopId,
          createdAt: now,
        },
      ];
      if (args.cashierName) {
        newUsers.push({
          name: args.cashierName,
          pin: await hashPin(args.cashierPin),
          role: "cashier",
          shopId,
          createdAt: now,
        });
      }
      await db.insert(schema.users).values(newUsers);
      await setMeta(db, "shopName", args.shopName);
      await setMeta(db, "businessType", args.businessType);
      await setMeta(db, "installedVersion", "1.0.0");
      await ensureFeatures(db);
      await logActivity(db, args.managerName, "إعداد البرنامج", args.shopName, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  registerShop: defineAction({
    description: "Public self-registration of a brand-new shop from the login screen («تسجيل نشاط جديد»): the client himself picks his business type (main heading → sub-type, or his own written field), writes his shop name, his place-manager name and his OWN password, and optionally a first cashier. Creates a fully independent shop — its own subscriber record (7-day free trial), its own manager/cashier users and its own empty data space, isolated from the program owner and from every other shop — and signs the new manager straight into his own shop. It never creates or touches a program-owner account.",
    request: z.object({
      shopName: z.string().trim().min(1).max(80),
      businessType: z.string().trim().min(1).max(60),
      managerName: z.string().trim().min(1).max(60),
      managerPin: z.string().trim().min(4).max(12),
      confirmPin: z.string().trim().min(4).max(12),
      phone: z.string().trim().max(20).default(""),
      cashierName: z.string().trim().max(60).default(""),
      cashierPin: z.string().trim().max(12).default(""),
    }),
    response: z.object({
      shopId: z.number(),
      // The new shop's device-binding token: the registering device stores
      // it beside the shop id and presents it to listShopUsers on every
      // later open, so only THIS shop's own devices can load its login.
      shopAccessToken: z.string(),
      sessionToken: z.string(),
      user: z.object({
        id: z.number(),
        name: z.string(),
        role: z.string(),
        shiftName: z.string().nullable(),
      }),
      today: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      if (args.businessType.trim().length < 2) {
        throw new Error("اختر نوع النشاط من القائمة أو اكتب نشاطك بنفسك");
      }
      if (args.managerPin !== args.confirmPin) {
        throw new Error("تأكيد كلمة السر غير مطابق لكلمة السر");
      }
      if (args.cashierName && args.cashierPin.length < 4) {
        throw new Error(
          "اكتب الرقم السري للكاشير (4 أحرف على الأقل) أو اترك اسم الكاشير فارغاً",
        );
      }
      const now = Date.now();
      const today = todayStr();
      // The very first shop ever registered on a fresh server becomes the
      // owner's own (self) shop; every later registration is a client shop.
      const existing = await db
        .select({ c: sql<number>`count(*)` })
        .from(schema.subscribers);
      const isFirst = (existing[0]?.c ?? 0) === 0;
      const shopAccessToken = createSessionToken();
      const sub = await db
        .insert(schema.subscribers)
        .values({
          shopName: args.shopName,
          managerName: args.managerName,
          phone: args.phone,
          businessType: args.businessType,
          status: "trial",
          isSelf: isFirst ? 1 : 0,
          accessToken: shopAccessToken,
          startDate: today,
          endDate: addDays(today, 7),
          pricePerMonth: 70,
          createdAt: now,
        })
        .returning({ id: schema.subscribers.id });
      const shopId = sub[0]?.id ?? 0;
      const mgr = await db
        .insert(schema.users)
        .values({
          name: args.managerName,
          pin: await hashPin(args.managerPin),
          role: "manager",
          shopId,
          createdAt: now,
        })
        .returning({ id: schema.users.id });
      const managerId = mgr[0]?.id ?? 0;
      if (args.cashierName) {
        await db.insert(schema.users).values({
          name: args.cashierName,
          pin: await hashPin(args.cashierPin),
          role: "cashier",
          shopId,
          createdAt: now,
        });
      }
      if (isFirst) {
        await setMeta(db, "shopName", args.shopName);
        await setMeta(db, "businessType", args.businessType);
        await setMeta(db, "installedVersion", "1.0.0");
      }
      await ensureFeatures(db);
      // The new manager is signed straight into HIS OWN shop only.
      const sessionToken = createSessionToken();
      await db.insert(schema.sessions).values({
        token: sessionToken,
        userId: managerId,
        createdAt: now,
        expiresAt: now + SESSION_TTL_MS,
      });
      await db.insert(schema.daySessions).values({
        shopId,
        date: today,
        openedBy: args.managerName,
        openedAt: now,
        status: "open",
      });
      await logActivity(
        db,
        args.managerName,
        "تسجيل نشاط جديد",
        `${args.shopName} — ${args.businessType} (تجريبي 7 أيام)`,
        shopId,
      );
      ctx.invalidateQueries();
      return {
        shopId,
        shopAccessToken,
        sessionToken,
        user: {
          id: managerId,
          name: MANAGER_LABEL,
          role: "manager",
          shiftName: null,
        },
        today,
      };
    },
  }),

  listShopUsers: defineAction({
    description: "Login data for the ONE shop this device is bound to: the caller must present that shop's unguessable device-binding token (issued to the shop's own device at registration, or re-issued via bindShopDevice after a PIN proof) together with the shop id the device saved. A bare shop id — sequential and guessable — is NEVER enough: without the matching token the call is rejected and no shop name or user leaves the server. On success it returns that shop's name, its own active users (public display names only — the manager is «مدير المكان», only cashiers carry a shift name) and its own day status. There is no shop directory anywhere.",
    request: z.object({
      shopId: z.number().int().positive(),
      accessToken: z.string().trim().max(128).default(""),
    }),
    response: z.object({
      shopName: z.string(),
      businessType: z.string(),
      users: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          role: z.string(),
          shiftName: z.string().nullable(),
        }),
      ),
      dayOpen: z.boolean(),
      dayOpenedBy: z.string().nullable(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const shop = await shopSubscriber(db, args.shopId);
      // One identical refusal for a missing shop and for a missing/wrong
      // binding token, so the response never confirms a shop exists.
      if (!shop || !shop.accessToken || args.accessToken !== shop.accessToken) {
        throw new Error("هذا الجهاز غير مرتبط بهذا النشاط");
      }
      const today = todayStr();
      const rows = await db
        .select()
        .from(schema.users)
        .where(
          and(
            eq(schema.users.shopId, shop.id),
            eq(schema.users.active, 1),
          ),
        )
        .orderBy(asc(schema.users.id));
      const dayRows = await db
        .select()
        .from(schema.daySessions)
        .where(
          and(
            eq(schema.daySessions.shopId, shop.id),
            eq(schema.daySessions.date, today),
            eq(schema.daySessions.status, "open"),
          ),
        )
        .limit(1);
      return {
        shopName: shop.shopName,
        businessType: shop.businessType,
        users: rows.map((u) => ({
          id: u.id,
          name: roleDisplayName(u),
          role: u.role,
          shiftName: u.role === "cashier" ? u.shiftName : null,
        })),
        dayOpen: !!dayRows[0],
        dayOpenedBy: dayRows[0]
          ? (await publicNameMask(db, shop.id))(dayRows[0].openedBy)
          : null,
      };
    },
  }),

  bindShopDevice: defineAction({
    description: "Binds THIS device to the shop it already saved (its shop id in the device's local storage) when the device holds no binding token yet — e.g. a shop registered before binding tokens existed. The caller proves he belongs to that shop with the PIN of one of its own active users (the same credential the login itself demands); on success the server returns the shop's device-binding token, which the device stores and presents to listShopUsers from then on. A wrong PIN or an unknown shop gets one identical refusal and no shop data.",
    request: z.object({
      shopId: z.number().int().positive(),
      pin: z.string().trim().min(4).max(12),
    }),
    response: z.object({
      shopId: z.number(),
      shopName: z.string(),
      accessToken: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const shop = await shopSubscriber(db, args.shopId);
      if (!shop) throw new Error("تعذر ربط الجهاز — الرقم السري غير صحيح لهذا النشاط");
      const rows = await db
        .select()
        .from(schema.users)
        .where(
          and(
            eq(schema.users.shopId, shop.id),
            eq(schema.users.active, 1),
          ),
        );
      let matched = false;
      for (const user of rows) {
        if (await verifyUserPin(db, user, args.pin)) { matched = true; break; }
      }
      if (!matched) {
        throw new Error("تعذر ربط الجهاز — الرقم السري غير صحيح لهذا النشاط");
      }
      const accessToken = await ensureShopAccessToken(db, shop);
      return { shopId: shop.id, shopName: shop.shopName, accessToken };
    },
  }),

  setupOwnerPassword: defineAction({
    description: "One-time setup of the single central program-owner password. The owner is registered exactly once on the server and is never changed, replaced or re-created: this action refuses forever once an owner account exists, so no new copy — on any phone or computer — can ever treat a new entrant as the owner or mint a new owner password, even via the secret-code path. The secret access code by itself creates nothing and changes nothing; it only reveals the hidden screen, and it is also required here (verified server-side). Any later owner-password change goes only through changeOwnerPassword, which demands the current password, verified on the server.",
    request: z.object({
      newPin: z.string().trim().min(4).max(12),
      confirmPin: z.string().trim().min(4).max(12),
      accessCode: z.string().trim().min(1).max(20),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.role, "owner"))
        .limit(1);
      if (existing[0]) {
        throw new Error(
          "كلمة سر مالك البرنامج مضبوطة من قبل على الخادم — لا يمكن إعدادها مرة أخرى من أي نسخة",
        );
      }
      if (args.newPin !== args.confirmPin) {
        throw new Error("تأكيد كلمة السر غير مطابق لكلمة السر الجديدة");
      }
      if (!(await verifyAccessCode(db, args.accessCode))) {
        throw new Error("تعذر إتمام الإعداد");
      }
      await db.insert(schema.users).values({
        name: OWNER_LABEL,
        pin: await hashPin(args.newPin),
        role: "owner",
        createdAt: Date.now(),
      });
      await logActivity(
        db,
        OWNER_LABEL,
        "إعداد كلمة سر مالك البرنامج",
        "الحساب المركزي الواحد على الخادم — تسري على كل النسخ",
      );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  changeOwnerPassword: defineAction({
    description: "Changes the central owner password: requires a valid owner session (requireOwner) AND the current password. The new password is stored on the server and applies to every copy; all other owner sessions are ended.",
    request: z.object({
      ...ownerAuthField,
      currentPin: z.string().trim().min(1).max(12),
      newPin: z.string().trim().min(4).max(12),
      confirmPin: z.string().trim().min(4).max(12),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const owner = await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      if (!(await verifyUserPin(db, owner, args.currentPin))) {
        throw new Error("كلمة السر الحالية غير صحيحة");
      }
      if (args.newPin !== args.confirmPin) {
        throw new Error("تأكيد كلمة السر الجديدة غير مطابق");
      }
      await db
        .update(schema.users)
        .set({ pin: await hashPin(args.newPin) })
        .where(eq(schema.users.id, owner.id));
      // Every other owner session ends; the session making the change
      // stays signed in.
      await db
        .delete(schema.sessions)
        .where(
          and(
            eq(schema.sessions.userId, owner.id),
            sql`${schema.sessions.token} != ${args.sessionToken}`,
          ),
        );
      await logActivity(
        db,
        owner.name,
        "تغيير كلمة سر مالك البرنامج",
        "تسري على كل النسخ",
      );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  setOwnerAccessCode: defineAction({
    description: "Sets or changes the owner's secret access code — the only key that can summon the hidden owner-password setup screen from a login screen. Owner-only (valid owner session) AND requires the owner's current password. Only a hash is stored; the code is never shown anywhere, sent in any message, or written to any log. There is no default code.",
    request: z.object({
      ...ownerAuthField,
      currentPin: z.string().trim().min(1).max(12),
      newCode: z.string().trim().min(4).max(20),
      confirmCode: z.string().trim().min(4).max(20),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const owner = await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      if (!(await verifyUserPin(db, owner, args.currentPin))) {
        throw new Error("كلمة السر الحالية غير صحيحة");
      }
      if (args.newCode !== args.confirmCode) {
        throw new Error("تأكيد كود الوصول السري غير مطابق");
      }
      await setMeta(db, ACCESS_CODE_HASH_KEY, await accessCodeHash(args.newCode));
      await setMeta(
        db,
        ACCESS_CODE_FAILS_KEY,
        JSON.stringify({ count: 0, lockedUntil: 0 }),
      );
      // The log records THAT a code was set — never the code itself.
      await logActivity(
        db,
        owner.name,
        "ضبط كود الوصول السري لإعداد كلمة السر",
        "محفوظ على الخادم كرمز مشفّر فقط",
      );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  verifyOwnerAccessCode: defineAction({
    description: "Checks a candidate secret access code for the hidden owner-password setup. Answers only { ok } — a wrong code, a locked check, or no code set at all all return ok:false with no hint and no error, so the login screen can reject silently.",
    request: z.object({
      code: z.string().trim().min(1).max(20),
    }),
    response: z.object({ ok: z.boolean() }),
    async handler(ctx, args): Promise<{ ok: boolean }> {
      const db = ctx.db<typeof schema>();
      const ok = await verifyAccessCode(db, args.code);
      return { ok };
    },
  }),

  setBusinessType: defineAction({
    description: "The place manager chooses his own shop's business type (supermarket, clothing, pharmacy, bookstore, electronics, other). The type tailors his workspace: each section then shows only what belongs to that business. Manager-session only; switching type hides the other businesses' fields and sections — it never deletes any data.",
    request: z.object({
      sessionToken: z.string().trim().min(1).max(128),
      // A listed field name, or the client's own written field («نشاط آخر»).
      businessType: z.string().trim().min(2).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { user: manager, shopId } = await requireShopManager(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.subscribers)
        .set({ businessType: args.businessType })
        .where(eq(schema.subscribers.id, shopId));
      const self = await selfSubscriber(db);
      if (self && self.id === shopId) {
        await setMeta(db, "businessType", args.businessType);
      }
      await logActivity(
        db,
        roleDisplayName(manager),
        "اختيار نوع النشاط",
        args.businessType,
        shopId,
      );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  setCustomProfile: defineAction({
    description: "For a shop whose field is not in the built-in list («نشاط آخر»): the place manager configures his own field's fields — which specialty fields show (warranty tracking, expiry alerts, active ingredient & alternatives, customer health record), his variant-field label (size/color, model, …) and his own ready categories. Manager-session only; stored on the server and applied to his whole workspace.",
    request: z.object({
      sessionToken: z.string().trim().min(1).max(128),
      warranty: z.boolean(),
      expiry: z.boolean(),
      activeIngredient: z.boolean(),
      health: z.boolean(),
      variantLabel: z.string().trim().max(40),
      details: z.array(z.string().trim().max(40)).max(3),
      // Ready categories arrive as one text (one per line) and are split
      // and stored as the profile's category list.
      categoriesText: z.string().max(600).default(""),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { user: manager, shopId } = await requireShopManager(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const profile: CustomProfile = {
        warranty: args.warranty,
        expiry: args.expiry,
        activeIngredient: args.activeIngredient,
        health: args.health,
        variantLabel: args.variantLabel,
        details: args.details.map((d) => d.trim()).filter((d) => d !== ""),
        categories: args.categoriesText
          .split(/[\n,،]/)
          .map((c) => c.trim())
          .filter((c) => c !== "")
          .slice(0, 12),
      };
      await setShopMeta(db, shopId, CUSTOM_PROFILE_KEY, JSON.stringify(profile));
      await logActivity(
        db,
        roleDisplayName(manager),
        "ضبط حقول النشاط الخاص",
        "الحقول والأقسام التي اختارها لنشاطه",
        shopId,
      );
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  logout: defineAction({
    description: "Revokes the current login session on the server.",
    request: z.object({ sessionToken: z.string().trim().min(1).max(128) }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const db = ctx.db<typeof schema>();
      await db.delete(schema.sessions).where(eq(schema.sessions.token, args.sessionToken));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  login: defineAction({
    description: "Verifies a user PIN, opens today's business day on the first morning login, and returns the signed-in user.",
    request: z.object({
      userId: z.number().int().positive(),
      pin: z.string().trim().min(1).max(12),
    }),
    response: z.object({
      user: z.object({
        id: z.number(),
        name: z.string(),
        role: z.string(),
        shiftName: z.string().nullable(),
      }),
      sessionToken: z.string(),
      dayOpenedNow: z.boolean(),
      today: z.string(),
    }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.id, args.userId))
        .limit(1);
      const u = rows[0];
      if (!u || u.active !== 1) throw new Error("المستخدم غير موجود");
      if (!(await verifyUserPin(db, u, args.pin))) throw new Error("الرقم السري غير صحيح");
      const today = todayStr();
      const now = Date.now();
      // The business day belongs to the user's OWN shop: opening or closing
      // days touches only his shop's sessions, never another shop's. The
      // program owner belongs to no shop and opens no shop day.
      let dayOpenedNow = false;
      if (u.shopId !== null) {
        const stale = await db
          .select()
          .from(schema.daySessions)
          .where(
            and(
              eq(schema.daySessions.shopId, u.shopId),
              eq(schema.daySessions.status, "open"),
            ),
          );
        for (const s of stale) {
          if (s.date !== today) {
            await db
              .update(schema.daySessions)
              .set({ status: "closed", closedAt: now })
              .where(eq(schema.daySessions.id, s.id));
          }
        }
        const todayRows = await db
          .select()
          .from(schema.daySessions)
          .where(
            and(
              eq(schema.daySessions.shopId, u.shopId),
              eq(schema.daySessions.date, today),
              eq(schema.daySessions.status, "open"),
            ),
          )
          .limit(1);
        if (!todayRows[0]) {
          await db.insert(schema.daySessions).values({
            shopId: u.shopId,
            date: today,
            openedBy: u.name,
            openedAt: now,
            status: "open",
          });
          dayOpenedNow = true;
        }
      }
      await logActivity(db, u.name, "تسجيل دخول", dayOpenedNow ? "فتح يوم جديد" : "", u.shopId);
      // The PIN was verified above; issue the session token the client
      // presents on later calls. Owner-only actions re-check this token
      // (and the owner's role) on the server via requireOwner.
      const sessionToken = createSessionToken();
      await db.insert(schema.sessions).values({
        token: sessionToken,
        userId: u.id,
        createdAt: now,
        expiresAt: now + SESSION_TTL_MS,
      });
      ctx.invalidateQueries();
      return {
        user: {
          id: u.id,
          // The session carries the public display name only: the owner is
          // «صاحب البرنامج», the manager is «مدير المكان», and only a
          // cashier carries a personal (shift) name.
          name: roleDisplayName(u),
          role: u.role,
          shiftName: u.role === "cashier" ? u.shiftName : null,
        },
        sessionToken,
        dayOpenedNow,
        today,
      };
    },
  }),

  closeDay: defineAction({
    description: "Closes today's business day and shift for the caller's own shop only.",
    request: z.object({ ...shopAuthField, actor: z.string().trim().min(1).max(60) }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const today = todayStr();
      await db
        .update(schema.daySessions)
        .set({ status: "closed", closedAt: Date.now() })
        .where(
          and(
            eq(schema.daySessions.shopId, shopId),
            eq(schema.daySessions.date, today),
            eq(schema.daySessions.status, "open"),
          ),
        );
      await logActivity(db, args.actor, "إنهاء اليوم وقفل الوردية", today, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  addUser: defineAction({
    description: "Adds a manager or cashier user account to the caller's own shop (place manager only, verified from his session). The new account belongs to his shop alone and never appears in any other shop.",
    request: z.object({
      ...shopAuthField,
      name: z.string().trim().min(1).max(60),
      pin: z.string().trim().min(4).max(12),
      role: z.enum(["manager", "cashier"]),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopManager(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await db.insert(schema.users).values({
        name: args.name,
        pin: await hashPin(args.pin),
        role: args.role,
        shopId,
        createdAt: Date.now(),
      });
      await logActivity(db, args.actor, "إضافة مستخدم", `${args.name} (${args.role})`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  renameCashier: defineAction({
    description: "Renames a cashier to the shift owner's name; past invoices and stats follow the new name.",
    request: z.object({
      ...shopAuthField,
      userId: z.number().int().positive(),
      newName: z.string().trim().min(1).max(60),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.users)
        .where(
          and(eq(schema.users.id, args.userId), eq(schema.users.shopId, shopId)),
        )
        .limit(1);
      const u = rows[0];
      if (!u) throw new Error("المستخدم غير موجود");
      const oldDisplay = u.shiftName && u.role === "cashier" ? u.shiftName : u.name;
      await db
        .update(schema.users)
        .set({ shiftName: args.newName })
        .where(eq(schema.users.id, args.userId));
      if (u.role === "cashier") {
        await db
          .update(schema.invoices)
          .set({ cashierName: args.newName })
          .where(
            and(
              eq(schema.invoices.shopId, shopId),
              eq(schema.invoices.cashierName, oldDisplay),
            ),
          );
        await db
          .update(schema.invoices)
          .set({ cashierName: args.newName })
          .where(
            and(
              eq(schema.invoices.shopId, shopId),
              eq(schema.invoices.cashierName, u.name),
            ),
          );
      }
      await logActivity(db, args.actor, "تسمية كاشير باسم صاحب الوردية", `${oldDisplay} ← ${args.newName}`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listProducts: defineAction({
    description: "Lists the caller's own shop's products with stock, prices and alerts data — never any other shop's products.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      products: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          barcode: z.string(),
          category: z.string(),
          costPrice: z.number(),
          salePrice: z.number(),
          stock: z.number(),
          minStock: z.number(),
          warrantyMonths: z.number(),
          supplier: z.string(),
          expiryDate: z.string().nullable(),
          activeIngredient: z.string(),
          variant: z.string(),
          detail1: z.string(),
          detail2: z.string(),
          detail3: z.string(),
          taxRate: z.number().nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.products)
        .where(eq(schema.products.shopId, shopId))
        .orderBy(asc(schema.products.name));
      return {
        products: rows.map((p) => ({
          id: p.id,
          name: p.name,
          barcode: p.barcode,
          category: p.category,
          costPrice: p.costPrice,
          salePrice: p.salePrice,
          stock: p.stock,
          minStock: p.minStock,
          warrantyMonths: p.warrantyMonths,
          supplier: p.supplier,
          expiryDate: p.expiryDate,
          activeIngredient: p.activeIngredient,
          variant: p.variant,
          detail1: p.detail1,
          detail2: p.detail2,
          detail3: p.detail3,
          taxRate: p.taxRate,
        })),
      };
    },
  }),

  saveProduct: defineAction({
    description: "Creates or updates a product in the caller's own shop.",
    request: z.object({
      ...shopAuthField,
      id: z.number().int().positive().optional(),
      name: z.string().trim().min(1).max(120),
      barcode: z.string().trim().max(40).default(""),
      category: z.string().trim().min(1).max(60),
      costPrice: z.number().min(0).max(10000000),
      salePrice: z.number().min(0).max(10000000),
      stock: z.number().int().min(0).max(1000000),
      minStock: z.number().int().min(0).max(100000),
      warrantyMonths: z.number().int().min(0).max(120),
      supplier: z.string().trim().max(80).default(""),
      expiryDate: z.string().trim().max(10).nullable().default(null),
      activeIngredient: z.string().trim().max(80).default(""),
      variant: z.string().trim().max(60).default(""),
      detail1: z.string().trim().max(80).default(""),
      detail2: z.string().trim().max(80).default(""),
      detail3: z.string().trim().max(80).default(""),
      // The item's own VAT rate in percent; null = the program-wide rate.
      taxRate: z.number().min(0).max(100).nullable().default(null),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const vals = {
        name: args.name,
        // A brand-new product with no barcode typed in gets one generated
        // from the timestamp — the same code purchases auto-assign — so its
        // barcode labels can be printed and scanned at sale time at once.
        barcode:
          args.barcode ||
          (args.id ? "" : String(Date.now()).slice(-10)),
        category: args.category,
        costPrice: args.costPrice,
        salePrice: args.salePrice,
        stock: args.stock,
        minStock: args.minStock,
        warrantyMonths: args.warrantyMonths,
        supplier: args.supplier,
        expiryDate: args.expiryDate || null,
        activeIngredient: args.activeIngredient,
        variant: args.variant,
        detail1: args.detail1,
        detail2: args.detail2,
        detail3: args.detail3,
        taxRate: args.taxRate,
      };
      let id = args.id ?? 0;
      if (args.id) {
        const own = await db
          .select()
          .from(schema.products)
          .where(
            and(eq(schema.products.id, args.id), eq(schema.products.shopId, shopId)),
          )
          .limit(1);
        if (!own[0]) throw new Error("المنتج غير موجود");
        await db
          .update(schema.products)
          .set(vals)
          .where(eq(schema.products.id, args.id));
      } else {
        const r = await db
          .insert(schema.products)
          .values({ ...vals, shopId, createdAt: Date.now() })
          .returning({ id: schema.products.id });
        id = r[0]?.id ?? 0;
      }
      await logActivity(db, args.actor, args.id ? "تعديل منتج" : "إضافة منتج", args.name, shopId);
      ctx.invalidateQueries();
      return { id };
    },
  }),

  deleteProduct: defineAction({
    description: "Deletes a product of the caller's own shop (manager action).",
    request: z.object({
      ...shopAuthField,
      id: z.number().int().positive(),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopManager(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.products)
        .where(
          and(eq(schema.products.id, args.id), eq(schema.products.shopId, shopId)),
        );
      await logActivity(db, args.actor, "حذف منتج", `#${args.id}`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  importProducts: defineAction({
    description: "«نقل بياناتي / استيراد بيانات»: imports the client's already-recorded items — parsed on his device from his CSV/Excel-exported file (name, sale price, cost price, quantity, supplier, category, barcode) — into HIS OWN shop's products in one go, so he never re-types his inventory or does a first stock count by hand. A row whose name already exists in his shop adds its quantity to that product's stock (and fills its prices only if they were zero) instead of creating a duplicate. Returns added / merged / skipped counts for the import summary.",
    request: z.object({
      ...shopAuthField,
      actor: z.string().trim().min(1).max(60),
      items: z
        .array(
          z.object({
            name: z.string().trim().min(1).max(120),
            barcode: z.string().trim().max(40).default(""),
            category: z.string().trim().max(60).default("عام"),
            costPrice: z.number().min(0).max(10000000).default(0),
            salePrice: z.number().min(0).max(10000000).default(0),
            stock: z.number().int().min(0).max(1000000).default(0),
            supplier: z.string().trim().max(80).default(""),
          }),
        )
        .min(1)
        .max(1000),
    }),
    response: z.object({
      added: z.number(),
      merged: z.number(),
      skipped: z.number(),
      total: z.number(),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const existing = await db
        .select()
        .from(schema.products)
        .where(eq(schema.products.shopId, shopId));
      const byName = new Map(existing.map((pr) => [pr.name.trim(), pr]));
      let added = 0;
      let merged = 0;
      let skipped = 0;
      const now = Date.now();
      for (const it of args.items) {
        const name = it.name.trim();
        if (!name) {
          skipped++;
          continue;
        }
        const found = byName.get(name);
        if (found) {
          await db
            .update(schema.products)
            .set({
              stock: found.stock + it.stock,
              salePrice: found.salePrice === 0 && it.salePrice > 0 ? it.salePrice : found.salePrice,
              costPrice: found.costPrice === 0 && it.costPrice > 0 ? it.costPrice : found.costPrice,
              supplier: found.supplier === "" && it.supplier ? it.supplier : found.supplier,
            })
            .where(eq(schema.products.id, found.id));
          found.stock += it.stock;
          merged++;
        } else {
          const r = await db
            .insert(schema.products)
            .values({
              shopId,
              name,
              barcode: it.barcode || String(now + added).slice(-10),
              category: it.category || "عام",
              costPrice: it.costPrice,
              salePrice: it.salePrice,
              stock: it.stock,
              minStock: 3,
              warrantyMonths: 0,
              supplier: it.supplier,
              createdAt: now,
            })
            .returning({ id: schema.products.id });
          const nid = r[0]?.id ?? 0;
          if (nid) {
            byName.set(name, {
              ...it,
              id: nid,
              shopId,
              name,
              barcode: it.barcode,
              category: it.category || "عام",
              minStock: 3,
              warrantyMonths: 0,
              expiryDate: null,
              activeIngredient: "",
              variant: "",
              detail1: "",
              detail2: "",
              detail3: "",
              taxRate: null,
              createdAt: now,
            });
          }
          added++;
        }
      }
      await logActivity(
        db,
        args.actor,
        "استيراد بيانات (نقل بياناتي)",
        `${args.items.length} صنف من ملف: أُضيف ${added} جديد، ودُمج ${merged} موجود، وتُرك ${skipped}`,
        shopId,
      );
      ctx.invalidateQueries();
      return { added, merged, skipped, total: args.items.length };
    },
  }),

  createInvoice: defineAction({
    description: "Creates a sales invoice in the caller's own shop, decrements its stock, awards loyalty points and returns the invoice number (numbered within the shop). The invoice date is the program's date (today) unless the cashier passes his own manual date — the chosen date applies to the whole invoice.",
    request: z.object({
      ...shopAuthField,
      // Optional manual invoice date (YYYY-MM-DD). Omitted = the
      // program's date (today). The chosen date is stamped on the whole
      // invoice — its header and every report it appears in.
      date: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, "تاريخ الفاتورة غير صحيح")
        .optional(),
      cashierName: z.string().trim().min(1).max(60),
      customerId: z.number().int().positive().nullable().default(null),
      customerName: z.string().trim().max(60).default("عميل نقدي"),
      discount: z.number().min(0).max(1000000).default(0),
      items: z
        .array(
          z.object({
            productId: z.number().int().positive(),
            qty: z.number().int().positive().max(10000),
            // Per-line note (e.g. cooking method on a restaurant line).
            note: z.string().trim().max(60).default(""),
          }),
        )
        .min(1)
        .max(100),
    }),
    response: z.object({
      id: z.number(),
      number: z.number(),
      total: z.number(),
      vat: z.number(),
      profitToday: z.number(),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const ids = args.items.map((i) => i.productId);
      const prods = await db
        .select()
        .from(schema.products)
        .where(
          and(
            inArray(schema.products.id, ids),
            eq(schema.products.shopId, shopId),
          ),
        );
      const byId = new Map(prods.map((p) => [p.id, p]));
      let total = 0;
      let costTotal = 0;
      const lineTaxRates = new Map<number, number | null>();
      const lines: {
        productId: number;
        productName: string;
        qty: number;
        salePrice: number;
        costPrice: number;
        note: string;
      }[] = [];
      for (const it of args.items) {
        const p = byId.get(it.productId);
        if (!p) throw new Error("منتج غير موجود");
        if (p.stock < it.qty) throw new Error(`المخزون لا يكفي: ${p.name}`);
        total += p.salePrice * it.qty;
        costTotal += p.costPrice * it.qty;
        lineTaxRates.set(p.id, p.taxRate);
        lines.push({
          productId: p.id,
          productName: p.name,
          qty: it.qty,
          salePrice: p.salePrice,
          costPrice: p.costPrice,
          note: it.note,
        });
      }
      const netBeforeVat = Math.max(0, total - args.discount);
      const vatRate = await getVatRate(db, shopId);
      // VAT is per item: a line whose product carries its own tax rate
      // (e.g. a medicine entered with its own tax in purchases) is taxed
      // at that rate; every other line follows the program-wide rate.
      // The invoice discount is shared across lines in proportion to
      // each line's gross, so when all lines share one rate the result
      // is exactly that rate applied to the net total, as before.
      let vat = 0;
      if (total > 0) {
        const share = netBeforeVat / total;
        let acc = 0;
        for (const l of lines) {
          const rate = lineTaxRates.get(l.productId) ?? vatRate;
          acc += l.salePrice * l.qty * share * (rate / 100);
        }
        vat = Math.round(acc * 100) / 100;
      }
      total = netBeforeVat + vat;
      // The invoice's date: the cashier's manual date when he wrote one,
      // otherwise the program's date (today). It applies to the WHOLE
      // invoice — this one stamped date is what every list and report
      // shows for it.
      let today = todayStr();
      if (args.date) {
        const [yy = 0, mm = 0, dd = 0] = args.date.split("-").map(Number);
        const probe = new Date(yy, mm - 1, dd);
        if (
          probe.getFullYear() !== yy ||
          probe.getMonth() !== mm - 1 ||
          probe.getDate() !== dd
        ) {
          throw new Error("تاريخ الفاتورة غير صحيح");
        }
        today = args.date;
      }
      const countRows = await db
        .select({ c: sql<number>`count(*)` })
        .from(schema.invoices)
        .where(eq(schema.invoices.shopId, shopId));
      const number = (countRows[0]?.c ?? 0) + 1;
      const ins = await db
        .insert(schema.invoices)
        .values({
          shopId,
          number,
          date: today,
          cashierName: args.cashierName,
          customerName: args.customerName || "عميل نقدي",
          total,
          costTotal,
          discount: args.discount,
          vat,
          status: "completed",
          createdAt: Date.now(),
        })
        .returning({ id: schema.invoices.id });
      const invId = ins[0]?.id ?? 0;
      for (const l of lines) {
        await db.insert(schema.invoiceItems).values({ invoiceId: invId, ...l });
        const p = byId.get(l.productId);
        if (p) {
          await db
            .update(schema.products)
            .set({ stock: p.stock - l.qty })
            .where(eq(schema.products.id, p.id));
        }
      }
      if (args.customerId) {
        const pts = Math.floor(total / 100);
        if (pts > 0) {
          const cRows = await db
            .select()
            .from(schema.customers)
            .where(
              and(
                eq(schema.customers.id, args.customerId),
                eq(schema.customers.shopId, shopId),
              ),
            )
            .limit(1);
          const c = cRows[0];
          if (c) {
            await db
              .update(schema.customers)
              .set({ points: c.points + pts })
              .where(eq(schema.customers.id, c.id));
          }
        }
      }
      await logActivity(db, args.cashierName, "فاتورة بيع", `#${number} — ${total} ج`, shopId);
      ctx.invalidateQueries();
      return {
        id: invId,
        number,
        total,
        vat,
        profitToday: netBeforeVat - costTotal,
      };
    },
  }),

  listInvoices: defineAction({
    description: "Lists invoices for a date range; profit per invoice is included only for the manager/owner or for today's invoices (date-based profit rule).",
    request: z.object({
      ...shopAuthField,
      role: roleEnum,
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    response: z.object({
      invoices: z.array(
        z.object({
          id: z.number(),
          number: z.number(),
          date: z.string(),
          cashierName: z.string(),
          customerName: z.string(),
          total: z.number(),
          discount: z.number(),
          vat: z.number(),
          status: z.string(),
          profit: z.number().nullable(),
          items: z.array(
            z.object({
              productName: z.string(),
              qty: z.number(),
              salePrice: z.number(),
              note: z.string(),
            }),
          ),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const today = todayStr();
      const rows = await db
        .select()
        .from(schema.invoices)
        .where(
          and(
            eq(schema.invoices.shopId, shopId),
            gte(schema.invoices.date, args.from),
            lte(schema.invoices.date, args.to),
          ),
        )
        .orderBy(desc(schema.invoices.id))
        .limit(300);
      const items = rows.length
        ? await db
            .select()
            .from(schema.invoiceItems)
            .where(
              inArray(
                schema.invoiceItems.invoiceId,
                rows.map((r) => r.id),
              ),
            )
        : [];
      const byInv = new Map<number, typeof items>();
      for (const it of items) {
        const arr = byInv.get(it.invoiceId) ?? [];
        arr.push(it);
        byInv.set(it.invoiceId, arr);
      }
      const mask = await publicNameMask(db, shopId);
      return {
        invoices: rows.map((r) => {
          const canProfit = args.role !== "cashier" || r.date === today;
          return {
            id: r.id,
            number: r.number,
            date: r.date,
            cashierName: mask(r.cashierName),
            customerName: r.customerName,
            total: r.total,
            discount: r.discount,
            vat: r.vat,
            status: r.status,
            profit: canProfit ? r.total - r.vat - r.costTotal : null,
            items: (byInv.get(r.id) ?? []).map((i) => ({
              productName: i.productName,
              qty: i.qty,
              salePrice: i.salePrice,
              note: i.note,
            })),
          };
        }),
      };
    },
  }),

  setInvoiceStatus: defineAction({
    description: "Marks an invoice returned or exchanged and restores its stock on return.",
    request: z.object({
      ...shopAuthField,
      id: z.number().int().positive(),
      status: z.enum(["returned", "exchanged", "completed"]),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.invoices)
        .where(
          and(eq(schema.invoices.id, args.id), eq(schema.invoices.shopId, shopId)),
        )
        .limit(1);
      const inv = rows[0];
      if (!inv) throw new Error("الفاتورة غير موجودة");
      if (args.status === "returned" && inv.status !== "returned") {
        const items = await db
          .select()
          .from(schema.invoiceItems)
          .where(eq(schema.invoiceItems.invoiceId, inv.id));
        for (const it of items) {
          const pRows = await db
            .select()
            .from(schema.products)
            .where(eq(schema.products.id, it.productId))
            .limit(1);
          const p = pRows[0];
          if (p) {
            await db
              .update(schema.products)
              .set({ stock: p.stock + it.qty })
              .where(eq(schema.products.id, p.id));
          }
        }
      }
      await db
        .update(schema.invoices)
        .set({ status: args.status })
        .where(eq(schema.invoices.id, args.id));
      await logActivity(db, args.actor, "تغيير حالة فاتورة", `#${inv.number} ← ${args.status}`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listPurchases: defineAction({
    description: "Lists the caller's own shop's purchase records, newest first.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      purchases: z.array(
        z.object({
          id: z.number(),
          date: z.string(),
          supplierName: z.string(),
          productId: z.number().nullable(),
          productName: z.string(),
          qty: z.number(),
          unitCost: z.number(),
          discountPercent: z.number(),
          discountAmount: z.number(),
          total: z.number(),
          createdBy: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.purchases)
        .where(eq(schema.purchases.shopId, shopId))
        .orderBy(desc(schema.purchases.id))
        .limit(300);
      const mask = await publicNameMask(db, shopId);
      return {
        purchases: rows.map((p) => ({
          id: p.id,
          date: p.date,
          supplierName: p.supplierName,
          productId: p.productId,
          productName: p.productName,
          qty: p.qty,
          unitCost: p.unitCost,
          discountPercent: p.discountPercent,
          discountAmount: p.discountAmount,
          total: p.total,
          createdBy: mask(p.createdBy),
        })),
      };
    },
  }),

  addPurchase: defineAction({
    description: "Registers a purchase with an optional pharmacy discount (percent and/or amount) deducted from the purchase price before cost/profit: adds stock and updates the product cost price to the net unit cost after discount. Open to cashier and manager.",
    request: z.object({
      ...shopAuthField,
      productId: z.number().int().positive().nullable().default(null),
      productName: z.string().trim().min(1).max(120),
      supplierName: z.string().trim().max(80).default(""),
      qty: z.number().int().positive().max(1000000),
      unitCost: z.number().min(0).max(10000000),
      discountPercent: z.number().min(0).max(100).default(0),
      discountAmount: z.number().min(0).max(100000000).default(0),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const gross = args.qty * args.unitCost;
      // Pharmacy discount: the percent applies to the line gross; an explicit
      // amount is added on top. The net total is what cost and profit use.
      const pctAmount = gross * (args.discountPercent / 100);
      const discountAmount = Math.min(
        gross,
        Math.round((pctAmount + args.discountAmount) * 100) / 100,
      );
      const netTotal = Math.round((gross - discountAmount) * 100) / 100;
      const netUnitCost =
        args.qty > 0 ? Math.round((netTotal / args.qty) * 100) / 100 : 0;
      let productId = args.productId;
      if (productId) {
        const pRows = await db
          .select()
          .from(schema.products)
          .where(
            and(eq(schema.products.id, productId), eq(schema.products.shopId, shopId)),
          )
          .limit(1);
        const p = pRows[0];
        if (p) {
          // Purchase-price change alert: if the supplier's net cost moved away
          // from the last recorded cost, alert the manager and suggest a new
          // sale price that preserves the current profit margin.
          if (Math.abs(netUnitCost - p.costPrice) >= 0.01) {
            const marginRate =
              p.salePrice > 0 ? (p.salePrice - p.costPrice) / p.salePrice : 0;
            const suggested =
              marginRate > 0 && marginRate < 1
                ? Math.round((netUnitCost / (1 - marginRate)) * 100) / 100
                : Math.round((netUnitCost + (p.salePrice - p.costPrice)) * 100) / 100;
            await db.insert(schema.priceAlerts).values({
              shopId,
              productId: p.id,
              productName: p.name,
              oldCost: p.costPrice,
              newCost: netUnitCost,
              oldSalePrice: p.salePrice,
              suggestedSalePrice: Math.max(0, suggested),
              status: "pending",
              createdAt: Date.now(),
            });
          }
          await db
            .update(schema.products)
            .set({ stock: p.stock + args.qty, costPrice: netUnitCost })
            .where(eq(schema.products.id, p.id));
        } else {
          throw new Error("المنتج غير موجود في نشاطك");
        }
      } else {
        const code = String(Date.now()).slice(-10);
        const r = await db
          .insert(schema.products)
          .values({
            shopId,
            name: args.productName,
            barcode: code,
            category: "عام",
            costPrice: netUnitCost,
            salePrice: netUnitCost,
            stock: args.qty,
            supplier: args.supplierName,
            createdAt: Date.now(),
          })
          .returning({ id: schema.products.id });
        productId = r[0]?.id ?? null;
      }
      const ins = await db
        .insert(schema.purchases)
        .values({
          shopId,
          date: todayStr(),
          supplierName: args.supplierName,
          productId,
          productName: args.productName,
          qty: args.qty,
          unitCost: args.unitCost,
          discountPercent: args.discountPercent,
          discountAmount,
          total: netTotal,
          createdBy: args.actor,
          createdAt: Date.now(),
        })
        .returning({ id: schema.purchases.id });
      await logActivity(
        db,
        args.actor,
        "تسجيل مشتريات",
        `${args.productName} × ${args.qty}${discountAmount > 0 ? ` — خصم صيدلي ${discountAmount} ج` : ""}`,
        shopId,
      );
      ctx.invalidateQueries();
      return { id: ins[0]?.id ?? 0 };
    },
  }),

  deletePurchase: defineAction({
    description: "Deletes a purchase record of the caller's own shop (place manager only, verified from his session).",
    request: z.object({
      ...shopAuthField,
      id: z.number().int().positive(),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopManager(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.purchases)
        .where(
          and(eq(schema.purchases.id, args.id), eq(schema.purchases.shopId, shopId)),
        );
      await logActivity(db, args.actor, "حذف سجل مشتريات", `#${args.id}`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listPeople: defineAction({
    description: "Lists the caller's own shop's customers (with loyalty points) and suppliers.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      customers: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          phone: z.string(),
          points: z.number(),
        }),
      ),
      suppliers: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          phone: z.string(),
          notes: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const cs = await db
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.shopId, shopId))
        .orderBy(asc(schema.customers.name));
      const ss = await db
        .select()
        .from(schema.suppliers)
        .where(eq(schema.suppliers.shopId, shopId))
        .orderBy(asc(schema.suppliers.name));
      return {
        customers: cs.map((c) => ({
          id: c.id,
          name: c.name,
          phone: c.phone,
          points: c.points,
        })),
        suppliers: ss.map((s) => ({
          id: s.id,
          name: s.name,
          phone: s.phone,
          notes: s.notes,
        })),
      };
    },
  }),

  addCustomer: defineAction({
    description: "Adds a customer to the caller's own shop.",
    request: z.object({
      ...shopAuthField,
      name: z.string().trim().min(1).max(60),
      phone: z.string().trim().max(20).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const r = await db
        .insert(schema.customers)
        .values({ shopId, name: args.name, phone: args.phone, createdAt: Date.now() })
        .returning({ id: schema.customers.id });
      ctx.invalidateQueries();
      return { id: r[0]?.id ?? 0 };
    },
  }),

  addSupplier: defineAction({
    description: "Adds a supplier to the caller's own shop.",
    request: z.object({
      ...shopAuthField,
      name: z.string().trim().min(1).max(60),
      phone: z.string().trim().max(20).default(""),
      notes: z.string().trim().max(200).default(""),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const r = await db
        .insert(schema.suppliers)
        .values({
          shopId,
          name: args.name,
          phone: args.phone,
          notes: args.notes,
          createdAt: Date.now(),
        })
        .returning({ id: schema.suppliers.id });
      ctx.invalidateQueries();
      return { id: r[0]?.id ?? 0 };
    },
  }),

  addExpense: defineAction({
    description: "Adds an expense for today.",
    request: z.object({
      ...shopAuthField,
      label: z.string().trim().min(1).max(80),
      amount: z.number().min(0).max(10000000),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const r = await db
        .insert(schema.expenses)
        .values({
          shopId,
          date: todayStr(),
          label: args.label,
          amount: args.amount,
          createdAt: Date.now(),
        })
        .returning({ id: schema.expenses.id });
      await logActivity(db, args.actor, "تسجيل مصروف", `${args.label} — ${args.amount} ج`, shopId);
      ctx.invalidateQueries();
      return { id: r[0]?.id ?? 0 };
    },
  }),

  saveStockCount: defineAction({
    description: "Saves physical inventory counts and optionally settles stock to the counted quantities.",
    request: z.object({
      ...shopAuthField,
      actor: z.string().trim().min(1).max(60),
      settle: z.boolean(),
      counts: z
        .array(
          z.object({
            productId: z.number().int().positive(),
            countedQty: z.number().int().min(0).max(1000000),
          }),
        )
        .min(1)
        .max(500),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const today = todayStr();
      for (const c of args.counts) {
        const pRows = await db
          .select()
          .from(schema.products)
          .where(
            and(eq(schema.products.id, c.productId), eq(schema.products.shopId, shopId)),
          )
          .limit(1);
        const p = pRows[0];
        if (!p) continue;
        await db.insert(schema.stockCounts).values({
          shopId,
          date: today,
          productId: p.id,
          productName: p.name,
          systemQty: p.stock,
          countedQty: c.countedQty,
          settled: args.settle ? 1 : 0,
          createdAt: Date.now(),
        });
        if (args.settle) {
          await db
            .update(schema.products)
            .set({ stock: c.countedQty })
            .where(eq(schema.products.id, p.id));
        }
      }
      await logActivity(db, args.actor, args.settle ? "جرد مع تسوية المخزون" : "حفظ جرد", today, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  getDashboard: defineAction({
    description: "Dashboard and report aggregates for a date range. Profit is returned only to manager/owner, or to a cashier when the whole range is today (date-based profit rule enforced on the server).",
    request: z.object({
      ...shopAuthField,
      role: roleEnum,
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    response: z.object({
      sales: z.number(),
      cost: z.number().nullable(),
      profit: z.number().nullable(),
      expenses: z.number(),
      net: z.number().nullable(),
      invoiceCount: z.number(),
      itemsSold: z.number(),
      purchasesTotal: z.number(),
      purchasesDiscount: z.number(),
      profitVisible: z.boolean(),
      perDay: z.array(
        z.object({
          date: z.string(),
          sales: z.number(),
          profit: z.number().nullable(),
        }),
      ),
      perEmployee: z.array(
        z.object({
          name: z.string(),
          sales: z.number(),
          invoices: z.number(),
          profit: z.number().nullable(),
        }),
      ),
      topProducts: z.array(
        z.object({
          name: z.string(),
          qty: z.number(),
          sales: z.number(),
          profit: z.number().nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const today = todayStr();
      const profitVisible =
        args.role !== "cashier" || (args.from === today && args.to === today);
      const invs = await db
        .select()
        .from(schema.invoices)
        .where(
          and(
            eq(schema.invoices.shopId, shopId),
            gte(schema.invoices.date, args.from),
            lte(schema.invoices.date, args.to),
            eq(schema.invoices.status, "completed"),
          ),
        );
      const exps = await db
        .select()
        .from(schema.expenses)
        .where(
          and(
            eq(schema.expenses.shopId, shopId),
            gte(schema.expenses.date, args.from),
            lte(schema.expenses.date, args.to),
          ),
        );
      const purs = await db
        .select()
        .from(schema.purchases)
        .where(
          and(
            eq(schema.purchases.shopId, shopId),
            gte(schema.purchases.date, args.from),
            lte(schema.purchases.date, args.to),
          ),
        );
      const sales = invs.reduce((s, i) => s + i.total, 0);
      const cost = invs.reduce((s, i) => s + i.costTotal, 0);
      const vatTotal = invs.reduce((s, i) => s + i.vat, 0);
      const expensesTotal = exps.reduce((s, e) => s + e.amount, 0);
      const profit = sales - vatTotal - cost;
      const dayMap = new Map<string, { sales: number; profit: number }>();
      for (const i of invs) {
        const d = dayMap.get(i.date) ?? { sales: 0, profit: 0 };
        d.sales += i.total;
        d.profit += i.total - i.vat - i.costTotal;
        dayMap.set(i.date, d);
      }
      const perDay: { date: string; sales: number; profit: number | null }[] = [];
      for (let d = args.from; d <= args.to; d = addDays(d, 1)) {
        const v = dayMap.get(d) ?? { sales: 0, profit: 0 };
        const dayProfitVisible = args.role !== "cashier" || d === today;
        perDay.push({
          date: d,
          sales: v.sales,
          profit: dayProfitVisible ? v.profit : null,
        });
      }
      const mask = await publicNameMask(db, shopId);
      const empMap = new Map<string, { sales: number; invoices: number; profit: number }>();
      for (const i of invs) {
        const key = mask(i.cashierName);
        const e = empMap.get(key) ?? { sales: 0, invoices: 0, profit: 0 };
        e.sales += i.total;
        e.invoices += 1;
        e.profit += i.total - i.vat - i.costTotal;
        empMap.set(key, e);
      }
      const items = invs.length
        ? await db
            .select()
            .from(schema.invoiceItems)
            .where(
              inArray(
                schema.invoiceItems.invoiceId,
                invs.map((i) => i.id),
              ),
            )
        : [];
      const itemsSold = items.reduce((s, i) => s + i.qty, 0);
      const prodMap = new Map<string, { qty: number; sales: number; profit: number }>();
      for (const it of items) {
        const p = prodMap.get(it.productName) ?? { qty: 0, sales: 0, profit: 0 };
        p.qty += it.qty;
        p.sales += it.salePrice * it.qty;
        p.profit += (it.salePrice - it.costPrice) * it.qty;
        prodMap.set(it.productName, p);
      }
      return {
        sales,
        cost: profitVisible ? cost : null,
        profit: profitVisible ? profit : null,
        expenses: expensesTotal,
        net: profitVisible ? profit - expensesTotal : null,
        invoiceCount: invs.length,
        itemsSold,
        purchasesTotal: purs.reduce((s, p) => s + p.total, 0),
        purchasesDiscount: purs.reduce((s, p) => s + p.discountAmount, 0),
        profitVisible,
        perDay,
        perEmployee: [...empMap.entries()].map(([name, v]) => ({
          name,
          sales: v.sales,
          invoices: v.invoices,
          profit: profitVisible ? v.profit : null,
        })),
        topProducts: [...prodMap.entries()]
          .map(([name, v]) => ({
            name,
            qty: v.qty,
            sales: v.sales,
            profit: profitVisible ? v.profit : null,
          }))
          .sort((a, b) => b.sales - a.sales)
          .slice(0, 8),
      };
    },
  }),

  listSubscribers: defineAction({
    description: "Owner panel: lists all subscribers with live subscription status and days left.",
    request: z.object({ ...ownerAuthField }),
    response: z.object({ subscribers: z.array(subShape) }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const today = todayStr();
      const rows = await db
        .select()
        .from(schema.subscribers)
        .orderBy(asc(schema.subscribers.endDate));
      return { subscribers: rows.map((s) => subView(s, today)) };
    },
  }),

  addSubscriber: defineAction({
    description: "Owner adds a new subscriber shop with a 7-day free trial.",
    request: z.object({
      ...ownerAuthField,
      shopName: z.string().trim().min(1).max(80),
      managerName: z.string().trim().min(1).max(60),
      managerPin: z.string().trim().max(12).default(""),
      phone: z.string().trim().max(20).default(""),
      businessType: z.string().trim().min(1).max(40),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      if (args.managerPin && args.managerPin.length < 4) {
        throw new Error("الرقم السري لمدير مكان المشترك 4 أحرف على الأقل");
      }
      const today = todayStr();
      const r = await db
        .insert(schema.subscribers)
        .values({
          shopName: args.shopName,
          managerName: args.managerName,
          phone: args.phone,
          businessType: args.businessType,
          status: "trial",
          isSelf: 0,
          accessToken: createSessionToken(),
          startDate: today,
          endDate: addDays(today, 7),
          pricePerMonth: 70,
          createdAt: Date.now(),
        })
        .returning({ id: schema.subscribers.id });
      const newShopId = r[0]?.id ?? 0;
      // With a manager PIN the new shop is usable at once: its place
      // manager can sign in from the login screen (his own shop only).
      if (args.managerPin) {
        await db.insert(schema.users).values({
          name: args.managerName,
          pin: await hashPin(args.managerPin),
          role: "manager",
          shopId: newShopId,
          createdAt: Date.now(),
        });
      }
      await logActivity(db, args.actor, "اشتراك جديد (تجريبي 7 أيام)", args.shopName);
      ctx.invalidateQueries();
      return { id: newShopId };
    },
  }),

  extendSubscription: defineAction({
    description: "Owner grants a subscriber any number of extra months (gift or renewal); extends from the current end date or today, whichever is later.",
    request: z.object({
      ...ownerAuthField,
      subscriberId: z.number().int().positive(),
      months: z.number().int().min(1).max(60),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.subscribers)
        .where(eq(schema.subscribers.id, args.subscriberId))
        .limit(1);
      const s = rows[0];
      if (!s) throw new Error("المشترك غير موجود");
      const today = todayStr();
      const base = s.endDate > today ? s.endDate : today;
      await db
        .update(schema.subscribers)
        .set({
          endDate: addMonths(base, args.months),
          status: s.status === "frozen" ? "frozen" : "active",
        })
        .where(eq(schema.subscribers.id, s.id));
      await logActivity(db, args.actor, "تمديد اشتراك", `${s.shopName} +${args.months} شهر`);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  setSubscriberFrozen: defineAction({
    description: "Owner freezes or reactivates a subscriber's subscription.",
    request: z.object({
      ...ownerAuthField,
      subscriberId: z.number().int().positive(),
      frozen: z.boolean(),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.subscribers)
        .set({ status: args.frozen ? "frozen" : "active" })
        .where(eq(schema.subscribers.id, args.subscriberId));
      await logActivity(db, args.actor, args.frozen ? "تجميد اشتراك" : "إعادة تفعيل اشتراك", `#${args.subscriberId}`);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  recordPayment: defineAction({
    description: "Owner records a subscription payment (cash, Vodafone Cash, InstaPay or bank transfer) and extends the subscription by the paid months.",
    request: z.object({
      ...ownerAuthField,
      subscriberId: z.number().int().positive(),
      amount: z.number().min(1).max(1000000),
      method: z.enum(["cash", "vodafone", "instapay", "bank"]),
      months: z.number().int().min(1).max(60),
      note: z.string().trim().max(200).default(""),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const today = todayStr();
      const r = await db
        .insert(schema.payments)
        .values({
          subscriberId: args.subscriberId,
          amount: args.amount,
          method: args.method,
          months: args.months,
          date: today,
          note: args.note,
          createdAt: Date.now(),
        })
        .returning({ id: schema.payments.id });
      const rows = await db
        .select()
        .from(schema.subscribers)
        .where(eq(schema.subscribers.id, args.subscriberId))
        .limit(1);
      const s = rows[0];
      if (s) {
        const base = s.endDate > today ? s.endDate : today;
        await db
          .update(schema.subscribers)
          .set({
            endDate: addMonths(base, args.months),
            status: s.status === "frozen" ? "frozen" : "active",
          })
          .where(eq(schema.subscribers.id, s.id));
        await logActivity(db, args.actor, "تسجيل دفعة اشتراك", `${s.shopName} — ${args.amount} ج (${args.method})`);
      }
      ctx.invalidateQueries();
      return { id: r[0]?.id ?? 0 };
    },
  }),

  subscriptionRevenue: defineAction({
    description: "Owner-only subscription revenue dashboard: collected payments, who paid, who still owes, and next month's expected income.",
    request: z.object({ ...ownerAuthField }),
    response: z.object({
      collectedTotal: z.number(),
      collectedThisMonth: z.number(),
      expectedNextMonth: z.number(),
      activeCount: z.number(),
      owingCount: z.number(),
      payments: z.array(
        z.object({
          id: z.number(),
          subscriberId: z.number(),
          shopName: z.string(),
          amount: z.number(),
          method: z.string(),
          months: z.number(),
          date: z.string(),
          note: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const today = todayStr();
      const monthPrefix = today.slice(0, 7);
      const pays = await db
        .select()
        .from(schema.payments)
        .orderBy(desc(schema.payments.id))
        .limit(200);
      const subs = await db.select().from(schema.subscribers);
      const nameById = new Map(subs.map((s) => [s.id, s.shopName]));
      const views = subs.map((s) => subView(s, today));
      const activeSubs = views.filter(
        (v) => v.status === "active" || v.status === "trial",
      );
      return {
        collectedTotal: pays.reduce((s, p) => s + p.amount, 0),
        collectedThisMonth: pays
          .filter((p) => p.date.startsWith(monthPrefix))
          .reduce((s, p) => s + p.amount, 0),
        expectedNextMonth: activeSubs.reduce((s, v) => s + v.pricePerMonth, 0),
        activeCount: activeSubs.length,
        owingCount: views.filter((v) => v.daysLeft <= 7 && v.status !== "frozen").length,
        payments: pays.map((p) => ({
          id: p.id,
          subscriberId: p.subscriberId,
          shopName: nameById.get(p.subscriberId) ?? `#${p.subscriberId}`,
          amount: p.amount,
          method: p.method,
          months: p.months,
          date: p.date,
          note: p.note,
        })),
      };
    },
  }),

  sendMessage: defineAction({
    description: "Owner sends a message to one subscriber or a broadcast 'رسالة من الإدارة' to everyone, as an inbox message or a deliberate popup, optionally scheduled for a future delivery time: the subscriber's program receives and stores it while online and shows it at that time even if offline then.",
    request: z.object({
      ...ownerAuthField,
      subscriberId: z.number().int().positive().nullable().default(null),
      title: z.string().trim().min(1).max(120),
      body: z.string().trim().min(1).max(1000),
      kind: z.enum(["inbox", "popup"]),
      deliverAt: z.number().int().positive().nullable().default(null),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const r = await db
        .insert(schema.messages)
        .values({
          subscriberId: args.subscriberId,
          title: args.title,
          body: args.body,
          kind: args.kind,
          deliverAt: args.deliverAt,
          createdAt: Date.now(),
        })
        .returning({ id: schema.messages.id });
      await logActivity(
        db,
        args.actor,
        args.subscriberId ? "رسالة لمشترك" : "رسالة من الإدارة (للكل)",
        args.deliverAt
          ? `${args.title} — مجدولة للظهور في ${new Date(args.deliverAt).toLocaleString("ar-EG")}`
          : args.title,
      );
      ctx.invalidateQueries();
      return { id: r[0]?.id ?? 0 };
    },
  }),

  listMessages: defineAction({
    description: "Lists messages addressed to the caller's own shop (direct or broadcast) whose delivery time has come — scheduled messages stay hidden until their time — newest first.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      messages: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          body: z.string(),
          kind: z.string(),
          isRead: z.boolean(),
          createdAt: z.number(),
          deliverAt: z.number().nullable(),
          broadcast: z.boolean(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const self = await shopSubscriber(db, shopId);
      if (!self) return { messages: [] };
      const now = Date.now();
      const rows = await db
        .select()
        .from(schema.messages)
        .where(
          sql`(${schema.messages.subscriberId} IS NULL OR ${schema.messages.subscriberId} = ${self.id}) AND (${schema.messages.deliverAt} IS NULL OR ${schema.messages.deliverAt} <= ${now})`,
        )
        .orderBy(desc(schema.messages.id))
        .limit(100);
      return {
        messages: rows.map((m) => ({
          id: m.id,
          title: m.title,
          body: m.body,
          kind: m.kind,
          isRead: m.isRead === 1,
          createdAt: m.createdAt,
          deliverAt: m.deliverAt,
          broadcast: m.subscriberId === null,
        })),
      };
    },
  }),

  markMessageRead: defineAction({
    description: "Marks a message (including a shown popup) as read.",
    request: z.object({ id: z.number().int().positive() }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.messages)
        .set({ isRead: 1 })
        .where(eq(schema.messages.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  sendDevMessage: defineAction({
    description: "A signed-in shop user sends a message to the program developer from «التواصل مع المطور» in his own copy: the message is stored with his own activity's name and his display name (place manager as «مدير المكان», a cashier by his shift name) and delivered to the owner's own inbox on the owner's page — no other shop ever sees it.",
    request: z.object({
      ...shopAuthField,
      body: z.string().trim().min(1).max(2000),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { user, shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const shop = await shopSubscriber(db, shopId);
      const senderName =
        user.role === "manager"
          ? "مدير المكان"
          : (user.shiftName ?? user.name);
      await db.insert(schema.devMessages).values({
        shopId,
        shopName: shop?.shopName ?? "",
        senderName,
        senderRole: user.role,
        body: args.body,
        isRead: 0,
        createdAt: Date.now(),
      });
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listMyDevMessages: defineAction({
    description: "Lists the caller's own activity's messages to the developer («التواصل مع المطور»), newest first, with whether the developer has read each one.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      messages: z.array(
        z.object({
          id: z.number(),
          body: z.string(),
          isRead: z.boolean(),
          createdAt: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.devMessages)
        .where(eq(schema.devMessages.shopId, shopId))
        .orderBy(desc(schema.devMessages.id))
        .limit(50);
      return {
        messages: rows.map((m) => ({
          id: m.id,
          body: m.body,
          isRead: m.isRead === 1,
          createdAt: m.createdAt,
        })),
      };
    },
  }),

  listDevMessages: defineAction({
    description: "Owner only: the developer inbox — every client's «التواصل مع المطور» message from every activity, newest first, with the sending activity's name and sender, plus the unread count that drives the owner's new-message alert.",
    request: z.object({ ...ownerAuthField }),
    response: z.object({
      messages: z.array(
        z.object({
          id: z.number(),
          shopName: z.string(),
          senderName: z.string(),
          senderRole: z.string(),
          body: z.string(),
          isRead: z.boolean(),
          createdAt: z.number(),
        }),
      ),
      unreadCount: z.number(),
    }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.devMessages)
        .orderBy(desc(schema.devMessages.id))
        .limit(200);
      return {
        messages: rows.map((m) => ({
          id: m.id,
          shopName: m.shopName,
          senderName: m.senderName,
          senderRole: m.senderRole,
          body: m.body,
          isRead: m.isRead === 1,
          createdAt: m.createdAt,
        })),
        unreadCount: rows.filter((m) => m.isRead !== 1).length,
      };
    },
  }),

  markDevMessageRead: defineAction({
    description: "Owner only: marks one client message in the developer inbox as read.",
    request: z.object({
      ...ownerAuthField,
      id: z.number().int().positive(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.devMessages)
        .set({ isRead: 1 })
        .where(eq(schema.devMessages.id, args.id));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listReleases: defineAction({
    description: "Owner: lists all published update releases.",
    request: z.object({ ...ownerAuthField }),
    response: z.object({
      releases: z.array(
        z.object({
          id: z.number(),
          version: z.string(),
          notes: z.string(),
          graceDays: z.number(),
          price: z.number(),
          publishedAt: z.number(),
        }),
      ),
      installedVersion: z.string(),
    }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.releases)
        .orderBy(desc(schema.releases.id));
      return {
        releases: rows.map((r) => ({
          id: r.id,
          version: r.version,
          notes: r.notes,
          graceDays: r.graceDays,
          price: r.price,
          publishedAt: r.publishedAt,
        })),
        installedVersion: (await getMeta(db, "installedVersion")) ?? "1.0.0",
      };
    },
  }),

  publishRelease: defineAction({
    description: "Owner publishes an update release (version, notes, grace days, optional price, feature-config snapshot) that subscribers download themselves over the internet.",
    request: z.object({
      ...ownerAuthField,
      version: z.string().trim().min(1).max(20),
      notes: z.string().trim().max(1000).default(""),
      graceDays: z.number().int().min(0).max(365),
      price: z.number().min(0).max(1000000).default(0),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await ensureFeatures(db);
      const flags = await db.select().from(schema.featureFlags);
      const config: Record<string, boolean> = {};
      for (const f of flags) {
        config[f.key] = (f.draftEnabled ?? f.enabled) === 1;
      }
      const r = await db
        .insert(schema.releases)
        .values({
          version: args.version,
          notes: args.notes,
          graceDays: args.graceDays,
          price: args.price,
          configJson: JSON.stringify(config),
          publishedAt: Date.now(),
        })
        .returning({ id: schema.releases.id });
      // Draft choices become the owner's live config too once published.
      for (const f of flags) {
        if (f.draftEnabled !== null) {
          await db
            .update(schema.featureFlags)
            .set({ enabled: f.draftEnabled, draftEnabled: null })
            .where(eq(schema.featureFlags.key, f.key));
        }
      }
      await logActivity(db, args.actor, "نشر تحديث", `الإصدار ${args.version} — مهلة ${args.graceDays} يوم`);
      ctx.invalidateQueries();
      return { id: r[0]?.id ?? 0 };
    },
  }),

  applyUpdate: defineAction({
    description: "Subscriber self-update over the internet: installs the latest published release on this installation and applies its feature configuration.",
    request: z.object({ actor: z.string().trim().min(1).max(60) }),
    response: z.object({ version: z.string() }),
    async handler(ctx, args) {
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.releases)
        .orderBy(desc(schema.releases.id))
        .limit(1);
      const rel = rows[0];
      if (!rel) throw new Error("لا يوجد تحديث منشور");
      await setMeta(db, "installedVersion", rel.version);
      try {
        const cfg = JSON.parse(rel.configJson) as Record<string, boolean>;
        for (const [k, v] of Object.entries(cfg)) {
          await db
            .update(schema.featureFlags)
            .set({ enabled: v ? 1 : 0, draftEnabled: null })
            .where(eq(schema.featureFlags.key, k));
        }
      } catch {
        // config snapshot optional
      }
      await logActivity(db, args.actor, "تحديث البرنامج من الإنترنت", `الإصدار ${rel.version}`);
      ctx.invalidateQueries();
      return { version: rel.version };
    },
  }),

  listFeatures: defineAction({
    description: "Owner AI tab: lists feature flags with live and draft states.",
    request: z.object({ ...ownerAuthField }),
    response: z.object({
      features: z.array(
        z.object({
          key: z.string(),
          label: z.string(),
          enabled: z.boolean(),
          draftEnabled: z.boolean().nullable(),
        }),
      ),
    }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await ensureFeatures(db);
      const rows = await db.select().from(schema.featureFlags);
      return {
        features: rows.map((f) => ({
          key: f.key,
          label: f.label,
          enabled: f.enabled === 1,
          draftEnabled: f.draftEnabled === null ? null : f.draftEnabled === 1,
        })),
      };
    },
  }),

  setFeatureDraft: defineAction({
    description: "Sets a feature's draft state in the owner AI tab (tested on the owner's copy before publishing).",
    request: z.object({
      ...ownerAuthField,
      key: z.string().trim().min(1).max(40),
      enabled: z.boolean(),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.featureFlags)
        .set({ draftEnabled: args.enabled ? 1 : 0 })
        .where(eq(schema.featureFlags.key, args.key));
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  applyDraftToSelf: defineAction({
    description: "Applies the draft feature configuration to the owner's own copy for testing, without publishing to subscribers.",
    request: z.object({
      ...ownerAuthField,
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const flags = await db.select().from(schema.featureFlags);
      for (const f of flags) {
        if (f.draftEnabled !== null) {
          await db
            .update(schema.featureFlags)
            .set({ enabled: f.draftEnabled })
            .where(eq(schema.featureFlags.key, f.key));
        }
      }
      await logActivity(db, args.actor, "تجربة مسودة المميزات على نسختي", "");
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  aiChat: defineAction({
    description: "Owner-only AI assistant: interprets a plain-language command and turns it into draft feature changes and/or shop setting changes on the server.",
    request: z.object({
      ...ownerAuthField,
      text: z.string().trim().min(1).max(500),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ reply: z.string() }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await ensureFeatures(db);
      const flags = await db.select().from(schema.featureFlags);
      const featureList = flags
        .map((f) => `${f.key} = ${f.label} (مفعّلة حالياً: ${(f.draftEnabled ?? f.enabled) === 1 ? "نعم" : "لا"})`)
        .join("\n");
      const selfSub = await selfSubscriber(db);
      const shopName = selfSub?.shopName ?? (await getMeta(db, "shopName")) ?? "";
      const businessType = selfSub?.businessType ?? (await getMeta(db, "businessType")) ?? "";
      const outSchema = z.object({
        reply: z.string(),
        featureChanges: z.array(
          z.object({ key: z.string(), enabled: z.boolean() }),
        ),
        newShopName: z.string().nullable(),
        newBusinessType: z.string().nullable(),
      });
      const result = await ctx.inference.complete(
        `أنت مساعد ذكاء اصطناعي داخل برنامج Saleo (ساليو)، تنفذ أوامر مالك البرنامج فقط.
المميزات القابلة للتبديل (key = الوصف):
${featureList}
اسم النشاط الحالي: ${shopName}
نوع النشاط الحالي: ${businessType}
أمر المالك: «${args.text}»
حوّل الأمر إلى تغييرات مسودة: تفعيل/إيقاف مميزات من القائمة فقط، أو تغيير اسم النشاط أو نوعه إن طلبه صراحة. لا تخترع مفاتيح غير موجودة. ردّك للمستخدم يكون شرحاً عربياً قصيراً لما فعلته، وإن كان الأمر خارج هذه القدرات اشرح ذلك بلطف واقترح ما يمكنك فعله.`,
        { schema: outSchema },
      );
      const validKeys = new Set(flags.map((f) => f.key));
      for (const ch of result.featureChanges) {
        if (validKeys.has(ch.key)) {
          await db
            .update(schema.featureFlags)
            .set({ draftEnabled: ch.enabled ? 1 : 0 })
            .where(eq(schema.featureFlags.key, ch.key));
        }
      }
      if (result.newShopName) {
        await setMeta(db, "shopName", result.newShopName);
        if (selfSub) {
          await db
            .update(schema.subscribers)
            .set({ shopName: result.newShopName })
            .where(eq(schema.subscribers.id, selfSub.id));
        }
      }
      if (result.newBusinessType) {
        await setMeta(db, "businessType", result.newBusinessType);
        if (selfSub) {
          await db
            .update(schema.subscribers)
            .set({ businessType: result.newBusinessType })
            .where(eq(schema.subscribers.id, selfSub.id));
        }
      }
      const now = Date.now();
      await db.insert(schema.aiChats).values([
        { role: "user", text: args.text, createdAt: now },
        { role: "assistant", text: result.reply, createdAt: now + 1 },
      ]);
      await logActivity(db, args.actor, "أمر لمساعد الذكاء الاصطناعي", args.text.slice(0, 80));
      ctx.invalidateQueries();
      return { reply: result.reply };
    },
  }),

  listAiChats: defineAction({
    description: "Owner AI tab: returns the assistant conversation history.",
    request: z.object({ ...ownerAuthField }),
    response: z.object({
      chats: z.array(
        z.object({ id: z.number(), role: z.string(), text: z.string() }),
      ),
    }),
    async handler(ctx, args) {
      await requireOwner(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.aiChats)
        .orderBy(asc(schema.aiChats.id))
        .limit(100);
      return {
        chats: rows.map((c) => ({ id: c.id, role: c.role, text: c.text })),
      };
    },
  }),

  listActivity: defineAction({
    description: "The caller's own shop's activity log and day sessions — who did what and when, in his shop only.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.number(),
          actor: z.string(),
          action: z.string(),
          detail: z.string(),
          createdAt: z.number(),
        }),
      ),
      daySessions: z.array(
        z.object({
          date: z.string(),
          openedBy: z.string(),
          openedAt: z.number(),
          closedAt: z.number().nullable(),
          status: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.activityLog)
        .where(eq(schema.activityLog.shopId, shopId))
        .orderBy(desc(schema.activityLog.id))
        .limit(120);
      const days = await db
        .select()
        .from(schema.daySessions)
        .where(eq(schema.daySessions.shopId, shopId))
        .orderBy(desc(schema.daySessions.id))
        .limit(14);
      const mask = await publicNameMask(db, shopId);
      return {
        entries: rows.map((r) => ({
          id: r.id,
          actor: mask(r.actor),
          action: r.action,
          detail: r.detail,
          createdAt: r.createdAt,
        })),
        daySessions: days.map((d) => ({
          date: d.date,
          openedBy: mask(d.openedBy),
          openedAt: d.openedAt,
          closedAt: d.closedAt,
          status: d.status,
        })),
      };
    },
  }),

  exportAll: defineAction({
    description: "Exports the caller's own shop's dataset only as JSON for the one-click daily backup — no other shop's rows are ever included.",
    request: z.object({ ...shopAuthField }),
    response: z.object({ json: z.string(), exportedAt: z.number() }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const invs = await db
        .select()
        .from(schema.invoices)
        .where(eq(schema.invoices.shopId, shopId));
      const data = {
        products: await db.select().from(schema.products).where(eq(schema.products.shopId, shopId)),
        customers: await db.select().from(schema.customers).where(eq(schema.customers.shopId, shopId)),
        suppliers: await db.select().from(schema.suppliers).where(eq(schema.suppliers.shopId, shopId)),
        invoices: invs,
        invoiceItems: invs.length
          ? await db
              .select()
              .from(schema.invoiceItems)
              .where(inArray(schema.invoiceItems.invoiceId, invs.map((i) => i.id)))
          : [],
        purchases: await db.select().from(schema.purchases).where(eq(schema.purchases.shopId, shopId)),
        expenses: await db.select().from(schema.expenses).where(eq(schema.expenses.shopId, shopId)),
        users: (
          await db.select().from(schema.users).where(eq(schema.users.shopId, shopId))
        ).map((u) => ({
          ...u,
          pin: "",
        })),
      };
      return { json: JSON.stringify(data), exportedAt: Date.now() };
    },
  }),

  markBackupDone: defineAction({
    description: "Records that today's backup was downloaded.",
    request: z.object({ ...shopAuthField, actor: z.string().trim().min(1).max(60) }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await setShopMeta(db, shopId, "lastBackupDate", todayStr());
      await logActivity(db, args.actor, "نسخة احتياطية يومية", todayStr(), shopId);
      return { ok: true as const };
    },
  }),

  getBackupStatus: defineAction({
    description: "Returns whether today's backup is done for the caller's own shop.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      lastBackupDate: z.string().nullable(),
      backupDoneToday: z.boolean(),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const last = await getShopMeta(db, shopId, "lastBackupDate");
      return { lastBackupDate: last, backupDoneToday: last === todayStr() };
    },
  }),

  listUsers: defineAction({
    description: "Team tab: lists the caller's own shop's user accounts (including deactivated) with role, shift name, monthly salary and active flag, so the manager can always find his cashiers.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      users: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          role: z.string(),
          shiftName: z.string().nullable(),
          active: z.boolean(),
          monthlySalary: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.users)
        .where(eq(schema.users.shopId, shopId))
        .orderBy(asc(schema.users.id));
      return {
        users: rows.map((u) => ({
          id: u.id,
          name: roleDisplayName(u),
          role: u.role,
          shiftName: u.role === "cashier" ? u.shiftName : null,
          active: u.active === 1,
          monthlySalary: u.monthlySalary,
        })),
      };
    },
  }),

  updateUserPin: defineAction({
    description: "Manager changes a user PIN/password inside his own shop only (never the program owner's, never another shop's user).",
    request: z.object({
      ...shopAuthField,
      userId: z.number().int().positive(),
      newPin: z.string().trim().min(4).max(12),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopManager(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.users)
        .where(
          and(eq(schema.users.id, args.userId), eq(schema.users.shopId, shopId)),
        )
        .limit(1);
      const u = rows[0];
      if (!u) throw new Error("المستخدم غير موجود");
      if (u.role === "owner") throw new Error("رقم مالك البرنامج لا يغيّره أحد غيره");
      await db
        .update(schema.users)
        .set({ pin: await hashPin(args.newPin) })
        .where(eq(schema.users.id, args.userId));
      await logActivity(db, args.actor, "تغيير الرقم السري لمستخدم", u.name, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  setUserActive: defineAction({
    description: "Manager activates or deactivates a user account inside his own shop only (deactivated users disappear from the login list).",
    request: z.object({
      ...shopAuthField,
      userId: z.number().int().positive(),
      active: z.boolean(),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopManager(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.users)
        .where(
          and(eq(schema.users.id, args.userId), eq(schema.users.shopId, shopId)),
        )
        .limit(1);
      const u = rows[0];
      if (!u) throw new Error("المستخدم غير موجود");
      if (u.role === "owner") throw new Error("حساب مالك البرنامج لا يُوقَف");
      await db
        .update(schema.users)
        .set({ active: args.active ? 1 : 0 })
        .where(eq(schema.users.id, args.userId));
      await logActivity(db, args.actor, args.active ? "تفعيل حساب مستخدم" : "إيقاف حساب مستخدم", u.name, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  setUserSalary: defineAction({
    description: "Manager sets an employee's monthly salary (payroll) inside his own shop only.",
    request: z.object({
      ...shopAuthField,
      userId: z.number().int().positive(),
      salary: z.number().min(0).max(10000000),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopManager(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.users)
        .where(
          and(eq(schema.users.id, args.userId), eq(schema.users.shopId, shopId)),
        )
        .limit(1);
      const u = rows[0];
      if (!u) throw new Error("المستخدم غير موجود");
      await db
        .update(schema.users)
        .set({ monthlySalary: args.salary })
        .where(eq(schema.users.id, args.userId));
      await logActivity(db, args.actor, "تعديل مرتب شهري", `${u.name} — ${args.salary} ج`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  setVatRate: defineAction({
    description: "Manager sets his own shop's adjustable VAT percent applied to its new sales invoices.",
    request: z.object({
      ...shopAuthField,
      rate: z.number().min(0).max(100),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopManager(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await setShopMeta(db, shopId, "vatRate", String(args.rate));
      await logActivity(db, args.actor, "ضبط ضريبة القيمة المضافة", `${args.rate}%`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listBranches: defineAction({
    description: "Lists the caller's own shop's branches with per-product stock in the main store and in each branch, plus its transfers.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      branches: z.array(z.object({ id: z.number(), name: z.string() })),
      stock: z.array(
        z.object({
          branchId: z.number(),
          productId: z.number(),
          qty: z.number(),
        }),
      ),
      transfers: z.array(
        z.object({
          id: z.number(),
          date: z.string(),
          productId: z.number(),
          productName: z.string(),
          qty: z.number(),
          branchId: z.number(),
          branchName: z.string(),
          direction: z.string(),
          status: z.string(),
          createdBy: z.string(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const bs = await db
        .select()
        .from(schema.branches)
        .where(eq(schema.branches.shopId, shopId))
        .orderBy(asc(schema.branches.name));
      const st = await db
        .select()
        .from(schema.branchStock)
        .where(eq(schema.branchStock.shopId, shopId));
      const tr = await db
        .select()
        .from(schema.transfers)
        .where(eq(schema.transfers.shopId, shopId))
        .orderBy(desc(schema.transfers.id))
        .limit(200);
      const mask = await publicNameMask(db, shopId);
      return {
        branches: bs.map((b) => ({ id: b.id, name: b.name })),
        stock: st.map((s) => ({
          branchId: s.branchId,
          productId: s.productId,
          qty: s.qty,
        })),
        transfers: tr.map((t) => ({
          id: t.id,
          date: t.date,
          productId: t.productId,
          productName: t.productName,
          qty: t.qty,
          branchId: t.branchId,
          branchName: t.branchName,
          direction: t.direction,
          status: t.status,
          createdBy: mask(t.createdBy),
        })),
      };
    },
  }),

  addBranch: defineAction({
    description: "Manager adds a new branch to his own shop.",
    request: z.object({
      ...shopAuthField,
      name: z.string().trim().min(1).max(60),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const r = await db
        .insert(schema.branches)
        .values({ shopId, name: args.name, createdAt: Date.now() })
        .returning({ id: schema.branches.id });
      await logActivity(db, args.actor, "إضافة فرع", args.name, shopId);
      ctx.invalidateQueries();
      return { id: r[0]?.id ?? 0 };
    },
  }),

  createTransfer: defineAction({
    description: "Creates a stock transfer between the main store and a branch; stock leaves the source immediately and lands when the transfer is received.",
    request: z.object({
      ...shopAuthField,
      productId: z.number().int().positive(),
      qty: z.number().int().positive().max(1000000),
      branchId: z.number().int().positive(),
      direction: z.enum(["to_branch", "from_branch"]),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const pRows = await db
        .select()
        .from(schema.products)
        .where(
          and(eq(schema.products.id, args.productId), eq(schema.products.shopId, shopId)),
        )
        .limit(1);
      const p = pRows[0];
      if (!p) throw new Error("المنتج غير موجود");
      const bRows = await db
        .select()
        .from(schema.branches)
        .where(
          and(eq(schema.branches.id, args.branchId), eq(schema.branches.shopId, shopId)),
        )
        .limit(1);
      const b = bRows[0];
      if (!b) throw new Error("الفرع غير موجود");
      const bsRows = await db
        .select()
        .from(schema.branchStock)
        .where(
          and(
            eq(schema.branchStock.branchId, b.id),
            eq(schema.branchStock.productId, p.id),
          ),
        )
        .limit(1);
      const bs = bsRows[0];
      if (args.direction === "to_branch") {
        if (p.stock < args.qty) throw new Error("مخزون المخزن العام لا يكفي لهذا التحويل");
        await db
          .update(schema.products)
          .set({ stock: p.stock - args.qty })
          .where(eq(schema.products.id, p.id));
      } else {
        if (!bs || bs.qty < args.qty) throw new Error("مخزون الفرع لا يكفي لهذا التحويل");
        await db
          .update(schema.branchStock)
          .set({ qty: bs.qty - args.qty })
          .where(eq(schema.branchStock.id, bs.id));
      }
      const r = await db
        .insert(schema.transfers)
        .values({
          shopId,
          date: todayStr(),
          productId: p.id,
          productName: p.name,
          qty: args.qty,
          branchId: b.id,
          branchName: b.name,
          direction: args.direction,
          status: "pending",
          createdBy: args.actor,
          createdAt: Date.now(),
        })
        .returning({ id: schema.transfers.id });
      await logActivity(
        db,
        args.actor,
        "تحويل مخزون",
        `${p.name} × ${args.qty} — ${args.direction === "to_branch" ? `إلى فرع ${b.name}` : `من فرع ${b.name} إلى المخزن العام`}`,
        shopId,
      );
      ctx.invalidateQueries();
      return { id: r[0]?.id ?? 0 };
    },
  }),

  receiveTransfer: defineAction({
    description: "Confirms receipt of a pending transfer: the quantity lands in the destination stock (branch or main store).",
    request: z.object({
      ...shopAuthField,
      transferId: z.number().int().positive(),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const tRows = await db
        .select()
        .from(schema.transfers)
        .where(
          and(eq(schema.transfers.id, args.transferId), eq(schema.transfers.shopId, shopId)),
        )
        .limit(1);
      const t = tRows[0];
      if (!t) throw new Error("التحويل غير موجود");
      if (t.status === "received") throw new Error("تم استلام هذا التحويل من قبل");
      if (t.direction === "to_branch") {
        const bsRows = await db
          .select()
          .from(schema.branchStock)
          .where(
            and(
              eq(schema.branchStock.branchId, t.branchId),
              eq(schema.branchStock.productId, t.productId),
            ),
          )
          .limit(1);
        const bs = bsRows[0];
        if (bs) {
          await db
            .update(schema.branchStock)
            .set({ qty: bs.qty + t.qty })
            .where(eq(schema.branchStock.id, bs.id));
        } else {
          await db.insert(schema.branchStock).values({
            shopId,
            branchId: t.branchId,
            productId: t.productId,
            qty: t.qty,
          });
        }
      } else {
        const pRows = await db
          .select()
          .from(schema.products)
          .where(eq(schema.products.id, t.productId))
          .limit(1);
        const p = pRows[0];
        if (p) {
          await db
            .update(schema.products)
            .set({ stock: p.stock + t.qty })
            .where(eq(schema.products.id, p.id));
        }
      }
      await db
        .update(schema.transfers)
        .set({ status: "received" })
        .where(eq(schema.transfers.id, t.id));
      await logActivity(db, args.actor, "استلام تحويل مخزون", `${t.productName} × ${t.qty} — ${t.branchName}`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  checkIn: defineAction({
    description: "Records an employee's attendance check-in for today.",
    request: z.object({
      ...shopAuthField,
      userId: z.number().int().positive(),
      userName: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const target = await db
        .select()
        .from(schema.users)
        .where(
          and(eq(schema.users.id, args.userId), eq(schema.users.shopId, shopId)),
        )
        .limit(1);
      if (!target[0]) throw new Error("المستخدم غير موجود في نشاطك");
      const today = todayStr();
      const rows = await db
        .select()
        .from(schema.attendance)
        .where(
          and(
            eq(schema.attendance.shopId, shopId),
            eq(schema.attendance.date, today),
            eq(schema.attendance.userId, args.userId),
          ),
        )
        .limit(1);
      if (rows[0]?.checkInAt) throw new Error("تم تسجيل حضورك اليوم من قبل");
      if (rows[0]) {
        await db
          .update(schema.attendance)
          .set({ checkInAt: Date.now() })
          .where(eq(schema.attendance.id, rows[0].id));
      } else {
        await db.insert(schema.attendance).values({
          shopId,
          date: today,
          userId: args.userId,
          userName: args.userName,
          checkInAt: Date.now(),
          checkOutAt: null,
        });
      }
      await logActivity(db, args.userName, "تسجيل حضور", today, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  checkOut: defineAction({
    description: "Records an employee's check-out for today.",
    request: z.object({
      ...shopAuthField,
      userId: z.number().int().positive(),
      userName: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const today = todayStr();
      const rows = await db
        .select()
        .from(schema.attendance)
        .where(
          and(
            eq(schema.attendance.shopId, shopId),
            eq(schema.attendance.date, today),
            eq(schema.attendance.userId, args.userId),
          ),
        )
        .limit(1);
      const row = rows[0];
      if (!row?.checkInAt) throw new Error("سجّل حضورك أولاً قبل الانصراف");
      if (row.checkOutAt) throw new Error("تم تسجيل انصرافك اليوم من قبل");
      await db
        .update(schema.attendance)
        .set({ checkOutAt: Date.now() })
        .where(eq(schema.attendance.id, row.id));
      await logActivity(db, args.userName, "تسجيل انصراف", today, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listAttendance: defineAction({
    description: "Lists attendance entries for a date range plus every employee's monthly salary, for the payroll and attendance board.",
    request: z.object({
      ...shopAuthField,
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    }),
    response: z.object({
      entries: z.array(
        z.object({
          id: z.number(),
          date: z.string(),
          userId: z.number(),
          userName: z.string(),
          checkInAt: z.number().nullable(),
          checkOutAt: z.number().nullable(),
        }),
      ),
      employees: z.array(
        z.object({
          id: z.number(),
          name: z.string(),
          role: z.string(),
          monthlySalary: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.attendance)
        .where(
          and(
            eq(schema.attendance.shopId, shopId),
            gte(schema.attendance.date, args.from),
            lte(schema.attendance.date, args.to),
          ),
        )
        .orderBy(desc(schema.attendance.date));
      const us = await db
        .select()
        .from(schema.users)
        .where(
          and(eq(schema.users.shopId, shopId), eq(schema.users.active, 1)),
        )
        .orderBy(asc(schema.users.id));
      const mask = await publicNameMask(db, shopId);
      return {
        entries: rows.map((r) => ({
          id: r.id,
          date: r.date,
          userId: r.userId,
          userName: mask(r.userName),
          checkInAt: r.checkInAt,
          checkOutAt: r.checkOutAt,
        })),
        employees: us
          .filter((u) => u.role !== "owner")
          .map((u) => ({
            id: u.id,
            name: roleDisplayName(u),
            role: u.role,
            monthlySalary: u.monthlySalary,
          })),
      };
    },
  }),

  listTasks: defineAction({
    description: "Lists the caller's own shop's team tasks with assignee, priority and status for the digital team board.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      tasks: z.array(
        z.object({
          id: z.number(),
          title: z.string(),
          assignee: z.string(),
          priority: z.string(),
          status: z.string(),
          createdBy: z.string(),
          createdAt: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.tasks)
        .where(eq(schema.tasks.shopId, shopId))
        .orderBy(desc(schema.tasks.id))
        .limit(200);
      const mask = await publicNameMask(db, shopId);
      return {
        tasks: rows.map((t) => ({
          id: t.id,
          title: t.title,
          assignee: mask(t.assignee),
          priority: t.priority,
          status: t.status,
          createdBy: mask(t.createdBy),
          createdAt: t.createdAt,
        })),
      };
    },
  }),

  addTask: defineAction({
    description: "Adds a team task with an assignee and a priority.",
    request: z.object({
      ...shopAuthField,
      title: z.string().trim().min(1).max(200),
      assignee: z.string().trim().max(60).default(""),
      priority: z.enum(["high", "medium", "low"]).default("medium"),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const r = await db
        .insert(schema.tasks)
        .values({
          shopId,
          title: args.title,
          assignee: args.assignee,
          priority: args.priority,
          status: "open",
          createdBy: args.actor,
          createdAt: Date.now(),
        })
        .returning({ id: schema.tasks.id });
      await logActivity(db, args.actor, "إضافة مهمة للفريق", args.title, shopId);
      ctx.invalidateQueries();
      return { id: r[0]?.id ?? 0 };
    },
  }),

  setTaskStatus: defineAction({
    description: "Marks a team task open or done.",
    request: z.object({
      ...shopAuthField,
      id: z.number().int().positive(),
      status: z.enum(["open", "done"]),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.tasks)
        .set({ status: args.status })
        .where(and(eq(schema.tasks.id, args.id), eq(schema.tasks.shopId, shopId)));
      await logActivity(db, args.actor, args.status === "done" ? "إنهاء مهمة" : "إعادة فتح مهمة", `#${args.id}`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listCustomerNotes: defineAction({
    description: "Lists a customer's record notes: general notes, health history, and warning notes (contraindications / interactions) shown at the point of sale.",
    request: z.object({ ...shopAuthField, customerId: z.number().int().positive() }),
    response: z.object({
      notes: z.array(
        z.object({
          id: z.number(),
          kind: z.string(),
          note: z.string(),
          createdBy: z.string(),
          createdAt: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.customerNotes)
        .where(
          and(
            eq(schema.customerNotes.customerId, args.customerId),
            eq(schema.customerNotes.shopId, shopId),
          ),
        )
        .orderBy(desc(schema.customerNotes.id))
        .limit(100);
      const mask = await publicNameMask(db, shopId);
      return {
        notes: rows.map((n) => ({
          id: n.id,
          kind: n.kind,
          note: n.note,
          createdBy: mask(n.createdBy),
          createdAt: n.createdAt,
        })),
      };
    },
  }),

  addCustomerNote: defineAction({
    description: "Adds a note to a customer's record (general, health history, or a warning about contraindications/interactions).",
    request: z.object({
      ...shopAuthField,
      customerId: z.number().int().positive(),
      kind: z.enum(["general", "health", "warning"]),
      note: z.string().trim().min(1).max(500),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const cust = await db
        .select()
        .from(schema.customers)
        .where(
          and(eq(schema.customers.id, args.customerId), eq(schema.customers.shopId, shopId)),
        )
        .limit(1);
      if (!cust[0]) throw new Error("العميل غير موجود في نشاطك");
      const r = await db
        .insert(schema.customerNotes)
        .values({
          shopId,
          customerId: args.customerId,
          kind: args.kind,
          note: args.note,
          createdBy: args.actor,
          createdAt: Date.now(),
        })
        .returning({ id: schema.customerNotes.id });
      await logActivity(db, args.actor, "ملاحظة في سجل عميل", args.note.slice(0, 60), shopId);
      ctx.invalidateQueries();
      return { id: r[0]?.id ?? 0 };
    },
  }),

  createCreditSale: defineAction({
    description: "Creates a credit (آجل) or installment sale for a known customer: decrements stock, records the down payment and builds the installment schedule with due dates.",
    request: z.object({
      ...shopAuthField,
      customerId: z.number().int().positive(),
      customerName: z.string().trim().min(1).max(60),
      downPayment: z.number().min(0).max(100000000).default(0),
      installmentsCount: z.number().int().min(1).max(60),
      firstDueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      intervalDays: z.number().int().min(1).max(365).default(30),
      items: z
        .array(
          z.object({
            productId: z.number().int().positive(),
            qty: z.number().int().positive().max(10000),
          }),
        )
        .min(1)
        .max(100),
      actor: z.string().trim().min(1).max(60),
    }),
    response: z.object({ id: z.number(), total: z.number(), remaining: z.number() }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const cust = await db
        .select()
        .from(schema.customers)
        .where(
          and(eq(schema.customers.id, args.customerId), eq(schema.customers.shopId, shopId)),
        )
        .limit(1);
      if (!cust[0]) throw new Error("العميل غير موجود في نشاطك");
      const ids = args.items.map((i) => i.productId);
      const prods = await db
        .select()
        .from(schema.products)
        .where(
          and(inArray(schema.products.id, ids), eq(schema.products.shopId, shopId)),
        );
      const byId = new Map(prods.map((p) => [p.id, p]));
      let total = 0;
      const lines: {
        productId: number;
        productName: string;
        qty: number;
        salePrice: number;
      }[] = [];
      for (const it of args.items) {
        const p = byId.get(it.productId);
        if (!p) throw new Error("منتج غير موجود");
        if (p.stock < it.qty) throw new Error(`المخزون لا يكفي: ${p.name}`);
        total += p.salePrice * it.qty;
        lines.push({
          productId: p.id,
          productName: p.name,
          qty: it.qty,
          salePrice: p.salePrice,
        });
      }
      total = Math.round(total * 100) / 100;
      if (args.downPayment > total) throw new Error("المقدم أكبر من إجمالي البيع");
      const today = todayStr();
      const ins = await db
        .insert(schema.creditSales)
        .values({
          shopId,
          customerId: args.customerId,
          customerName: args.customerName,
          date: today,
          total,
          downPayment: args.downPayment,
          installmentsCount: args.installmentsCount,
          firstDueDate: args.firstDueDate,
          intervalDays: args.intervalDays,
          createdBy: args.actor,
          createdAt: Date.now(),
        })
        .returning({ id: schema.creditSales.id });
      const saleId = ins[0]?.id ?? 0;
      for (const l of lines) {
        await db.insert(schema.creditSaleItems).values({ creditSaleId: saleId, ...l });
        const p = byId.get(l.productId);
        if (p) {
          await db
            .update(schema.products)
            .set({ stock: p.stock - l.qty })
            .where(eq(schema.products.id, p.id));
        }
      }
      const remaining = Math.round((total - args.downPayment) * 100) / 100;
      if (remaining > 0) {
        const each =
          Math.round((remaining / args.installmentsCount) * 100) / 100;
        let allocated = 0;
        for (let i = 0; i < args.installmentsCount; i++) {
          const amt =
            i === args.installmentsCount - 1
              ? Math.round((remaining - allocated) * 100) / 100
              : each;
          allocated += amt;
          await db.insert(schema.creditInstallments).values({
            creditSaleId: saleId,
            dueDate: addDays(args.firstDueDate, i * args.intervalDays),
            amount: amt,
            paidAmount: 0,
          });
        }
      }
      if (args.downPayment > 0) {
        await db.insert(schema.creditPayments).values({
          creditSaleId: saleId,
          amount: args.downPayment,
          date: today,
          note: "دفعة مقدمة عند البيع",
          createdBy: args.actor,
          createdAt: Date.now(),
        });
      }
      await logActivity(db, args.actor, "بيع آجل/تقسيط", `${args.customerName} — ${total} ج على ${args.installmentsCount} قسط`, shopId);
      ctx.invalidateQueries();
      return { id: saleId, total, remaining };
    },
  }),

  listCreditSales: defineAction({
    description: "Lists the caller's own shop's credit/installment sales with items, installment schedule, payments, paid total, remaining balance, overdue amount and next due date per customer.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      sales: z.array(
        z.object({
          id: z.number(),
          customerId: z.number().nullable(),
          customerName: z.string(),
          date: z.string(),
          total: z.number(),
          downPayment: z.number(),
          paidTotal: z.number(),
          remaining: z.number(),
          overdueAmount: z.number(),
          nextDueDate: z.string().nullable(),
          items: z.array(
            z.object({
              productName: z.string(),
              qty: z.number(),
              salePrice: z.number(),
            }),
          ),
          installments: z.array(
            z.object({
              id: z.number(),
              dueDate: z.string(),
              amount: z.number(),
              paidAmount: z.number(),
              overdue: z.boolean(),
            }),
          ),
          payments: z.array(
            z.object({
              id: z.number(),
              amount: z.number(),
              date: z.string(),
              note: z.string(),
              createdBy: z.string(),
            }),
          ),
        }),
      ),
      totalOutstanding: z.number(),
      totalOverdue: z.number(),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const today = todayStr();
      const sales = await db
        .select()
        .from(schema.creditSales)
        .where(eq(schema.creditSales.shopId, shopId))
        .orderBy(desc(schema.creditSales.id))
        .limit(200);
      const ids = sales.map((s) => s.id);
      const items = ids.length
        ? await db
            .select()
            .from(schema.creditSaleItems)
            .where(inArray(schema.creditSaleItems.creditSaleId, ids))
        : [];
      const insts = ids.length
        ? await db
            .select()
            .from(schema.creditInstallments)
            .where(inArray(schema.creditInstallments.creditSaleId, ids))
            .orderBy(asc(schema.creditInstallments.dueDate))
        : [];
      const pays = ids.length
        ? await db
            .select()
            .from(schema.creditPayments)
            .where(inArray(schema.creditPayments.creditSaleId, ids))
            .orderBy(desc(schema.creditPayments.id))
        : [];
      const group = <T extends { creditSaleId: number }>(rows: T[]) => {
        const m = new Map<number, T[]>();
        for (const r of rows) {
          const arr = m.get(r.creditSaleId) ?? [];
          arr.push(r);
          m.set(r.creditSaleId, arr);
        }
        return m;
      };
      const itemsBy = group(items);
      const instsBy = group(insts);
      const paysBy = group(pays);
      const mask = await publicNameMask(db, shopId);
      let totalOutstanding = 0;
      let totalOverdue = 0;
      const out = sales.map((s) => {
        const myInsts = instsBy.get(s.id) ?? [];
        const myPays = paysBy.get(s.id) ?? [];
        const paidTotal = myPays.reduce((sum, p) => sum + p.amount, 0);
        const remaining = Math.round((s.total - paidTotal) * 100) / 100;
        const overdueAmount = myInsts
          .filter((i) => i.dueDate < today && i.paidAmount < i.amount)
          .reduce((sum, i) => sum + (i.amount - i.paidAmount), 0);
        const nextDue =
          myInsts.find((i) => i.paidAmount < i.amount)?.dueDate ?? null;
        totalOutstanding += Math.max(0, remaining);
        totalOverdue += overdueAmount;
        return {
          id: s.id,
          customerId: s.customerId,
          customerName: s.customerName,
          date: s.date,
          total: s.total,
          downPayment: s.downPayment,
          paidTotal,
          remaining,
          overdueAmount: Math.round(overdueAmount * 100) / 100,
          nextDueDate: nextDue,
          items: (itemsBy.get(s.id) ?? []).map((i) => ({
            productName: i.productName,
            qty: i.qty,
            salePrice: i.salePrice,
          })),
          installments: myInsts.map((i) => ({
            id: i.id,
            dueDate: i.dueDate,
            amount: i.amount,
            paidAmount: i.paidAmount,
            overdue: i.dueDate < today && i.paidAmount < i.amount,
          })),
          payments: myPays.map((p) => ({
            id: p.id,
            amount: p.amount,
            date: p.date,
            note: p.note,
            createdBy: mask(p.createdBy),
          })),
        };
      });
      return {
        sales: out,
        totalOutstanding: Math.round(totalOutstanding * 100) / 100,
        totalOverdue: Math.round(totalOverdue * 100) / 100,
      };
    },
  }),

  recordCreditPayment: defineAction({
    description: "Records a collection payment against a credit/installment sale and applies it to the earliest unpaid installments.",
    request: z.object({
      ...shopAuthField,
      creditSaleId: z.number().int().positive(),
      amount: z.number().min(0.01).max(100000000),
      note: z.string().trim().max(200).default(""),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.creditSales)
        .where(
          and(eq(schema.creditSales.id, args.creditSaleId), eq(schema.creditSales.shopId, shopId)),
        )
        .limit(1);
      const sale = rows[0];
      if (!sale) throw new Error("عملية البيع الآجل غير موجودة");
      const pays = await db
        .select()
        .from(schema.creditPayments)
        .where(eq(schema.creditPayments.creditSaleId, sale.id));
      const paidSoFar = pays.reduce((s, p) => s + p.amount, 0);
      if (paidSoFar + args.amount > sale.total + 0.001)
        throw new Error("المبلغ أكبر من المتبقي على العميل");
      await db.insert(schema.creditPayments).values({
        creditSaleId: sale.id,
        amount: args.amount,
        date: todayStr(),
        note: args.note,
        createdBy: args.actor,
        createdAt: Date.now(),
      });
      let left = args.amount;
      const insts = await db
        .select()
        .from(schema.creditInstallments)
        .where(eq(schema.creditInstallments.creditSaleId, sale.id))
        .orderBy(asc(schema.creditInstallments.dueDate));
      for (const inst of insts) {
        if (left <= 0) break;
        const due = inst.amount - inst.paidAmount;
        if (due <= 0) continue;
        const add = Math.min(due, left);
        await db
          .update(schema.creditInstallments)
          .set({ paidAmount: Math.round((inst.paidAmount + add) * 100) / 100 })
          .where(eq(schema.creditInstallments.id, inst.id));
        left = Math.round((left - add) * 100) / 100;
      }
      await logActivity(db, args.actor, "تحصيل دفعة آجل/تقسيط", `${sale.customerName} — ${args.amount} ج`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  listPriceAlerts: defineAction({
    description: "Lists the caller's own shop's purchase-price change alerts: supplier cost changed versus the last recorded cost, with a suggested sale price preserving the profit margin.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      alerts: z.array(
        z.object({
          id: z.number(),
          productId: z.number(),
          productName: z.string(),
          oldCost: z.number(),
          newCost: z.number(),
          oldSalePrice: z.number(),
          suggestedSalePrice: z.number(),
          status: z.string(),
          createdAt: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.priceAlerts)
        .where(eq(schema.priceAlerts.shopId, shopId))
        .orderBy(desc(schema.priceAlerts.id))
        .limit(100);
      return {
        alerts: rows.map((a) => ({
          id: a.id,
          productId: a.productId,
          productName: a.productName,
          oldCost: a.oldCost,
          newCost: a.newCost,
          oldSalePrice: a.oldSalePrice,
          suggestedSalePrice: a.suggestedSalePrice,
          status: a.status,
          createdAt: a.createdAt,
        })),
      };
    },
  }),

  applyPriceAlert: defineAction({
    description: "Manager applies a price alert's suggested sale price to the product.",
    request: z.object({
      ...shopAuthField,
      id: z.number().int().positive(),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const rows = await db
        .select()
        .from(schema.priceAlerts)
        .where(
          and(eq(schema.priceAlerts.id, args.id), eq(schema.priceAlerts.shopId, shopId)),
        )
        .limit(1);
      const a = rows[0];
      if (!a) throw new Error("التنبيه غير موجود");
      await db
        .update(schema.products)
        .set({ salePrice: a.suggestedSalePrice })
        .where(eq(schema.products.id, a.productId));
      await db
        .update(schema.priceAlerts)
        .set({ status: "applied" })
        .where(eq(schema.priceAlerts.id, a.id));
      await logActivity(db, args.actor, "تطبيق سعر بيع مقترح", `${a.productName} ← ${a.suggestedSalePrice} ج`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  dismissPriceAlert: defineAction({
    description: "Manager dismisses a price alert, keeping the current sale price.",
    request: z.object({
      ...shopAuthField,
      id: z.number().int().positive(),
      actor: z.string().trim().min(1).max(60),
    }),
    response: okResponse,
    async handler(ctx, args): Promise<Ok> {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      await db
        .update(schema.priceAlerts)
        .set({ status: "dismissed" })
        .where(
          and(eq(schema.priceAlerts.id, args.id), eq(schema.priceAlerts.shopId, shopId)),
        );
      await logActivity(db, args.actor, "تجاهل تنبيه تغير سعر شراء", `#${args.id}`, shopId);
      ctx.invalidateQueries();
      return { ok: true as const };
    },
  }),

  customerReport: defineAction({
    description: "Customer report for the caller's own shop: per-customer invoice count, total purchases and loyalty points.",
    request: z.object({ ...shopAuthField }),
    response: z.object({
      customers: z.array(
        z.object({
          name: z.string(),
          invoices: z.number(),
          total: z.number(),
          points: z.number(),
        }),
      ),
    }),
    async handler(ctx, args) {
      const { shopId } = await requireShopUser(ctx, args.sessionToken);
      const db = ctx.db<typeof schema>();
      const invs = await db
        .select()
        .from(schema.invoices)
        .where(
          and(
            eq(schema.invoices.shopId, shopId),
            eq(schema.invoices.status, "completed"),
          ),
        );
      const map = new Map<string, { invoices: number; total: number }>();
      for (const i of invs) {
        const e = map.get(i.customerName) ?? { invoices: 0, total: 0 };
        e.invoices += 1;
        e.total += i.total;
        map.set(i.customerName, e);
      }
      const cs = await db
        .select()
        .from(schema.customers)
        .where(eq(schema.customers.shopId, shopId));
      const pointsByName = new Map(cs.map((c) => [c.name, c.points]));
      return {
        customers: [...map.entries()]
          .map(([name, v]) => ({
            name,
            invoices: v.invoices,
            total: v.total,
            points: pointsByName.get(name) ?? 0,
          }))
          .sort((a, b) => b.total - a.total),
      };
    },
  }),
} satisfies ActionsModule;
