import { integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const meta = sqliteTable("meta", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
});

// --- Multi-tenancy ---------------------------------------------------------
// Every shop is one row in `subscribers`; every shop-owned row carries that
// shop's id in `shop_id`, and every shop action resolves the caller's shop
// from his login session and filters by it — so one shop's users, products,
// invoices and money are never visible to another shop or mixed with them.
// The program owner is global: his user row has shop_id NULL and his area
// (subscribers, revenue, releases, AI) is platform-wide by design.
export const users = sqliteTable("users", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  // Tenant: the shop (subscriber) this row belongs to. Null only for
  // the single global program-owner user, who belongs to no shop.
  shopId: integer("shop_id"),
  name: text("name").notNull(),
  pin: text("pin").notNull(),
  role: text("role", { enum: ["owner", "manager", "cashier"] }).notNull(),
  shiftName: text("shift_name"),
  active: integer("active").notNull().default(1),
  monthlySalary: real("monthly_salary").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

export const products = sqliteTable("products", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  name: text("name").notNull(),
  barcode: text("barcode").notNull().default(""),
  category: text("category").notNull().default("عام"),
  costPrice: real("cost_price").notNull().default(0),
  salePrice: real("sale_price").notNull().default(0),
  stock: integer("stock").notNull().default(0),
  minStock: integer("min_stock").notNull().default(3),
  warrantyMonths: integer("warranty_months").notNull().default(0),
  supplier: text("supplier").notNull().default(""),
  expiryDate: text("expiry_date"),
  activeIngredient: text("active_ingredient").notNull().default(""),
  // Business-type variant descriptor: size/color for a clothing shop,
  // model/color for electronics, unused (empty) for the other types.
  variant: text("variant").notNull().default(""),
  // Three generic detail slots whose LABELS come from the business type's
  // profile (brand/season for clothing, concentration/packaging for a
  // fertilizer factory, production line for a garment factory, …). Every
  // subtype names its own detail fields; the columns stay generic.
  detail1: text("detail1").notNull().default(""),
  detail2: text("detail2").notNull().default(""),
  detail3: text("detail3").notNull().default(""),
  // Per-item VAT rate in percent (e.g. a medicine's own tax). Null means
  // the item follows the program-wide VAT rate from settings.
  taxRate: real("tax_rate"),
  createdAt: integer("created_at").notNull(),
});

export const customers = sqliteTable("customers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  name: text("name").notNull(),
  phone: text("phone").notNull().default(""),
  points: integer("points").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

export const suppliers = sqliteTable("suppliers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  name: text("name").notNull(),
  phone: text("phone").notNull().default(""),
  notes: text("notes").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});

export const invoices = sqliteTable("invoices", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  number: integer("number").notNull(),
  date: text("date").notNull(),
  cashierName: text("cashier_name").notNull(),
  customerName: text("customer_name").notNull().default("عميل نقدي"),
  total: real("total").notNull(),
  costTotal: real("cost_total").notNull(),
  discount: real("discount").notNull().default(0),
  vat: real("vat").notNull().default(0),
  status: text("status", {
    enum: ["completed", "returned", "exchanged"],
  })
    .notNull()
    .default("completed"),
  createdAt: integer("created_at").notNull(),
});

export const invoiceItems = sqliteTable("invoice_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  invoiceId: integer("invoice_id").notNull(),
  productId: integer("product_id").notNull(),
  productName: text("product_name").notNull(),
  qty: integer("qty").notNull(),
  salePrice: real("sale_price").notNull(),
  costPrice: real("cost_price").notNull(),
  // Per-line note whose label/options come from the business profile —
  // e.g. cooking method (مشوي/مقلي) on a fish-restaurant invoice line.
  note: text("note").notNull().default(""),
});

export const purchases = sqliteTable("purchases", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  date: text("date").notNull(),
  supplierName: text("supplier_name").notNull().default(""),
  productId: integer("product_id"),
  productName: text("product_name").notNull(),
  qty: integer("qty").notNull(),
  unitCost: real("unit_cost").notNull(),
  discountPercent: real("discount_percent").notNull().default(0),
  discountAmount: real("discount_amount").notNull().default(0),
  total: real("total").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const expenses = sqliteTable("expenses", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  date: text("date").notNull(),
  label: text("label").notNull(),
  amount: real("amount").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const daySessions = sqliteTable("day_sessions", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  date: text("date").notNull(),
  openedBy: text("opened_by").notNull(),
  openedAt: integer("opened_at").notNull(),
  closedAt: integer("closed_at"),
  status: text("status", { enum: ["open", "closed"] })
    .notNull()
    .default("open"),
});

export const subscribers = sqliteTable("subscribers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopName: text("shop_name").notNull(),
  managerName: text("manager_name").notNull(),
  phone: text("phone").notNull().default(""),
  businessType: text("business_type").notNull().default("أخرى"),
  status: text("status", {
    enum: ["trial", "active", "frozen", "expired"],
  })
    .notNull()
    .default("trial"),
  isSelf: integer("is_self").notNull().default(0),
  // Unguessable device-binding token for this shop: issued to the shop's
  // own device at registration and required by the login screen to load
  // THIS shop's users (listShopUsers). Shop ids are sequential, so the id
  // alone must never be enough for a stranger to pull a shop's name/users.
  accessToken: text("access_token").notNull().default(""),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  pricePerMonth: real("price_per_month").notNull().default(70),
  createdAt: integer("created_at").notNull(),
});

export const payments = sqliteTable("payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  subscriberId: integer("subscriber_id").notNull(),
  amount: real("amount").notNull(),
  method: text("method", {
    enum: ["cash", "vodafone", "instapay", "bank"],
  }).notNull(),
  months: integer("months").notNull().default(1),
  date: text("date").notNull(),
  note: text("note").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});

export const messages = sqliteTable("messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  subscriberId: integer("subscriber_id"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  kind: text("kind", { enum: ["inbox", "popup"] })
    .notNull()
    .default("inbox"),
  isRead: integer("is_read").notNull().default(0),
  deliverAt: integer("deliver_at"),
  createdAt: integer("created_at").notNull(),
});

// Client → developer messages («التواصل مع المطور»): a shop user writes to
// the program owner (the developer) from inside his own copy; the message
// lands in the owner's own inbox on his page, with its shop and sender
// recorded, until he marks it read.
export const devMessages = sqliteTable("dev_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  shopName: text("shop_name").notNull().default(""),
  senderName: text("sender_name").notNull().default(""),
  senderRole: text("sender_role").notNull().default(""),
  body: text("body").notNull(),
  isRead: integer("is_read").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

export const releases = sqliteTable("releases", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  version: text("version").notNull(),
  notes: text("notes").notNull().default(""),
  graceDays: integer("grace_days").notNull().default(7),
  price: real("price").notNull().default(0),
  configJson: text("config_json").notNull().default("{}"),
  publishedAt: integer("published_at").notNull(),
});

export const featureFlags = sqliteTable("feature_flags", {
  key: text("key").primaryKey(),
  label: text("label").notNull(),
  enabled: integer("enabled").notNull().default(1),
  draftEnabled: integer("draft_enabled"),
});

export const activityLog = sqliteTable("activity_log", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  actor: text("actor").notNull(),
  action: text("action").notNull(),
  detail: text("detail").notNull().default(""),
  createdAt: integer("created_at").notNull(),
});

export const aiChats = sqliteTable("ai_chats", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  role: text("role", { enum: ["user", "assistant"] }).notNull(),
  text: text("text").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const branches = sqliteTable("branches", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  name: text("name").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const branchStock = sqliteTable("branch_stock", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  branchId: integer("branch_id").notNull(),
  productId: integer("product_id").notNull(),
  qty: integer("qty").notNull().default(0),
});

export const transfers = sqliteTable("transfers", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  date: text("date").notNull(),
  productId: integer("product_id").notNull(),
  productName: text("product_name").notNull(),
  qty: integer("qty").notNull(),
  branchId: integer("branch_id").notNull(),
  branchName: text("branch_name").notNull(),
  direction: text("direction", { enum: ["to_branch", "from_branch"] }).notNull(),
  status: text("status", { enum: ["pending", "received"] })
    .notNull()
    .default("pending"),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const attendance = sqliteTable("attendance", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  date: text("date").notNull(),
  userId: integer("user_id").notNull(),
  userName: text("user_name").notNull(),
  checkInAt: integer("check_in_at"),
  checkOutAt: integer("check_out_at"),
});

export const tasks = sqliteTable("tasks", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  title: text("title").notNull(),
  assignee: text("assignee").notNull().default(""),
  priority: text("priority", { enum: ["high", "medium", "low"] })
    .notNull()
    .default("medium"),
  status: text("status", { enum: ["open", "done"] })
    .notNull()
    .default("open"),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const customerNotes = sqliteTable("customer_notes", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  customerId: integer("customer_id").notNull(),
  kind: text("kind", { enum: ["general", "health", "warning"] })
    .notNull()
    .default("general"),
  note: text("note").notNull(),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const creditSales = sqliteTable("credit_sales", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  customerId: integer("customer_id"),
  customerName: text("customer_name").notNull(),
  date: text("date").notNull(),
  total: real("total").notNull(),
  downPayment: real("down_payment").notNull().default(0),
  installmentsCount: integer("installments_count").notNull().default(1),
  firstDueDate: text("first_due_date").notNull(),
  intervalDays: integer("interval_days").notNull().default(30),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const creditSaleItems = sqliteTable("credit_sale_items", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  creditSaleId: integer("credit_sale_id").notNull(),
  productId: integer("product_id").notNull(),
  productName: text("product_name").notNull(),
  qty: integer("qty").notNull(),
  salePrice: real("sale_price").notNull(),
});

export const creditInstallments = sqliteTable("credit_installments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  creditSaleId: integer("credit_sale_id").notNull(),
  dueDate: text("due_date").notNull(),
  amount: real("amount").notNull(),
  paidAmount: real("paid_amount").notNull().default(0),
});

export const creditPayments = sqliteTable("credit_payments", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  creditSaleId: integer("credit_sale_id").notNull(),
  amount: real("amount").notNull(),
  date: text("date").notNull(),
  note: text("note").notNull().default(""),
  createdBy: text("created_by").notNull(),
  createdAt: integer("created_at").notNull(),
});

export const priceAlerts = sqliteTable("price_alerts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  productId: integer("product_id").notNull(),
  productName: text("product_name").notNull(),
  oldCost: real("old_cost").notNull(),
  newCost: real("new_cost").notNull(),
  oldSalePrice: real("old_sale_price").notNull(),
  suggestedSalePrice: real("suggested_sale_price").notNull(),
  status: text("status", { enum: ["pending", "applied", "dismissed"] })
    .notNull()
    .default("pending"),
  createdAt: integer("created_at").notNull(),
});

export const stockCounts = sqliteTable("stock_counts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  shopId: integer("shop_id"),
  date: text("date").notNull(),
  productId: integer("product_id").notNull(),
  productName: text("product_name").notNull(),
  systemQty: integer("system_qty").notNull(),
  countedQty: integer("counted_qty").notNull(),
  settled: integer("settled").notNull().default(0),
  createdAt: integer("created_at").notNull(),
});

// Login sessions: login verifies the PIN once and issues an opaque token;
// owner-only actions present that token and the server re-checks it here
// (and the linked user's role) on every call.
export const sessions = sqliteTable("sessions", {
  token: text("token").primaryKey(),
  userId: integer("user_id").notNull(),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
});
