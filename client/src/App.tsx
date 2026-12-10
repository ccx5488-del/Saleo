import { useEffect, useMemo, useRef, useState } from "react";
import {
useMutation,
useQuery,
useQueryClient,
} from "@tanstack/react-query";
import {
Bar,
BarChart,
CartesianGrid,
Legend,
ResponsiveContainer,
Tooltip,
XAxis,
YAxis,
} from "recharts";
import { api, setSessionToken, type ApiResponse } from "./api";
import {
loadAlertStore,
syncAlertStore,
markAlertFired,
dueAlertGated as findDueAlert,
upcomingAlerts,
type AlertStore,
} from "./alertStore";
import { actionFields } from "./action-fields";
import type { Actions } from "../../server/src/actions";
import { barcodeSvgString, code128Widths, totalModules } from "./barcode";
const saleoLogoUrl = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 256 256'%3E%3Crect width='256' height='256' rx='48' fill='%230f172a'/%3E%3Cpath d='M40 182 L128 35 L216 182 Z' fill='%23c9a227'/%3E%3Ctext x='128' y='158' text-anchor='middle' font-family='Arial,sans-serif' font-size='64' font-weight='bold' fill='%230f172a'%3ES%3C/text%3E%3C/svg%3E";
import {
  ArrowLeftRight,
  BarChart3,
  Bot,
  Boxes,
  CreditCard,
  LayoutDashboard,
  Mail,
  MailOpen,
  MessageCircle,
  Package,
  Receipt,
  ScanBarcode,
  Settings,
  ShoppingCart,
  Upload,
  Users,
  UsersRound,
  type LucideIcon,
} from "lucide-react";

const FIELDS = actionFields<typeof Actions>();

type State = ApiResponse<typeof api, "getState">;
type Product = ApiResponse<typeof api, "listProducts">["products"][number];
type Subscriber = ApiResponse<typeof api, "listSubscribers">["subscribers"][number];
type SessionUser = { id: number; name: string; role: string; shiftName: string | null; sessionToken: string };

// The device remembers which shop it belongs to (the shop's id only — no
// data), so a returning client opens HIS OWN shop's login directly. There
// is no shop directory anywhere: a device with nothing saved here sees no
// shop at all, only the new-shop registration. Registration stores the new
// shop's id here the moment the shop is created.
const SHOP_ID_KEY = "saleo.shopId";

// The device-binding token of THIS device's shop, issued by the server at
// registration (or after a one-time PIN proof via bindShopDevice) and
// stored beside the shop id. The login screen presents it to
// listShopUsers: the saved shop id alone — sequential and guessable — is
// never enough for the server to release a shop's name or users.
const SHOP_TOKEN_KEY = "saleo.shopToken";

// The interface is organised as main headings only — never one long flat
// list. Classification rule (the owner's): a heading holds ONLY what truly
// belongs to it — pharmacies are their own heading, bookstores their own,
// clothing shops their own — and anything that stands on its own is never
// forced under another heading; it stays a main heading by itself (gold &
// jewellery, watches & glasses, a flower shop, a kiosk). Each main heading
// opens only its correct sub-types: «مطاعم وكافيهات» opens a fish
// restaurant, a grill, a foul & taameya place and a café; «مصانع» opens a
// fertilizer factory, a garment factory, a food factory and a plastics
// factory. Every sub-type carries its own detailed needs: its fields, its
// ready categories, its unit, and per-line invoice notes where the trade
// needs them (a fish restaurant's invoice lines carry the cooking method)
// — and a «فاتورة عادية» plain-invoice choice is always available under
// every sub-type, so anything not covered by the choices still bills
// normally and work never stops.
const BUSINESS_GROUPS: { label: string; types: string[] }[] = [
  {
    label: "مطاعم وكافيهات",
    types: [
      "مطعم وكافيه",
      "مطعم سمك",
      "مطعم مشويات",
      "مطعم فول وطعمية",
      "مطعم وجبات سريعة",
      "كافيه",
      "نشاط عصير",
      "نشاط آيس كريم",
    ],
  },
  {
    label: "مصانع",
    types: [
      "مصنع أغذية",
      "مصنع ألبان",
      "مصنع ملابس",
      "مصنع أسمدة وكيماويات",
      "مصنع بلاستيك",
      "مصنع أثاث",
      "مصنع أدوية",
      "مصنع ورق وكرتون",
      "مصنع حديد ومعادن",
    ],
  },
  {
    label: "صيدليات",
    types: ["صيدلية", "صيدلية بيطرية"],
  },
  {
    label: "أنشطة ملابس",
    types: ["ملابس وأحذية", "أحذية وشنط", "أقمشة ومستلزمات خياطة"],
  },
  {
    label: "سوبر ماركت وبقالة",
    types: ["سوبر ماركت وبقالة"],
  },
  {
    label: "مكتبات",
    types: ["مكتبة وقرطاسية", "نشاط تصوير وطباعة"],
  },
  {
    label: "إلكترونيات وموبايلات",
    types: [
      "إلكترونيات وأجهزة وموبايلات",
      "إكسسوارات موبايل",
      "قطع غيار موبايل وصيانة",
    ],
  },
  {
    label: "أنشطة أغذية",
    types: [
      "مخبز وحلويات",
      "جزارة ولحوم",
      "خضار وفاكهة",
      "ألبان وأجبان",
      "أسماك",
      "عطارة وأعشاب",
      "نشاط عسل ومنتجات طبيعية",
      "محمصات ومكسرات",
    ],
  },
  {
    label: "صحة وجمال",
    types: ["عطور ومستحضرات تجميل", "نشاط حلاقة وتجميل"],
  },
  {
    label: "سيارات ودراجات",
    types: ["قطع غيار سيارات", "كاوتش وبطاريات سيارات", "دراجات وموتوسيكلات"],
  },
  {
    label: "بناء وتشطيب",
    types: [
      "حدايد وبويات وعدد",
      "أدوات سباكة وكهرباء",
      "سيراميك وأدوات صحية",
      "ألوميتال ومطابخ",
      "زجاج ومرايات",
    ],
  },
  {
    label: "أثاث ومفروشات",
    types: ["أثاث ومفروشات", "سجاد وستائر"],
  },
  {
    label: "مستلزمات المنزل",
    types: [
      "أدوات منزلية وكهربائية",
      "منظفات",
      "ورقيات ومناديل",
      "بلاستيكات وخردوات",
    ],
  },
  {
    label: "ترفيه ورياضة وأطفال",
    types: ["ألعاب أطفال", "أدوات رياضية", "أدوات صيد ورحلات", "بلايستيشن وإنترنت كافيه"],
  },
  {
    label: "حيوانات وأعلاف",
    types: ["أعلاف ودواجن", "مستلزمات حيوانات أليفة"],
  },
  {
    label: "خدمات",
    types: ["مغسلة ملابس", "صيانة أجهزة وورشة"],
  },
  {
    label: "ذهب ومجوهرات",
    types: ["ذهب ومجوهرات"],
  },
  {
    label: "فضيات وتحف",
    types: ["فضيات وتحف"],
  },
  {
    label: "ساعات ونظارات",
    types: ["ساعات ونظارات"],
  },
  {
    label: "ورد وهدايا",
    types: ["نشاط ورد وهدايا"],
  },
  {
    label: "كشك",
    types: ["كشك"],
  },
];

const BUSINESS_TYPES: string[] = [
  ...BUSINESS_GROUPS.flatMap((g) => g.types),
  "أخرى",
];

// Every sub-type gets its own workspace: each section shows only what
// belongs to that business. The client picks his type himself (first-run
// setup, and later the place manager from his settings), and the whole
// program reshapes around it — product fields (variant + up to three named
// detail fields), ready categories, its own unit, its discount name, and
// per-line invoice notes where the trade needs them. Switching type only
// hides the other businesses' fields; it never deletes any data.
type BizProfile = {
  warranty: boolean;
  expiry: boolean;
  activeIngredient: boolean;
  health: boolean;
  variantLabel: string | null;
  details: string[];
  lineNote: { label: string; options: string[] } | null;
  discountLabel: string;
  unitLabel: string;
  categories: string[];
  defaultCategory: string;
  productsLabel: string;
  inventoryLabel: string;
  tagline: string;
};

// A «نشاط آخر» shop configures these fields for itself (server-stored).
type CustomProfile = {
  warranty: boolean;
  expiry: boolean;
  activeIngredient: boolean;
  health: boolean;
  variantLabel: string;
  details: string[];
  categories: string[];
};

const BASE_PROFILE: BizProfile = {
  warranty: false,
  expiry: false,
  activeIngredient: false,
  health: false,
  variantLabel: null,
  details: [],
  lineNote: null,
  discountLabel: "خصم المورد",
  unitLabel: "قطعة",
  categories: ["عام"],
  defaultCategory: "عام",
  productsLabel: "المنتجات",
  inventoryLabel: "الجرد والمخزون",
  tagline: "",
};

function prof(
  p: Partial<BizProfile> & { categories: string[]; tagline: string },
): BizProfile {
  return { ...BASE_PROFILE, ...p };
}

const GENERIC_PROFILE: BizProfile = {
  warranty: true,
  expiry: true,
  activeIngredient: true,
  health: true,
  variantLabel: "المقاس / الموديل / اللون",
  details: [],
  lineNote: null,
  discountLabel: "خصم المورد",
  unitLabel: "قطعة",
  categories: ["عام"],
  defaultCategory: "عام",
  productsLabel: "المنتجات والبدائل",
  inventoryLabel: "الجرد والضمان والصلاحية",
  tagline: "كل الخانات متاحة — اختر نوع نشاط محدداً لتظهر لك خانات نشاطك فقط",
};

const SUPERMARKET_PROFILE = prof({
  expiry: true,
  categories: ["مواد غذائية", "مشروبات", "ألبان وأجبان", "لحوم ودواجن", "خضار وفاكهة", "مخبوزات وحلويات", "مجمدات", "منظفات وعناية", "عام"],
  inventoryLabel: "الجرد والصلاحية",
  tagline: "تنبيهات صلاحية الأغذية قبل انتهائها، وأقسام السوبر ماركت والبقالة الجاهزة",
});

const BOOKSTORE_PROFILE = prof({
  categories: ["كتب", "أدوات مكتبية", "قرطاسية", "أدوات مدرسية", "طابعات وأحبار", "ألعاب وهدايا", "عام"],
  tagline: "أقسام الكتب والقرطاسية والأدوات المكتبية والمدرسية الجاهزة",
});

const CLOTHING_PROFILE = prof({
  variantLabel: "المقاس",
  details: ["البراند", "اللون", "الموسم"],
  categories: ["رجالي", "حريمي", "أطفال", "أحذية", "إكسسوارات", "ملابس رياضية", "عام"],
  tagline: "البراند والمقاس واللون والموسم لكل قطعة، وأقسام الملابس الجاهزة",
});

const BUSINESS_PROFILES: Record<string, BizProfile> = {
  // ---- أنشطة ----
  "سوبر ماركت وبقالة": SUPERMARKET_PROFILE,
  "سوبر ماركت": SUPERMARKET_PROFILE,
  "صيدلية": prof({
    expiry: true,
    activeIngredient: true,
    health: true,
    discountLabel: "الخصم الصيدلي",
    categories: ["مسكنات وخافض حرارة", "مضادات حيوية", "أدوية مزمنة", "فيتامينات ومكملات", "عناية شخصية", "أم وطفل", "مستلزمات طبية", "عام"],
    productsLabel: "المنتجات والبدائل",
    inventoryLabel: "الجرد والصلاحية",
    tagline: "المادة الفعالة والبدائل، تنبيهات الصلاحية، السجل الصحي للعملاء وتحذيرات الموانع، والخصم الصيدلي في المشتريات",
  }),
  "صيدلية بيطرية": prof({
    expiry: true,
    activeIngredient: true,
    details: ["الجرعة / التركيز"],
    categories: ["أدوية بيطرية", "لقاحات", "أغذية حيوانات", "مستلزمات تربية", "عام"],
    productsLabel: "المنتجات والبدائل",
    inventoryLabel: "الجرد والصلاحية",
    tagline: "المادة الفعالة والبدائل وتنبيهات الصلاحية لأدوية ومستلزمات الحيوانات",
  }),
  "مكتبة وقرطاسية": BOOKSTORE_PROFILE,
  "مكتبة وأدوات مكتبية": BOOKSTORE_PROFILE,
  "كشك": prof({
    expiry: true,
    categories: ["مشروبات", "سجائر", "شيبس وتسالي", "شيكولاتة وبسكويت", "كروت شحن", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "أقسام الكشك الجاهزة: مشروبات وتسالي وكروت شحن، مع تنبيه صلاحية",
  }),
  "نشاط ورد وهدايا": prof({
    variantLabel: "المناسبة",
    categories: ["ورد طبيعي", "بوكيهات جاهزة", "هدايا", "شيكولاتة", "تغليف وتزيين", "عام"],
    tagline: "أقسام الورد والبوكيهات والهدايا والتغليف الجاهزة",
  }),
  "ذهب ومجوهرات": prof({
    variantLabel: "العيار",
    details: ["الوزن بالجرام", "المصنعية"],
    categories: ["ذهب عيار 21", "ذهب عيار 18", "فضة", "مجوهرات وألماس", "سبائك وجنيهات ذهب", "عام"],
    tagline: "العيار والوزن بالجرام والمصنعية لكل قطعة، وأقسام الذهب والمجوهرات الجاهزة",
  }),
  "فضيات وتحف": prof({
    variantLabel: "الخامة",
    categories: ["فضيات", "تحف وأنتيكات", "هدايا", "عام"],
    tagline: "أقسام الفضيات والتحف والهدايا الجاهزة",
  }),
  "نشاط تصوير وطباعة": prof({
    unitLabel: "خدمة",
    categories: ["تصوير مستندات", "طباعة", "تجليد وتغليف", "خدمات طلابية", "عام"],
    tagline: "خدمات التصوير والطباعة والتجليد — الخدمة هي وحدة البيع",
  }),
  "مستلزمات حيوانات أليفة": prof({
    expiry: true,
    categories: ["أغذية حيوانات", "إكسسوارات", "أدوية وعناية", "أقفاص ومستلزمات", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "أغذية الحيوانات بتنبيه صلاحية، وأقسام الإكسسوارات والعناية الجاهزة",
  }),
  // ---- إلكترونيات وموبايلات ----
  "إلكترونيات وأجهزة وموبايلات": prof({
    warranty: true,
    variantLabel: "الموديل",
    details: ["اللون", "البراند"],
    categories: ["موبايلات وأجهزة لوحية", "شاشات وتلفزيونات", "أجهزة منزلية", "صوتيات وسماعات", "حواسيب ولابتوبات", "إكسسوارات", "عام"],
    inventoryLabel: "الجرد والضمان",
    tagline: "الضمان ومتابعته بعد البيع، والموديل واللون والبراند لكل جهاز، وأقسام الأجهزة الجاهزة",
  }),
  "إكسسوارات موبايل": prof({
    variantLabel: "موديل الموبايل",
    details: ["اللون"],
    categories: ["جرابات", "شواحن وكابلات", "سماعات", "حماية شاشة", "بطاريات", "ذواكر وشرائح", "عام"],
    tagline: "موديل الموبايل واللون لكل إكسسوار، وأقسام الإكسسوارات الجاهزة",
  }),
  "قطع غيار موبايل وصيانة": prof({
    variantLabel: "موديل الموبايل",
    details: ["اللون"],
    categories: ["شاشات", "بطاريات", "منافذ شحن", "كاميرات", "قطع صيانة", "خدمات صيانة", "عام"],
    tagline: "قطع الغيار حسب موديل الموبايل، وخدمات الصيانة في نفس الفاتورة",
  }),
  "ساعات ونظارات": prof({
    warranty: true,
    variantLabel: "الموديل",
    details: ["البراند"],
    categories: ["ساعات يد", "نظارات طبية", "نظارات شمسية", "عدسات", "إكسسوارات وصيانة", "عام"],
    inventoryLabel: "الجرد والضمان",
    tagline: "ضمان الساعات، والموديل والبراند لكل قطعة",
  }),
  // ---- ملابس وأزياء ----
  "ملابس وأحذية": CLOTHING_PROFILE,
  "ملابس": CLOTHING_PROFILE,
  "أحذية وشنط": prof({
    variantLabel: "المقاس",
    details: ["اللون", "البراند", "الموسم"],
    categories: ["أحذية رجالي", "أحذية حريمي", "أحذية أطفال", "شنط", "أحذية رياضية", "عام"],
    tagline: "المقاس واللون والبراند والموسم لكل قطعة، وأقسام الأحذية والشنط الجاهزة",
  }),
  "أقمشة ومستلزمات خياطة": prof({
    variantLabel: "اللون",
    details: ["العرض", "الخامة"],
    unitLabel: "متر",
    categories: ["أقمشة", "خيوط وأزرار", "مستلزمات خياطة", "عام"],
    tagline: "البيع بالمتر، مع اللون والعرض والخامة لكل صنف",
  }),
  // ---- أغذية وأنشطة طعام ----
  "مخبز وحلويات": prof({
    expiry: true,
    categories: ["مخبوزات", "حلويات شرقية", "حلويات غربية", "كيك وتورت", "مواد خام", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "تنبيهات صلاحية المخبوزات والحلويات، وأقسام المخبز الجاهزة",
  }),
  "جزارة ولحوم": prof({
    expiry: true,
    variantLabel: "نوع القطعية",
    unitLabel: "كجم",
    categories: ["لحوم حمراء", "لحوم مصنعة", "كبد وقوانص", "دهون", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "البيع بالكيلو، مع نوع القطعية وتنبيهات صلاحية اللحوم",
  }),
  "خضار وفاكهة": prof({
    expiry: true,
    unitLabel: "كجم",
    categories: ["خضروات", "فاكهة", "ورقيات", "تمور", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "البيع بالكيلو، وأقسام الخضار والفاكهة الجاهزة",
  }),
  "ألبان وأجبان": prof({
    expiry: true,
    unitLabel: "كجم",
    categories: ["ألبان", "أجبان", "زبادي", "سمن وزبدة", "بيض", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "البيع بالكيلو وتنبيهات صلاحية الألبان والأجبان",
  }),
  "أسماك": prof({
    expiry: true,
    variantLabel: "الحجم",
    unitLabel: "كجم",
    categories: ["أسماك طازجة", "جمبري ومأكولات بحرية", "أسماك مجمدة", "أسماك مملحة", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "البيع بالكيلو، مع حجم السمك وتنبيهات الصلاحية",
  }),
  "عطارة وأعشاب": prof({
    expiry: true,
    details: ["بلد المنشأ"],
    unitLabel: "كجم",
    categories: ["بهارات", "أعشاب", "زيوت طبيعية", "عسل ومنتجاته", "بقوليات", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "البيع بالكيلو، مع بلد المنشأ وتنبيهات صلاحية العطارة والأعشاب",
  }),
  "نشاط عسل ومنتجات طبيعية": prof({
    expiry: true,
    unitLabel: "عبوة",
    categories: ["عسل نحل", "زيوت طبيعية", "منتجات طبيعية", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "أقسام العسل والمنتجات الطبيعية الجاهزة مع تنبيه الصلاحية",
  }),
  "محمصات ومكسرات": prof({
    expiry: true,
    details: ["نوع التحميص"],
    unitLabel: "كجم",
    categories: ["مكسرات", "بن وقهوة", "تسالي ولب", "تمور", "شيكولاتة", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "البيع بالكيلو، مع نوع التحميص وأقسام المحمصات الجاهزة",
  }),
  "أعلاف ودواجن": prof({
    expiry: true,
    details: ["نسبة البروتين"],
    unitLabel: "كجم",
    categories: ["أعلاف", "دواجن حية", "كتاكيت", "أدوية ومستلزمات تربية", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "الأعلاف بالكيلو مع نسبة البروتين، وأقسام الدواجن ومستلزمات التربية",
  }),
  // ---- مطاعم وكافيهات ----
  "مطعم وكافيه": prof({
    expiry: true,
    unitLabel: "صنف",
    categories: ["وجبات رئيسية", "مشروبات ساخنة", "مشروبات باردة", "حلويات", "إضافات", "مواد خام", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "أصناف المطعم والكافيه الجاهزة، وصلاحية المواد الخام",
  }),
  "مطعم سمك": prof({
    expiry: true,
    details: ["الوزن التقريبي للسمكة"],
    lineNote: { label: "طريقة الطهي", options: ["مشوي", "مقلي", "صينية", "سنجاري", "بدون"] },
    unitLabel: "كجم",
    categories: ["أسماك", "جمبري ومأكولات بحرية", "سلطات ومقبلات", "أرز وصيادية", "مشروبات", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "سعر الكيلو ووزن السمكة، وطريقة الطهي (مشوي/مقلي/صينية) على كل سطر في الفاتورة، وأقسام السلطات والمقبلات",
  }),
  "مطعم مشويات": prof({
    expiry: true,
    lineNote: { label: "درجة الشواء", options: ["خفيفة", "متوسطة", "تامة"] },
    unitLabel: "كجم",
    categories: ["مشويات لحوم", "مشويات دواجن", "سلطات ومقبلات", "خبز وإضافات", "مشروبات", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "المشويات بالكيلو مع درجة الشواء على سطر الفاتورة، وأقسام السلطات والمقبلات",
  }),
  "مطعم فول وطعمية": prof({
    unitLabel: "صنف",
    categories: ["فول", "طعمية", "بطاطس", "سلطات", "مشروبات", "عيش وإضافات", "عام"],
    tagline: "أصناف الفول والطعمية والبطاطس والسلطات الجاهزة",
  }),
  "مطعم وجبات سريعة": prof({
    expiry: true,
    unitLabel: "صنف",
    categories: ["سندويتشات", "وجبات", "مشروبات", "إضافات", "مواد خام", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "أصناف الوجبات السريعة الجاهزة وصلاحية المواد الخام",
  }),
  "كافيه": prof({
    unitLabel: "صنف",
    categories: ["مشروبات ساخنة", "مشروبات باردة", "حلويات", "وجبات خفيفة", "عام"],
    tagline: "مشروبات وحلويات الكافيه الجاهزة",
  }),
  "نشاط عصير": prof({
    expiry: true,
    unitLabel: "كوب",
    categories: ["عصائر طبيعية", "كوكتيلات", "سلطة فاكهة", "مواد خام", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "العصائر بالكوب، وصلاحية الفاكهة والمواد الخام",
  }),
  "نشاط آيس كريم": prof({
    expiry: true,
    categories: ["آيس كريم", "مثلجات", "إضافات وصوصات", "مواد خام", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "أقسام الآيس كريم والمثلجات الجاهزة مع تنبيه الصلاحية",
  }),
  // ---- صحة وجمال ----
  "عطور ومستحضرات تجميل": prof({
    expiry: true,
    variantLabel: "الحجم (مللي)",
    details: ["البراند", "التركيز"],
    unitLabel: "عبوة",
    categories: ["عطور", "مكياج", "عناية بالبشرة", "عناية بالشعر", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "البراند والحجم والتركيز لكل عبوة، وتنبيهات صلاحية مستحضرات التجميل",
  }),
  "نشاط حلاقة وتجميل": prof({
    unitLabel: "خدمة",
    categories: ["خدمات حلاقة", "خدمات تجميل", "منتجات عناية", "عام"],
    tagline: "الخدمة هي وحدة البيع: حلاقة وتجميل ومنتجات عناية",
  }),
  // ---- سيارات ودراجات ----
  "قطع غيار سيارات": prof({
    variantLabel: "موديل السيارة",
    details: ["سنة الصنع", "البراند"],
    categories: ["قطع محرك", "فرامل وعفشة", "كهرباء سيارة", "فلاتر وزيوت", "إكسسوارات", "عام"],
    tagline: "موديل السيارة وسنة الصنع والبراند لكل قطعة غيار",
  }),
  "كاوتش وبطاريات سيارات": prof({
    warranty: true,
    variantLabel: "المقاس",
    details: ["البراند", "سنة الصنع"],
    categories: ["كاوتش", "بطاريات", "جنوط", "خدمات تركيب", "عام"],
    inventoryLabel: "الجرد والضمان",
    tagline: "ضمان البطاريات والكاوتش، والمقاس والبراند وسنة الصنع لكل قطعة",
  }),
  "دراجات وموتوسيكلات": prof({
    warranty: true,
    variantLabel: "الموديل",
    details: ["اللون", "سنة الصنع"],
    categories: ["موتوسيكلات", "دراجات", "قطع غيار", "إكسسوارات وخوذ", "عام"],
    inventoryLabel: "الجرد والضمان",
    tagline: "الضمان والموديل واللون وسنة الصنع للموتوسيكلات والدراجات",
  }),
  // ---- بناء وتشطيب ومنزل ----
  "حدايد وبويات وعدد": prof({
    variantLabel: "المقاس",
    details: ["اللون", "البراند"],
    categories: ["حدايد", "بويات ودهانات", "عدد يدوية", "عدد كهربائية", "مسامير ولوازم", "عام"],
    tagline: "المقاس واللون والبراند للعدد والبويات، وأقسام الحدايد الجاهزة",
  }),
  "أدوات سباكة وكهرباء": prof({
    variantLabel: "المقاس",
    details: ["البراند"],
    categories: ["أدوات سباكة", "أدوات كهرباء", "مواسير ولوازم", "لمبات وإضاءة", "عام"],
    tagline: "المقاس والبراند لأدوات السباكة والكهرباء",
  }),
  "سيراميك وأدوات صحية": prof({
    variantLabel: "المقاس",
    details: ["اللون", "بلد الصنع"],
    unitLabel: "متر",
    categories: ["سيراميك أرضيات", "سيراميك حوائط", "أدوات صحية", "خلاطات", "عام"],
    tagline: "السيراميك بالمتر، مع المقاس واللون وبلد الصنع",
  }),
  "ألوميتال ومطابخ": prof({
    variantLabel: "المقاس",
    details: ["اللون", "نوع القطاع"],
    unitLabel: "متر",
    categories: ["شبابيك وأبواب", "مطابخ", "قطاعات ولوازم", "عام"],
    tagline: "الشغل بالمتر، مع المقاس واللون ونوع القطاع",
  }),
  "زجاج ومرايات": prof({
    variantLabel: "السماكة",
    details: ["النوع"],
    unitLabel: "متر",
    categories: ["زجاج", "مرايات", "أعمال تركيب", "عام"],
    tagline: "الزجاج بالمتر، مع السماكة والنوع",
  }),
  "أثاث ومفروشات": prof({
    variantLabel: "الأبعاد",
    details: ["اللون", "الخامة"],
    categories: ["غرف نوم", "أنتريه وصالون", "سفرة", "مطابخ", "مفروشات وستائر", "عام"],
    tagline: "الأبعاد واللون والخامة لكل قطعة أثاث",
  }),
  "سجاد وستائر": prof({
    variantLabel: "المقاس",
    details: ["اللون", "الخامة"],
    unitLabel: "متر",
    categories: ["سجاد", "موكيت", "ستائر", "مفروشات", "عام"],
    tagline: "السجاد والستائر بالمتر، مع المقاس واللون والخامة",
  }),
  "أدوات منزلية وكهربائية": prof({
    warranty: true,
    variantLabel: "الموديل",
    details: ["اللون", "البراند"],
    categories: ["أجهزة كهربائية", "أدوات مطبخ", "أدوات منزلية", "مفروشات منزلية", "عام"],
    inventoryLabel: "الجرد والضمان",
    tagline: "ضمان الأجهزة الكهربائية، والموديل واللون والبراند لكل جهاز",
  }),
  "منظفات": prof({
    expiry: true,
    unitLabel: "عبوة",
    categories: ["منظفات غسيل", "منظفات أرضيات وأطباق", "معطرات", "أدوات نظافة", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "أقسام المنظفات الجاهزة مع تنبيه الصلاحية",
  }),
  "ورقيات ومناديل": prof({
    unitLabel: "عبوة",
    categories: ["مناديل", "ورق تواليت ومطبخ", "حفاضات", "أكياس", "عام"],
    tagline: "أقسام الورقيات والمناديل الجاهزة",
  }),
  "بلاستيكات وخردوات": prof({
    categories: ["بلاستيكات منزلية", "خردوات", "أدوات مطبخ بلاستيك", "عام"],
    tagline: "أقسام البلاستيكات والخردوات الجاهزة",
  }),
  // ---- ترفيه ورياضة وأطفال ----
  "ألعاب أطفال": prof({
    variantLabel: "الفئة العمرية",
    details: ["البراند"],
    categories: ["ألعاب تعليمية", "عرائس ودمى", "ألعاب إلكترونية", "دراجات أطفال", "مستلزمات رضّع", "عام"],
    tagline: "الفئة العمرية والبراند لكل لعبة",
  }),
  "أدوات رياضية": prof({
    variantLabel: "المقاس",
    details: ["اللون", "البراند"],
    categories: ["ملابس رياضية", "أجهزة رياضية", "كرات ومضارب", "مكملات رياضية", "أحذية رياضية", "عام"],
    tagline: "المقاس واللون والبراند للأدوات والملابس الرياضية",
  }),
  "أدوات صيد ورحلات": prof({
    categories: ["أدوات صيد", "خيام ورحلات", "شوايات", "إكسسوارات", "عام"],
    tagline: "أقسام الصيد والرحلات الجاهزة",
  }),
  "بلايستيشن وإنترنت كافيه": prof({
    unitLabel: "ساعة",
    categories: ["ساعات لعب", "مشروبات", "ألعاب وإكسسوارات", "عام"],
    tagline: "البيع بالساعة للعب، مع المشروبات والألعاب",
  }),
  // ---- خدمات ----
  "مغسلة ملابس": prof({
    unitLabel: "خدمة",
    categories: ["غسيل", "كي", "غسيل سجاد وبطاطين", "صبغة", "عام"],
    tagline: "الخدمة هي وحدة البيع: غسيل وكي وسجاد وصبغة",
  }),
  "صيانة أجهزة وورشة": prof({
    unitLabel: "خدمة",
    categories: ["خدمات صيانة", "قطع غيار", "زيوت وشحوم", "عام"],
    tagline: "خدمات الصيانة وقطع الغيار في فاتورة واحدة",
  }),
  // ---- مصانع ----
  "مصنع أغذية": prof({
    expiry: true,
    details: ["حجم العبوة", "خط الإنتاج"],
    unitLabel: "كرتونة",
    categories: ["منتجات جاهزة", "مواد خام", "عبوات وتغليف", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "الإنتاج بالكرتونة، مع حجم العبوة وخط الإنتاج وصلاحية المنتجات",
  }),
  "مصنع ألبان": prof({
    expiry: true,
    details: ["حجم العبوة", "خط الإنتاج"],
    unitLabel: "كرتونة",
    categories: ["ألبان", "أجبان", "زبادي", "مواد خام", "عام"],
    inventoryLabel: "الجرد والصلاحية",
    tagline: "الإنتاج بالكرتونة، مع حجم العبوة وخط الإنتاج وتنبيهات الصلاحية",
  }),
  "مصنع ملابس": prof({
    variantLabel: "الموديل",
    details: ["المقاس", "اللون", "خط الإنتاج"],
    categories: ["رجالي", "حريمي", "أطفال", "خامات وأقمشة", "عام"],
    tagline: "الموديل والمقاس واللون وخط الإنتاج لكل تشغيلة",
  }),
  "مصنع أسمدة وكيماويات": prof({
    details: ["التركيز", "حجم العبوة", "خط الإنتاج"],
    unitLabel: "طن",
    categories: ["أسمدة نيتروجينية", "أسمدة فوسفاتية", "أسمدة بوتاسية", "مبيدات", "مواد خام", "عام"],
    tagline: "نوع السماد وتركيزه وحجم العبوة، والبيع بالطن وخط الإنتاج لكل تشغيلة",
  }),
  "مصنع بلاستيك": prof({
    variantLabel: "المقاس",
    details: ["اللون", "الخامة", "خط الإنتاج"],
    categories: ["منتجات بلاستيكية", "خامات", "قوالب", "عام"],
    tagline: "المقاس واللون والخامة وخط الإنتاج لكل منتج",
  }),
  "مصنع أثاث": prof({
    variantLabel: "الموديل",
    details: ["الأبعاد", "اللون", "خط الإنتاج"],
    categories: ["غرف نوم", "أنتريه", "سفرة", "خامات وأخشاب", "عام"],
    tagline: "الموديل والأبعاد واللون وخط الإنتاج لكل قطعة",
  }),
  "مصنع أدوية": prof({
    expiry: true,
    activeIngredient: true,
    details: ["التركيز", "حجم العبوة", "خط الإنتاج"],
    unitLabel: "كرتونة",
    categories: ["أدوية جاهزة", "مواد فعالة خام", "عبوات وتغليف", "عام"],
    productsLabel: "المنتجات والبدائل",
    inventoryLabel: "الجرد والصلاحية",
    tagline: "المادة الفعالة والتركيز وحجم العبوة وخط الإنتاج، مع تنبيهات الصلاحية",
  }),
  "مصنع ورق وكرتون": prof({
    details: ["الوزن (جرام/متر)", "المقاس", "خط الإنتاج"],
    unitLabel: "طن",
    categories: ["ورق", "كرتون", "خامات", "عام"],
    tagline: "البيع بالطن، مع وزن الورق والمقاس وخط الإنتاج",
  }),
  "مصنع حديد ومعادن": prof({
    variantLabel: "المقاس",
    details: ["النوع", "خط الإنتاج"],
    unitLabel: "طن",
    categories: ["حديد تسليح", "صاج ومعادن", "خامات", "عام"],
    tagline: "البيع بالطن، مع المقاس والنوع وخط الإنتاج",
  }),
  "أخرى": GENERIC_PROFILE,
};

// Business types were renamed («محل …» → «نشاط …») at the owner's request.
// A shop registered before the rename may still carry the old stored name;
// normalize it here so its profile, fields and picker keep working exactly
// as before — only the displayed wording changed.
function normalizeBizType(businessType: string): string {
  return businessType.startsWith("محل ")
    ? `نشاط ${businessType.slice(4)}`
    : businessType;
}

function isBuiltInType(businessType: string): boolean {
  return Object.prototype.hasOwnProperty.call(
    BUSINESS_PROFILES,
    normalizeBizType(businessType),
  );
}

function bizProfile(businessType: string, custom?: CustomProfile): BizProfile {
  const builtIn = BUSINESS_PROFILES[normalizeBizType(businessType)];
  if (builtIn) return builtIn;
  // A field the client wrote himself («نشاط آخر»): his own configured
  // fields from his settings shape his workspace.
  if (custom) {
    return {
      ...BASE_PROFILE,
      warranty: custom.warranty,
      expiry: custom.expiry,
      activeIngredient: custom.activeIngredient,
      health: custom.health,
      variantLabel: custom.variantLabel ? custom.variantLabel : null,
      details: custom.details.slice(0, 3),
      categories: custom.categories.length > 0 ? [...custom.categories, "عام"] : ["عام"],
      productsLabel: custom.activeIngredient ? "المنتجات والبدائل" : "المنتجات",
      inventoryLabel:
        custom.warranty && custom.expiry
          ? "الجرد والضمان والصلاحية"
          : custom.warranty
            ? "الجرد والضمان"
            : custom.expiry
              ? "الجرد والصلاحية"
              : "الجرد والمخزون",
      tagline: "حقول نشاطك التي ضبطتها بنفسك من إعداداتك",
    };
  }
  return GENERIC_PROFILE;
}

// Renders the business-type picker as main headings with their sub-types
// under them (optgroups) — never one long flat list — plus «أخرى» where
// the client writes his own field.
function BusinessTypeOptions() {
  return (
    <>
      {BUSINESS_GROUPS.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.types.map((t) => (
            <option key={t} value={t}>{t}</option>
          ))}
        </optgroup>
      ))}
      <option value="أخرى">نشاط آخر — اكتب نشاطك بنفسك</option>
    </>
  );
}

const ROLE_LABEL: Record<string, string> = {
  owner: "مالك البرنامج",
  manager: "مدير المكان",
  cashier: "كاشير — صاحب الوردية",
};

const fmt = (n: number) =>
  n.toLocaleString("en-US", { maximumFractionDigits: 2 });
const money = (n: number) => `${fmt(n)} ج.م`;

function fmtDate(d: string): string {
  try {
    return new Date(`${d}T00:00:00`).toLocaleDateString("ar-EG", {
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
    });
  } catch {
    return d;
  }
}

function fmtTime(ts: number): string {
  return new Date(ts).toLocaleString("ar-EG", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  });
}

function downloadFile(name: string, content: string, type: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function toCsv(rows: string[][]): string {
  const esc = (v: string) => `"${v.replace(/"/g, '""')}"`;
  return "﻿" + rows.map((r) => r.map(esc).join(",")).join("\n");
}

function BarcodeSvg({ text, height = 56 }: { text: string; height?: number }) {
  const widths = useMemo(() => code128Widths(text || "0"), [text]);
  const total = totalModules(widths);
  const unit = 2;
  let x = 0;
  const rects: { x: number; w: number }[] = [];
  widths.forEach((w, i) => {
    if (i % 2 === 0) rects.push({ x: x * unit, w: w * unit });
    x += w;
  });
  return (
    <svg
      width={total * unit + 20}
      height={height}
      role="img"
      aria-label={`باركود ${text}`}
      className="bg-white"
    >
      <rect x={0} y={0} width={total * unit + 20} height={height} fill="#fff" />
      {rects.map((r, i) => (
        <rect key={i} x={r.x + 10} y={4} width={r.w} height={height - 8} fill="#000" />
      ))}
    </svg>
  );
}

// The Saleo brand mark, chosen by the owner (logo #16): a steel-blue
// letter «S» with a price tag hanging from its top, on a deep teal-green
// rounded badge. This exact image file is the program's identity: it is
// the app icon and it opens the header and stands on the login and setup
// screens beside the brand name «Saleo — ساليو».
function ProgramLogo({ size = 36 }: { size?: number }) {
  return (
    <img
      src={saleoLogoUrl}
      width={size}
      height={size}
      alt="شعار Saleo — ساليو"
      draggable={false}
      className="shrink-0 select-none shadow-[var(--shadow-btn)] ring-1 ring-black/5"
      style={{ borderRadius: Math.max(6, Math.round(size * 0.22)) }}
    />
  );
}

// The brand wordmark shown beside the logo: «Saleo» in Latin letters
// with its Arabic pronunciation «ساليو» next to it.
function BrandName({ nameCls = "text-xl" }: { nameCls?: string }) {
  return (
    <span className="inline-flex min-w-0 items-baseline gap-2">
      <span dir="ltr" className={`${nameCls} font-black leading-none tracking-tight`}>
        Saleo
      </span>
      <span className="text-sm font-bold text-[var(--dim)] max-sm:hidden">ساليو</span>
    </span>
  );
}

function StatCard({
  label,
  value,
  accent,
}: {
  label: string;
  value: string;
  accent?: boolean;
}) {
  return (
    <div
      className={`rounded-[var(--radius)] border p-3.5 shadow-[var(--shadow-card)] ${
        accent
          ? "border-transparent bg-gradient-to-br from-[#128376] via-[#0f766e] to-[#1f4e79] text-white shadow-[var(--shadow-pop)]"
          : "border-[var(--border)] bg-[var(--surface)]"
      }`}
    >
      <div className={`text-xs font-bold ${accent ? "text-teal-100" : "text-[var(--dim)]"}`}>
        {label}
      </div>
      <div className="num mt-1 text-xl font-black leading-7">{value}</div>
    </div>
  );
}

function SectionHead({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="mb-3 mt-7 flex flex-wrap items-center justify-between gap-2">
      <h2 className="flex items-center gap-2.5 text-lg font-extrabold tracking-tight">
        <span
          aria-hidden="true"
          className="inline-block h-6 w-1.5 rounded-full bg-gradient-to-b from-[#128376] to-[#1f4e79] shadow-[var(--shadow-btn)]"
        />
        {title}
      </h2>
      {children}
    </div>
  );
}

const inputCls =
  "w-full rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm text-[var(--text)] shadow-[inset_0_1px_2px_rgba(13,42,54,0.05)]";
const btnCls =
  "rounded-lg bg-gradient-to-b from-[#128376] to-[#0b5d4e] px-4 py-2.5 text-sm font-bold text-white shadow-[var(--shadow-btn)] hover:brightness-110 disabled:opacity-50";
const btnGhost =
  "rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5 text-sm font-bold text-[var(--text)] shadow-[var(--shadow-card)] hover:border-[var(--accent)] hover:shadow-[var(--shadow-pop)] disabled:opacity-50";
const btnAmber =
  "rounded-lg bg-gradient-to-b from-[#c99b3a] to-[#a87f27] px-4 py-2.5 text-sm font-bold text-white shadow-[var(--shadow-btn)] hover:brightness-110 disabled:opacity-50";

function receiptHtml(inv: {
  number: number;
  date: string;
  cashierName: string;
  customerName: string;
  total: number;
  discount: number;
  vat?: number;
  items: { productName: string; qty: number; salePrice: number }[];
  // The registered place name: hidden from every internal screen, but a
  // PRINTED invoice carries it — the place is registered under this name
  // and this is the name its printed invoices go out with.
  shopName: string;
}): string {
  const rows = inv.items
    .map(
      (i) =>
        `<tr><td>${i.productName}</td><td>${i.qty}</td><td>${fmt(i.salePrice)}</td><td>${fmt(i.salePrice * i.qty)}</td></tr>`,
    )
    .join("");
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>فاتورة ${inv.number}</title>
<style>body{font-family:Tahoma,Arial;max-width:380px;margin:16px auto;color:#111}h1{font-size:18px;text-align:center}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px dashed #999;padding:4px;font-size:13px;text-align:right}.t{font-weight:bold;font-size:15px}</style></head>
<body>${inv.shopName ? `<h1>${inv.shopName}</h1><h2 style="text-align:center;font-size:15px;margin:0">فاتورة مبيعات</h2>` : `<h1>فاتورة مبيعات</h1>`}<p>فاتورة رقم ${inv.number} — ${inv.date}<br>الكاشير: ${inv.cashierName}<br>العميل: ${inv.customerName}</p>
<table><tr><th>المنتج</th><th>كمية</th><th>سعر</th><th>إجمالي</th></tr>${rows}</table>
<p class="t">الخصم: ${fmt(inv.discount)} ج.م${inv.vat ? `<br>ضريبة القيمة المضافة: ${fmt(inv.vat)} ج.م` : ""}<br>الإجمالي: ${fmt(inv.total)} ج.م</p><p style="text-align:center">شكراً لتعاملكم معنا</p></body></html>`;
}

// A printed purchase invoice. Like every printed invoice it carries the
// registered place name at its head — the name never shows on internal
// screens, only on what is printed.
function purchaseReceiptHtml(
  p: {
    date: string;
    supplierName: string;
    productName: string;
    qty: number;
    unitCost: number;
    discountPercent: number;
    discountAmount: number;
    total: number;
    createdBy: string;
  },
  shopName: string,
): string {
  return `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>فاتورة مشتريات — ${p.productName}</title>
<style>body{font-family:Tahoma,Arial;max-width:380px;margin:16px auto;color:#111}h1{font-size:18px;text-align:center}table{width:100%;border-collapse:collapse}td{border-bottom:1px dashed #999;padding:4px;font-size:13px}.t{font-weight:bold;font-size:15px}</style></head>
<body>${shopName ? `<h1>${shopName}</h1><h2 style="text-align:center;font-size:15px;margin:0">فاتورة مشتريات</h2>` : `<h1>فاتورة مشتريات</h1>`}<p>التاريخ: ${p.date}<br>سجّلها: ${p.createdBy}</p>
<table>
<tr><td>الصنف</td><td>${p.productName}</td></tr>
<tr><td>المورد</td><td>${p.supplierName || "—"}</td></tr>
<tr><td>الكمية</td><td>${p.qty}</td></tr>
<tr><td>سعر شراء الوحدة</td><td>${fmt(p.unitCost)} ج.م</td></tr>
${p.discountAmount > 0 ? `<tr><td>الخصم</td><td>${fmt(p.discountAmount)} ج.م${p.discountPercent > 0 ? ` (${p.discountPercent}%)` : ""}</td></tr>` : ""}
</table>
<p class="t">الإجمالي الصافي: ${fmt(p.total)} ج.م</p></body></html>`;
}

type TabKey =
  | "dashboard"
  | "pos"
  | "invoices"
  | "credit"
  | "products"
  | "import"
  | "purchases"
  | "inventory"
  | "branches"
  | "customers"
  | "team"
  | "reports"
  | "inbox"
  | "support"
  | "owner"
  | "ai"
  | "devinbox"
  | "settings";

const TAB_LABELS: Record<TabKey, string> = {
  dashboard: "لوحة التحكم",
  pos: "نقطة البيع",
  invoices: "الفواتير والمراجعة",
  credit: "البيع الآجل والتقسيط",
  products: "المنتجات والبدائل",
  import: "نقل بياناتي / استيراد بيانات",
  purchases: "المشتريات والباركود",
  inventory: "الجرد والمخزون",
  branches: "الفروع والتحويلات",
  customers: "العملاء والموردون",
  team: "فريق العمل",
  reports: "التقارير والإحصائيات",
  inbox: "الرسائل",
  support: "التواصل مع المطور",
  owner: "الإدارة العامة والاشتراكات",
  ai: "مساعد الذكاء الاصطناعي",
  devinbox: "رسائل العملاء للمطور",
  settings: "الإعدادات والمستخدمون",
};

// One professional icon per tab/section, drawn from the same Lucide
// set everywhere so the whole program reads as one designed product.
const TAB_ICONS: Partial<Record<TabKey, LucideIcon>> = {
  dashboard: LayoutDashboard,
  pos: ShoppingCart,
  invoices: Receipt,
  credit: CreditCard,
  products: Package,
  import: Upload,
  purchases: ScanBarcode,
  inventory: Boxes,
  branches: ArrowLeftRight,
  customers: Users,
  team: UsersRound,
  reports: BarChart3,
  inbox: Mail,
  support: MessageCircle,
  owner: LayoutDashboard,
  ai: Bot,
  devinbox: MailOpen,
  settings: Settings,
};

const SECTION_ICONS: Record<SectionKey, LucideIcon> = {
  sales: ShoppingCart,
  purchases: ScanBarcode,
  stock: Boxes,
  customers: Users,
  team: UsersRound,
  reports: BarChart3,
  inbox: Mail,
  settings: Settings,
};

function MenuIcon({ icon: Icon, tone }: { icon: LucideIcon; tone?: string }) {
  return (
    <span
      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-white shadow-[var(--shadow-btn)] ${
        tone ?? "bg-gradient-to-br from-[#128376] to-[#1f4e79]"
      }`}
    >
      <Icon size={21} strokeWidth={2.1} aria-hidden="true" />
    </span>
  );
}

// The program owner works in his own area only — subscriptions,
// releases and the AI assistant. He never enters the shop's system.
const OWNER_TABS: TabKey[] = ["owner", "ai", "devinbox"];

// The home screen shows only main headings. Everything lives inside its
// main heading: «المبيعات» opens everything about sales inside it,
// «المشتريات» everything about purchases, and so on — a clear, tidy order
// instead of many scattered tabs on the home screen.
type SectionKey =
  | "sales"
  | "purchases"
  | "stock"
  | "customers"
  | "team"
  | "reports"
  | "inbox"
  | "settings";

const SECTION_LABELS: Record<SectionKey, string> = {
  sales: "المبيعات",
  purchases: "المشتريات",
  stock: "المخزون والمنتجات",
  customers: "العملاء والموردون",
  team: "فريق العمل",
  reports: "التقارير",
  inbox: "الرسائل",
  settings: "الإعدادات",
};

const TAB_SECTION: Partial<Record<TabKey, SectionKey>> = {
  dashboard: "sales",
  pos: "sales",
  invoices: "sales",
  credit: "sales",
  purchases: "purchases",
  products: "stock",
  import: "stock",
  inventory: "stock",
  branches: "stock",
  customers: "customers",
  team: "team",
  reports: "reports",
  inbox: "inbox",
  support: "inbox",
  settings: "settings",
};

// Public display name for a signed-in user: the program owner appears only
// as «صاحب البرنامج» and the place manager only as «مدير المكان» — no
// personal names for either, anywhere. Only a cashier carries a name: his
// shift name.
function publicName(u: {
  name: string;
  role: string;
  shiftName: string | null;
}): string {
  if (u.role === "owner") return "صاحب البرنامج";
  if (u.role === "manager") return "مدير المكان";
  return u.shiftName ?? u.name;
}

function scrollPageTop() {
  const root = document.querySelector("[data-saleo-app-root]");
  if (root) root.scrollTop = 0;
  window.scrollTo(0, 0);
  document.documentElement.scrollTop = 0;
  document.body.scrollTop = 0;
}

export function App() {
  const qc = useQueryClient();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [registering, setRegistering] = useState(false);
  const stateQ = useQuery({
    queryKey: ["state", user?.sessionToken ?? ""],
    queryFn: () => api.getState({ sessionToken: user?.sessionToken ?? "" }),
    // Always pull the latest state from the server instead of trusting a
    // cached copy, so a user created in another session shows up without
    // reinstalling. Signed out, this is the public state (platform info
    // only — no shop directory, no shop names or users); signed in, it is
    // the user's own shop state alone.
    staleTime: 0,
    refetchOnWindowFocus: true,
  });
  const [tab, setTabRaw] = useState<TabKey>("dashboard");
  const [view, setView] = useState<"home" | "section" | "tab">("home");
  const [section, setSection] = useState<SectionKey | null>(null);
  const [dismissedPopups, setDismissedPopups] = useState<Set<number>>(new Set());
  const [payPopupDismissed, setPayPopupDismissed] = useState(false);
  const [barcodeProductId, setBarcodeProductId] = useState<number | null>(null);

  const isOwner = user?.role === "owner";
  const homeTab: TabKey = isOwner ? "owner" : "dashboard";

  // Developer inbox watch (owner only): polls client messages sent from
  // «التواصل مع المطور» so a brand-new client message raises an alert on
  // the owner's page the moment it arrives, and the home button carries
  // the unread count until he reads it.
  const devQ = useQuery({
    queryKey: ["dev-messages"],
    queryFn: () => api.listDevMessages({ sessionToken: user?.sessionToken ?? "" }),
    enabled: !!user && isOwner,
    refetchInterval: 5000,
  });
  const [devSeenId, setDevSeenId] = useState<number>(() => {
    try {
      return Number(localStorage.getItem("saleo.devSeenId") ?? 0) || 0;
    } catch {
      return 0;
    }
  });
  const newestUnreadDev = devQ.data?.messages.find((m) => !m.isRead) ?? null;
  const showDevAlert =
    !!user && isOwner && !!newestUnreadDev && newestUnreadDev.id > devSeenId;

  // Real navigation history: every move records the page the user is
  // leaving, so «رجوع» returns to the actual previous page — the section
  // page he came from, the home page, or another tab — never a guessed
  // destination. «الصفحة الرئيسية» always goes straight home and starts
  // the history over.
  type NavLoc = {
    view: "home" | "section" | "tab";
    section: SectionKey | null;
    tab: TabKey;
  };
  const [navHistory, setNavHistory] = useState<NavLoc[]>([]);
  const currentLoc: NavLoc = { view, section, tab };
  const pushHistory = () =>
    setNavHistory((h) =>
      h.length > 0 &&
      h[h.length - 1]?.view === currentLoc.view &&
      h[h.length - 1]?.section === currentLoc.section &&
      h[h.length - 1]?.tab === currentLoc.tab
        ? h
        : [...h.slice(-49), currentLoc],
    );
  const applyLoc = (loc: NavLoc) => {
    setTabRaw(loc.tab);
    setSection(loc.section);
    setView(loc.view);
    requestAnimationFrame(scrollPageTop);
  };

  // Every page opens standalone, starting at the top — no scrolling down
  // past a menu to reach the work. Home shows main headings only; a heading
  // opens its own page with everything under it; a sub-item opens its page.
  const openTab = (t: TabKey) => {
    if (user?.role === "owner" && !OWNER_TABS.includes(t)) return;
    // Reverse guard: the owner's tabs belong to the owner alone — a
    // manager or cashier can never open them (the server also rejects
    // their calls; this keeps the owner's area out of their UI entirely).
    if (!isOwner && OWNER_TABS.includes(t)) return;
    pushHistory();
    setTabRaw(t);
    setSection(TAB_SECTION[t] ?? null);
    setView("tab");
    requestAnimationFrame(scrollPageTop);
  };
  const openSection = (s: SectionKey) => {
    pushHistory();
    setSection(s);
    setView("section");
    requestAnimationFrame(scrollPageTop);
  };
  const goHome = () => {
    setNavHistory([]);
    setTabRaw(homeTab);
    setSection(null);
    setView("home");
    requestAnimationFrame(scrollPageTop);
  };
  const goBack = () => {
    const prev = navHistory[navHistory.length - 1];
    if (!prev) {
      goHome();
      return;
    }
    setNavHistory((h) => h.slice(0, -1));
    applyLoc(prev);
  };
  // Signing out (or switching who is signed in) starts navigation over.
  useEffect(() => {
    setNavHistory([]);
  }, [user?.name, user?.role]);

  const state = stateQ.data;
  const features = useMemo(() => {
    const m = new Map<string, boolean>();
    for (const f of state?.features ?? []) m.set(f.key, f.enabled);
    return m;
  }, [state]);
  const feat = (k: string) => features.get(k) !== false;

  // If the current tab's feature was switched off by an update, fall back home.
  useEffect(() => {
    const tabFeature: Partial<Record<TabKey, string>> = {
      pos: "pos",
      purchases: "purchases",
      inventory: "inventory",
      customers: "customers",
      reports: "reports",
      branches: "branches",
      team: "team",
      credit: "credit_sales",
    };
    const f = tabFeature[tab];
    if (f && !feat(f)) goHome();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, state]);

  const invalidate = () => {
    void qc.invalidateQueries();
  };

  // Signing in stores the session token in the API client first, so every
  // call from this moment on is scoped by the server to THIS user's shop.
  const handleLogin = (u: SessionUser) => {
    setSessionToken(u.sessionToken);
    setUser(u);
    setRegistering(false);
    setTabRaw(u.role === "owner" ? "owner" : "dashboard");
    setView("home");
    requestAnimationFrame(scrollPageTop);
  };
  const handleLogout = () => {
    const token = user?.sessionToken;
    // Revoke the server-side session before clearing the local credential.
    // Local logout still completes immediately if the server is offline.
    if (token) void api.logout({ sessionToken: token }).catch(() => {});
    setSessionToken("");
    setUser(null);
    void qc.clear();
  };

  const applyUpdateMut = useMutation({
    mutationFn: async () => api.applyUpdate({ actor: user?.name ?? "النظام" }),
    onSuccess: invalidate,
  });

  // --- Local timed-alert storage unit -------------------------------------
  // Every successful sync copies the server's timed-alert plan into the
  // program's own local storage; a 20-second timer then fires each alert at
  // its exact scheduled time, even if the server is unreachable right then.
  const [alertStore, setAlertStore] = useState<AlertStore>(() => loadAlertStore());
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNowTick(Date.now()), 20000);
    return () => clearInterval(t);
  }, []);
  const serverAlerts = stateQ.data?.scheduledAlerts;
  useEffect(() => {
    if (serverAlerts && user && user.role !== "owner") {
      setAlertStore((s) => syncAlertStore(s, serverAlerts));
    }
  }, [serverAlerts, user]);
  // The subscription payment reminder surfaces ONLY here: after login,
  // inside the program, on the sales-invoice page (point of sale). It never
  // appears on the login screen, the main interface, the home page, or any
  // other tab — a due subscription reminder simply waits, unfired, until
  // the user opens the point of sale.
  const atSalesInvoice =
    !!user && user.role !== "owner" && view === "tab" && tab === "pos";
  const due = useMemo(
    () => findDueAlert(alertStore, nowTick, atSalesInvoice),
    [alertStore, nowTick, atSalesInvoice],
  );
  const showDue = !!due && (!user || user.role !== "owner");
  const dismissDue = () => {
    if (!due) return;
    setAlertStore((s) => markAlertFired(s, due.key));
    if (due.kind === "subscription") setPayPopupDismissed(true);
    if (due.messageId !== null) {
      // Best effort: if we are offline the local "fired" mark already
      // prevents a repeat; the server copy is confirmed on a later sync.
      void api.markMessageRead({ id: due.messageId }).then(
        () => void qc.invalidateQueries(),
        () => undefined,
      );
    }
  };

  // Show a real local-engine failure before the pending fallback. Previously
  // the missing state check swallowed query errors and left Android on an
  // endless "connecting to server" screen even when SQLite had failed.
  if (stateQ.error) {
    return (
      <div dir="rtl" className="flex min-h-screen flex-col items-center justify-center gap-3 bg-[var(--bg)] px-5 text-[var(--text)] text-center">
        <p className="font-bold">تعذر تحميل بيانات SALEO المحلية</p>
        <p className="max-w-lg text-sm leading-7">{stateQ.error instanceof Error ? stateQ.error.message : "حدث خطأ غير معروف أثناء فتح قاعدة البيانات المحلية"}</p>
        <button type="button" className={btnCls} onClick={() => void stateQ.refetch()}>
          إعادة المحاولة
        </button>
        {showDue && due && (
          <PopupOverlay title={due.title} body={due.body} onClose={dismissDue} />
        )}
      </div>
    );
  }
  if (stateQ.isPending || !state) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[var(--bg)] text-[var(--text)]">
        <p className="font-bold">جارٍ تحميل بيانات SALEO من الجهاز…</p>
      </div>
    );
  }

  // The workspace is shaped by the shop's own business type: every section
  // shows only what belongs to that business.
  const profile = bizProfile(state.businessType, state.customProfile);

  const self = state.selfSubscription;
  const subLocked = !!self && (self.status === "expired" || self.status === "frozen");
  const updateOverdue = !!state.latestRelease?.overdue;
  const locked = (subLocked || updateOverdue) && user?.role !== "owner";

  // Payment popup: medium, only for the subscription payment reminder
  // (<= 7 days or expired) or a popup the owner deliberately sent. Once the
  // local timed-alert plan holds this subscription's scheduled reminders
  // (7/3/1/0 days), those fire at their exact times instead — the generic
  // popup stays only as a fallback when local storage was unavailable.
  // Either way it shows ONLY at the sales invoice (point of sale), after
  // login — never on the login screen or the main interface.
  const hasSubPlan = alertStore.alerts.some((a) => a.kind === "subscription");
  const showPayPopup =
    !!user &&
    user.role !== "owner" &&
    !locked &&
    !payPopupDismissed &&
    !hasSubPlan &&
    view === "tab" &&
    tab === "pos" &&
    !!self &&
    self.daysLeft <= 7;
  const ownerPopup =
    state.pendingPopup && !dismissedPopups.has(state.pendingPopup.id)
      ? state.pendingPopup
      : null;

  // Home = main headings only. Each heading gathers everything under it:
  // «المبيعات» holds وردية اليوم ونقطة البيع والفواتير والآجل, and so on.
  const sections: { key: SectionKey; label: string; items: [TabKey, string][] }[] =
    user && !isOwner
      ? (
          [
            {
              key: "sales",
              label: SECTION_LABELS.sales,
              items: [
                ["dashboard", "وردية اليوم ولوحة المبيعات"],
                ...(feat("pos") ? [["pos", "نقطة البيع"]] as [TabKey, string][] : []),
                ["invoices", "الفواتير والمراجعة"],
                ...(feat("credit_sales") ? [["credit", "البيع الآجل والتقسيط"]] as [TabKey, string][] : []),
              ],
            },
            {
              key: "purchases",
              label: SECTION_LABELS.purchases,
              items: feat("purchases")
                ? [["purchases", "المشتريات والباركود"]]
                : [],
            },
            {
              key: "stock",
              label: SECTION_LABELS.stock,
              items: [
                ["products", profile.productsLabel],
                ["import", "نقل بياناتي / استيراد بيانات"],
                ...(feat("inventory") ? [["inventory", profile.inventoryLabel]] as [TabKey, string][] : []),
                ...(feat("branches") && user.role === "manager"
                  ? [["branches", "الفروع والتحويلات"]] as [TabKey, string][]
                  : []),
              ],
            },
            {
              key: "customers",
              label: SECTION_LABELS.customers,
              items: feat("customers")
                ? [["customers", "العملاء وسجلهم والموردون"]]
                : [],
            },
            {
              key: "team",
              label: SECTION_LABELS.team,
              items: feat("team")
                ? [
                    [
                      "team",
                      user.role === "manager"
                        ? "الكاشير والحضور والرواتب والمهام"
                        : "حضوري ومهامي وفريق العمل",
                    ],
                  ]
                : [],
            },
            {
              key: "reports",
              label: SECTION_LABELS.reports,
              items: feat("reports")
                ? [["reports", "التقارير اليومية والإحصائيات"]]
                : [],
            },
            {
              key: "inbox",
              label: SECTION_LABELS.inbox,
              items: [
                ["inbox", `صندوق الرسائل${state.unreadMessages ? ` — ${state.unreadMessages} غير مقروءة` : ""}`],
                ["support", "التواصل مع المطور"],
              ],
            },
            ...(user.role === "manager"
              ? [
                  {
                    key: "settings" as SectionKey,
                    label: SECTION_LABELS.settings,
                    items: [["settings", "الإعدادات والتدقيق والضريبة"]] as [TabKey, string][],
                  },
                ]
              : []),
          ] as { key: SectionKey; label: string; items: [TabKey, string][] }[]
        ).filter((s) => s.items.length > 0)
      : [];
  const activeSection = sections.find((s) => s.key === section) ?? null;

  return (
    <div className="min-h-screen bg-[var(--bg)] text-[var(--text)]">
      {!user && registering ? (
        <RegisterShopScreen
          onBack={() => setRegistering(false)}
          onLogin={handleLogin}
        />
      ) : !user ? (
        <LoginScreen
          state={state}
          locked={locked}
          onRefresh={() => void stateQ.refetch()}
          onRegister={() => setRegistering(true)}
          onLogin={handleLogin}
        />
      ) : locked ? (
        <LockScreen
          state={state}
          user={user}
          onLogout={handleLogout}
          onUpdate={() => applyUpdateMut.mutate()}
          updating={applyUpdateMut.isPending}
        />
      ) : (
        <div className="mx-auto w-full max-w-6xl px-3 pb-10 sm:px-4 lg:max-w-7xl lg:px-6">
          <header className="sticky top-0 z-30 -mx-3 border-b border-[var(--border)] bg-[var(--bg)] px-3 pb-2 pt-safe shadow-[0_6px_18px_-12px_rgba(15,40,50,0.35)] sm:-mx-4 sm:px-4 lg:-mx-6 lg:px-6">
            <div className="flex flex-wrap items-center gap-2 pt-2">
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <ProgramLogo size={36} />
                <BrandName nameCls="text-lg" />
                <span className="num text-xs font-bold text-[var(--dim)] max-sm:hidden">
                  {state.installedVersion}
                </span>
              </div>
              {!isOwner && (
                <button
                  type="button"
                  className={btnGhost}
                  onClick={() => void stateQ.refetch()}
                  aria-label="فحص التحديثات من الخادم"
                >
                  فحص التحديثات
                </button>
              )}
              <button
                type="button"
                className="rounded-lg bg-[#a63d40] px-3 py-2 text-sm font-bold text-white"
                onClick={handleLogout}
                aria-label="خروج وتبديل الدور"
              >
                خروج وتبديل الدور
              </button>
            </div>
            {!isOwner && state.latestRelease && (
              <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-[#b98a2f]/45 bg-[#b98a2f]/10 px-3 py-2 text-sm">
                <span className="font-bold">
                  يوجد تحديث جديد: الإصدار {state.latestRelease.version}
                </span>
                <span className="text-[var(--dim)]">
                  {state.latestRelease.notes} — آخر مهلة للتحديث:{" "}
                  {state.latestRelease.deadline}
                  {state.latestRelease.price > 0 &&
                    ` — سعر التحديث ${money(state.latestRelease.price)}`}
                </span>
                <button
                  type="button"
                  className={btnAmber}
                  disabled={applyUpdateMut.isPending}
                  onClick={() => applyUpdateMut.mutate()}
                >
                  تحديث الآن من الإنترنت
                </button>
              </div>
            )}
            {!isOwner && self && self.daysLeft <= 7 && view === "tab" && tab === "pos" && (
              <div className="mt-2 rounded-lg border border-[#b98a2f]/45 bg-[#b98a2f]/10 px-3 py-2 text-sm font-bold">
                تنبيه اشتراك من الإدارة: متبقي {Math.max(self.daysLeft, 0)} يوم على انتهاء
                الاشتراك ({self.endDate}) — الاشتراك {money(self.pricePerMonth)} شهرياً.
              </div>
            )}
          </header>

          {view === "home" ? (
            <main className="mt-4">
              <h2 className="mb-3 text-lg font-black">القائمة الرئيسية</h2>
              <div className="space-y-2">
                {isOwner ? (
                  <>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-right shadow-[var(--shadow-card)] transition hover:border-[var(--accent)]"
                      onClick={() => openTab("owner")}
                      aria-label="فتح الإدارة العامة والاشتراكات"
                    >
                      <span className="flex items-center gap-3">
                        <MenuIcon icon={LayoutDashboard} />
                        <span>
                          <span className="block text-base font-black">الإدارة العامة والاشتراكات</span>
                          <span className="mt-0.5 block text-xs text-[var(--dim)]">المشتركون والدفعات والرسائل وسجل النشاط</span>
                        </span>
                      </span>
                      <span aria-hidden="true" className="text-xl text-[var(--dim)]">‹</span>
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-right shadow-[var(--shadow-card)] transition hover:border-[var(--accent)]"
                      onClick={() => openTab("ai")}
                      aria-label="فتح مساعد الذكاء الاصطناعي"
                    >
                      <span className="flex items-center gap-3">
                        <MenuIcon icon={Bot} />
                        <span>
                          <span className="block text-base font-black">مساعد الذكاء الاصطناعي</span>
                          <span className="mt-0.5 block text-xs text-[var(--dim)]">أوامر التعديل على نسختك ونشر التحديثات للمشتركين</span>
                        </span>
                      </span>
                      <span aria-hidden="true" className="text-xl text-[var(--dim)]">‹</span>
                    </button>
                    <button
                      type="button"
                      className="flex w-full items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-right shadow-[var(--shadow-card)] transition hover:border-[var(--accent)]"
                      onClick={() => openTab("devinbox")}
                      aria-label="فتح رسائل العملاء للمطور"
                    >
                      <span className="flex items-center gap-3">
                        <MenuIcon icon={MailOpen} tone="bg-gradient-to-br from-[#c99b3a] to-[#a87f27]" />
                        <span>
                          <span className="block text-base font-black">
                            رسائل العملاء للمطور
                            {devQ.data && devQ.data.unreadCount > 0 && (
                              <span className="num mr-2 rounded-full bg-[#a63d40] px-2 py-0.5 text-xs font-black text-white">
                                {devQ.data.unreadCount} جديدة
                              </span>
                            )}
                          </span>
                          <span className="mt-0.5 block text-xs text-[var(--dim)]">رسائل «التواصل مع المطور» الواصلة من أنشطة العملاء إلى إنبوكسك</span>
                        </span>
                      </span>
                      <span aria-hidden="true" className="text-xl text-[var(--dim)]">‹</span>
                    </button>
                  </>
                ) : (
                  sections.map((s) => (
                    <button
                      key={s.key}
                      type="button"
                      className="flex w-full items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-right shadow-[var(--shadow-card)] transition hover:border-[var(--accent)]"
                      onClick={() => {
                        const first = s.items[0];
                        if (s.items.length === 1 && first) openTab(first[0]);
                        else openSection(s.key);
                      }}
                      aria-label={`فتح ${s.label}`}
                    >
                      <span className="flex items-center gap-3">
                        <MenuIcon icon={SECTION_ICONS[s.key]} />
                        <span>
                          <span className="block text-base font-black">{s.label}</span>
                          <span className="mt-0.5 block text-xs text-[var(--dim)]">
                            {s.items.map((i) => i[1]).join(" • ")}
                          </span>
                        </span>
                      </span>
                      <span aria-hidden="true" className="text-xl text-[var(--dim)]">‹</span>
                    </button>
                  ))
                )}
              </div>
              <p className="mt-4 text-xs leading-5 text-[var(--dim)]">
                كل عنوان رئيسي يفتح صفحته الخاصة وبداخلها كل ما يخصه — المبيعات
                بداخلها البيع والفواتير، والمشتريات بداخلها الشراء والباركود،
                وهكذا.
              </p>
            </main>
          ) : view === "section" && activeSection ? (
            <>
              <div className="sticky top-[64px] z-20 -mx-3 mt-0 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2 shadow-[0_6px_18px_-12px_rgba(15,40,50,0.35)] sm:-mx-4 sm:px-4 lg:-mx-6 lg:px-6">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={btnCls}
                    onClick={goBack}
                    aria-label="رجوع إلى الصفحة السابقة"
                  >
                    → رجوع
                  </button>
                  <button
                    type="button"
                    className={btnGhost}
                    onClick={goHome}
                    aria-label="الذهاب إلى الصفحة الرئيسية"
                  >
                    الصفحة الرئيسية
                  </button>
                  <h2 className="text-base font-black">{activeSection.label}</h2>
                  <span className="text-xs text-[var(--dim)]">
                    {publicName(user)}
                  </span>
                </div>
              </div>
              <main className="mt-4">
                <div className="space-y-2">
                  {activeSection.items.map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      className="flex w-full items-center justify-between gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-right shadow-[var(--shadow-card)] transition hover:border-[var(--accent)]"
                      onClick={() => openTab(key)}
                      aria-label={`فتح ${label}`}
                    >
                      <span className="flex items-center gap-3">
                        {TAB_ICONS[key] ? (
                          <MenuIcon icon={TAB_ICONS[key]} />
                        ) : null}
                        <span className="text-base font-black">{label}</span>
                      </span>
                      <span aria-hidden="true" className="text-xl text-[var(--dim)]">‹</span>
                    </button>
                  ))}
                </div>
              </main>
            </>
          ) : (
            <>
              <div className="sticky top-[64px] z-20 -mx-3 mt-0 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-2 shadow-[0_6px_18px_-12px_rgba(15,40,50,0.35)] sm:-mx-4 sm:px-4 lg:-mx-6 lg:px-6">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className={btnCls}
                    onClick={goBack}
                    aria-label="رجوع إلى الصفحة السابقة"
                  >
                    → رجوع
                  </button>
                  <button
                    type="button"
                    className={btnGhost}
                    onClick={goHome}
                    aria-label="الذهاب إلى الصفحة الرئيسية"
                  >
                    الصفحة الرئيسية
                  </button>
                  <h2 className="text-base font-black">
                    {tab === "products"
                      ? profile.productsLabel
                      : tab === "inventory"
                        ? profile.inventoryLabel
                        : TAB_LABELS[tab]}
                  </h2>
                  <span className="text-xs text-[var(--dim)]">
                    {isOwner ? "منطقة مالك البرنامج — " : ""}{publicName(user)}
                  </span>
                </div>
              </div>

              <main>
                {!isOwner && tab === "dashboard" && (
                  <DashboardTab state={state} user={user} goTab={openTab} profile={profile} />
                )}
                {isOwner && tab === "owner" && <OwnerTab user={user} state={state} />}
                {!isOwner && tab === "pos" && (
                  <PosTab user={user} quickEnabled={feat("quick_sale")} profile={profile} />
                )}
                {!isOwner && tab === "invoices" && (
                  <InvoicesTab user={user} />
                )}
                {!isOwner && tab === "credit" && <CreditTab user={user} state={state} />}
                {!isOwner && tab === "products" && (
                  <ProductsTab
                    user={user}
                    profile={profile}
                    onBarcode={(id) => {
                      setBarcodeProductId(id);
                      openTab("purchases");
                    }}
                  />
                )}
                {!isOwner && tab === "import" && <ImportTab user={user} />}
                {!isOwner && tab === "purchases" && (
                  <PurchasesTab user={user} barcodeProductId={barcodeProductId} profile={profile} goHome={goHome} />
                )}
                {!isOwner && tab === "inventory" && (
                  <InventoryTab
                    user={user}
                    profile={profile}
                    expiryEnabled={feat("expiry_alerts") && profile.expiry}
                    warrantyEnabled={feat("warranties") && profile.warranty}
                  />
                )}
                {!isOwner && tab === "branches" && user.role === "manager" && (
                  <BranchesTab user={user} />
                )}
                {!isOwner && tab === "customers" && (
                  <CustomersTab user={user} historyEnabled={feat("customer_history") && profile.health} goHome={goHome} />
                )}
                {!isOwner && tab === "team" && <TeamTab user={user} state={state} />}
                {!isOwner && tab === "reports" && <ReportsTab user={user} />}
                {!isOwner && tab === "inbox" && <InboxTab />}
                {!isOwner && tab === "support" && <SupportTab />}
                {isOwner && tab === "devinbox" && <DevInboxTab user={user} />}
                {isOwner && tab === "ai" && <AiTab user={user} />}
                {!isOwner && tab === "settings" && user.role === "manager" && (
                  <SettingsTab user={user} state={state} />
                )}
              </main>

              <div className="mt-6 flex flex-wrap gap-2 border-t border-[var(--border)] pt-4">
                <button
                  type="button"
                  className={btnCls}
                  onClick={goBack}
                  aria-label="رجوع إلى الصفحة السابقة"
                >
                  → رجوع
                </button>
                <button
                  type="button"
                  className={btnGhost}
                  onClick={goHome}
                  aria-label="الذهاب إلى الصفحة الرئيسية"
                >
                  الصفحة الرئيسية
                </button>
              </div>
            </>
          )}
        </div>
      )}

      {showDevAlert && newestUnreadDev ? (
        <PopupOverlay
          title="رسالة جديدة من عميل — التواصل مع المطور"
          body={`وصلتك رسالة جديدة من نشاط «${newestUnreadDev.shopName || "—"}» (${newestUnreadDev.senderName}):\n\n${newestUnreadDev.body}\n\nافتح «رسائل العملاء للمطور» من القائمة الرئيسية لقراءتها والرد عليها من هناك.`}
          onClose={() => {
            setDevSeenId(newestUnreadDev.id);
            try {
              localStorage.setItem("saleo.devSeenId", String(newestUnreadDev.id));
            } catch {
              // storage unavailable — the badge still shows the unread count
            }
          }}
        />
      ) : showDue && due ? (
        <PopupOverlay title={due.title} body={due.body} onClose={dismissDue} />
      ) : ownerPopup && user && !isOwner ? (
        <PopupOverlay
          title={ownerPopup.title}
          body={ownerPopup.body}
          onClose={() => {
            setDismissedPopups((s) => new Set(s).add(ownerPopup.id));
            void api.markMessageRead({ id: ownerPopup.id });
          }}
        />
      ) : showPayPopup && self ? (
        <PopupOverlay
          title="تنبيه دفع الاشتراك — من الإدارة"
          body={`من الإدارة: اشتراكك ينتهي في ${self.endDate} (متبقي ${Math.max(self.daysLeft, 0)} يوم). قيمة الاشتراك ${money(self.pricePerMonth)} شهرياً. جدّد الاشتراك قبل الانتهاء حتى لا يتوقف البرنامج.`}
          onClose={() => setPayPopupDismissed(true)}
        />
      ) : null}
    </div>
  );
}

function PopupOverlay({
  title,
  body,
  onClose,
}: {
  title: string;
  body: string;
  onClose: () => void;
}) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="w-full max-w-[480px] rounded-2xl bg-[var(--surface)] p-5 shadow-[var(--shadow-pop)] ring-1 ring-black/5">
        <h2 className="text-lg font-black">{title}</h2>
        <p className="mt-3 whitespace-pre-wrap text-sm leading-6">{body}</p>
        <button type="button" className={`${btnCls} mt-5 w-full`} onClick={onClose}>
          فهمت
        </button>
      </div>
    </div>
  );
}

// One-time setup of the single central owner password. The owner account
// lives on the server only — no installation's first-run setup creates an
// owner. This form is NEVER shown publicly: it appears only after the
// hidden login-screen gesture (5 taps on the program name) plus the
// owner's secret access code, which the server re-verifies inside the
// setup call itself. Once set, the server refuses to set it again from
// any copy; later changes need the current password from inside the
// owner's own area.
function OwnerPasswordSetup({
  onDone,
  accessCode,
}: {
  onDone: () => void;
  accessCode: string;
}) {
  const [pin, setPin] = useState("");
  const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState("");
  const mut = useMutation({
    mutationFn: async () =>
      api.setupOwnerPassword({ newPin: pin, confirmPin: confirm, accessCode }),
    onSuccess: onDone,
    onError: (e) => setErr(e instanceof Error ? e.message : "حدث خطأ"),
  });
  return (
    <div className="mt-6 rounded-[var(--radius)] border border-teal-600/40 bg-teal-700/5 p-4">
      <h2 className="font-black">إعداد كلمة سر مالك البرنامج</h2>
      <p className="mt-1 text-sm leading-6 text-[var(--dim)]">
        حساب مالك البرنامج حساب مركزي واحد على الخادم، وكلمة سره واحدة فقط
        تُضبط هنا مرة واحدة فقط وتسري على كل النسخ. بعد ضبطها لا يمكن
        إعدادها مرة أخرى من أي نسخة، وتغييرها لاحقاً يكون من داخل منطقة
        المالك بعد إدخال كلمة السر الحالية.
      </p>
      <form
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (pin.length < 4) {
            setErr("كلمة السر 4 أحرف على الأقل");
            return;
          }
          if (pin !== confirm) {
            setErr("تأكيد كلمة السر غير مطابق");
            return;
          }
          setErr("");
          mut.mutate();
        }}
      >
        <label className="block text-sm font-bold">
          كلمة سر المالك الجديدة
          <input {...FIELDS.setupOwnerPassword.newPin} aria-label="كلمة سر المالك الجديدة" type="password" inputMode="numeric" className={inputCls} value={pin} onChange={(e) => setPin(e.target.value)} />
        </label>
        <label className="block text-sm font-bold">
          تأكيد كلمة السر
          <input {...FIELDS.setupOwnerPassword.confirmPin} aria-label="تأكيد كلمة سر المالك" type="password" inputMode="numeric" className={inputCls} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        {err && <p className="text-sm font-bold text-[#bc4440]">{err}</p>}
        <button type="submit" className={`${btnCls} w-full`} disabled={mut.isPending}>
          حفظ كلمة سر المالك على الخادم
        </button>
      </form>
    </div>
  );
}

// Self-registration of a brand-new shop («تسجيل نشاط جديد»):
// a new client who opens the program on ANY phone or computer never lands
// inside the program owner's shop or anyone else's — he registers his own
// shop himself: picks his business (main heading → sub-type, or writes his
// own field), writes his shop name, his place-manager name and his OWN
// password. The server creates a fully independent shop for him — its own
// users, products, invoices and money, isolated from every other shop —
// with a 7-day free trial, and signs him straight into his own shop.
function RegisterShopScreen({
  onBack,
  onLogin,
}: {
  onBack: () => void;
  onLogin: (u: SessionUser) => void;
}) {
  const [f, setF] = useState({
    shopName: "",
    businessType: BUSINESS_TYPES[0] as string,
    customType: "",
    managerName: "",
    managerPin: "",
    confirmPin: "",
    phone: "",
    cashierName: "",
    cashierPin: "",
  });
  const [err, setErr] = useState("");
  const mut = useMutation({
    mutationFn: async () =>
      api.registerShop({
        shopName: f.shopName,
        businessType:
          f.businessType === "أخرى" ? f.customType.trim() : f.businessType,
        managerName: f.managerName,
        managerPin: f.managerPin,
        confirmPin: f.confirmPin,
        phone: f.phone,
        cashierName: f.cashierName,
        cashierPin: f.cashierPin,
      }),
    onSuccess: (r) => {
      try {
        localStorage.setItem(SHOP_ID_KEY, String(r.shopId));
        localStorage.setItem(SHOP_TOKEN_KEY, r.shopAccessToken);
      } catch {
        // Storage unavailable: the shop is still created and signed in.
      }
      onLogin({ ...r.user, sessionToken: r.sessionToken });
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "حدث خطأ"),
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <div className="mx-auto max-w-xl px-4 py-8">
      <button type="button" className={btnGhost} onClick={onBack} aria-label="رجوع إلى شاشة الدخول">
        → رجوع إلى شاشة الدخول
      </button>
      <div className="mt-3 flex items-center gap-3">
        <ProgramLogo size={46} />
        <div>
          <BrandName nameCls="text-2xl" />
          <h1 className="mt-1 text-lg font-black">تسجيل نشاط جديد</h1>
        </div>
      </div>
      <p className="mt-2 text-sm leading-6 text-[var(--dim)]">
        سجّل نشاطك بنفسك وابدأ على راحتك: اختر نشاطك، واكتب اسم نشاطك واسم مدير
        المكان وكلمة السر الخاصة بك. يُنشأ لك حساب نشاط مستقل تماماً — بياناتك
        ومنتجاتك وفواتيرك وموظفوك لك وحدك، لا يراها أي نشاط آخر ولا تختلط بها.
        تحصل على فترة تجريبية مجانية 7 أيام، وبعدها اشتراك {money(70)} شهرياً.
      </p>
      <form
        className="mt-5 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!f.shopName.trim()) {
            setErr("اكتب اسم نشاطك");
            return;
          }
          if (f.businessType === "أخرى" && f.customType.trim().length < 2) {
            setErr("اكتب اسم نشاطك (حرفان على الأقل) أو اختر نوع نشاط من القائمة");
            return;
          }
          if (!f.managerName.trim()) {
            setErr("اكتب اسم مدير المكان (صاحب النشاط)");
            return;
          }
          if (f.managerPin.length < 4) {
            setErr("كلمة السر الخاصة بك 4 أحرف على الأقل");
            return;
          }
          if (f.managerPin !== f.confirmPin) {
            setErr("تأكيد كلمة السر غير مطابق لكلمة السر");
            return;
          }
          if (f.cashierName && f.cashierPin.length < 4) {
            setErr("اكتب الرقم السري للكاشير (4 أحرف على الأقل) أو اترك اسم الكاشير فارغاً");
            return;
          }
          setErr("");
          mut.mutate();
        }}
      >
        <label className="block text-sm font-bold">
          اسم نشاطك
          <input {...FIELDS.registerShop.shopName} aria-label="اسم النشاط الجديد" className={inputCls} value={f.shopName} onChange={set("shopName")} />
        </label>
        <label className="block text-sm font-bold">
          نوع النشاط — اختر عنوان شغلك ثم نوعه الفرعي، وكل خانة في البرنامج ستعرض ما يخص نشاطك فقط
          <select {...FIELDS.registerShop.businessType} aria-label="نوع النشاط الجديد" className={inputCls} value={f.businessType} onChange={set("businessType")}>
            <BusinessTypeOptions />
          </select>
        </label>
        {f.businessType === "أخرى" && (
          <label className="block text-sm font-bold">
            اسم نشاطك — اكتبه بنفسك كما تشاء
            <input {...FIELDS.registerShop.businessType} aria-label="اسم النشاط الخاص الجديد" className={inputCls} value={f.customType} onChange={set("customType")} placeholder="مثال: نشاط عصافير وزينة" />
          </label>
        )}
        <p className="rounded-lg bg-teal-700/10 px-3 py-2 text-sm font-bold leading-6">
          {f.businessType === "أخرى"
            ? "نشاطك غير موجود في القائمة؟ اكتبه بنفسك، وستضبط حقوله وأقسامه بنفسك من الإعدادات بعد الدخول."
            : bizProfile(f.businessType).tagline}
          . ويمكن لمدير المكان تغيير نوع النشاط لاحقاً من إعداداته — التغيير
          يُظهر خانات النشاط الجديد فقط ولا يحذف أي بيانات.
        </p>
        <label className="block text-sm font-bold">
          اسم مدير المكان (صاحب النشاط)
          <input {...FIELDS.registerShop.managerName} aria-label="اسم مدير المكان للنشاط الجديد" className={inputCls} value={f.managerName} onChange={set("managerName")} />
        </label>
        <label className="block text-sm font-bold">
          كلمة السر الخاصة بك (لمدير المكان)
          <input {...FIELDS.registerShop.managerPin} aria-label="كلمة سر مدير المكان للنشاط الجديد" type="password" inputMode="numeric" className={inputCls} value={f.managerPin} onChange={set("managerPin")} />
        </label>
        <label className="block text-sm font-bold">
          تأكيد كلمة السر
          <input {...FIELDS.registerShop.confirmPin} aria-label="تأكيد كلمة سر النشاط الجديد" type="password" inputMode="numeric" className={inputCls} value={f.confirmPin} onChange={set("confirmPin")} />
        </label>
        <label className="block text-sm font-bold">
          رقم الهاتف (اختياري)
          <input {...FIELDS.registerShop.phone} aria-label="رقم هاتف النشاط الجديد" className={inputCls} value={f.phone} onChange={set("phone")} />
        </label>
        <label className="block text-sm font-bold">
          اسم أول كاشير — صاحب الوردية (اختياري)
          <input {...FIELDS.registerShop.cashierName} aria-label="اسم أول كاشير للنشاط الجديد" className={inputCls} value={f.cashierName} onChange={set("cashierName")} />
        </label>
        <label className="block text-sm font-bold">
          الرقم السري للكاشير (اختياري)
          <input {...FIELDS.registerShop.cashierPin} aria-label="الرقم السري لكاشير النشاط الجديد" type="password" inputMode="numeric" className={inputCls} value={f.cashierPin} onChange={set("cashierPin")} />
        </label>
        {err && <p className="text-sm font-bold text-[#bc4440]">{err}</p>}
        <button type="submit" className={`${btnCls} w-full`} disabled={mut.isPending}>
          إنشاء نشاطي وبدء العمل
        </button>
      </form>
    </div>
  );
}

function LoginScreen({
  state,
  locked,
  onRefresh,
  onRegister,
  onLogin,
}: {
  state: State;
  locked: boolean;
  onRefresh: () => void;
  onRegister: () => void;
  onLogin: (u: SessionUser) => void;
}) {
  // Which shop is this device signing into? ONLY the shop this device
  // itself saved (id only, in local storage) at registration or a previous
  // sign-in on THIS device — the device remembers its own shop, and its
  // users load for that one shop alone, and only when the device also
  // presents that shop's binding token (saleo.shopToken): the id alone
  // never unlocks anything on the server. There is NO shop directory and
  // no picker anywhere: a fresh device (nothing saved) sees no shop name,
  // no shop's users and nothing about any other client — only the
  // «تسجيل نشاط جديد» registration button. A saved device that
  // holds no token yet (a shop registered before tokens existed) binds
  // once by proving a PIN of one of its own shop's users.
  const [shopId, setShopId] = useState<number | null>(() => {
    try {
      const v = Number(localStorage.getItem(SHOP_ID_KEY));
      return Number.isInteger(v) && v > 0 ? v : null;
    } catch {
      return null;
    }
  });
  const effectiveShopId = shopId;
  // The binding token of this device's shop (empty until the device is
  // bound: at registration, or by the one-time PIN proof below for a shop
  // registered before tokens existed). Without it the server releases
  // nothing — not even the shop's name.
  const [shopToken, setShopToken] = useState<string>(() => {
    try {
      return localStorage.getItem(SHOP_TOKEN_KEY) ?? "";
    } catch {
      return "";
    }
  });
  const usersQ = useQuery({
    queryKey: ["shop-users", effectiveShopId, shopToken],
    queryFn: () =>
      api.listShopUsers({ shopId: effectiveShopId ?? 0, accessToken: shopToken }),
    enabled: effectiveShopId !== null,
    staleTime: 0,
  });
  // One-time device binding for a saved shop whose device holds no token
  // yet: the user proves he belongs to his shop with his own PIN, the
  // server returns the shop's binding token, and the device stores it.
  const [bindPin, setBindPin] = useState("");
  const [bindErr, setBindErr] = useState("");
  const bindMut = useMutation({
    mutationFn: async () =>
      api.bindShopDevice({ shopId: effectiveShopId ?? 0, pin: bindPin }),
    onSuccess: (r) => {
      try {
        localStorage.setItem(SHOP_TOKEN_KEY, r.accessToken);
      } catch {
        // Storage unavailable: the token still applies for this session.
      }
      setShopToken(r.accessToken);
      setBindPin("");
      setBindErr("");
    },
    onError: (e) =>
      setBindErr(e instanceof Error ? e.message : "تعذر ربط الجهاز"),
  });
  const needsBind =
    effectiveShopId !== null && !shopToken && usersQ.isError;
  const shopUsers = usersQ.data?.users ?? [];
  const [selected, setSelected] = useState<number | null>(null);
  const [pin, setPin] = useState("");
  const [err, setErr] = useState("");
  const [openedNote, setOpenedNote] = useState(false);
  // Hidden owner entry: nothing about the program owner is visible on
  // this screen — no owner group in the login list and no mention of an
  // owner login. Tapping the program name 5 times in a row reveals, in
  // one hidden panel only, BOTH the owner login entry and the secret
  // access-code field; only the owner's own code (set by him inside his
  // area, verified on the server) reveals the password-setup form. A
  // wrong code is rejected silently — the field just closes, with no
  // message or hint. There is no default code: until the owner sets
  // one, nothing verifies.
  const tapRef = useRef({ count: 0, last: 0 });
  const [codeOpen, setCodeOpen] = useState(false);
  const [ownerRevealed, setOwnerRevealed] = useState(false);
  const [accessCodeInput, setAccessCodeInput] = useState("");
  const [verifiedCode, setVerifiedCode] = useState("");
  const [setupRevealed, setSetupRevealed] = useState(false);
  const onTitleTap = () => {
    const now = Date.now();
    const t = tapRef.current;
    t.count = now - t.last < 1500 ? t.count + 1 : 1;
    t.last = now;
    if (t.count >= 5) {
      t.count = 0;
      setCodeOpen(true);
      setOwnerRevealed(true);
    }
  };
  const codeMut = useMutation({
    mutationFn: async () => api.verifyOwnerAccessCode({ code: accessCodeInput }),
    onSuccess: (r) => {
      if (r.ok) {
        setVerifiedCode(accessCodeInput);
        setSetupRevealed(true);
      }
      setAccessCodeInput("");
      setCodeOpen(false);
    },
    onError: () => {
      setAccessCodeInput("");
      setCodeOpen(false);
    },
  });
  // Always re-pull the state (and this device's saved shop's users) from
  // the server when the login screen appears, so a user added to this
  // shop in another session shows up without reinstalling the app.
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;
  useEffect(() => {
    refreshRef.current();
  }, []);
  const chooseShop = (id: number | null) => {
    setShopId(id);
    setSelected(null);
    setPin("");
    setErr("");
    if (id === null) setShopToken("");
    try {
      if (id === null) {
        localStorage.removeItem(SHOP_ID_KEY);
        localStorage.removeItem(SHOP_TOKEN_KEY);
      } else localStorage.setItem(SHOP_ID_KEY, String(id));
    } catch {
      // Storage unavailable: the choice still applies for this session.
    }
  };
  const refreshAll = () => {
    onRefresh();
    void usersQ.refetch();
  };
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "صباح الخير" : hour < 18 ? "نهارك سعيد" : "مساء الخير";
  const mut = useMutation({
    mutationFn: async () => {
      if (selected === null) throw new Error("اختر اسمك أولاً");
      return api.login({ userId: selected, pin });
    },
    onSuccess: (r) => {
      setOpenedNote(r.dayOpenedNow);
      onLogin({ ...r.user, sessionToken: r.sessionToken });
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر الدخول"),
  });
  const ownerPicked = state.ownerUserId !== null && selected === state.ownerUserId;
  return (
    <div className="mx-auto max-w-xl px-4 py-8">
      <p className="text-sm font-bold text-teal-700 dark:text-teal-300">{greeting}</p>
      <div
        className="mt-1 flex select-none items-center gap-3"
        onClick={onTitleTap}
        role="button"
        aria-label="شعار Saleo — ساليو"
      >
        <ProgramLogo size={54} />
        <div>
          <BrandName nameCls="text-3xl" />
          <div className="num mt-1 text-xs font-bold text-[var(--dim)]">
            الإصدار {state.installedVersion}
          </div>
        </div>
      </div>
      {codeOpen && (
        <form
          className="mt-3 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            codeMut.mutate();
          }}
        >
          <input
            {...FIELDS.verifyOwnerAccessCode.code}
            aria-label="كود الوصول السري"
            type="password"
            className={inputCls}
            placeholder="كود الوصول السري"
            value={accessCodeInput}
            onChange={(e) => setAccessCodeInput(e.target.value)}
            autoFocus
          />
          <button
            type="submit"
            className={btnCls}
            disabled={codeMut.isPending || !accessCodeInput.trim()}
          >
            متابعة
          </button>
        </form>
      )}
      {setupRevealed && verifiedCode && (
        <OwnerPasswordSetup
          accessCode={verifiedCode}
          onDone={() => {
            setSetupRevealed(false);
            setVerifiedCode("");
            onRefresh();
          }}
        />
      )}
      {ownerRevealed && (
        <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
          <h3 className="mb-2 text-sm font-black text-teal-700 dark:text-teal-300">
            مالك البرنامج
          </h3>
          {state.ownerUserId === null ? (
            <p className="text-sm text-[var(--dim)]">لا يوجد حساب مسجل.</p>
          ) : (
            <button
              type="button"
              aria-pressed={ownerPicked}
              onClick={() => setSelected(state.ownerUserId)}
              className={`w-full rounded-[var(--radius)] border p-3 text-right ${
                ownerPicked
                  ? "border-teal-600 bg-teal-700/10"
                  : "border-[var(--border)] bg-[var(--surface)]"
              }`}
            >
              <div className="font-black">صاحب البرنامج</div>
              <div className="text-xs text-[var(--dim)]">مالك البرنامج</div>
            </button>
          )}
          <p className="mt-2 text-xs leading-5 text-[var(--dim)]">
            اختر الاسم ثم اكتب الرقم السري في خانة الدخول بالأسفل واضغط «دخول».
          </p>
        </div>
      )}
      <p className="mt-1 text-sm text-[var(--dim)]">
        {effectiveShopId === null
          ? "كل نشاط يدخل على نظامه وبياناته الخاصة به وحده، ولا يرى أي نشاط أسماء أو بيانات غيره أبداً."
          : "هذا الجهاز مرتبط بنشاطك المحفوظ عليه — اختر اسمك واكتب رقمك السري للدخول إلى نظام نشاطك وبياناته الخاصة وحدها."}
      </p>

      {effectiveShopId === null ? (
        <div className="mt-5 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
          <h2 className="font-black">أهلاً بك — هذا الجهاز غير مرتبط بأي نشاط بعد</h2>
          <p className="mt-3 text-sm leading-6 text-[var(--dim)]">
            عميل جديد؟ سجّل نشاطك بنفسك: اختر نشاطك واكتب اسم نشاطك واسم مدير
            المكان وكلمة السر الخاصة بك، فيُنشأ لك حساب نشاط مستقل ببياناتك
            الخاصة وحدك، ويتذكّر هذا الجهاز نشاطك فيدخلك عليه مباشرة في كل
            مرة بعدها.
          </p>
          <button
            type="button"
            className={`${btnCls} mt-4 w-full`}
            onClick={onRegister}
            aria-label="تسجيل نشاط جديد"
          >
            تسجيل نشاط جديد
          </button>
          <p className="mt-2 text-xs leading-5 text-[var(--dim)]">
            نشاطك مسجل من قبل؟ افتح البرنامج من الجهاز الذي سجّلت نشاطك عليه —
            كل جهاز يدخل على نشاطه المحفوظ عليه فقط.
          </p>
        </div>
      ) : (
        <>
          <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-black">
                {usersQ.data?.shopName ?? "نشاطك"} — يوم جديد — {fmtDate(state.today)}
              </h2>
              <span
                className={`rounded px-2 py-1 text-xs font-bold ${
                  usersQ.data?.dayOpen ? "bg-teal-700/10 text-teal-700 dark:text-teal-300" : "bg-[#b98a2f]/15 text-amber-700 dark:text-amber-300"
                }`}
              >
                {usersQ.data?.dayOpen ? `اليوم مفتوح — فتحه ${usersQ.data?.dayOpenedBy ?? ""}` : "اليوم لم يُفتح بعد — أول دخول صباحاً يفتحه تلقائياً"}
              </span>
            </div>
            <p className="mt-2 text-sm leading-6 text-[var(--dim)]">
              سجّل دخولك لبدء وردية المبيعات في نشاطك. عند أول دخول في الصباح
              يبدأ يوم جديد تلقائياً وتُقفل عدادات أمس في الأرشيف.
            </p>
            {locked && (
              <p className="mt-2 rounded-lg bg-[#a63d40]/10 px-3 py-2 text-sm font-bold text-[#a63d40] dark:text-red-300">
                البرنامج متوقف حالياً (اشتراك منتهٍ أو تحديث إلزامي تجاوز المهلة).
                {ownerRevealed ? " دخول مالك البرنامج فقط متاح للتجديد والتحديث." : ""}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className={btnGhost}
                onClick={() => chooseShop(null)}
                aria-label="إلغاء ربط هذا الجهاز بالنشاط"
              >
                إلغاء ربط الجهاز بالنشاط
              </button>
              <button
                type="button"
                className={btnGhost}
                onClick={onRegister}
                aria-label="تسجيل نشاط جديد"
              >
                تسجيل نشاط جديد
              </button>
            </div>
            <p className="mt-2 text-xs leading-5 text-[var(--dim)]">
              إلغاء الربط يفصل هذا الجهاز عن النشاط فقط — لا يحذف النشاط ولا أيّاً
              من بياناته.
            </p>
          </div>

          <div className="mb-2 mt-6 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-black">تسجيل الدخول — اختر اسمك ثم اكتب رقمك السري</h2>
            <button
              type="button"
              className={btnGhost}
              onClick={refreshAll}
              aria-label="تحديث قائمة المستخدمين من الخادم"
            >
              تحديث قائمة المستخدمين
            </button>
          </div>
          <p className="mb-3 text-sm leading-6 text-[var(--dim)]">
            كل شخص يضغط على اسمه من مجموعته بالأسفل، ثم يكتب رقمه السري ويضغط
            دخول بحسابه.
          </p>
          {usersQ.isPending ? (
            <p className="text-sm font-bold text-[var(--dim)]">جارٍ تحميل مستخدمي نشاطك…</p>
          ) : usersQ.isError ? (
            needsBind ? (
              <form
                className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!bindPin.trim()) {
                    setBindErr("اكتب رقمك السري أولاً");
                    return;
                  }
                  bindMut.mutate();
                }}
              >
                <p className="text-sm leading-6">
                  هذا الجهاز محفوظ لنشاطك، لكنه يحتاج تأكيد الربط مرة واحدة:
                  اكتب رقمك السري (رقم مدير المكان أو أي كاشير في نشاطك) لربط
                  الجهاز بنشاطك، وبعدها يدخلك عليه مباشرة في كل مرة.
                </p>
                <div className="mt-2 flex gap-2">
                  <input
                    {...FIELDS.bindShopDevice.pin}
                    aria-label="الرقم السري لربط الجهاز بالنشاط"
                    type="password"
                    inputMode="numeric"
                    className={inputCls}
                    placeholder="الرقم السري"
                    value={bindPin}
                    onChange={(e) => setBindPin(e.target.value)}
                  />
                  <button type="submit" className={btnCls} disabled={bindMut.isPending}>
                    ربط الجهاز بنشاطي
                  </button>
                </div>
                {bindErr && <p className="mt-2 text-sm font-bold text-[#bc4440]">{bindErr}</p>}
              </form>
            ) : (
              <p className="text-sm font-bold text-[#bc4440]">
                تعذر تحميل مستخدمي هذا النشاط — اضغط «تحديث قائمة المستخدمين».
              </p>
            )
          ) : (
            (
              [
                ["manager", "مدير المكان"],
                ["cashier", "الكاشير — أصحاب الورديات"],
              ] as const
            ).map(([role, label]) => {
              const group = shopUsers.filter((u) => u.role === role);
              // The cashier group always stays on the login front page, even
              // before any cashier is added, so it never looks missing.
              if (group.length === 0 && role !== "cashier") return null;
              return (
                <div key={role} className="mb-4">
                  <h3 className="mb-2 text-sm font-black text-teal-700 dark:text-teal-300">
                    {label} ({group.length})
                  </h3>
                  {group.length === 0 && (
                    <p className="rounded-[var(--radius)] border border-dashed border-[var(--border)] bg-[var(--surface)] p-3 text-sm text-[var(--dim)]">
                      لا يوجد كاشير مسجل بعد — مدير المكان يضيف الكاشير من خانة «فريق
                      العمل» بعد دخوله، فيظهر اسمه هنا فوراً ويدخل برقمه السري.
                    </p>
                  )}
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {group.map((u) => (
                      <button
                        key={u.id}
                        type="button"
                        aria-pressed={selected === u.id}
                        onClick={() => setSelected(u.id)}
                        className={`rounded-[var(--radius)] border p-3 text-right ${
                          selected === u.id
                            ? "border-teal-600 bg-teal-700/10"
                            : "border-[var(--border)] bg-[var(--surface)]"
                        }`}
                      >
                        <div className="font-black">{u.name}</div>
                        <div className="text-xs text-[var(--dim)]">{ROLE_LABEL[u.role] ?? u.role}</div>
                      </button>
                    ))}
                  </div>
                </div>
              );
            })
          )}
          <p className="mb-2 text-xs leading-5 text-[var(--dim)]">
            لا تجد اسمك في القائمة؟ مدير المكان يضيف الكاشير والموظفين من خانة «فريق
            العمل» بعد دخوله، فيظهر الاسم هنا فوراً.
          </p>
        </>
      )}
      <form
        className="mt-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          mut.mutate();
        }}
      >
        <input
          {...FIELDS.login.pin} aria-label="الرقم السري"
          type="password"
          inputMode="numeric"
          className={inputCls}
          placeholder="الرقم السري"
          value={pin}
          onChange={(e) => setPin(e.target.value)}
        />
        <button type="submit" className={btnCls} disabled={mut.isPending || selected === null}>
          دخول
        </button>
      </form>
      {err && <p className="mt-2 text-sm font-bold text-[#bc4440]">{err}</p>}
      {openedNote && <p className="mt-2 text-sm font-bold text-teal-700">تم فتح يوم جديد.</p>}
    </div>
  );
}

function LockScreen({
  state,
  user,
  onLogout,
  onUpdate,
  updating,
}: {
  state: State;
  user: SessionUser;
  onLogout: () => void;
  onUpdate: () => void;
  updating: boolean;
}) {
  const self = state.selfSubscription;
  const rel = state.latestRelease;
  return (
    <div className="mx-auto max-w-xl px-4 py-10">
      <div className="rounded-2xl border border-red-600/40 bg-[var(--surface)] p-6 text-center">
        <h1 className="text-xl font-black text-[#a63d40] dark:text-red-300">البرنامج متوقف مؤقتاً</h1>
        {self && self.status === "expired" && (
          <p className="mt-3 text-sm leading-6">
            من الإدارة: انتهى اشتراكك في {self.endDate}. الاشتراك {money(self.pricePerMonth)}{" "}
            شهرياً. ادفع الاشتراك للإدارة ليُعاد تفعيل حسابك فوراً.
          </p>
        )}
        {self && self.status === "frozen" && (
          <p className="mt-3 text-sm leading-6">اشتراكك مجمّد من الإدارة حالياً.</p>
        )}
        {rel?.overdue && (
          <p className="mt-3 text-sm leading-6">
            يوجد تحديث إلزامي (الإصدار {rel.version}) انتهت مهلته في {rel.deadline}.
            {rel.price > 0
              ? ` سعر التحديث ${money(rel.price)} — ادفع ثم حدّث ليعود البرنامج للعمل.`
              : " حدّث الآن ليعود البرنامج للعمل."}
          </p>
        )}
        <div className="mt-5 flex flex-col gap-2">
          {rel && (
            <button type="button" className={btnAmber} disabled={updating} onClick={onUpdate}>
              تحديث الآن من الإنترنت — الإصدار {rel.version}
            </button>
          )}
          <button type="button" className={btnGhost} onClick={onLogout}>
            خروج وتبديل الدور
          </button>
        </div>
        <p className="mt-3 text-xs text-[var(--dim)]">
          أنت مسجل الدخول كـ {publicName(user)} — بيانات نشاطك كلها محفوظة على
          الخادم ولن تضيع أثناء التوقف.
        </p>
      </div>
    </div>
  );
}

function DashboardTab({
  state,
  user,
  goTab,
  profile,
}: {
  state: State;
  user: SessionUser;
  goTab: (t: TabKey) => void;
  profile: BizProfile;
}) {
  const qc = useQueryClient();
  const today = state.today;
  const monthFrom = `${today.slice(0, 8)}01`;
  const weekFrom = useMemo(() => {
    const d = new Date(`${today}T00:00:00`);
    d.setDate(d.getDate() - 6);
    return d.toISOString().slice(0, 10);
  }, [today]);
  const dashToday = useQuery({
    queryKey: ["dash", user.role, today, today],
    queryFn: () => api.getDashboard({ role: user.role as "owner" | "manager" | "cashier", from: today, to: today }),
  });
  const dashWeek = useQuery({
    queryKey: ["dash", user.role, weekFrom, today],
    queryFn: () => api.getDashboard({ role: user.role as "owner" | "manager" | "cashier", from: weekFrom, to: today }),
  });
  const dashMonth = useQuery({
    queryKey: ["dash", user.role, monthFrom, today],
    queryFn: () => api.getDashboard({ role: user.role as "owner" | "manager" | "cashier", from: monthFrom, to: today }),
  });
  const productsQ = useQuery({ queryKey: ["products"], queryFn: () => api.listProducts({}) });
  const backupQ = useQuery({ queryKey: ["backup"], queryFn: () => api.getBackupStatus({}) });
  const creditQ = useQuery({ queryKey: ["credit-sales"], queryFn: () => api.listCreditSales({}) });
  const priceAlertsQ = useQuery({ queryKey: ["price-alerts"], queryFn: () => api.listPriceAlerts({}) });
  const pendingPriceAlerts = (priceAlertsQ.data?.alerts ?? []).filter((a) => a.status === "pending").length;
  const [expenseLabel, setExpenseLabel] = useState("");
  const [expenseAmount, setExpenseAmount] = useState("");
  const [renameVal, setRenameVal] = useState("");
  const [dashErr, setDashErr] = useState("");
  const expenseMut = useMutation({
    mutationFn: async () =>
      api.addExpense({ label: expenseLabel, amount: Number(expenseAmount), actor: user.name }),
    onSuccess: () => {
      setExpenseLabel("");
      setExpenseAmount("");
      void qc.invalidateQueries();
    },
  });
  const renameMut = useMutation({
    mutationFn: async () =>
      api.renameCashier({ userId: user.id, newName: renameVal, actor: user.name }),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const closeMut = useMutation({
    mutationFn: async () => api.closeDay({ actor: user.name }),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const backupMut = useMutation({
    mutationFn: async () => {
      const r = await api.exportAll({});
      downloadFile(`backup-${today}.json`, r.json, "application/json");
      return api.markBackupDone({ actor: user.name });
    },
    onSuccess: () => void qc.invalidateQueries(),
  });

  const d = dashToday.data;
  const products = productsQ.data?.products ?? [];
  const lowStock = products.filter((p) => p.stock <= p.minStock);
  const expirySoon = products.filter((p) => {
    if (!profile.expiry || !p.expiryDate) return false;
    const diff = Math.round(
      (new Date(`${p.expiryDate}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86400000,
    );
    return diff <= 30;
  });
  const myToday = d?.perEmployee.find((e) => e.name === user.name);
  const monthByName = new Map((dashMonth.data?.perEmployee ?? []).map((e) => [e.name, e]));
  const empRows = (dashMonth.data?.perEmployee ?? []).filter(
    (e) => user.role !== "cashier" || e.name === user.name,
  );

  return (
    <div>
      <div className="mt-4 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-black">
            وردية اليوم — {fmtDate(today)}
          </h2>
          <span className="rounded bg-teal-700/10 px-2 py-1 text-xs font-bold text-teal-700 dark:text-teal-300">
            {state.dayOpen ? `اليوم مفتوح — فتحه ${state.dayOpenedBy ?? ""}` : "اليوم مقفول"}
          </span>
        </div>
        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
          <span>الداخل الآن: <b>{user.name}</b> ({ROLE_LABEL[user.role]})</span>
          <span>مبيعات ورديتك اليوم: <b className="num">{money(myToday?.sales ?? 0)}</b> ({myToday?.invoices ?? 0} فاتورة)</span>
          {d?.profitVisible && myToday?.profit !== null && myToday?.profit !== undefined && (
            <span>ربحك اليوم: <b className="num">{money(myToday.profit)}</b></span>
          )}
        </div>
        {user.role === "cashier" && (
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!renameVal.trim()) {
                setDashErr("اكتب اسم صاحب الوردية أولاً");
                return;
              }
              setDashErr("");
              renameMut.mutate();
            }}
          >
            <input
              {...FIELDS.renameCashier.newName} aria-label="اسم صاحب الوردية"
              className={`${inputCls} max-w-xs`}
              placeholder="سمِّ نفسك باسم صاحب الوردية"
              value={renameVal}
              onChange={(e) => setRenameVal(e.target.value)}
            />
            <button type="submit" className={btnGhost} disabled={renameMut.isPending}>
              حفظ اسم الوردية
            </button>
          </form>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <button type="button" className={btnCls} onClick={() => goTab("pos")}>
            ابدأ البيع — نقطة البيع
          </button>
          <button
            type="button"
            className={btnGhost}
            disabled={closeMut.isPending}
            onClick={() => closeMut.mutate()}
          >
            إنهاء اليوم وقفل الوردية
          </button>
          {user.role === "manager" && (
            <button
              type="button"
              className={btnGhost}
              disabled={backupMut.isPending}
              onClick={() => backupMut.mutate()}
            >
              نسخة احتياطية يومية (JSON)
            </button>
          )}
        </div>
        {backupQ.data && !backupQ.data.backupDoneToday && (user.role !== "cashier") && (
          <p className="mt-2 text-xs font-bold text-amber-700 dark:text-amber-300">
            تذكير: لم تُعمل النسخة الاحتياطية اليوم بعد.
          </p>
        )}
        {dashErr && <p className="mt-2 text-sm font-bold text-[#bc4440]">{dashErr}</p>}
      </div>

      <SectionHead title="أرقام اليوم" />
      {d ? (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
          <StatCard label="مبيعات اليوم" value={money(d.sales)} accent />
          <StatCard label="عدد الفواتير" value={fmt(d.invoiceCount)} />
          <StatCard label="قطع مباعة" value={fmt(d.itemsSold)} />
          <StatCard
            label="متوسط الفاتورة"
            value={money(d.invoiceCount ? d.sales / d.invoiceCount : 0)}
          />
          {d.profitVisible && d.profit !== null && (
            <>
              <StatCard label="ربح اليوم قبل المصروفات" value={money(d.profit)} />
              <StatCard label="مصروفات اليوم" value={money(d.expenses)} />
              <StatCard label="صافي ربح اليوم" value={money(d.net ?? 0)} />
              <StatCard
                label="هامش ربح اليوم"
                value={`${d.sales ? ((d.profit / d.sales) * 100).toFixed(1) : "0"}%`}
              />
            </>
          )}
          {!d.profitVisible && (
            <div className="col-span-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 text-sm font-bold sm:col-span-3 lg:col-span-4">
              أرقام ربح اليوم تظهر للكاشير في يومها فقط. ربح أي يوم فات لمدير المكان فقط.
            </div>
          )}
        </div>
      ) : (
        <p className="text-sm text-[var(--dim)]">جارٍ تحميل أرقام اليوم…</p>
      )}

      {(lowStock.length > 0 || expirySoon.length > 0) && (
        <div className="mt-3 space-y-1">
          {lowStock.length > 0 && (
            <p className="rounded-lg bg-[#b98a2f]/10 px-3 py-2 text-sm font-bold">
              تنبيه مخزون: {lowStock.length} منتج قرب يخلص ({lowStock.slice(0, 4).map((p) => `${p.name}: ${p.stock}`).join("، ")})
            </p>
          )}
          {expirySoon.length > 0 && (
            <p className="rounded-lg bg-[#a63d40]/10 px-3 py-2 text-sm font-bold text-[#a63d40] dark:text-red-300">
              تنبيه صلاحية: {expirySoon.length} منتج صلاحيته تنتهي خلال 30 يوم أو انتهت ({expirySoon.slice(0, 4).map((p) => `${p.name}: ${p.expiryDate}`).join("، ")})
            </p>
          )}
        </div>
      )}

      {((creditQ.data?.totalOverdue ?? 0) > 0 || (user.role === "manager" && pendingPriceAlerts > 0)) && (
        <div className="mt-3 space-y-1">
          {(creditQ.data?.totalOverdue ?? 0) > 0 && (
            <button
              type="button"
              className="block w-full rounded-lg bg-[#a63d40]/10 px-3 py-2 text-right text-sm font-bold text-[#a63d40] dark:text-red-300"
              onClick={() => goTab("credit")}
            >
              تذكير تحصيل: يوجد متأخرات بيع آجل بقيمة {money(creditQ.data?.totalOverdue ?? 0)} على عملاء — افتح «البيع الآجل والتقسيط» للمتابعة والتحصيل.
            </button>
          )}
          {user.role === "manager" && pendingPriceAlerts > 0 && (
            <button
              type="button"
              className="block w-full rounded-lg bg-[#b98a2f]/10 px-3 py-2 text-right text-sm font-bold"
              onClick={() => goTab("purchases")}
            >
              تنبيه للمدير: تغيّر سعر شراء {pendingPriceAlerts} صنف عند المورد — افتح «المشتريات والباركود» لمراجعة أسعار البيع المقترحة التي تحافظ على هامش ربحك.
            </button>
          )}
        </div>
      )}

      <SectionHead title="مبيعات وربح آخر 7 أيام" />
      <div className="h-64 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={(dashWeek.data?.perDay ?? []).map((p) => ({ ...p, date: p.date.slice(5) }))}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="date" fontSize={11} />
            <YAxis fontSize={11} />
            <Tooltip formatter={(v) => money(Number(v ?? 0))} />
            <Legend />
            <Bar dataKey="sales" name="المبيعات" fill="#0f766e" />
            <Bar dataKey="profit" name="الربح" fill="#b98a2f" />
          </BarChart>
        </ResponsiveContainer>
      </div>
      {user.role === "cashier" && (
        <p className="mt-1 text-xs text-[var(--dim)]">
          عمود الربح يظهر ليوم اليوم فقط؛ ربح الأيام الفاتتة لمدير المكان فقط.
        </p>
      )}

      <SectionHead title={user.role === "cashier" ? "مبيعاتي أنا — اليوم وهذا الشهر" : "مبيعات كل موظف — اليوم وهذا الشهر"} />
      <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-right text-xs text-[var(--dim)]">
              <th className="p-2">الموظف</th>
              <th className="p-2">مبيعات اليوم</th>
              <th className="p-2">فواتير اليوم</th>
              <th className="p-2">مبيعات الشهر</th>
              <th className="p-2">فواتير الشهر</th>
              {(dashMonth.data?.profitVisible || dashToday.data?.profitVisible) && <th className="p-2">الربح</th>}
            </tr>
          </thead>
          <tbody>
            {empRows.map((e) => {
              const t = d?.perEmployee.find((x) => x.name === e.name);
              return (
                <tr key={e.name} className="border-b border-[var(--border)] last:border-0">
                  <td className="p-2 font-bold">{e.name}</td>
                  <td className="num p-2">{money(t?.sales ?? 0)}</td>
                  <td className="num p-2">{fmt(t?.invoices ?? 0)}</td>
                  <td className="num p-2">{money(monthByName.get(e.name)?.sales ?? 0)}</td>
                  <td className="num p-2">{fmt(monthByName.get(e.name)?.invoices ?? 0)}</td>
                  {(dashMonth.data?.profitVisible || dashToday.data?.profitVisible) && (
                    <td className="num p-2">
                      {dashMonth.data?.profitVisible && e.profit !== null
                        ? `الشهر: ${money(e.profit)}`
                        : t?.profit !== null && t?.profit !== undefined
                          ? `اليوم: ${money(t.profit)}`
                          : "—"}
                    </td>
                  )}
                </tr>
              );
            })}
            {empRows.length === 0 && (
              <tr><td className="p-3 text-[var(--dim)]" colSpan={6}>لا مبيعات بعد هذا الشهر.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <SectionHead title="تسجيل مصروف" />
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!expenseLabel.trim()) {
            setDashErr("اكتب بيان المصروف أولاً");
            return;
          }
          if (!(Number(expenseAmount) > 0)) {
            setDashErr("اكتب قيمة مصروف صحيحة أكبر من صفر");
            return;
          }
          setDashErr("");
          expenseMut.mutate();
        }}
      >
        <input {...FIELDS.addExpense.label} aria-label="بيان المصروف" className={`${inputCls} max-w-xs`} placeholder="بيان المصروف" value={expenseLabel} onChange={(e) => setExpenseLabel(e.target.value)} />
        <input {...FIELDS.addExpense.amount} aria-label="قيمة المصروف" type="number" className={`${inputCls} max-w-[160px]`} placeholder="القيمة" value={expenseAmount} onChange={(e) => setExpenseAmount(e.target.value)} />
        <button type="submit" className={btnGhost} disabled={expenseMut.isPending}>حفظ المصروف</button>
      </form>
    </div>
  );
}

// --- Work pages («جديد») + page colours --------------------------------
// The sales page and the purchases page each open on their own as a
// standalone page. At the top of each sits a box labelled «جديد» only:
// pressing it opens a fresh new page (its name is just «جديد» — the user
// never types a name). Pages are numbered, and the items on them are
// numbered continuously from the first item to the last page.
// Both pages also carry a visible colour tool: ANY signed-in user
// (cashier included, not only the manager) picks the font colour and the
// background colour; the change applies instantly and is saved on this
// device (localStorage), so it is still there on the next open.
type PageTheme = { bg: string; fg: string };

function usePageTheme(storageKey: string, defaults: PageTheme) {
  const [theme, setTheme] = useState<PageTheme>(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (raw) {
        const p = JSON.parse(raw) as Partial<PageTheme>;
        if (typeof p.bg === "string" && typeof p.fg === "string")
          return { bg: p.bg, fg: p.fg };
      }
    } catch {
      /* storage unavailable — fall through to defaults */
    }
    return defaults;
  });
  const [customized, setCustomized] = useState<boolean>(() => {
    try {
      return !!localStorage.getItem(storageKey);
    } catch {
      return false;
    }
  });
  const update = (t: PageTheme) => {
    setTheme(t);
    setCustomized(true);
    try {
      localStorage.setItem(storageKey, JSON.stringify(t));
    } catch {
      /* ignore */
    }
  };
  const reset = () => {
    setTheme(defaults);
    setCustomized(false);
    try {
      localStorage.removeItem(storageKey);
    } catch {
      /* ignore */
    }
  };
  return { theme, customized, update, reset };
}

function WorkPagesBar({
  label,
  count,
  active,
  onSelect,
  onNew,
  barCls,
  chipCls,
  chipActiveCls,
}: {
  label: string;
  count: number;
  active: number;
  onSelect: (i: number) => void;
  onNew: () => void;
  barCls: string;
  chipCls: string;
  chipActiveCls: string;
}) {
  return (
    <div className={`mb-3 flex flex-wrap items-center gap-2 rounded-lg px-3 py-2 ${barCls}`}>
      <button
        type="button"
        onClick={onNew}
        aria-label="فتح صفحة جديدة"
        className="rounded-lg bg-white px-5 py-2 text-base font-black text-gray-900 shadow"
      >
        جديد
      </button>
      <span className="text-sm font-black">{label}</span>
      <span className="flex flex-wrap items-center gap-1">
        {Array.from({ length: count }, (_, i) => (
          <button
            key={i}
            type="button"
            onClick={() => onSelect(i)}
            aria-label={`الانتقال إلى الصفحة ${i + 1}`}
            aria-current={i === active ? "page" : undefined}
            className={`rounded-lg px-3 py-1.5 text-sm font-bold ${i === active ? chipActiveCls : chipCls}`}
          >
            صفحة <span className="num">{i + 1}</span>
          </button>
        ))}
      </span>
      <span className="text-xs font-bold opacity-90">
        أنت الآن في صفحة <span className="num">{active + 1}</span> من{" "}
        <span className="num">{count}</span>
      </span>
    </div>
  );
}

function PageThemeTool({
  theme,
  onChange,
}: {
  theme: PageTheme;
  customized: boolean;
  onChange: (t: PageTheme) => void;
  onReset: () => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mb-3">
      <button
        type="button"
        className={btnGhost}
        aria-expanded={open}
        aria-label="ألوان الصفحة"
        onClick={() => setOpen((o) => !o)}
      >
        ألوان الصفحة
      </button>
      {open && (
        <div className="mt-2 flex flex-wrap items-center gap-4 rounded-lg border border-current/30 bg-[var(--surface)] px-3 py-2 text-[var(--text)]">
          <label className="flex items-center gap-2 text-sm font-bold">
            لون الخط
            <input
              type="color"
              aria-label="لون الخط"
              className="h-9 w-14 cursor-pointer rounded border border-[var(--border)] bg-transparent p-0.5"
              value={theme.fg}
              onChange={(e) => onChange({ ...theme, fg: e.target.value })}
            />
          </label>
          <label className="flex items-center gap-2 text-sm font-bold">
            لون الخلفية
            <input
              type="color"
              aria-label="لون الخلفية"
              className="h-9 w-14 cursor-pointer rounded border border-[var(--border)] bg-transparent p-0.5"
              value={theme.bg}
              onChange={(e) => onChange({ ...theme, bg: e.target.value })}
            />
          </label>
        </div>
      )}
    </div>
  );
}

// A standalone full page shown on its own — nothing expands inside the
// page the user is standing on. Every standalone page carries a clear
// «رجوع» button (back to the previous page) and a «الصفحة الرئيسية»
// button (straight to the main page) at its top.
function StandalonePage({
  title,
  onBack,
  onHome,
  children,
}: {
  title: string;
  onBack: () => void;
  onHome: () => void;
  children: React.ReactNode;
}) {
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-[var(--bg)] text-[var(--text)]">
      <div className="mx-auto w-full max-w-4xl px-3 pb-10 sm:px-4 lg:max-w-5xl lg:px-6">
        <div className="sticky top-0 z-10 -mx-3 border-b border-[var(--border)] bg-[var(--surface)] px-3 py-3 sm:-mx-4 sm:px-4 lg:-mx-6 lg:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={btnCls}
              onClick={onBack}
              aria-label="رجوع إلى الصفحة السابقة"
            >
              → رجوع
            </button>
            <button
              type="button"
              className={btnGhost}
              onClick={onHome}
              aria-label="الذهاب إلى الصفحة الرئيسية"
            >
              الصفحة الرئيسية
            </button>
            <h3 className="text-base font-black">{title}</h3>
          </div>
        </div>
        <div className="mt-4">{children}</div>
      </div>
    </div>
  );
}

type CartLine = { product: Product; qty: number; note?: string };

// --- «نقل بياناتي / استيراد بيانات» -------------------------------------
// One simple standalone section: the client uploads the file of his
// already-recorded items (a CSV exported from Excel or any other program:
// name, sale price, cost price, quantity, supplier, category, barcode)
// and the items land in HIS OWN shop at once — no re-typing the inventory
// and no first stock count by hand. Before anything is saved, the section
// shows a summary of what will move (new items, quantities, items whose
// quantity will merge into an existing product), and nothing is imported
// until he presses the confirm button.
type ImportRow = {
  name: string;
  barcode: string;
  category: string;
  costPrice: number;
  salePrice: number;
  stock: number;
  supplier: string;
};

function importNum(raw: string): number {
  const t = raw
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[^0-9.]/g, "");
  const n = Number(t);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function splitCsvLine(line: string, delim: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] ?? "";
    if (inQ) {
      if (ch === '"') {
        if (line[i + 1] === '"') {
          cur += '"';
          i++;
        } else {
          inQ = false;
        }
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQ = true;
    } else if (ch === delim) {
      out.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out;
}

const IMPORT_HEADERS: Record<string, keyof ImportRow> = {
  "الاسم": "name",
  "اسم الصنف": "name",
  "الصنف": "name",
  "اسم المنتج": "name",
  "المنتج": "name",
  "name": "name",
  "item": "name",
  "product": "name",
  "product name": "name",
  "سعر البيع": "salePrice",
  "السعر": "salePrice",
  "price": "salePrice",
  "sale price": "salePrice",
  "saleprice": "salePrice",
  "selling price": "salePrice",
  "سعر الشراء": "costPrice",
  "التكلفة": "costPrice",
  "سعر التكلفة": "costPrice",
  "cost": "costPrice",
  "cost price": "costPrice",
  "purchase price": "costPrice",
  "الكمية": "stock",
  "المخزون": "stock",
  "الرصيد": "stock",
  "qty": "stock",
  "quantity": "stock",
  "stock": "stock",
  "المورد": "supplier",
  "supplier": "supplier",
  "vendor": "supplier",
  "القسم": "category",
  "الفئة": "category",
  "التصنيف": "category",
  "category": "category",
  "الباركود": "barcode",
  "الكود": "barcode",
  "barcode": "barcode",
  "code": "barcode",
  "sku": "barcode",
};

function parseImportText(text: string): { rows: ImportRow[]; bad: number } {
  const clean = text.replace(/^\uFEFF/, "");
  const lines = clean.split(/\r?\n/).filter((l) => l.trim() !== "");
  if (lines.length === 0) return { rows: [], bad: 0 };
  const first = lines[0] ?? "";
  const delim = first.includes("\t") ? "\t" : first.includes(";") ? ";" : ",";
  const headerCells = splitCsvLine(first, delim).map((c) => c.trim().toLowerCase());
  const colMap = new Map<number, keyof ImportRow>();
  headerCells.forEach((h, i) => {
    const k = IMPORT_HEADERS[h];
    if (k) colMap.set(i, k);
  });
  const hasHeader = [...colMap.values()].includes("name");
  const rows: ImportRow[] = [];
  let bad = 0;
  const dataLines = hasHeader ? lines.slice(1) : lines;
  for (const line of dataLines) {
    const cells = splitCsvLine(line, delim);
    const row: ImportRow = {
      name: "",
      barcode: "",
      category: "عام",
      costPrice: 0,
      salePrice: 0,
      stock: 0,
      supplier: "",
    };
    if (hasHeader) {
      for (const [i, k] of colMap) {
        const v = (cells[i] ?? "").trim();
        if (k === "costPrice" || k === "salePrice") row[k] = importNum(v);
        else if (k === "stock") row.stock = Math.floor(importNum(v));
        else row[k] = v;
      }
    } else {
      // No header row: الاسم، سعر البيع، سعر الشراء، الكمية، المورد
      row.name = (cells[0] ?? "").trim();
      row.salePrice = importNum(cells[1] ?? "");
      row.costPrice = importNum(cells[2] ?? "");
      row.stock = Math.floor(importNum(cells[3] ?? ""));
      row.supplier = (cells[4] ?? "").trim();
    }
    if (!row.name) {
      bad++;
      continue;
    }
    if (!row.category) row.category = "عام";
    rows.push(row);
  }
  return { rows, bad };
}

function ImportTab({ user }: { user: SessionUser }) {
  const qc = useQueryClient();
  const productsQ = useQuery({
    queryKey: ["products"],
    queryFn: () => api.listProducts({}),
  });
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [bad, setBad] = useState(0);
  const [fileName, setFileName] = useState("");
  const [err, setErr] = useState("");
  const [result, setResult] = useState<{
    added: number;
    merged: number;
    skipped: number;
    total: number;
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const existingNames = useMemo(
    () =>
      new Set(
        (productsQ.data?.products ?? []).map((pr) => pr.name.trim()),
      ),
    [productsQ.data],
  );
  const newCount = rows
    ? rows.filter((r) => !existingNames.has(r.name.trim())).length
    : 0;
  const dupCount = rows ? rows.length - newCount : 0;
  const totalQty = rows ? rows.reduce((sum, r) => sum + r.stock, 0) : 0;

  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setErr("");
    setResult(null);
    try {
      const text = await f.text();
      const parsed = parseImportText(text);
      if (parsed.rows.length === 0) {
        setErr(
          "لم أجد أصنافاً صالحة في هذا الملف — تأكد أن الملف بصيغة CSV وأن فيه عمود «الاسم» أو أن أول عمود هو اسم الصنف.",
        );
        setRows(null);
        return;
      }
      setRows(parsed.rows.slice(0, 1000));
      setBad(parsed.bad);
      setFileName(f.name);
    } catch {
      setErr("تعذرت قراءة الملف — جرّب حفظه بصيغة CSV ثم ارفعه من جديد.");
    }
  };

  const mut = useMutation({
    mutationFn: async () =>
      api.importProducts({ items: rows ?? [], actor: user.name }),
    onSuccess: (r) => {
      setResult(r);
      setRows(null);
      void qc.invalidateQueries();
    },
    onError: (e) =>
      setErr(e instanceof Error ? e.message : "حدث خطأ أثناء الاستيراد"),
  });

  const downloadTemplate = () => {
    const csv =
      "الاسم,سعر البيع,سعر الشراء,الكمية,المورد,القسم,الباركود\n" +
      "مثال — اكتب اسم الصنف هنا,100,80,10,اسم المورد,عام,\n";
    downloadFile(
      "قالب-استيراد-الأصناف.csv",
      "\uFEFF" + csv,
      "text/csv;charset=utf-8",
    );
  };

  return (
    <div className="mt-4">
      <SectionHead title="نقل بياناتي / استيراد بيانات" />
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
        <p className="text-sm leading-7">
          عندك أصنافك مسجلة من قبل في ملف (إكسل أو أي برنامج)؟ ارفع الملف هنا
          فتنتقل أصنافك إلى نشاطك مباشرة — الاسم والسعر والكمية والمورد — من
          غير ما تدخل صنفاً صنفاً ولا تعمل جرداً من الأول. الأصناف تنزل في
          نشاطك أنت فقط.
        </p>
        <p className="mt-2 text-sm leading-6 text-[var(--dim)]">
          الصيغة المطلوبة: ملف CSV — من إكسل اختر «حفظ باسم» ثم «CSV». أعمدة
          الملف: الاسم، سعر البيع، سعر الشراء، الكمية، المورد (والقسم
          والباركود إن وُجدا). قبل الحفظ سيظهر لك ملخص كامل بما سيتنقل، ولن
          يُحفظ شيء إلا بعد ما تضغط زر تأكيد الاستيراد.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            className={btnCls}
            onClick={() => fileRef.current?.click()}
            aria-label="اختيار ملف البيانات لاستيراده"
          >
            اختيار ملف البيانات (CSV)
          </button>
          <button
            type="button"
            className={btnGhost}
            onClick={downloadTemplate}
            aria-label="تنزيل قالب CSV جاهز للاستيراد"
          >
            تنزيل قالب جاهز
          </button>
          <input
            ref={fileRef}
            type="file"
            accept=".csv,.tsv,.txt,text/csv,text/plain"
            className="hidden"
            aria-label="ملف البيانات المراد استيراده"
            onChange={(e) => {
              void onFile(e.target.files?.[0]);
              e.target.value = "";
            }}
          />
        </div>
        {err && <p className="mt-3 text-sm font-bold text-[#bc4440]">{err}</p>}
        {result && (
          <div className="mt-3 rounded-lg bg-teal-700/10 px-3 py-2 text-sm font-bold leading-6 text-teal-800 dark:text-teal-200">
            تم الاستيراد بنجاح: أُضيف {fmt(result.added)} صنف جديد إلى نشاطك،
            ودُمجت كمية {fmt(result.merged)} صنف موجود من قبل في مخزونه
            {result.skipped > 0 ? `، وتُرك ${fmt(result.skipped)} سطر بلا اسم` : ""}
            . أصنافك الآن في خانة «{TAB_LABELS.products}» جاهزة للبيع.
          </div>
        )}
      </div>

      {rows && (
        <div className="mt-3 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
          <h3 className="font-black">ملخص ما سيتنقل من «{fileName}» — راجعه قبل الحفظ</h3>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-lg bg-[var(--bg)] p-3 text-center">
              <div className="num text-xl font-black">{fmt(rows.length)}</div>
              <div className="text-xs text-[var(--dim)]">صنف في الملف</div>
            </div>
            <div className="rounded-lg bg-[var(--bg)] p-3 text-center">
              <div className="num text-xl font-black">{fmt(newCount)}</div>
              <div className="text-xs text-[var(--dim)]">صنف جديد سيُضاف</div>
            </div>
            <div className="rounded-lg bg-[var(--bg)] p-3 text-center">
              <div className="num text-xl font-black">{fmt(dupCount)}</div>
              <div className="text-xs text-[var(--dim)]">موجود من قبل — ستُدمج كميته في مخزونه</div>
            </div>
            <div className="rounded-lg bg-[var(--bg)] p-3 text-center">
              <div className="num text-xl font-black">{fmt(totalQty)}</div>
              <div className="text-xs text-[var(--dim)]">إجمالي القطع{bad > 0 ? ` — وتُرك ${fmt(bad)} سطر بلا اسم` : ""}</div>
            </div>
          </div>
          <div className="mt-3 max-h-80 overflow-auto rounded-lg border border-[var(--border)]">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[var(--bg)] text-right">
                  <th className="p-2 font-black">الاسم</th>
                  <th className="p-2 font-black">سعر البيع</th>
                  <th className="p-2 font-black">سعر الشراء</th>
                  <th className="p-2 font-black">الكمية</th>
                  <th className="p-2 font-black">المورد</th>
                  <th className="p-2 font-black">الحالة</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 100).map((r, i) => (
                  <tr key={i} className="border-t border-[var(--border)]">
                    <td className="p-2 font-bold">{r.name}</td>
                    <td className="num p-2">{r.salePrice ? money(r.salePrice) : "—"}</td>
                    <td className="num p-2">{r.costPrice ? money(r.costPrice) : "—"}</td>
                    <td className="num p-2">{fmt(r.stock)}</td>
                    <td className="p-2">{r.supplier || "—"}</td>
                    <td className="p-2">
                      {existingNames.has(r.name.trim()) ? (
                        <span className="rounded bg-[#b98a2f]/15 px-2 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">موجود — دمج كمية</span>
                      ) : (
                        <span className="rounded bg-teal-700/10 px-2 py-0.5 text-xs font-bold text-teal-700 dark:text-teal-300">جديد</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {rows.length > 100 && (
            <p className="mt-2 text-xs text-[var(--dim)]">
              تُعرض أول 100 صنف للمراجعة — الاستيراد يشمل كل الأصناف ({fmt(rows.length)}).
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              className={btnCls}
              disabled={mut.isPending}
              onClick={() => mut.mutate()}
              aria-label="تأكيد استيراد الأصناف إلى نشاطي"
            >
              تأكيد الاستيراد إلى نشاطي
            </button>
            <button
              type="button"
              className={btnGhost}
              onClick={() => setRows(null)}
              aria-label="إلغاء الاستيراد"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function PosTab({
  user,
  quickEnabled,
  profile,
}: {
  user: SessionUser;
  quickEnabled: boolean;
  profile: BizProfile;
}) {
  const qc = useQueryClient();
  const productsQ = useQuery({ queryKey: ["products"], queryFn: () => api.listProducts({}) });
  const peopleQ = useQuery({ queryKey: ["people"], queryFn: () => api.listPeople({}) });
  const stateQ = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const [search, setSearch] = useState("");
  // Work pages: each page holds its own cart, discount and customer.
  // The «جديد» box at the top opens a fresh page; the cashier keeps
  // working on the page he is standing on.
  type PosPage = { cart: CartLine[]; discount: string; customerId: string; dateMode: "program" | "manual"; date: string };
  const [pages, setPages] = useState<PosPage[]>([
    { cart: [], discount: "", customerId: "", dateMode: "program", date: "" },
  ]);
  const [activePage, setActivePage] = useState(0);
  const activePosPage: PosPage = pages[activePage] ?? {
    cart: [],
    discount: "",
    customerId: "",
    dateMode: "program",
    date: "",
  };
  const cart = activePosPage.cart;
  const discount = activePosPage.discount;
  const customerId = activePosPage.customerId;
  const setCart: React.Dispatch<React.SetStateAction<CartLine[]>> = (u) => {
    setPages((ps) =>
      ps.map((p, i) =>
        i === activePage
          ? {
              ...p,
              cart:
                typeof u === "function"
                  ? (u as (c: CartLine[]) => CartLine[])(p.cart)
                  : u,
            }
          : p,
      ),
    );
  };
  const setDiscount = (v: string) =>
    setPages((ps) =>
      ps.map((p, i) => (i === activePage ? { ...p, discount: v } : p)),
    );
  const setCustomerId = (v: string) =>
    setPages((ps) =>
      ps.map((p, i) => (i === activePage ? { ...p, customerId: v } : p)),
    );
  const dateMode = activePosPage.dateMode;
  const manualDate = activePosPage.date;
  const setDateMode = (v: "program" | "manual") =>
    setPages((ps) =>
      ps.map((p, i) => (i === activePage ? { ...p, dateMode: v } : p)),
    );
  const setManualDate = (v: string) =>
    setPages((ps) =>
      ps.map((p, i) => (i === activePage ? { ...p, date: v } : p)),
    );
  // The date stamped on the whole invoice: the program's date (today)
  // unless the cashier picked a manual date and wrote one.
  const programToday = stateQ.data?.today ?? "";
  const effInvoiceDate =
    dateMode === "manual" && manualDate ? manualDate : programToday;
  const themeCtl = usePageTheme("sales-page-theme", {
    bg: "#eef6f1",
    fg: "#065f46",
  });
  const [quick, setQuick] = useState(false);
  // «فاتورة عادية» is available under EVERY sub-type: if the shop has
  // something the type's choices do not cover, the cashier flips this on
  // and bills a plain invoice — no specialty line choices — and keeps
  // working.
  const [plainInvoice, setPlainInvoice] = useState(false);
  const vatRate = stateQ.data?.vatRate ?? 0;
  const custNotesQ = useQuery({
    queryKey: ["customer-notes", customerId],
    queryFn: () => api.listCustomerNotes({ customerId: Number(customerId) }),
    enabled: !!customerId && profile.health,
  });
  const custWarnings = profile.health
    ? (custNotesQ.data?.notes ?? []).filter((n) => n.kind === "warning")
    : [];
  const [lastInvoice, setLastInvoice] = useState<{
    number: number;
    total: number;
    vat: number;
    profit: number;
    lines: CartLine[];
    discount: number;
    customerName: string;
    date: string;
  } | null>(null);
  const [err, setErr] = useState("");
  const scanRef = useRef<HTMLInputElement>(null);

  const products = productsQ.data?.products ?? [];
  const filtered = products.filter(
    (p) =>
      !search ||
      p.name.includes(search) ||
      p.barcode === search.trim() ||
      p.category.includes(search) ||
      (p.variant !== "" && p.variant.includes(search)) ||
      (profile.activeIngredient &&
        p.activeIngredient !== "" &&
        p.activeIngredient.includes(search)),
  );

  const addToCart = (p: Product) => {
    setLastInvoice(null);
    setCart((c) => {
      const ex = c.find((l) => l.product.id === p.id);
      if (ex) return c.map((l) => (l.product.id === p.id ? { ...l, qty: l.qty + 1 } : l));
      return [...c, { product: p, qty: 1 }];
    });
  };

  const checkoutMut = useMutation({
    mutationFn: async (lines: CartLine[]) => {
      const cust = peopleQ.data?.customers.find((c) => c.id === Number(customerId));
      const r = await api.createInvoice({
        date: effInvoiceDate || undefined,
        cashierName: user.name,
        customerId: cust ? cust.id : null,
        customerName: cust ? cust.name : "عميل نقدي",
        discount: Number(discount) || 0,
        items: lines.map((l) => ({
          productId: l.product.id,
          qty: l.qty,
          note: plainInvoice ? "" : (l.note ?? ""),
        })),
      });
      return {
        r,
        custName: cust ? cust.name : "عميل نقدي",
        lines: lines.map((l) => ({
          ...l,
          note: plainInvoice ? "" : l.note,
        })),
      };
    },
    onSuccess: ({ r, custName, lines }) => {
      setLastInvoice({
        number: r.number,
        total: r.total,
        vat: r.vat,
        profit: r.profitToday,
        lines,
        discount: Number(discount) || 0,
        customerName: custName,
        date: effInvoiceDate,
      });
      setCart([]);
      setDiscount("");
      setErr("");
      void qc.invalidateQueries();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر إتمام البيع"),
  });

  const quickSell = (p: Product) => {
    checkoutMut.mutate([{ product: p, qty: 1 }]);
  };

  const subtotal = cart.reduce((s, l) => s + l.product.salePrice * l.qty, 0);
  const costTotal = cart.reduce((s, l) => s + l.product.costPrice * l.qty, 0);
  const netBeforeVat = Math.max(0, subtotal - (Number(discount) || 0));
  // Same per-item VAT the server applies: a line whose product carries
  // its own tax rate is taxed at that rate; other lines follow the
  // program-wide rate, with the discount shared across lines by gross.
  const vatAmount =
    subtotal > 0
      ? Math.round(
          cart.reduce(
            (s, l) =>
              s +
              l.product.salePrice *
                l.qty *
                (netBeforeVat / subtotal) *
                (((l.product.taxRate ?? vatRate) as number) / 100),
            0,
          ) * 100,
        ) / 100
      : 0;
  const total = netBeforeVat + vatAmount;
  // Cart lines are numbered continuously across all open pages: page 2
  // continues where page 1 stopped, to the last page.
  const lineOffset = pages
    .slice(0, activePage)
    .reduce((s, p) => s + p.cart.length, 0);

  return (
    <div
      className={
        themeCtl.customized
          ? "rounded-2xl p-3"
          : "rounded-2xl bg-[#eef6f1]/80 p-3 text-emerald-950 dark:bg-[#0c2b24]/40 dark:text-emerald-50"
      }
      style={
        themeCtl.customized
          ? ({
              backgroundColor: themeCtl.theme.bg,
              color: themeCtl.theme.fg,
              "--text": themeCtl.theme.fg,
            } as React.CSSProperties)
          : undefined
      }
    >
      <SectionHead title="نقطة البيع">
        <span className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-sm font-bold">
            <input
              type="checkbox"
              aria-label="فاتورة عادية"
              checked={plainInvoice}
              onChange={(e) => setPlainInvoice(e.target.checked)}
              className="h-5 w-5"
            />
            فاتورة عادية (بدون إضافات النشاط)
          </label>
          {quickEnabled && (
            <label className="flex items-center gap-2 text-sm font-bold">
              <input
                type="checkbox"
                aria-label="وضع البيع السريع"
                checked={quick}
                onChange={(e) => setQuick(e.target.checked)}
                className="h-5 w-5"
              />
              وضع البيع السريع (ضغطة واحدة = فاتورة)
            </label>
          )}
        </span>
      </SectionHead>
      <WorkPagesBar
        label="صفحات المبيعات"
        count={pages.length}
        active={activePage}
        onSelect={(i) => {
          setActivePage(i);
          setLastInvoice(null);
          setErr("");
        }}
        onNew={() => {
          setPages((ps) => [...ps, { cart: [], discount: "", customerId: "", dateMode: "program", date: "" }]);
          setActivePage(pages.length);
          setLastInvoice(null);
          setErr("");
        }}
        barCls="bg-[#0d6e66] text-white"
        chipCls="bg-[#0a574f]/75 text-white"
        chipActiveCls="bg-white text-[#0d6e66]"
      />
      <PageThemeTool
        theme={themeCtl.theme}
        customized={themeCtl.customized}
        onChange={themeCtl.update}
        onReset={themeCtl.reset}
      />
      <div className="flex flex-wrap gap-2">
        <input
          ref={scanRef}
          aria-label="بحث أو مسح باركود"
          className={`${inputCls} max-w-md flex-1`}
          placeholder="امسح الباركود بقارئ الباركود أو اكتب اسم المنتج ثم Enter"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const exact = products.find((p) => p.barcode === search.trim());
              if (exact) {
                if (quick) quickSell(exact);
                else addToCart(exact);
                setSearch("");
              }
            }
          }}
        />
        <button type="button" className={btnGhost} onClick={() => scanRef.current?.focus()}>
          تركيز على قارئ الباركود
        </button>
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">
        قارئ الباركود يعمل مباشرة بدون أي تعريفات: امسح الكود وسيُضاف المنتج.
      </p>

      <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
        {filtered.map((p) => (
          <button
            key={p.id}
            type="button"
            disabled={p.stock <= 0}
            onClick={() => (quick ? quickSell(p) : addToCart(p))}
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 text-right shadow-[var(--shadow-card)] transition hover:border-[#0d6e66] disabled:opacity-40"
            aria-label={`إضافة ${p.name} للبيع`}
          >
            <span className="num mb-1 inline-block rounded bg-[#0d6e66] px-2 py-0.5 text-[11px] font-black text-white">
              {products.indexOf(p) + 1}
            </span>
            <div className="font-bold leading-5">{p.name}</div>
            <div className="num mt-1 font-black text-[#0b5d4e] dark:text-emerald-300">{money(p.salePrice)}</div>
            <div className="text-xs text-[var(--dim)]">
              متاح: {p.stock} {profile.unitLabel} • {p.category}
              {p.variant ? ` • ${p.variant}` : ""}
              {[p.detail1, p.detail2, p.detail3]
                .map((v, i) => (v ? ` • ${profile.details[i] ?? "تفصيل"}: ${v}` : ""))
                .join("")}
              {profile.activeIngredient &&
                p.activeIngredient &&
                (() => {
                  const alts = products.filter(
                    (x) => x.id !== p.id && x.activeIngredient === p.activeIngredient,
                  ).length;
                  return alts > 0 ? ` • المادة الفعالة: ${p.activeIngredient} — ${alts} بديل متاح` : "";
                })()}
            </div>
          </button>
        ))}
        {filtered.length === 0 && <p className="text-sm text-[var(--dim)]">لا منتجات مطابقة.</p>}
      </div>

      {!quick && (
        <div className="mt-5 rounded-[var(--radius)] border border-[#0d6e66]/40 bg-[var(--surface)] p-4">
          <h3 className="font-black text-[#0b5d4e] dark:text-emerald-300">
            سلة البيع — صفحة <span className="num">{activePage + 1}</span>
          </h3>
          {cart.length === 0 ? (
            <p className="mt-2 text-sm text-[var(--dim)]">السلة فارغة — اختر منتجات من الأعلى.</p>
          ) : (
            <>
              <div className="mt-2 overflow-x-auto rounded-lg border border-[var(--border)]">
                <table className="w-full min-w-[560px] text-sm">
                  <thead>
                    <tr className="border-b border-[var(--border)] bg-[#0d6e66]/10 text-right text-xs font-black text-[#0b5d4e] dark:text-emerald-200">
                      <th className="p-2">م</th>
                      <th className="p-2">الصنف</th>
                      {profile.lineNote && !plainInvoice && <th className="p-2">{profile.lineNote.label}</th>}
                      <th className="p-2">الكمية</th>
                      <th className="p-2">سعر الوحدة</th>
                      <th className="p-2">الإجمالي</th>
                      <th className="p-2">حذف</th>
                    </tr>
                  </thead>
                  <tbody>
                    {cart.map((l, idx) => (
                      <tr key={l.product.id} className="border-b border-[var(--border)] last:border-0">
                        <td className="num p-2 font-black text-[#0b5d4e] dark:text-emerald-300">{lineOffset + idx + 1}</td>
                        <td className="p-2 font-bold">{l.product.name}</td>
                        {profile.lineNote && !plainInvoice && (
                          <td className="p-2">
                            <select
                              aria-label={`${profile.lineNote.label} لـ ${l.product.name}`}
                              className={`${inputCls} max-w-[130px] py-1`}
                              value={l.note ?? ""}
                              onChange={(e) =>
                                setCart((c) =>
                                  c.map((x) =>
                                    x.product.id === l.product.id
                                      ? { ...x, note: e.target.value }
                                      : x,
                                  ),
                                )
                              }
                            >
                              <option value="">— اختر —</option>
                              {profile.lineNote.options.map((o) => (
                                <option key={o} value={o}>{o}</option>
                              ))}
                            </select>
                          </td>
                        )}
                        <td className="p-2">
                          <div className="flex items-center gap-1">
                            <button type="button" aria-label={`إنقاص ${l.product.name}`} className={btnGhost} onClick={() => setCart((c) => c.map((x) => (x.product.id === l.product.id ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))}>−</button>
                            <span className="num w-8 text-center">{l.qty}</span>
                            <button type="button" aria-label={`زيادة ${l.product.name}`} className={btnGhost} onClick={() => setCart((c) => c.map((x) => (x.product.id === l.product.id ? { ...x, qty: x.qty + 1 } : x)))}>+</button>
                          </div>
                        </td>
                        <td className="num p-2">{money(l.product.salePrice)}</td>
                        <td className="num p-2 font-black">{money(l.product.salePrice * l.qty)}</td>
                        <td className="p-2">
                          <button type="button" aria-label={`حذف ${l.product.name} من السلة`} className="rounded-lg bg-[#a63d40] px-2 py-1 text-xs font-bold text-white" onClick={() => setCart((c) => c.filter((x) => x.product.id !== l.product.id))}>حذف</button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-3 flex flex-wrap items-end gap-2">
                <div className="text-sm font-bold">
                  تاريخ الفاتورة
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      aria-label="استخدام تاريخ البرنامج للفاتورة"
                      aria-pressed={dateMode === "program"}
                      className={dateMode === "program" ? btnCls : btnGhost}
                      onClick={() => setDateMode("program")}
                    >
                      تاريخ البرنامج (اليوم{programToday ? `: ${programToday}` : ""})
                    </button>
                    <button
                      type="button"
                      aria-label="كتابة تاريخ الفاتورة يدوياً"
                      aria-pressed={dateMode === "manual"}
                      className={dateMode === "manual" ? btnCls : btnGhost}
                      onClick={() => setDateMode("manual")}
                    >
                      تاريخ يدوي
                    </button>
                    {dateMode === "manual" && (
                      <input
                        {...FIELDS.createInvoice.date}
                        aria-label="تاريخ الفاتورة اليدوي"
                        type="date"
                        className={inputCls}
                        value={manualDate || programToday}
                        onChange={(e) => setManualDate(e.target.value)}
                      />
                    )}
                  </div>
                  <p className="mt-1 text-xs font-normal text-[var(--dim)]">
                    التاريخ المختار يُطبَّق على الفاتورة كلها: {effInvoiceDate || "—"}
                  </p>
                </div>
                <label className="text-sm font-bold">
                  العميل (لنقاط الولاء)
                  <select aria-label="العميل" className={inputCls} value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
                    <option value="">عميل نقدي</option>
                    {(peopleQ.data?.customers ?? []).map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </label>
                <label className="text-sm font-bold">
                  خصم / عرض (ج.م)
                  <input {...FIELDS.createInvoice.discount} aria-label="خصم الفاتورة" type="number" className={inputCls} value={discount} onChange={(e) => setDiscount(e.target.value)} />
                </label>
              </div>
              {customerId !== "" && custWarnings.length > 0 && (
                <div className="mt-3 space-y-1">
                  {custWarnings.map((n) => (
                    <p key={n.id} className="rounded-lg bg-[#a63d40]/10 px-3 py-2 text-sm font-bold text-[#a63d40] dark:text-red-300">
                      تنبيه موانع استعمال / تفاعلات لهذا العميل: {n.note}
                    </p>
                  ))}
                </div>
              )}
              <div className="num mt-3 space-y-1 text-sm">
                <div>الإجمالي قبل الخصم: {money(subtotal)}</div>
                {(vatRate > 0 || vatAmount > 0) && (
                  <div>
                    ضريبة القيمة المضافة
                    {cart.some((l) => l.product.taxRate !== null)
                      ? " (حسب ضريبة كل صنف)"
                      : ` (${vatRate}%)`}
                    : {money(vatAmount)}
                  </div>
                )}
                <div className="text-base font-black">الإجمالي: {money(total)}</div>
                <div className="font-bold text-[#0b5d4e] dark:text-emerald-300">ربح هذه الفاتورة (اليوم): {money(netBeforeVat - costTotal)}</div>
              </div>
              <button
                type="button"
                className={`${btnCls} mt-3 w-full sm:w-auto`}
                disabled={checkoutMut.isPending}
                onClick={() => checkoutMut.mutate(cart)}
              >
                إتمام البيع وإصدار الفاتورة
              </button>
            </>
          )}
          {err && <p className="mt-2 text-sm font-bold text-[#bc4440]">{err}</p>}
        </div>
      )}

      {lastInvoice && (
        <div className="mt-4 rounded-[var(--radius)] border border-[#0d6e66]/35 bg-[#0d6e66]/5 p-4">
          <p className="font-black">
            تم إصدار فاتورة رقم {lastInvoice.number} بتاريخ {lastInvoice.date} — الإجمالي {money(lastInvoice.total)} — ربح الفاتورة {money(lastInvoice.profit)}
          </p>
          <div className="mt-2 flex flex-wrap gap-2">
            <button
              type="button"
              className={btnCls}
              onClick={() =>
                downloadFile(
                  `invoice-${lastInvoice.number}.html`,
                  receiptHtml({
                    number: lastInvoice.number,
                    date: lastInvoice.date,
                    cashierName: user.name,
                    customerName: lastInvoice.customerName,
                    total: lastInvoice.total,
                    vat: lastInvoice.vat,
                    discount: lastInvoice.discount,
                    items: lastInvoice.lines.map((l) => ({
                      productName: l.note
                        ? `${l.product.name} (${l.note})`
                        : l.product.name,
                      qty: l.qty,
                      salePrice: l.product.salePrice,
                    })),
                    shopName: stateQ.data?.shopName ?? "",
                  }),
                  "text/html",
                )
              }
            >
              طباعة فاتورة المبيعات
            </button>
            <button type="button" className={btnGhost} onClick={() => setLastInvoice(null)}>
              فاتورة جديدة
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function InvoicesTab({ user }: { user: SessionUser }) {
  const qc = useQueryClient();
  const stateQ = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const today = stateQ.data?.today ?? "";
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const effFrom = from || today;
  const effTo = to || today;
  const invQ = useQuery({
    queryKey: ["invoices", user.role, effFrom, effTo],
    queryFn: () =>
      api.listInvoices({ role: user.role as "owner" | "manager" | "cashier", from: effFrom, to: effTo }),
    enabled: !!today,
  });
  const statusMut = useMutation({
    mutationFn: async (v: { id: number; status: "returned" | "exchanged" | "completed" }) =>
      api.setInvoiceStatus({ id: v.id, status: v.status, actor: user.name }),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const invoices = invQ.data?.invoices ?? [];
  // The registered place name is used ONLY inside printed invoices —
  // it is never rendered on this or any other internal screen.
  const printShopName = stateQ.data?.shopName ?? "";
  const exportCsv = () => {
    const rows: string[][] = [
      ["رقم", "التاريخ", "الكاشير", "العميل", "الإجمالي", "الخصم", "الضريبة", "الربح", "الحالة"],
      ...invoices.map((i) => [
        String(i.number),
        i.date,
        i.cashierName,
        i.customerName,
        String(i.total),
        String(i.discount),
        String(i.vat),
        i.profit === null ? "للمدير فقط — يوم فات" : String(i.profit),
        i.status,
      ]),
    ];
    downloadFile(`sales-${effFrom}-to-${effTo}.csv`, toCsv(rows), "text/csv");
  };
  return (
    <div>
      <SectionHead title="الفواتير ومراجعة المبيعات">
        <button type="button" className={btnGhost} onClick={exportCsv}>
          تصدير المبيعات Excel (CSV)
        </button>
      </SectionHead>
      <div className="flex flex-wrap gap-2">
        <label className="text-sm font-bold">
          من
          <input {...FIELDS.listInvoices.from} aria-label="من تاريخ" type="date" className={inputCls} value={effFrom} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="text-sm font-bold">
          إلى
          <input {...FIELDS.listInvoices.to} aria-label="إلى تاريخ" type="date" className={inputCls} value={effTo} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>
      {user.role === "cashier" && effFrom !== today && (
        <p className="mt-2 rounded-lg bg-[#b98a2f]/10 px-3 py-2 text-sm font-bold">
          ربح الفواتير يظهر لفواتير اليوم فقط؛ ربح أي يوم فات لمدير المكان فقط. اختر تاريخ اليوم فقط لترى ربحه.
        </p>
      )}
      <div className="mt-3 overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[880px] text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[#0d6e66]/10 text-right text-xs font-black text-[#0b5d4e] dark:text-emerald-200">
              <th className="p-2">رقم الفاتورة</th>
              <th className="p-2">التاريخ</th>
              <th className="p-2">العميل</th>
              <th className="p-2">الكاشير</th>
              <th className="p-2">الصنف</th>
              <th className="p-2">الكمية</th>
              <th className="p-2">السعر</th>
              <th className="p-2">إجمالي البند</th>
              <th className="p-2">إجمالي الفاتورة</th>
              <th className="p-2">الربح</th>
              <th className="p-2">الحالة</th>
              <th className="p-2">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {invoices.map((inv) => {
              const statusLabel =
                inv.status === "returned" ? "مرتجعة" : inv.status === "exchanged" ? "مستبدلة" : "مكتملة";
              const printInvoice = () =>
                downloadFile(
                  `invoice-${inv.number}.html`,
                  receiptHtml({ ...inv, shopName: printShopName }),
                  "text/html",
                );
              const rows = inv.items.length > 0 ? inv.items : [null];
              return rows.map((it, i) => (
                <tr key={`${inv.id}-${i}`} className="border-b border-[var(--border)] last:border-0">
                  {i === 0 && (
                    <>
                      <td className="num p-2 font-black" rowSpan={rows.length}>{inv.number}</td>
                      <td className="p-2" rowSpan={rows.length}>{inv.date}</td>
                      <td className="p-2 font-bold" rowSpan={rows.length}>{inv.customerName}</td>
                      <td className="p-2" rowSpan={rows.length}>{inv.cashierName}</td>
                    </>
                  )}
                  <td className="p-2 font-bold">
                    {it ? (
                      <>
                        {it.productName}
                        {it.note ? <span className="font-normal text-[var(--dim)]"> — {it.note}</span> : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td className="num p-2">{it ? it.qty : "—"}</td>
                  <td className="num p-2">{it ? money(it.salePrice) : "—"}</td>
                  <td className="num p-2">{it ? money(it.salePrice * it.qty) : "—"}</td>
                  {i === 0 && (
                    <>
                      <td className="num p-2 font-black" rowSpan={rows.length}>{money(inv.total)}</td>
                      <td className="num p-2" rowSpan={rows.length}>
                        {inv.profit === null ? (
                          <span className="font-bold text-[var(--dim)]">للمدير فقط — يوم فات</span>
                        ) : (
                          money(inv.profit)
                        )}
                      </td>
                      <td className="p-2" rowSpan={rows.length}>
                        <span className="rounded bg-[var(--bg)] px-2 py-0.5 text-xs font-bold">{statusLabel}</span>
                      </td>
                      <td className="p-2" rowSpan={rows.length}>
                        <div className="flex flex-col items-start gap-1">
                          <button type="button" className={btnGhost} aria-label={`طباعة فاتورة المبيعات ${inv.number}`} onClick={printInvoice}>
                            طباعة فاتورة المبيعات
                          </button>
                          {user.role !== "cashier" && inv.status === "completed" && (
                            <>
                              <button type="button" className={btnGhost} aria-label={`إرجاع الفاتورة ${inv.number}`} onClick={() => statusMut.mutate({ id: inv.id, status: "returned" })}>
                                إرجاع الفاتورة
                              </button>
                              <button type="button" className={btnGhost} aria-label={`تعليم الفاتورة ${inv.number} كمستبدلة`} onClick={() => statusMut.mutate({ id: inv.id, status: "exchanged" })}>
                                تعليم كمستبدلة
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </>
                  )}
                </tr>
              ));
            })}
            {invoices.length === 0 && (
              <tr><td className="p-3 text-[var(--dim)]" colSpan={12}>لا فواتير في هذه الفترة.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function ProductsTab({
  user,
  profile,
  onBarcode,
}: {
  user: SessionUser;
  profile: BizProfile;
  onBarcode: (id: number) => void;
}) {
  const qc = useQueryClient();
  const productsQ = useQuery({ queryKey: ["products"], queryFn: () => api.listProducts({}) });
  const empty = {
    name: "",
    barcode: "",
    category: profile.defaultCategory,
    costPrice: "",
    salePrice: "",
    stock: "0",
    minStock: "3",
    warrantyMonths: "0",
    supplier: "",
    expiryDate: "",
    activeIngredient: "",
    variant: "",
    detail1: "",
    detail2: "",
    detail3: "",
    taxRate: "",
  };
  const [f, setF] = useState(empty);
  const [editId, setEditId] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [err, setErr] = useState("");
  const saveMut = useMutation({
    mutationFn: async () =>
      api.saveProduct({
        ...(editId ? { id: editId } : {}),
        name: f.name,
        barcode: f.barcode,
        category: f.category,
        costPrice: Number(f.costPrice) || 0,
        salePrice: Number(f.salePrice) || 0,
        stock: Number(f.stock) || 0,
        minStock: Number(f.minStock) || 0,
        warrantyMonths: Number(f.warrantyMonths) || 0,
        supplier: f.supplier,
        expiryDate: f.expiryDate ? f.expiryDate : null,
        activeIngredient: f.activeIngredient,
        variant: f.variant,
        detail1: f.detail1,
        detail2: f.detail2,
        detail3: f.detail3,
        taxRate: f.taxRate === "" ? null : Number(f.taxRate),
        actor: user.name,
      }),
    onSuccess: () => {
      setF(empty);
      setEditId(null);
      setErr("");
      void qc.invalidateQueries();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر الحفظ"),
  });
  const delMut = useMutation({
    mutationFn: async (id: number) => api.deleteProduct({ id, actor: user.name }),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const allProducts = productsQ.data?.products ?? [];
  const products = allProducts.filter(
    (p) =>
      !search ||
      p.name.includes(search) ||
      p.barcode === search.trim() ||
      p.category.includes(search) ||
      (p.variant !== "" && p.variant.includes(search)) ||
      (profile.activeIngredient &&
        p.activeIngredient !== "" &&
        p.activeIngredient.includes(search)),
  );
  const editingProduct = editId ? allProducts.find((p) => p.id === editId) : undefined;
  const alternatives =
    profile.activeIngredient && editingProduct && editingProduct.activeIngredient
      ? allProducts.filter(
          (p) => p.id !== editingProduct.id && p.activeIngredient === editingProduct.activeIngredient,
        )
      : [];
  const hasDetails = !!profile.variantLabel || profile.details.length > 0;
  const colCount =
    7 + (hasDetails ? 1 : 0) + (profile.warranty ? 1 : 0) + (profile.expiry ? 1 : 0);
  const detailText = (p: Product): string => {
    const parts: string[] = [];
    if (profile.variantLabel && p.variant)
      parts.push(`${profile.variantLabel}: ${p.variant}`);
    const vals = [p.detail1, p.detail2, p.detail3];
    profile.details.forEach((label, i) => {
      const v = vals[i];
      if (v) parts.push(`${label}: ${v}`);
    });
    return parts.join(" • ");
  };
  const set = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setF((s) => ({ ...s, [k]: e.target.value }));
  return (
    <div>
      <SectionHead title={editId ? "تعديل منتج" : "إضافة منتج"} />
      <form
        className="grid grid-cols-2 gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!f.name.trim()) {
            setErr("اكتب اسم المنتج");
            return;
          }
          saveMut.mutate();
        }}
      >
        <label className="col-span-2 text-sm font-bold sm:col-span-1">
          اسم المنتج
          <input {...FIELDS.saveProduct.name} aria-label="اسم المنتج" className={inputCls} value={f.name} onChange={set("name")} />
        </label>
        <label className="text-sm font-bold">
          الباركود
          <input {...FIELDS.saveProduct.barcode} aria-label="باركود المنتج" className={inputCls} value={f.barcode} onChange={set("barcode")} placeholder="يُملأ تلقائياً من المشتريات" />
        </label>
        <label className="text-sm font-bold">
          الفئة
          <input {...FIELDS.saveProduct.category} aria-label="فئة المنتج" className={inputCls} value={f.category} onChange={set("category")} list="product-category-list" />
          <datalist id="product-category-list">
            {profile.categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
        </label>
        {profile.variantLabel && (
          <label className="text-sm font-bold">
            {profile.variantLabel}
            <input {...FIELDS.saveProduct.variant} aria-label={profile.variantLabel} className={inputCls} value={f.variant} onChange={set("variant")} placeholder="اكتب القيمة" />
          </label>
        )}
        {profile.details.map((label, i) => {
          const key = (["detail1", "detail2", "detail3"] as const)[i] ?? "detail1";
          const detailFields = {
            detail1: FIELDS.saveProduct.detail1,
            detail2: FIELDS.saveProduct.detail2,
            detail3: FIELDS.saveProduct.detail3,
          };
          return (
            <label key={label} className="text-sm font-bold">
              {label}
              <input {...detailFields[key]} aria-label={label} className={inputCls} value={f[key]} onChange={set(key)} placeholder="اكتب القيمة" />
            </label>
          );
        })}
        <label className="text-sm font-bold">
          سعر الشراء (الأصلي)
          <input {...FIELDS.saveProduct.costPrice} aria-label="سعر الشراء" type="number" className={inputCls} value={f.costPrice} onChange={set("costPrice")} />
        </label>
        <label className="text-sm font-bold">
          سعر المستهلك
          <input {...FIELDS.saveProduct.salePrice} aria-label="سعر المستهلك" type="number" className={inputCls} value={f.salePrice} onChange={set("salePrice")} />
        </label>
        <label className="text-sm font-bold">
          ضريبة الصنف % (فارغ = ضريبة البرنامج العامة)
          <input {...FIELDS.saveProduct.taxRate} aria-label="ضريبة الصنف" type="number" className={inputCls} value={f.taxRate} onChange={set("taxRate")} placeholder="مثال: 0 للأدوية المعفاة" />
        </label>
        <label className="text-sm font-bold">
          المخزون ({profile.unitLabel})
          <input {...FIELDS.saveProduct.stock} aria-label="المخزون" type="number" className={inputCls} value={f.stock} onChange={set("stock")} />
        </label>
        <label className="text-sm font-bold">
          حد التنبيه
          <input {...FIELDS.saveProduct.minStock} aria-label="حد تنبيه المخزون" type="number" className={inputCls} value={f.minStock} onChange={set("minStock")} />
        </label>
        {profile.warranty && (
          <label className="text-sm font-bold">
            الضمان (شهور)
            <input {...FIELDS.saveProduct.warrantyMonths} aria-label="شهور الضمان" type="number" className={inputCls} value={f.warrantyMonths} onChange={set("warrantyMonths")} />
          </label>
        )}
        <label className="text-sm font-bold">
          المورد
          <input {...FIELDS.saveProduct.supplier} aria-label="المورد" className={inputCls} value={f.supplier} onChange={set("supplier")} />
        </label>
        {profile.expiry && (
          <label className="text-sm font-bold">
            تاريخ انتهاء الصلاحية
            <input {...FIELDS.saveProduct.expiryDate} aria-label="تاريخ انتهاء الصلاحية" type="date" className={inputCls} value={f.expiryDate} onChange={set("expiryDate")} />
          </label>
        )}
        {profile.activeIngredient && (
          <label className="text-sm font-bold">
            المادة الفعالة (للبحث عن البدائل)
            <input {...FIELDS.saveProduct.activeIngredient} aria-label="المادة الفعالة" className={inputCls} value={f.activeIngredient} onChange={set("activeIngredient")} placeholder="مثال: باراسيتامول 500" />
          </label>
        )}
        <div className="col-span-2 flex gap-2 sm:col-span-3">
          <button type="submit" className={btnCls} disabled={saveMut.isPending}>
            {editId ? "حفظ التعديل" : "إضافة المنتج"}
          </button>
          {editId && (
            <button
              type="button"
              className={btnGhost}
              onClick={() => {
                setEditId(null);
                setF(empty);
              }}
            >
              إلغاء التعديل
            </button>
          )}
        </div>
        {err && <p className="col-span-2 text-sm font-bold text-[#bc4440] sm:col-span-3">{err}</p>}
      </form>

      {profile.activeIngredient && editId && editingProduct?.activeIngredient && (
        <div className="mt-3 rounded-[var(--radius)] border border-teal-600/40 bg-teal-700/5 p-3 text-sm">
          <b>بدائل «{editingProduct.name}»</b> (نفس المادة الفعالة: {editingProduct.activeIngredient}):
          {alternatives.length > 0 ? (
            <ul className="mt-1 space-y-1">
              {alternatives.map((a) => (
                <li key={a.id}>
                  {a.name} — {money(a.salePrice)} — متاح {a.stock}
                </li>
              ))}
            </ul>
          ) : (
            <span> لا بدائل مسجلة بنفس المادة الفعالة بعد.</span>
          )}
        </div>
      )}

      <SectionHead title="كل المنتجات">
        <input
          aria-label="بحث في المنتجات"
          className={`${inputCls} max-w-xs`}
          placeholder={
            profile.activeIngredient
              ? "بحث بالاسم أو الباركود أو المادة الفعالة"
              : "بحث بالاسم أو الباركود أو الفئة"
          }
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
      </SectionHead>
      <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[760px] text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-right text-xs text-[var(--dim)]">
              <th className="p-2">المنتج</th>
              <th className="p-2">الفئة</th>
              {hasDetails && <th className="p-2">تفاصيل الصنف</th>}
              <th className="p-2">شراء</th>
              <th className="p-2">بيع</th>
              <th className="p-2">هامش الربح</th>
              <th className="p-2">مخزون ({profile.unitLabel})</th>
              {profile.warranty && <th className="p-2">ضمان</th>}
              {profile.expiry && <th className="p-2">صلاحية</th>}
              <th className="p-2">إجراءات</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => (
              <tr key={p.id} className="border-b border-[var(--border)] last:border-0">
                <td className="p-2 font-bold">{p.name}</td>
                <td className="p-2">{p.category}</td>
                {hasDetails && <td className="p-2">{detailText(p) || "—"}</td>}
                <td className="num p-2">{money(p.costPrice)}</td>
                <td className="num p-2">{money(p.salePrice)}</td>
                <td className="num p-2">
                  {money(p.salePrice - p.costPrice)}
                  {p.salePrice > 0 && (
                    <span className="text-xs text-[var(--dim)]">
                      {" "}({(((p.salePrice - p.costPrice) / p.salePrice) * 100).toFixed(0)}%)
                    </span>
                  )}
                </td>
                <td className={`num p-2 ${p.stock <= p.minStock ? "font-black text-[#bc4440]" : ""}`}>{p.stock}</td>
                {profile.warranty && <td className="p-2">{p.warrantyMonths ? `${p.warrantyMonths} شهر` : "—"}</td>}
                {profile.expiry && <td className="p-2">{p.expiryDate ?? "—"}</td>}
                <td className="p-2">
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      className={btnGhost}
                      onClick={() => {
                        setEditId(p.id);
                        setF({
                          name: p.name,
                          barcode: p.barcode,
                          category: p.category,
                          costPrice: String(p.costPrice),
                          salePrice: String(p.salePrice),
                          stock: String(p.stock),
                          minStock: String(p.minStock),
                          warrantyMonths: String(p.warrantyMonths),
                          supplier: p.supplier,
                          expiryDate: p.expiryDate ?? "",
                          activeIngredient: p.activeIngredient,
                          variant: p.variant,
                          detail1: p.detail1,
                          detail2: p.detail2,
                          detail3: p.detail3,
                          taxRate: p.taxRate === null ? "" : String(p.taxRate),
                        });
                      }}
                    >
                      تعديل
                    </button>
                    <button type="button" className={btnGhost} onClick={() => onBarcode(p.id)}>
                      باركود
                    </button>
                    {user.role !== "cashier" && (
                      <button type="button" className="rounded-lg bg-[#a63d40] px-3 py-2 text-xs font-bold text-white" onClick={() => delMut.mutate(p.id)}>
                        حذف
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {products.length === 0 && (
              <tr><td className="p-3 text-[var(--dim)]" colSpan={colCount}>لا منتجات بعد — أضف أول منتج من النموذج بالأعلى أو من المشتريات.</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// Medicine types for the «إضافة دواء جديد» box in purchases — the kinds a
// pharmacy stocks, from local and imported medicines to cosmetics.
const MED_TYPES = [
  "أدوية محلية",
  "أدوية مستوردة",
  "مستحضرات تجميل",
  "مكملات غذائية وفيتامينات",
  "مستلزمات طبية",
  "عناية شخصية",
  "أم وطفل",
  "أجهزة طبية منزلية",
  "أخرى",
];

// Every pharmaceutical dosage form (الشكل الصيدلي), not only the few the
// owner named — tablets, capsules, sprays and drops among all the rest.
const DOSAGE_FORMS = [
  "أقراص (تابلت)",
  "أقراص مغلفة",
  "أقراص فوارة",
  "أقراص للمضغ",
  "أقراص استحلاب (للمص)",
  "أقراص ذوابة في الفم",
  "كبسولات",
  "كبسولات جيلاتينية رخوة",
  "شراب",
  "معلق فموي",
  "محلول فموي",
  "قطرة فم",
  "أكياس بودرة",
  "أكياس فوارة",
  "حبيبات",
  "أمبول حقن",
  "فيال حقن",
  "بودرة للحقن",
  "سرنجة معبأة جاهزة",
  "محلول وريدي",
  "قطرة عين",
  "مرهم عين",
  "قطرة أذن",
  "قطرة أنف",
  "بخاخ أنف (سبراي)",
  "بخاخ فم وحلق",
  "بخاخ موضعي (سبراي)",
  "بخاخ استنشاق",
  "مسحوق استنشاق",
  "مرهم",
  "كريم",
  "جل",
  "لوشن",
  "غسول",
  "رغوة",
  "شامبو طبي",
  "صابون طبي",
  "بودرة موضعية",
  "محلول موضعي",
  "لصقات جلدية",
  "تحاميل شرجية (لبوس)",
  "تحاميل مهبلية",
  "أقراص مهبلية",
  "كريم مهبلي",
  "غسول فم (مضمضة)",
  "معجون أسنان طبي",
  "أخرى",
];

function PurchasesTab({
  user,
  barcodeProductId,
  profile,
  goHome,
}: {
  user: SessionUser;
  barcodeProductId: number | null;
  profile: BizProfile;
  goHome: () => void;
}) {
  const qc = useQueryClient();
  const productsQ = useQuery({ queryKey: ["products"], queryFn: () => api.listProducts({}) });
  const purchasesQ = useQuery({ queryKey: ["purchases"], queryFn: () => api.listPurchases({}) });
  const peopleQ = useQuery({ queryKey: ["people"], queryFn: () => api.listPeople({}) });
  // Work pages: each page holds its own purchase-entry form. The «جديد»
  // box at the top opens a fresh page; switching pages keeps each
  // page's half-typed form exactly as it was left.
  type PurchasePageState = {
    productId: string;
    newName: string;
    supplier: string;
    qty: string;
    unitCost: string;
    discPct: string;
    discAmt: string;
  };
  const emptyPurchasePage: PurchasePageState = {
    productId: "",
    newName: "",
    supplier: "",
    qty: "1",
    unitCost: "",
    discPct: "",
    discAmt: "",
  };
  const [purPages, setPurPages] = useState<PurchasePageState[]>([
    emptyPurchasePage,
  ]);
  const [activePurPage, setActivePurPage] = useState(0);
  const curPurPage: PurchasePageState =
    purPages[activePurPage] ?? emptyPurchasePage;
  const productId = curPurPage.productId;
  const newName = curPurPage.newName;
  const supplier = curPurPage.supplier;
  const qty = curPurPage.qty;
  const unitCost = curPurPage.unitCost;
  const discPct = curPurPage.discPct;
  const discAmt = curPurPage.discAmt;
  const setPurField =
    (k: keyof PurchasePageState) =>
    (v: string): void =>
      setPurPages((ps) =>
        ps.map((p, i) => (i === activePurPage ? { ...p, [k]: v } : p)),
      );
  const setProductId = setPurField("productId");
  const setNewName = setPurField("newName");
  const setSupplier = setPurField("supplier");
  const setQty = setPurField("qty");
  const setUnitCost = setPurField("unitCost");
  const setDiscPct = setPurField("discPct");
  const setDiscAmt = setPurField("discAmt");
  const themeCtl = usePageTheme("purchases-page-theme", {
    bg: "#edf3f9",
    fg: "#1f4e79",
  });
  const [scanCode, setScanCode] = useState("");
  const [err, setErr] = useState("");
  const [labelProductId, setLabelProductId] = useState<string>("");
  const [copies, setCopies] = useState("12");
  const products = productsQ.data?.products ?? [];
  const selectedLabel =
    products.find((p) => p.id === Number(labelProductId)) ??
    products.find((p) => p.id === barcodeProductId) ??
    null;

  const grossLine = (Number(qty) || 0) * (Number(unitCost) || 0);
  const discountLine = Math.min(
    grossLine,
    grossLine * ((Number(discPct) || 0) / 100) + (Number(discAmt) || 0),
  );
  const netLine = grossLine - discountLine;
  const allPurchases = purchasesQ.data?.purchases ?? [];
  const stateQ = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const todayStrLocal = stateQ.data?.today ?? "";
  const monthPrefix = todayStrLocal.slice(0, 7);
  const discountToday = allPurchases
    .filter((p) => p.date === todayStrLocal)
    .reduce((s, p) => s + p.discountAmount, 0);
  const discountMonth = allPurchases
    .filter((p) => p.date.startsWith(monthPrefix))
    .reduce((s, p) => s + p.discountAmount, 0);

  const addMut = useMutation({
    mutationFn: async () => {
      const p = products.find((x) => x.id === Number(productId));
      const res = await api.addPurchase({
        productId: p ? p.id : null,
        productName: p ? p.name : newName,
        supplierName: supplier,
        qty: Number(qty),
        unitCost: Number(unitCost),
        discountPercent: Number(discPct) || 0,
        discountAmount: Number(discAmt) || 0,
        actor: user.name,
      });
      return { res, purchasedProductId: p ? p.id : null, purchasedQty: Number(qty) };
    },
    onSuccess: ({ purchasedProductId, purchasedQty }) => {
      // Point the barcode label printer at the item just received, with
      // one label per box, ready to print and stick on the boxes.
      if (purchasedProductId) {
        setLabelProductId(String(purchasedProductId));
        setCopies(String(Math.max(1, purchasedQty || 1)));
      }
      setNewName("");
      setQty("1");
      setUnitCost("");
      setDiscPct("");
      setDiscAmt("");
      setErr("");
      void qc.invalidateQueries();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر التسجيل"),
  });

  // «إضافة دواء جديد»: a full medicine record (name, sale price, its own
  // tax, supplier, type and pharmaceutical form) created from purchases,
  // with its first supply registered in the same step.
  const [medOpen, setMedOpen] = useState(false);
  const [medErr, setMedErr] = useState("");
  const [med, setMed] = useState({
    name: "",
    salePrice: "",
    taxRate: "",
    supplier: "",
    medType: MED_TYPES[0] as string,
    form: DOSAGE_FORMS[0] as string,
    activeIngredient: "",
    expiryDate: "",
    qty: "1",
    unitCost: "",
    discPct: "",
    discAmt: "",
  });
  const setMedField =
    (k: keyof typeof med) =>
    (
      e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>,
    ): void =>
      setMed((m) => ({ ...m, [k]: e.target.value }));
  const medMut = useMutation({
    mutationFn: async () => {
      const created = await api.saveProduct({
        name: med.name,
        barcode: "",
        category: med.medType,
        costPrice: Number(med.unitCost) || 0,
        salePrice: Number(med.salePrice) || 0,
        stock: 0,
        minStock: 3,
        warrantyMonths: 0,
        supplier: med.supplier,
        expiryDate: med.expiryDate ? med.expiryDate : null,
        activeIngredient: med.activeIngredient,
        variant: med.form,
        detail1: "",
        detail2: "",
        detail3: "",
        taxRate: med.taxRate === "" ? null : Number(med.taxRate),
        actor: user.name,
      });
      await api.addPurchase({
        productId: created.id,
        productName: med.name,
        supplierName: med.supplier,
        qty: Number(med.qty),
        unitCost: Number(med.unitCost) || 0,
        discountPercent: Number(med.discPct) || 0,
        discountAmount: Number(med.discAmt) || 0,
        actor: user.name,
      });
      return created.id;
    },
    onSuccess: (newProductId) => {
      setLabelProductId(String(newProductId));
      setCopies(String(Math.max(1, Number(med.qty) || 1)));
      setMed({
        name: "",
        salePrice: "",
        taxRate: "",
        supplier: "",
        medType: MED_TYPES[0] as string,
        form: DOSAGE_FORMS[0] as string,
        activeIngredient: "",
        expiryDate: "",
        qty: "1",
        unitCost: "",
        discPct: "",
        discAmt: "",
      });
      setMedErr("");
      setMedOpen(false);
      void qc.invalidateQueries();
    },
    onError: (e) => setMedErr(e instanceof Error ? e.message : "تعذر الحفظ"),
  });
  const delMut = useMutation({
    mutationFn: async (id: number) => api.deletePurchase({ id, actor: user.name }),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const alertsQ = useQuery({ queryKey: ["price-alerts"], queryFn: () => api.listPriceAlerts({}) });
  const pendingAlerts = (alertsQ.data?.alerts ?? []).filter((a) => a.status === "pending");
  const applyAlertMut = useMutation({
    mutationFn: async (id: number) => api.applyPriceAlert({ id, actor: user.name }),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const dismissAlertMut = useMutation({
    mutationFn: async (id: number) => api.dismissPriceAlert({ id, actor: user.name }),
    onSuccess: () => void qc.invalidateQueries(),
  });

  const printLabels = () => {
    if (!selectedLabel) return;
    const n = Math.max(1, Math.min(200, Number(copies) || 1));
    const code = selectedLabel.barcode || String(selectedLabel.id);
    // The label file carries the REAL Code128 barcode bars (the same
    // drawing as the on-screen preview), so once printed and stuck on a
    // medicine box the reader scans it at sale time and the item is
    // registered in the sale straight from the box.
    // The printed label carries the product NAME and its BARCODE only —
    // no price, no code number, no date, nothing else on the sticker.
    const label = `<div style="display:inline-block;border:1px solid #ccc;padding:8px;margin:4px;text-align:center;font-family:Tahoma">
<div style="font-size:12px;font-weight:bold">${selectedLabel.name}</div>
<div>${barcodeSvgString(code)}</div></div>`;
    downloadFile(
      `barcodes-${selectedLabel.id}.html`,
      `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>باركود ${selectedLabel.name}</title></head><body>${label.repeat(n)}</body></html>`,
      "text/html",
    );
  };

  return (
    <div
      className={
        themeCtl.customized
          ? "rounded-2xl p-3"
          : "rounded-2xl bg-[#edf3f9]/80 p-3 text-blue-950 dark:bg-[#12283d]/40 dark:text-blue-50"
      }
      style={
        themeCtl.customized
          ? ({
              backgroundColor: themeCtl.theme.bg,
              color: themeCtl.theme.fg,
              "--text": themeCtl.theme.fg,
            } as React.CSSProperties)
          : undefined
      }
    >
      <WorkPagesBar
        label="صفحات المشتريات"
        count={purPages.length}
        active={activePurPage}
        onSelect={(i) => {
          setActivePurPage(i);
          setErr("");
        }}
        onNew={() => {
          setPurPages((ps) => [...ps, emptyPurchasePage]);
          setActivePurPage(purPages.length);
          setErr("");
        }}
        barCls="bg-[#1f4e79] text-white"
        chipCls="bg-[#173d5f]/80 text-white"
        chipActiveCls="bg-white text-[#1f4e79]"
      />
      <PageThemeTool
        theme={themeCtl.theme}
        customized={themeCtl.customized}
        onChange={themeCtl.update}
        onReset={themeCtl.reset}
      />
      {pendingAlerts.length > 0 && (
        <>
          <SectionHead title="تنبيهات تغيّر سعر الشراء عند المورد" />
          <div className="mb-4 space-y-2">
            {pendingAlerts.map((a) => (
              <div key={a.id} className="rounded-[var(--radius)] border border-[#b98a2f]/45 bg-[#b98a2f]/10 p-3 text-sm">
                <p className="leading-6">
                  <b>{a.productName}</b>: تغيّر سعر الشراء من <b className="num">{money(a.oldCost)}</b> إلى{" "}
                  <b className="num">{money(a.newCost)}</b>. سعر البيع الحالي {money(a.oldSalePrice)}.
                  السعر المقترح للحفاظ على نفس هامش الربح: <b className="num">{money(a.suggestedSalePrice)}</b>.
                </p>
                {user.role === "manager" ? (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button type="button" className={btnCls} disabled={applyAlertMut.isPending} onClick={() => applyAlertMut.mutate(a.id)}>
                      تطبيق السعر المقترح {money(a.suggestedSalePrice)}
                    </button>
                    <button type="button" className={btnGhost} disabled={dismissAlertMut.isPending} onClick={() => dismissAlertMut.mutate(a.id)}>
                      إبقاء السعر الحالي وتجاهل التنبيه
                    </button>
                  </div>
                ) : (
                  <p className="mt-1 text-xs font-bold text-[var(--dim)]">مراجعة وتطبيق السعر المقترح لمدير المكان.</p>
                )}
              </div>
            ))}
          </div>
        </>
      )}
      <SectionHead title="تسجيل مشتريات (توريد)">
        <button
          type="button"
          className={btnCls}
          onClick={() => {
            setMedErr("");
            setMedOpen(true);
          }}
        >
          إضافة دواء جديد
        </button>
      </SectionHead>
      <p className="-mt-2 mb-3 text-sm text-[var(--dim)]">
        التسجيل متاح للكاشير والمدير. تسجيل الشراء يضيف الكمية للمخزون ويحدّث سعر شراء
        المنتج تلقائياً لآخر سعر مسجل بعد {profile.discountLabel}. حذف سجل مشتريات لمدير المكان فقط.
        وزر «إضافة دواء جديد» بالأعلى يسجّل دواء غير موجود أصلاً بكل بياناته (الاسم والسعر
        والضريبة والمورد والنوع والشكل الصيدلي) مع أول توريد له في خطوة واحدة.
      </p>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <StatCard label={`إجمالي ${profile.discountLabel} اليوم`} value={money(discountToday)} accent />
        <StatCard label={`إجمالي ${profile.discountLabel} هذا الشهر`} value={money(discountMonth)} />
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        <input
          aria-label="مسح باركود لاختيار منتج الشراء"
          className={`${inputCls} max-w-md flex-1`}
          placeholder="امسح باركود المنتج بقارئ الباركود لاختياره في فاتورة الشراء ثم Enter"
          value={scanCode}
          onChange={(e) => setScanCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              const exact = products.find((p) => p.barcode === scanCode.trim());
              if (exact) {
                setProductId(String(exact.id));
                setScanCode("");
                setErr("");
              } else {
                setErr("لا منتج بهذا الباركود — سجّله كمنتج جديد أو اختره من القائمة");
              }
            }
          }}
        />
      </div>
      <form
        className="grid grid-cols-2 gap-2 rounded-[var(--radius)] border border-[#1f4e79]/35 bg-[var(--surface)] p-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!productId && !newName.trim()) {
            setErr("اختر منتجاً موجوداً أو اكتب اسم منتج جديد");
            return;
          }
          if (!(Number(qty) > 0) || !(Number(unitCost) >= 0)) {
            setErr("اكتب كمية وسعر شراء صحيحين");
            return;
          }
          addMut.mutate();
        }}
      >
        <label className="col-span-2 text-sm font-bold sm:col-span-1">
          منتج موجود
          <select aria-label="منتج موجود" className={inputCls} value={productId} onChange={(e) => setProductId(e.target.value)}>
            <option value="">— منتج جديد —</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.name} (متاح {p.stock})</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-bold">
          أو اسم منتج جديد
          <input {...FIELDS.addPurchase.productName} aria-label="اسم منتج جديد" className={inputCls} value={newName} onChange={(e) => setNewName(e.target.value)} disabled={!!productId} />
        </label>
        <label className="text-sm font-bold">
          المورد
          <input {...FIELDS.addPurchase.supplierName} aria-label="المورد" className={inputCls} value={supplier} onChange={(e) => setSupplier(e.target.value)} list="supplier-list" />
          <datalist id="supplier-list">
            {(peopleQ.data?.suppliers ?? []).map((s) => (
              <option key={s.id} value={s.name} />
            ))}
          </datalist>
        </label>
        <label className="text-sm font-bold">
          الكمية ({profile.unitLabel})
          <input {...FIELDS.addPurchase.qty} aria-label="كمية الشراء" type="number" className={inputCls} value={qty} onChange={(e) => setQty(e.target.value)} />
        </label>
        <label className="text-sm font-bold">
          سعر شراء الوحدة
          <input {...FIELDS.addPurchase.unitCost} aria-label="سعر شراء الوحدة" type="number" className={inputCls} value={unitCost} onChange={(e) => setUnitCost(e.target.value)} />
        </label>
        <label className="text-sm font-bold">
          {profile.discountLabel} (%)
          <input {...FIELDS.addPurchase.discountPercent} aria-label={`نسبة ${profile.discountLabel}`} type="number" className={inputCls} value={discPct} onChange={(e) => setDiscPct(e.target.value)} placeholder="0" />
        </label>
        <label className="text-sm font-bold">
          {profile.discountLabel} (مبلغ إضافي ج.م)
          <input {...FIELDS.addPurchase.discountAmount} aria-label={`مبلغ ${profile.discountLabel}`} type="number" className={inputCls} value={discAmt} onChange={(e) => setDiscAmt(e.target.value)} placeholder="0" />
        </label>
        <div className="flex items-end">
          <button type="submit" className={btnCls} disabled={addMut.isPending}>
            تسجيل الشراء — الصافي بعد الخصم {money(netLine)}
            {discountLine > 0 ? ` (${profile.discountLabel} ${money(discountLine)})` : ""}
          </button>
        </div>
        {err && <p className="col-span-2 text-sm font-bold text-[#bc4440] sm:col-span-3">{err}</p>}
      </form>

      <SectionHead title="سجل المشتريات" />
      <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[680px] text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] bg-[#1f4e79]/10 text-right text-xs font-black text-[#1f4e79] dark:text-blue-200">
              <th className="p-2">م</th>
              <th className="p-2">التاريخ</th>
              <th className="p-2">الصنف</th>
              <th className="p-2">المورد</th>
              <th className="p-2">كمية</th>
              <th className="p-2">سعر الوحدة</th>
              <th className="p-2">{profile.discountLabel}</th>
              <th className="p-2">الإجمالي الصافي</th>
              <th className="p-2">سجّلها</th>
              <th className="p-2">إجراء</th>
            </tr>
          </thead>
          <tbody>
            {(purchasesQ.data?.purchases ?? []).map((p, idx, arr) => (
              <tr key={p.id} className="border-b border-[var(--border)] last:border-0">
                <td className="num p-2 font-black text-[#1f4e79] dark:text-blue-300">
                  {arr.length - idx}
                </td>
                <td className="p-2">{p.date}</td>
                <td className="p-2 font-bold">{p.productName}</td>
                <td className="p-2">{p.supplierName || "—"}</td>
                <td className="num p-2">{p.qty}</td>
                <td className="num p-2">{money(p.unitCost)}</td>
                <td className="num p-2">
                  {p.discountAmount > 0
                    ? `${money(p.discountAmount)}${p.discountPercent > 0 ? ` (${p.discountPercent}%)` : ""}`
                    : "—"}
                </td>
                <td className="num p-2">{money(p.total)}</td>
                <td className="p-2">{p.createdBy}</td>
                <td className="p-2">
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      className={btnGhost}
                      aria-label={`طباعة فاتورة شراء ${p.productName}`}
                      onClick={() =>
                        downloadFile(
                          `purchase-${p.id}.html`,
                          purchaseReceiptHtml(p, stateQ.data?.shopName ?? ""),
                          "text/html",
                        )
                      }
                    >
                      طباعة فاتورة المشتريات
                    </button>
                    {user.role !== "cashier" ? (
                      <button type="button" className="rounded-lg bg-[#a63d40] px-3 py-1.5 text-xs font-bold text-white" onClick={() => delMut.mutate(p.id)}>
                        حذف
                      </button>
                    ) : (
                      <span className="text-xs text-[var(--dim)]">الحذف للمدير</span>
                    )}
                  </div>
                </td>
              </tr>
            ))}
            {(purchasesQ.data?.purchases ?? []).length === 0 && (
              <tr><td className="p-3 text-[var(--dim)]" colSpan={10}>لا مشتريات مسجلة بعد.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <SectionHead title="طباعة الباركود" />
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-bold">
            المنتج
            <select
              aria-label="منتج طباعة الباركود"
              className={inputCls}
              value={selectedLabel ? String(selectedLabel.id) : ""}
              onChange={(e) => setLabelProductId(e.target.value)}
            >
              <option value="">اختر منتجاً</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <label className="text-sm font-bold">
            عدد الملصقات
            <input aria-label="عدد ملصقات الباركود" type="number" className={inputCls} value={copies} onChange={(e) => setCopies(e.target.value)} />
          </label>
          <button type="button" className={btnCls} disabled={!selectedLabel} onClick={printLabels}>
            تنزيل ملف الملصقات للطباعة
          </button>
        </div>
        {selectedLabel && (
          <div className="mt-4 inline-block rounded-lg border border-[var(--border)] bg-white p-3 text-center text-black">
            <div className="text-sm font-bold">{selectedLabel.name}</div>
            <BarcodeSvg text={selectedLabel.barcode || String(selectedLabel.id)} />
            <p className="mt-1 text-xs text-neutral-500">الملصق المطبوع يحمل اسم المنتج والباركود فقط — بلا سعر ولا تاريخ ولا أي بيانات أخرى.</p>
          </div>
        )}
        <p className="mt-2 text-xs leading-5 text-[var(--dim)]">
          الباركود المعروض هنا Code128-B حقيقي يُرسم من كود المنتج، وملف الملصقات
          القابل للتنزيل يحمل نفس الباركود الحقيقي مرسوماً على كل ملصق: اطبعه والصق
          الملصقات على علب الدواء، وعند البيع امسح الباركود من العلبة فيُسجَّل الصنف
          في فاتورة المبيعات مباشرة.
        </p>
        <p className="mt-2 rounded-lg bg-teal-700/10 px-3 py-2 text-sm font-bold leading-6">
          يعمل هذا البرنامج على التليفون وعلى الكمبيوتر واللاب توب (ويندوز 7 وويندوز
          10 وأي ويندوز) من المتصفح مباشرة دون تثبيت. وقارئ الباركود يعمل بدون أي
          تعريفات: القارئ يعمل كلوحة مفاتيح (HID)، فبمجرد توصيله بـ USB يكتب الكود
          مكان المؤشر كأنه كتابة يدوية — لا تعريفات مطلوبة، ولا توجد أي تعريفات مدمجة
          داخل البرنامج أصلاً.
        </p>
      </div>

      {medOpen && (
        <StandalonePage
          title="إضافة دواء جديد"
          onBack={() => setMedOpen(false)}
          onHome={() => {
            setMedOpen(false);
            goHome();
          }}
        >
          <form
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]"
            onSubmit={(e) => {
              e.preventDefault();
              if (!med.name.trim()) {
                setMedErr("اكتب اسم الدواء");
                return;
              }
              if (!(Number(med.salePrice) > 0)) {
                setMedErr("اكتب سعر بيع صحيحاً للدواء");
                return;
              }
              if (!(Number(med.qty) > 0)) {
                setMedErr("اكتب كمية التوريد الأولى (علبة واحدة على الأقل)");
                return;
              }
              medMut.mutate();
            }}
          >
            <h3 className="font-black">بيانات الدواء</h3>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              <label className="col-span-2 text-sm font-bold sm:col-span-1">
                اسم الدواء
                <input {...FIELDS.saveProduct.name} aria-label="اسم الدواء الجديد" className={inputCls} value={med.name} onChange={setMedField("name")} />
              </label>
              <label className="text-sm font-bold">
                النوع
                <select aria-label="نوع الدواء" className={inputCls} value={med.medType} onChange={setMedField("medType")}>
                  {MED_TYPES.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-bold">
                الشكل الصيدلي
                <select aria-label="الشكل الصيدلي للدواء" className={inputCls} value={med.form} onChange={setMedField("form")}>
                  {DOSAGE_FORMS.map((f) => (
                    <option key={f} value={f}>{f}</option>
                  ))}
                </select>
              </label>
              <label className="text-sm font-bold">
                سعر البيع للمستهلك (ج.م)
                <input {...FIELDS.saveProduct.salePrice} aria-label="سعر بيع الدواء" type="number" className={inputCls} value={med.salePrice} onChange={setMedField("salePrice")} />
              </label>
              <label className="text-sm font-bold">
                الضريبة % (فارغ = ضريبة البرنامج العامة)
                <input {...FIELDS.saveProduct.taxRate} aria-label="ضريبة الدواء" type="number" className={inputCls} value={med.taxRate} onChange={setMedField("taxRate")} placeholder="مثال: 0" />
              </label>
              <label className="text-sm font-bold">
                المورد
                <input {...FIELDS.saveProduct.supplier} aria-label="مورد الدواء" className={inputCls} value={med.supplier} onChange={setMedField("supplier")} list="supplier-list" />
              </label>
              <label className="text-sm font-bold">
                المادة الفعالة (اختياري)
                <input {...FIELDS.saveProduct.activeIngredient} aria-label="المادة الفعالة للدواء" className={inputCls} value={med.activeIngredient} onChange={setMedField("activeIngredient")} placeholder="مثال: باراسيتامول 500" />
              </label>
              <label className="text-sm font-bold">
                تاريخ انتهاء الصلاحية (اختياري)
                <input {...FIELDS.saveProduct.expiryDate} aria-label="تاريخ انتهاء صلاحية الدواء" type="date" className={inputCls} value={med.expiryDate} onChange={setMedField("expiryDate")} />
              </label>
            </div>
            <h3 className="mt-5 font-black">أول توريد لهذا الدواء</h3>
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3">
              <label className="text-sm font-bold">
                الكمية المستلمة ({profile.unitLabel})
                <input {...FIELDS.addPurchase.qty} aria-label="كمية توريد الدواء" type="number" className={inputCls} value={med.qty} onChange={setMedField("qty")} />
              </label>
              <label className="text-sm font-bold">
                سعر شراء الوحدة (ج.م)
                <input {...FIELDS.addPurchase.unitCost} aria-label="سعر شراء وحدة الدواء" type="number" className={inputCls} value={med.unitCost} onChange={setMedField("unitCost")} />
              </label>
              <label className="text-sm font-bold">
                {profile.discountLabel} (%)
                <input {...FIELDS.addPurchase.discountPercent} aria-label={`نسبة ${profile.discountLabel} للدواء`} type="number" className={inputCls} value={med.discPct} onChange={setMedField("discPct")} placeholder="0" />
              </label>
              <label className="text-sm font-bold">
                {profile.discountLabel} (مبلغ إضافي ج.م)
                <input {...FIELDS.addPurchase.discountAmount} aria-label={`مبلغ ${profile.discountLabel} للدواء`} type="number" className={inputCls} value={med.discAmt} onChange={setMedField("discAmt")} placeholder="0" />
              </label>
            </div>
            {medErr && <p className="mt-3 text-sm font-bold text-[#bc4440]">{medErr}</p>}
            <div className="mt-4 flex flex-wrap gap-2">
              <button type="submit" className={btnCls} disabled={medMut.isPending}>
                حفظ الدواء وتسجيل التوريد
              </button>
              <button type="button" className={btnGhost} onClick={() => setMedOpen(false)}>
                إلغاء
              </button>
            </div>
            <p className="mt-3 text-xs leading-5 text-[var(--dim)]">
              يُنشأ للدواء باركود خاص به تلقائياً، وبعد الحفظ تُوجَّه طباعة الباركود في
              صفحة المشتريات إليه بعدد ملصقات يساوي الكمية المستلمة — اطبعها والصقها على
              العلب، وعند البيع امسح الباركود من العلبة فيُسجَّل الدواء في فاتورة المبيعات.
            </p>
          </form>
        </StandalonePage>
      )}
    </div>
  );
}

function InventoryTab({
  user,
  profile,
  expiryEnabled,
  warrantyEnabled,
}: {
  user: SessionUser;
  profile: BizProfile;
  expiryEnabled: boolean;
  warrantyEnabled: boolean;
}) {
  const qc = useQueryClient();
  const productsQ = useQuery({ queryKey: ["products"], queryFn: () => api.listProducts({}) });
  const stateQ = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const today = stateQ.data?.today ?? "";
  const yearAgo = useMemo(() => {
    const d = new Date(`${today || "2026-01-01"}T00:00:00`);
    d.setFullYear(d.getFullYear() - 1);
    return d.toISOString().slice(0, 10);
  }, [today]);
  const invQ = useQuery({
    queryKey: ["invoices", "manager", yearAgo, today],
    queryFn: () => api.listInvoices({ role: "manager", from: yearAgo, to: today }),
    enabled: !!today && warrantyEnabled,
  });
  const [counts, setCounts] = useState<Record<number, string>>({});
  const [savedNote, setSavedNote] = useState("");
  const products = productsQ.data?.products ?? [];
  const saveMut = useMutation({
    mutationFn: async (settle: boolean) =>
      api.saveStockCount({
        actor: user.name,
        settle,
        counts: products
          .filter((p) => counts[p.id] !== undefined && counts[p.id] !== "")
          .map((p) => ({ productId: p.id, countedQty: Number(counts[p.id]) })),
      }),
    onSuccess: (_r, settle) => {
      setSavedNote(settle ? "تم حفظ الجرد وتسوية المخزون." : "تم حفظ الجرد.");
      void qc.invalidateQueries();
    },
  });
  const expiryList = products
    .filter((p) => p.expiryDate)
    .map((p) => ({
      p,
      diff: Math.round(
        (new Date(`${p.expiryDate}T00:00:00`).getTime() - new Date(`${today}T00:00:00`).getTime()) / 86400000,
      ),
    }))
    .sort((a, b) => a.diff - b.diff);
  const warrantyByName = new Map(products.map((p) => [p.name, p.warrantyMonths]));
  const warrantySales = (invQ.data?.invoices ?? []).flatMap((inv) =>
    inv.items
      .filter((it) => (warrantyByName.get(it.productName) ?? 0) > 0)
      .map((it) => ({
        key: `${inv.id}-${it.productName}`,
        productName: it.productName,
        date: inv.date,
        customer: inv.customerName,
        months: warrantyByName.get(it.productName) ?? 0,
        invoice: inv.number,
      })),
  );
  return (
    <div>
      <SectionHead title="الجرد الفعلي وتسوية المخزون" />
      <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[560px] text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-right text-xs text-[var(--dim)]">
              <th className="p-2">المنتج</th>
              <th className="p-2">مخزون النظام ({profile.unitLabel})</th>
              <th className="p-2">العدد الفعلي</th>
              <th className="p-2">الفرق</th>
              <th className="p-2">الربح المتوقع بالمخزون</th>
            </tr>
          </thead>
          <tbody>
            {products.map((p) => {
              const counted = counts[p.id];
              const diff = counted !== undefined && counted !== "" ? Number(counted) - p.stock : null;
              return (
                <tr key={p.id} className="border-b border-[var(--border)] last:border-0">
                  <td className="p-2 font-bold">{p.name}</td>
                  <td className="num p-2">{p.stock}</td>
                  <td className="p-2">
                    <input
                      {...FIELDS.saveStockCount.counts.countedQty} aria-label={`العدد الفعلي لـ ${p.name}`}
                      type="number"
                      className={`${inputCls} max-w-[110px]`}
                      value={counted ?? ""}
                      onChange={(e) => setCounts((c) => ({ ...c, [p.id]: e.target.value }))}
                    />
                  </td>
                  <td className={`num p-2 ${diff !== null && diff !== 0 ? "font-black text-[#bc4440]" : ""}`}>
                    {diff === null ? "—" : diff}
                  </td>
                  <td className="num p-2">{money((p.salePrice - p.costPrice) * p.stock)}</td>
                </tr>
              );
            })}
            {products.length === 0 && (
              <tr><td className="p-3 text-[var(--dim)]" colSpan={5}>لا منتجات للجرد بعد.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btnGhost} disabled={saveMut.isPending} onClick={() => saveMut.mutate(false)}>
          حفظ الجرد فقط
        </button>
        <button type="button" className={btnCls} disabled={saveMut.isPending} onClick={() => saveMut.mutate(true)}>
          حفظ وتسوية المخزون حسب العدد الفعلي
        </button>
      </div>
      {savedNote && <p className="mt-2 text-sm font-bold text-teal-700 dark:text-teal-300">{savedNote}</p>}

      {expiryEnabled && (
        <>
          <SectionHead title="صلاحية المنتجات" />
          <div className="space-y-1">
            {expiryList.map(({ p, diff }) => (
              <p
                key={p.id}
                className={`rounded-lg px-3 py-2 text-sm font-bold ${
                  diff < 0
                    ? "bg-[#a63d40]/10 text-[#a63d40] dark:text-red-300"
                    : diff <= 30
                      ? "bg-[#b98a2f]/10"
                      : "bg-[var(--surface)] border border-[var(--border)]"
                }`}
              >
                {p.name} — ينتهي في {p.expiryDate}
                {diff < 0 ? ` (منتهي منذ ${-diff} يوم)` : diff <= 30 ? ` (متبقي ${diff} يوم)` : ""}
              </p>
            ))}
            {expiryList.length === 0 && <p className="text-sm text-[var(--dim)]">لا منتجات بتاريخ صلاحية مسجل.</p>}
          </div>
        </>
      )}

      {warrantyEnabled && (
        <>
          <SectionHead title="متابعة الضمان — مبيعات عليها ضمان" />
          <div className="space-y-1">
            {warrantySales.slice(0, 30).map((w) => (
              <p key={w.key} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
                <b>{w.productName}</b> — فاتورة {w.invoice} بتاريخ {w.date} — العميل: {w.customer} — ضمان {w.months} شهر من تاريخ البيع
              </p>
            ))}
            {warrantySales.length === 0 && <p className="text-sm text-[var(--dim)]">لا مبيعات بضمان خلال آخر سنة.</p>}
          </div>
        </>
      )}
    </div>
  );
}

function CustomersTab({
  user,
  historyEnabled,
  goHome,
}: {
  user: SessionUser;
  historyEnabled: boolean;
  goHome: () => void;
}) {
  const qc = useQueryClient();
  const peopleQ = useQuery({ queryKey: ["people"], queryFn: () => api.listPeople({}) });
  const [selectedCustomer, setSelectedCustomer] = useState<number | null>(null);
  const [noteKind, setNoteKind] = useState<"general" | "health" | "warning">("general");
  const [noteText, setNoteText] = useState("");
  const notesQ = useQuery({
    queryKey: ["customer-notes", selectedCustomer],
    queryFn: () => api.listCustomerNotes({ customerId: selectedCustomer ?? 0 }),
    enabled: !!selectedCustomer && historyEnabled,
  });
  const noteMut = useMutation({
    mutationFn: async () =>
      api.addCustomerNote({
        customerId: selectedCustomer ?? 0,
        kind: noteKind,
        note: noteText,
        actor: user.name,
      }),
    onSuccess: () => {
      setNoteText("");
      void qc.invalidateQueries();
    },
  });
  const NOTE_KIND_LABEL: Record<string, string> = {
    general: "ملاحظة عامة",
    health: "تاريخ صحي",
    warning: "تحذير: موانع استعمال / تفاعلات",
  };
  const [cName, setCName] = useState("");
  const [cPhone, setCPhone] = useState("");
  const [sName, setSName] = useState("");
  const [sPhone, setSPhone] = useState("");
  const [sNotes, setSNotes] = useState("");
  const [peopleErr, setPeopleErr] = useState("");
  const custMut = useMutation({
    mutationFn: async () => api.addCustomer({ name: cName, phone: cPhone }),
    onSuccess: () => {
      setCName("");
      setCPhone("");
      void qc.invalidateQueries();
    },
  });
  const supMut = useMutation({
    mutationFn: async () => api.addSupplier({ name: sName, phone: sPhone, notes: sNotes }),
    onSuccess: () => {
      setSName("");
      setSPhone("");
      setSNotes("");
      void qc.invalidateQueries();
    },
  });
  return (
    <div>
      <SectionHead title="العملاء ونقاط الولاء" />
      <p className="-mt-2 mb-3 text-sm text-[var(--dim)]">
        نقطة ولاء واحدة مقابل كل {money(100)} شراء، تُضاف تلقائياً عند اختيار العميل في نقطة البيع.
      </p>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!cName.trim()) {
            setPeopleErr("اكتب اسم العميل أولاً");
            return;
          }
          setPeopleErr("");
          custMut.mutate();
        }}
      >
        <input {...FIELDS.addCustomer.name} aria-label="اسم العميل" className={`${inputCls} max-w-xs`} placeholder="اسم العميل" value={cName} onChange={(e) => setCName(e.target.value)} />
        <input {...FIELDS.addCustomer.phone} aria-label="هاتف العميل" className={`${inputCls} max-w-[180px]`} placeholder="الهاتف" value={cPhone} onChange={(e) => setCPhone(e.target.value)} />
        <button type="submit" className={btnCls} disabled={custMut.isPending}>إضافة عميل</button>
      </form>
      <div className="mt-3 overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[420px] text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-right text-xs text-[var(--dim)]">
              <th className="p-2">العميل</th><th className="p-2">الهاتف</th><th className="p-2">نقاط الولاء</th>
            </tr>
          </thead>
          <tbody>
            {(peopleQ.data?.customers ?? []).map((c) => (
              <tr key={c.id} className="border-b border-[var(--border)] last:border-0">
                <td className="p-2 font-bold">{c.name}</td>
                <td className="p-2">{c.phone || "—"}</td>
                <td className="num p-2">{c.points}</td>
                {historyEnabled && (
                  <td className="p-2">
                    <button
                      type="button"
                      className={btnGhost}
                      onClick={() => setSelectedCustomer(c.id)}
                    >
                      سجل العميل
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {(peopleQ.data?.customers ?? []).length === 0 && (
              <tr><td className="p-3 text-[var(--dim)]" colSpan={4}>لا عملاء مسجلين بعد.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {historyEnabled && selectedCustomer && (
        <StandalonePage
          title={`سجل العميل: ${(peopleQ.data?.customers ?? []).find((c) => c.id === selectedCustomer)?.name ?? ""}`}
          onBack={() => setSelectedCustomer(null)}
          onHome={() => {
            setSelectedCustomer(null);
            goHome();
          }}
        >
          <p className="text-xs leading-5 text-[var(--dim)]">
            سجّل التاريخ الصحي وموانع الاستعمال والتفاعلات. ملاحظات التحذير تظهر
            بالأحمر في نقطة البيع فور اختيار هذا العميل.
          </p>
          <div className="mt-2 space-y-1">
            {(notesQ.data?.notes ?? []).map((n) => (
              <p
                key={n.id}
                className={`rounded-lg px-3 py-2 text-sm ${
                  n.kind === "warning"
                    ? "bg-[#a63d40]/10 font-bold text-[#a63d40] dark:text-red-300"
                    : n.kind === "health"
                      ? "bg-[#b98a2f]/10"
                      : "bg-[var(--bg)]"
                }`}
              >
                <b>{NOTE_KIND_LABEL[n.kind] ?? n.kind}:</b> {n.note}{" "}
                <span className="text-xs text-[var(--dim)]">
                  — {n.createdBy} • {fmtTime(n.createdAt)}
                </span>
              </p>
            ))}
            {(notesQ.data?.notes ?? []).length === 0 && (
              <p className="text-sm text-[var(--dim)]">لا ملاحظات في سجل هذا العميل بعد.</p>
            )}
          </div>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (!noteText.trim()) {
                setPeopleErr("اكتب نص الملاحظة أولاً");
                return;
              }
              setPeopleErr("");
              noteMut.mutate();
            }}
          >
            <select
              aria-label="نوع ملاحظة العميل"
              className={`${inputCls} max-w-[220px]`}
              value={noteKind}
              onChange={(e) => setNoteKind(e.target.value as "general" | "health" | "warning")}
            >
              <option value="general">ملاحظة عامة</option>
              <option value="health">تاريخ صحي</option>
              <option value="warning">تحذير: موانع استعمال / تفاعلات</option>
            </select>
            <input
              {...FIELDS.addCustomerNote.note} aria-label="نص ملاحظة العميل"
              className={`${inputCls} max-w-md flex-1`}
              placeholder="مثال: حساسية من البنسلين — لا يُصرف له…"
              value={noteText}
              onChange={(e) => setNoteText(e.target.value)}
            />
            <button type="submit" className={btnCls} disabled={noteMut.isPending}>
              إضافة للسجل
            </button>
          </form>
          {peopleErr && <p className="mt-2 text-sm font-bold text-[#bc4440]">{peopleErr}</p>}
        </StandalonePage>
      )}

      {peopleErr && <p className="mt-2 text-sm font-bold text-[#bc4440]">{peopleErr}</p>}
      <SectionHead title="الموردون" />
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!sName.trim()) {
            setPeopleErr("اكتب اسم المورد أولاً");
            return;
          }
          setPeopleErr("");
          supMut.mutate();
        }}
      >
        <input {...FIELDS.addSupplier.name} aria-label="اسم المورد" className={`${inputCls} max-w-xs`} placeholder="اسم المورد" value={sName} onChange={(e) => setSName(e.target.value)} />
        <input {...FIELDS.addSupplier.phone} aria-label="هاتف المورد" className={`${inputCls} max-w-[180px]`} placeholder="الهاتف" value={sPhone} onChange={(e) => setSPhone(e.target.value)} />
        <input {...FIELDS.addSupplier.notes} aria-label="ملاحظات المورد" className={`${inputCls} max-w-xs`} placeholder="ملاحظات" value={sNotes} onChange={(e) => setSNotes(e.target.value)} />
        <button type="submit" className={btnCls} disabled={supMut.isPending}>إضافة مورد</button>
      </form>
      <div className="mt-3 space-y-1">
        {(peopleQ.data?.suppliers ?? []).map((s) => (
          <p key={s.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
            <b>{s.name}</b> — {s.phone || "بدون هاتف"} {s.notes ? `— ${s.notes}` : ""}
          </p>
        ))}
        {(peopleQ.data?.suppliers ?? []).length === 0 && <p className="text-sm text-[var(--dim)]">لا موردين مسجلين بعد.</p>}
      </div>
    </div>
  );
}

function ReportsTab({ user }: { user: SessionUser }) {
  const stateQ = useQuery({ queryKey: ["state"], queryFn: () => api.getState({}) });
  const today = stateQ.data?.today ?? "";
  const [preset, setPreset] = useState<"today" | "week" | "month" | "30">("month");
  const range = useMemo(() => {
    if (!today) return { from: "", to: "" };
    const d = new Date(`${today}T00:00:00`);
    if (preset === "today") return { from: today, to: today };
    if (preset === "week") {
      d.setDate(d.getDate() - 6);
      return { from: d.toISOString().slice(0, 10), to: today };
    }
    if (preset === "month") return { from: `${today.slice(0, 8)}01`, to: today };
    d.setDate(d.getDate() - 29);
    return { from: d.toISOString().slice(0, 10), to: today };
  }, [today, preset]);
  const repQ = useQuery({
    queryKey: ["dash", user.role, range.from, range.to],
    queryFn: () =>
      api.getDashboard({ role: user.role as "owner" | "manager" | "cashier", from: range.from, to: range.to }),
    enabled: !!range.from,
  });
  const custRepQ = useQuery({
    queryKey: ["customer-report"],
    queryFn: () => api.customerReport({}),
  });
  const r = repQ.data;
  const profile = bizProfile(
    stateQ.data?.businessType ?? "أخرى",
    stateQ.data?.customProfile,
  );
  const exportCsv = () => {
    if (!r) return;
    const rows: string[][] = [
      ["البند", "القيمة"],
      ["من", range.from],
      ["إلى", range.to],
      ["المبيعات", String(r.sales)],
      ["التكلفة", r.cost === null ? "للمدير فقط" : String(r.cost)],
      ["الربح", r.profit === null ? "للمدير فقط" : String(r.profit)],
      ["المصروفات", String(r.expenses)],
      ["الصافي", r.net === null ? "للمدير فقط" : String(r.net)],
      ["عدد الفواتير", String(r.invoiceCount)],
      ["قطع مباعة", String(r.itemsSold)],
      [`مشتريات الفترة (صافي بعد ${profile.discountLabel})`, String(r.purchasesTotal)],
      [`إجمالي ${profile.discountLabel} في الفترة`, String(r.purchasesDiscount)],
    ];
    downloadFile(`report-${range.from}-to-${range.to}.csv`, toCsv(rows), "text/csv");
  };
  return (
    <div>
      <SectionHead title="التقارير والإحصائيات">
        <button type="button" className={btnGhost} onClick={exportCsv} disabled={!r}>
          تصدير التقرير Excel (CSV)
        </button>
      </SectionHead>
      <p className="-mt-2 mb-3 rounded-lg bg-teal-700/10 px-3 py-2 text-sm font-bold leading-6">
        تقارير نشاطك بوحدته «{profile.unitLabel}»
        {profile.expiry ? "، مع متابعة صلاحية المنتجات من خانة الجرد" : ""}
        {profile.warranty ? "، مع متابعة ضمان المبيعات من خانة الجرد" : ""}
        {profile.activeIngredient ? "، مع المادة الفعالة والبدائل في المنتجات" : ""}
        {" "}— و{profile.discountLabel} ظاهر في مشتريات وتقارير كل فترة.
      </p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="فترة التقرير">
        {(
          [
            ["today", "اليوم"],
            ["week", "آخر 7 أيام"],
            ["month", "هذا الشهر"],
            ["30", "آخر 30 يوم"],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            aria-pressed={preset === k}
            onClick={() => setPreset(k)}
            className={`rounded-lg px-3 py-2 text-sm font-bold ${
              preset === k ? "bg-[#0f766e] text-white" : "border border-[var(--border)] bg-[var(--surface)]"
            }`}
          >
            {label}
          </button>
        ))}
      </div>
      {r ? (
        <>
          <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            <StatCard label="مبيعات الفترة" value={money(r.sales)} accent />
            <StatCard label="فواتير" value={fmt(r.invoiceCount)} />
            <StatCard label="قطع مباعة" value={fmt(r.itemsSold)} />
            <StatCard label="مشتريات الفترة (صافي)" value={money(r.purchasesTotal)} />
            <StatCard label={`${profile.discountLabel} المحقق في الفترة`} value={money(r.purchasesDiscount)} />
            {r.profitVisible && r.profit !== null ? (
              <>
                <StatCard label="ربح الفترة" value={money(r.profit)} />
                <StatCard label="المصروفات" value={money(r.expenses)} />
                <StatCard label="صافي الربح" value={money(r.net ?? 0)} />
                <StatCard label="هامش الربح" value={`${r.sales ? ((r.profit / r.sales) * 100).toFixed(1) : "0"}%`} />
              </>
            ) : (
              <div className="col-span-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 text-sm font-bold sm:col-span-3 lg:col-span-4">
                ربح هذه الفترة للمدير فقط لأنها تشمل أياماً فاتت. اختر «اليوم» لترى ربح اليوم.
              </div>
            )}
          </div>
          <SectionHead title="تقرير النقدية — الفترة المختارة" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatCard label="وارد نقدي (مبيعات)" value={money(r.sales)} accent />
            <StatCard label="مصروفات مدفوعة" value={money(r.expenses)} />
            <StatCard label="مشتريات مدفوعة (صافي)" value={money(r.purchasesTotal)} />
            <StatCard
              label="صافي النقدية المتوقع بالدرج"
              value={money(r.sales - r.expenses - r.purchasesTotal)}
            />
          </div>
          <p className="mt-1 text-xs text-[var(--dim)]">
            صافي النقدية = المبيعات − المصروفات − المشتريات الصافية بعد {profile.discountLabel}
            ({money(r.purchasesDiscount)} {profile.discountLabel} وفّرته في هذه الفترة).
          </p>
          <SectionHead title="المبيعات يوماً بيوم" />
          <div className="h-64 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-2">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={r.perDay.map((p) => ({ ...p, date: p.date.slice(5) }))}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" fontSize={11} />
                <YAxis fontSize={11} />
                <Tooltip formatter={(v) => money(Number(v ?? 0))} />
                <Legend />
                <Bar dataKey="sales" name="المبيعات" fill="#0f766e" />
                <Bar dataKey="profit" name="الربح" fill="#b98a2f" />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <SectionHead title="أداء الموظفين في الفترة" />
          <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full min-w-[480px] text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-right text-xs text-[var(--dim)]">
                  <th className="p-2">الموظف</th><th className="p-2">المبيعات</th><th className="p-2">الفواتير</th><th className="p-2">الربح</th>
                </tr>
              </thead>
              <tbody>
                {r.perEmployee
                  .filter((e) => user.role !== "cashier" || e.name === user.name)
                  .map((e) => (
                    <tr key={e.name} className="border-b border-[var(--border)] last:border-0">
                      <td className="p-2 font-bold">{e.name}</td>
                      <td className="num p-2">{money(e.sales)}</td>
                      <td className="num p-2">{fmt(e.invoices)}</td>
                      <td className="num p-2">{e.profit === null ? "للمدير فقط" : money(e.profit)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
          <SectionHead title="أفضل المنتجات مبيعاً" />
          <div className="space-y-2">
            {r.topProducts.map((p) => {
              const max = r.topProducts[0]?.sales ?? 1;
              return (
                <div key={p.name} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[var(--shadow-card)]">
                  <div className="flex flex-wrap justify-between gap-2 text-sm">
                    <span className="font-bold">{p.name}</span>
                    <span className="num">
                      {p.qty} قطعة — {money(p.sales)}
                      {p.profit !== null && <> — ربح {money(p.profit)}</>}
                    </span>
                  </div>
                  <div className="mt-2 h-2 rounded bg-[var(--bg)]">
                    <div className="h-2 rounded bg-teal-700" style={{ width: `${max ? (p.sales / max) * 100 : 0}%` }} />
                  </div>
                </div>
              );
            })}
            {r.topProducts.length === 0 && <p className="text-sm text-[var(--dim)]">لا مبيعات في هذه الفترة.</p>}
          </div>
          <SectionHead title="تقرير العملاء" />
          <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full min-w-[480px] text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-right text-xs text-[var(--dim)]">
                  <th className="p-2">العميل</th>
                  <th className="p-2">عدد الفواتير</th>
                  <th className="p-2">إجمالي مشترياته</th>
                  <th className="p-2">نقاط الولاء</th>
                </tr>
              </thead>
              <tbody>
                {(custRepQ.data?.customers ?? []).map((c) => (
                  <tr key={c.name} className="border-b border-[var(--border)] last:border-0">
                    <td className="p-2 font-bold">{c.name}</td>
                    <td className="num p-2">{c.invoices}</td>
                    <td className="num p-2">{money(c.total)}</td>
                    <td className="num p-2">{c.points}</td>
                  </tr>
                ))}
                {(custRepQ.data?.customers ?? []).length === 0 && (
                  <tr><td className="p-3 text-[var(--dim)]" colSpan={4}>لا فواتير مسجلة لعملاء بعد.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="mt-3 text-sm text-[var(--dim)]">جارٍ تحميل التقرير…</p>
      )}
    </div>
  );
}

function InboxTab() {
  const qc = useQueryClient();
  const msgsQ = useQuery({ queryKey: ["messages"], queryFn: () => api.listMessages({}) });
  const readMut = useMutation({
    mutationFn: async (id: number) => api.markMessageRead({ id }),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const msgs = msgsQ.data?.messages ?? [];
  const [stored] = useState<AlertStore>(() => loadAlertStore());
  const upcoming = upcomingAlerts(stored, Date.now());
  return (
    <div>
      <SectionHead title="تنبيهات مجدولة مخزَّنة في هذه النسخة" />
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
        <p className="text-sm leading-6 text-[var(--dim)]">
          التنبيهات والتحديثات المجدولة محفوظة على الخادم، وهذه النسخة تستلمها
          أثناء اتصالها بالإنترنت وتخزّنها داخل وحدة تخزينها الداخلية، وسيعرض
          البرنامج كل واحد منها في موعده بالضبط — حتى لو كان البرنامج أوف لاين
          في ذلك الوقت.
        </p>
        <div className="mt-3 space-y-2">
          {upcoming.map((a) => (
            <div key={a.key} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg)] px-3 py-2 text-sm">
              <span className="font-black">{a.title}</span>
              <span className="rounded bg-[#b98a2f]/15 px-2 py-0.5 text-xs font-bold text-amber-700 dark:text-amber-300">
                يظهر في: {fmtTime(a.deliverAt)}
              </span>
              <span className="text-xs text-[var(--dim)]">
                {a.kind === "subscription" ? "تنبيه دفع اشتراك" : a.kind === "update" ? "تذكير بمهلة تحديث" : "رسالة مجدولة من الإدارة"}
              </span>
            </div>
          ))}
          {upcoming.length === 0 && (
            <p className="text-sm text-[var(--dim)]">لا تنبيهات مجدولة مخزنة حالياً.</p>
          )}
        </div>
      </div>

      <SectionHead title="صندوق الرسائل" />
      <div className="space-y-2">
        {msgs.map((m) => (
          <div
            key={m.id}
            className={`rounded-[var(--radius)] border p-4 ${
              m.isRead ? "border-[var(--border)] bg-[var(--surface)]" : "border-teal-600/50 bg-teal-700/5"
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-black">{m.title}</span>
              {m.broadcast && (
                <span className="rounded bg-[#b98a2f] px-2 py-0.5 text-[11px] font-bold text-white">رسالة من الإدارة</span>
              )}
              <span className="text-xs text-[var(--dim)]">{fmtTime(m.createdAt)}</span>
              {m.kind === "popup" && <span className="text-xs font-bold text-amber-700 dark:text-amber-300">أُرسلت كنافذة منبثقة</span>}
              {m.deliverAt !== null && (
                <span className="text-xs font-bold text-teal-700 dark:text-teal-300">ظهرت في موعدها المجدول: {fmtTime(m.deliverAt)}</span>
              )}
            </div>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{m.body}</p>
            {!m.isRead && (
              <button type="button" className={`${btnGhost} mt-2`} onClick={() => readMut.mutate(m.id)}>
                تعليم كمقروءة
              </button>
            )}
          </div>
        ))}
        {msgs.length === 0 && <p className="text-sm text-[var(--dim)]">لا رسائل بعد.</p>}
      </div>
    </div>
  );
}

// «التواصل مع المطور»: the client writes his message to the program's
// developer from inside his own copy; it lands in the developer's own
// inbox on the owner's page. Under it, his own sent messages with their
// read status — nobody else's messages ever appear here.
function SupportTab() {
  const qc = useQueryClient();
  const [body, setBody] = useState("");
  const [err, setErr] = useState("");
  const [sentOk, setSentOk] = useState(false);
  const mineQ = useQuery({
    queryKey: ["my-dev-messages"],
    queryFn: () => api.listMyDevMessages({}),
  });
  const sendMut = useMutation({
    mutationFn: async () => api.sendDevMessage({ body: body.trim() }),
    onSuccess: () => {
      setBody("");
      setErr("");
      setSentOk(true);
      void qc.invalidateQueries();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر إرسال الرسالة"),
  });
  const mine = mineQ.data?.messages ?? [];
  return (
    <div>
      <SectionHead title="التواصل مع المطور" />
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
        <p className="text-sm leading-6 text-[var(--dim)]">
          اكتب رسالتك لمطور البرنامج هنا وأرسلها — تصل إليه مباشرة في صندوق
          رسائله على صفحته، ويصله تنبيه بها فور إرسالك. اكتب طلبك أو مشكلتك
          أو اقتراحك بالتفصيل، وسيصلك الرد منه في صندوق الرسائل.
        </p>
        <form
          className="mt-3 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            if (!body.trim()) {
              setErr("اكتب رسالتك للمطور أولاً");
              return;
            }
            setErr("");
            setSentOk(false);
            sendMut.mutate();
          }}
        >
          <label className="block text-sm font-bold">
            رسالتك للمطور
            <textarea
              {...FIELDS.sendDevMessage.body}
              aria-label="رسالتك للمطور"
              className={`${inputCls} min-h-28`}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="مثال: أحتاج تقريراً جديداً يعرض… أو واجهتني مشكلة في…"
            />
          </label>
          {err && <p className="text-sm font-bold text-[#bc4440]">{err}</p>}
          {sentOk && (
            <p className="rounded-lg bg-teal-700/10 px-3 py-2 text-sm font-bold text-teal-800 dark:text-teal-200">
              وصلت رسالتك للمطور — شكراً لك. ستجدها في قائمة رسائلك بالأسفل،
              وسيظهر لك هنا عندما يقرأها.
            </p>
          )}
          <button type="submit" className={`${btnCls} w-full`} disabled={sendMut.isPending}>
            إرسال الرسالة للمطور
          </button>
        </form>
      </div>

      <SectionHead title="رسائلي للمطور" />
      <div className="space-y-2">
        {mine.map((m) => (
          <div
            key={m.id}
            className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-[var(--dim)]">{fmtTime(m.createdAt)}</span>
              <span
                className={`rounded px-2 py-0.5 text-[11px] font-bold ${
                  m.isRead
                    ? "bg-teal-700/15 text-teal-800 dark:text-teal-200"
                    : "bg-[#b98a2f]/15 text-amber-700 dark:text-amber-300"
                }`}
              >
                {m.isRead ? "قرأها المطور" : "وصلت — بانتظار قراءة المطور"}
              </span>
            </div>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{m.body}</p>
          </div>
        ))}
        {mine.length === 0 && (
          <p className="text-sm text-[var(--dim)]">لم ترسل أي رسالة للمطور بعد.</p>
        )}
      </div>
    </div>
  );
}

// The developer's own inbox (owner page): every «التواصل مع المطور»
// message from every client activity, newest first. Unread messages are
// highlighted and counted; the same count drives the alert popup and the
// home badge in App.
function DevInboxTab({ user }: { user: SessionUser }) {
  const qc = useQueryClient();
  const q = useQuery({
    queryKey: ["dev-messages"],
    queryFn: () => api.listDevMessages({ sessionToken: user.sessionToken }),
    refetchInterval: 5000,
  });
  const readMut = useMutation({
    mutationFn: async (id: number) =>
      api.markDevMessageRead({ id, sessionToken: user.sessionToken }),
    onSuccess: () => void qc.invalidateQueries(),
  });
  const msgs = q.data?.messages ?? [];
  const unread = q.data?.unreadCount ?? 0;
  return (
    <div>
      <SectionHead
        title={`رسائل العملاء للمطور${unread > 0 ? ` — ${unread} غير مقروءة` : ""}`}
      />
      <div className="space-y-2">
        {msgs.map((m) => (
          <div
            key={m.id}
            className={`rounded-[var(--radius)] border p-4 shadow-[var(--shadow-card)] ${
              m.isRead
                ? "border-[var(--border)] bg-[var(--surface)]"
                : "border-teal-600/50 bg-teal-700/5"
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-black">نشاط: {m.shopName || "—"}</span>
              <span className="rounded bg-[var(--bg)] px-2 py-0.5 text-[11px] font-bold">
                {m.senderRole === "manager" ? "مدير المكان" : `كاشير — ${m.senderName}`}
              </span>
              <span className="text-xs text-[var(--dim)]">{fmtTime(m.createdAt)}</span>
              {!m.isRead && (
                <span className="rounded bg-[#a63d40] px-2 py-0.5 text-[11px] font-bold text-white">جديدة</span>
              )}
            </div>
            <p className="mt-2 whitespace-pre-wrap text-sm leading-6">{m.body}</p>
            {!m.isRead && (
              <button
                type="button"
                className={`${btnGhost} mt-2`}
                aria-label={`تعليم رسالة نشاط ${m.shopName} كمقروءة`}
                onClick={() => readMut.mutate(m.id)}
              >
                تعليم كمقروءة
              </button>
            )}
          </div>
        ))}
        {msgs.length === 0 && (
          <p className="text-sm text-[var(--dim)]">
            لا رسائل من العملاء بعد — أي رسالة يكتبها عميل من خانة «التواصل مع
            المطور» في نسخته تصل إلى هنا مع تنبيه فوري.
          </p>
        )}
      </div>
    </div>
  );
}

const METHOD_LABEL: Record<string, string> = {
  cash: "كاش",
  vodafone: "فودافون كاش",
  instapay: "انستا باي",
  bank: "تحويل بنكي",
};

function OwnerTab({ user, state }: { user: SessionUser; state: State }) {
  const qc = useQueryClient();
  const subsQ = useQuery({ queryKey: ["subscribers"], queryFn: () => api.listSubscribers({ sessionToken: user.sessionToken }) });
  const revQ = useQuery({ queryKey: ["revenue"], queryFn: () => api.subscriptionRevenue({ sessionToken: user.sessionToken }) });
  const actQ = useQuery({ queryKey: ["activity"], queryFn: () => api.listActivity({}) });
  const [newSub, setNewSub] = useState({ shopName: "", managerName: "", managerPin: "", phone: "", businessType: BUSINESS_TYPES[0] as string });
  const [msg, setMsg] = useState({ target: "", title: "", body: "", kind: "inbox" as "inbox" | "popup", deliver: "" });
  const [payFor, setPayFor] = useState<number | null>(null);
  const [pay, setPay] = useState({ amount: "420", method: "cash" as "cash" | "vodafone" | "instapay" | "bank", months: "6", note: "" });
  const [extendMonths, setExtendMonths] = useState<Record<number, string>>({});
  const [note, setNote] = useState("");
  const [ownerErr, setOwnerErr] = useState("");

  const invalidate = () => void qc.invalidateQueries();
  const addSubMut = useMutation({
    mutationFn: async () => api.addSubscriber({ ...newSub, actor: user.name, sessionToken: user.sessionToken }),
    onSuccess: () => {
      setNewSub({ shopName: "", managerName: "", managerPin: "", phone: "", businessType: BUSINESS_TYPES[0] as string });
      setNote("تمت إضافة المشترك بفترة تجريبية 7 أيام.");
      invalidate();
    },
  });
  const extendMut = useMutation({
    mutationFn: async (v: { id: number; months: number }) =>
      api.extendSubscription({ subscriberId: v.id, months: v.months, actor: user.name, sessionToken: user.sessionToken }),
    onSuccess: invalidate,
  });
  const freezeMut = useMutation({
    mutationFn: async (v: { id: number; frozen: boolean }) =>
      api.setSubscriberFrozen({ subscriberId: v.id, frozen: v.frozen, actor: user.name, sessionToken: user.sessionToken }),
    onSuccess: invalidate,
  });
  const payMut = useMutation({
    mutationFn: async () => {
      if (payFor === null) throw new Error("اختر مشتركاً");
      return api.recordPayment({
        subscriberId: payFor,
        amount: Number(pay.amount),
        method: pay.method,
        months: Number(pay.months),
        note: pay.note,
        actor: user.name,
        sessionToken: user.sessionToken,
      });
    },
    onSuccess: () => {
      setNote("تم تسجيل الدفعة وتمديد الاشتراك.");
      setPayFor(null);
      invalidate();
    },
  });
  const msgMut = useMutation({
    mutationFn: async () =>
      api.sendMessage({
        subscriberId: msg.target ? Number(msg.target) : null,
        title: msg.title,
        body: msg.body,
        kind: msg.kind,
        deliverAt: msg.deliver ? new Date(msg.deliver).getTime() : null,
        actor: user.name,
        sessionToken: user.sessionToken,
      }),
    onSuccess: () => {
      const wasScheduled = !!msg.deliver;
      setMsg({ target: "", title: "", body: "", kind: "inbox", deliver: "" });
      setNote(
        wasScheduled
          ? "تم حفظ الرسالة مجدولة: ستُستلم وتُخزَّن داخل نسخة المشترك عند اتصاله بالإنترنت، ولن تظهر له إلا في الموعد المحدد — حتى لو كان البرنامج أوف لاين وقتها."
          : "تم إرسال الرسالة وحُفظت على الخادم.",
      );
      invalidate();
    },
  });

  const [pw, setPw] = useState({ current: "", next: "", confirm: "" });
  const pwMut = useMutation({
    mutationFn: async () =>
      api.changeOwnerPassword({
        sessionToken: user.sessionToken,
        currentPin: pw.current,
        newPin: pw.next,
        confirmPin: pw.confirm,
      }),
    onSuccess: () => {
      setPw({ current: "", next: "", confirm: "" });
      setNote("تم تغيير كلمة سر مالك البرنامج على الخادم — تسري كلمة السر الجديدة على كل النسخ من الآن.");
      invalidate();
    },
    onError: (e) => setOwnerErr(e instanceof Error ? e.message : "تعذر تغيير كلمة السر"),
  });

  const [ac, setAc] = useState({ current: "", code: "", confirm: "" });
  const acMut = useMutation({
    mutationFn: async () =>
      api.setOwnerAccessCode({
        sessionToken: user.sessionToken,
        currentPin: ac.current,
        newCode: ac.code,
        confirmCode: ac.confirm,
      }),
    onSuccess: () => {
      setAc({ current: "", code: "", confirm: "" });
      setNote("تم حفظ كود الوصول السري على الخادم. الكود لا يظهر في أي مكان — احفظه في ذاكرتك فقط.");
      invalidate();
    },
    onError: (e) => setOwnerErr(e instanceof Error ? e.message : "تعذر حفظ كود الوصول السري"),
  });

  const subs = subsQ.data?.subscribers ?? [];
  const rev = revQ.data;
  const statusChip = (s: Subscriber) => {
    if (s.storedStatus === "frozen") return "مجمّد";
    if (s.status === "expired") return "منتهٍ";
    if (s.status === "trial") return `تجريبي — متبقي ${Math.max(s.daysLeft, 0)} يوم`;
    return `نشط — متبقي ${Math.max(s.daysLeft, 0)} يوم`;
  };
  const exportSubs = () => {
    const rows: string[][] = [
      ["النشاط", "المدير", "الهاتف", "نوع النشاط", "الحالة", "البداية", "الانتهاء", "متبقي (يوم)", "السعر شهرياً"],
      ...subs.map((s) => [s.shopName, s.managerName, s.phone, s.businessType, statusChip(s), s.startDate, s.endDate, String(s.daysLeft), String(s.pricePerMonth)]),
    ];
    downloadFile("subscribers.csv", toCsv(rows), "text/csv");
  };

  return (
    <div>
      <div className="mt-4 rounded-[var(--radius)] border border-[#b98a2f]/45 bg-[#b98a2f]/10 p-3 text-sm font-bold">
        هذه الخانة خاصة بك أنت فقط (مالك البرنامج). الاشتراكات والرسائل والدفعات محفوظة
        على الخادم. ونسخة كل مشترك فيها وحدة تخزين داخلية للتنبيهات: عند أي اتصال
        بالإنترنت تستلم النسخة تنبيهاتها القادمة وتخزنها داخلها — تنبيهات دفع
        الاشتراك قبل الانتهاء بـ 7 و3 و1 يوم وفي يوم الانتهاء نفسه، وتذكير مهلة
        التحديث، وأي رسالة تجدولها أنت بموعد ظهور — ثم يعرض البرنامج كل تنبيه في
        موعده بالضبط حتى لو كان أوف لاين في ذلك الوقت.
      </div>
      {note && <p className="mt-2 rounded-lg bg-teal-700/10 px-3 py-2 text-sm font-bold text-teal-800 dark:text-teal-200">{note}</p>}
      {ownerErr && <p className="mt-2 text-sm font-bold text-[#bc4440]">{ownerErr}</p>}

      <SectionHead title="إيرادات الاشتراكات" />
      {rev && (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatCard label="المحصّل فعلياً (الكل)" value={money(rev.collectedTotal)} accent />
            <StatCard label="محصّل هذا الشهر" value={money(rev.collectedThisMonth)} />
            <StatCard label="المتوقع الشهر القادم" value={money(rev.expectedNextMonth)} />
            <StatCard label="مشتركون نشطون / عليهم دفع قريب" value={`${rev.activeCount} / ${rev.owingCount}`} />
          </div>
          <div className="mt-3 space-y-1">
            {rev.payments.slice(0, 20).map((p) => (
              <div key={p.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
                <span className="font-bold">{p.shopName}</span>
                <span className="num">{money(p.amount)}</span>
                <span>{METHOD_LABEL[p.method] ?? p.method}</span>
                <span>{p.months} شهر</span>
                <span className="text-[var(--dim)]">{p.date}</span>
                <button
                  type="button"
                  className={btnGhost}
                  onClick={() =>
                    downloadFile(
                      `receipt-${p.id}.html`,
                      `<!doctype html><html lang="ar" dir="rtl"><head><meta charset="utf-8"><title>إيصال دفع</title><style>body{font-family:Tahoma;max-width:380px;margin:16px auto}td{padding:4px;border-bottom:1px dashed #999}</style></head><body><h2>إيصال دفع اشتراك</h2><table><tr><td>النشاط</td><td>${p.shopName}</td></tr><tr><td>المبلغ</td><td>${fmt(p.amount)} ج.م</td></tr><tr><td>طريقة الدفع</td><td>${METHOD_LABEL[p.method] ?? p.method}</td></tr><tr><td>المدة</td><td>${p.months} شهر</td></tr><tr><td>التاريخ</td><td>${p.date}</td></tr>${p.note ? `<tr><td>ملاحظة</td><td>${p.note}</td></tr>` : ""}</table></body></html>`,
                      "text/html",
                    )
                  }
                >
                  تنزيل إيصال الدفع
                </button>
              </div>
            ))}
            {rev.payments.length === 0 && <p className="text-sm text-[var(--dim)]">لا دفعات مسجلة بعد.</p>}
          </div>
        </>
      )}

      <SectionHead title="المشتركون">
        <button type="button" className={btnGhost} onClick={exportSubs}>
          تصدير المشتركين Excel (CSV)
        </button>
      </SectionHead>
      <form
        className="mb-3 grid grid-cols-2 gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 sm:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!newSub.shopName.trim()) {
            setOwnerErr("اكتب اسم نشاط المشترك أولاً");
            return;
          }
          if (!newSub.managerName.trim()) {
            setOwnerErr("اكتب اسم مدير مكان المشترك أولاً");
            return;
          }
          if (newSub.managerPin.trim().length < 4) {
            setOwnerErr("اكتب الرقم السري لمدير مكان المشترك (4 أحرف على الأقل) حتى يقدر يدخل على نشاطه بنفسه");
            return;
          }
          setOwnerErr("");
          addSubMut.mutate();
        }}
      >
        <label className="text-sm font-bold">
          اسم نشاط المشترك
          <input {...FIELDS.addSubscriber.shopName} aria-label="اسم نشاط المشترك" className={inputCls} value={newSub.shopName} onChange={(e) => setNewSub((s) => ({ ...s, shopName: e.target.value }))} />
        </label>
        <label className="text-sm font-bold">
          اسم مدير المكان
          <input {...FIELDS.addSubscriber.managerName} aria-label="اسم مدير مكان المشترك" className={inputCls} value={newSub.managerName} onChange={(e) => setNewSub((s) => ({ ...s, managerName: e.target.value }))} />
        </label>
        <label className="text-sm font-bold">
          الرقم السري لمدير المكان (يدخل به على نشاطه)
          <input {...FIELDS.addSubscriber.managerPin} aria-label="الرقم السري لمدير مكان المشترك" type="password" inputMode="numeric" className={inputCls} value={newSub.managerPin} onChange={(e) => setNewSub((s) => ({ ...s, managerPin: e.target.value }))} />
        </label>
        <label className="text-sm font-bold">
          الهاتف
          <input {...FIELDS.addSubscriber.phone} aria-label="هاتف المشترك" className={inputCls} value={newSub.phone} onChange={(e) => setNewSub((s) => ({ ...s, phone: e.target.value }))} />
        </label>
        <label className="text-sm font-bold">
          نوع النشاط
          <select {...FIELDS.addSubscriber.businessType} aria-label="نوع نشاط المشترك" className={inputCls} value={newSub.businessType} onChange={(e) => setNewSub((s) => ({ ...s, businessType: e.target.value }))}>
            <BusinessTypeOptions />
          </select>
        </label>
        <button type="submit" className={`${btnCls} col-span-2 sm:col-span-4`} disabled={addSubMut.isPending}>
          إضافة مشترك جديد — يبدأ بفترة تجريبية 7 أيام ثم {money(70)} شهرياً (6 شهور = {money(420)})
        </button>
      </form>

      <div className="space-y-2">
        {subs.map((s) => (
          <div key={s.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 shadow-[var(--shadow-card)]">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
              <span className="font-black">{s.shopName}</span>
              {s.isSelf && <span className="rounded bg-teal-700/10 px-2 py-0.5 text-[11px] font-bold text-teal-700 dark:text-teal-300">هذه النسخة</span>}
              <span>المدير: {s.managerName}</span>
              <span>{s.businessType}</span>
              <span className={`rounded px-2 py-0.5 text-xs font-bold ${s.status === "expired" ? "bg-[#a63d40]/15 text-[#a63d40] dark:text-red-300" : s.daysLeft <= 7 ? "bg-[#b98a2f]/15 text-amber-700 dark:text-amber-300" : "bg-teal-700/10 text-teal-700 dark:text-teal-300"}`}>
                {statusChip(s)}
              </span>
              <span className="text-[var(--dim)]">من {s.startDate} إلى {s.endDate}</span>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <input
                {...FIELDS.extendSubscription.months} aria-label={`شهور التمديد لـ ${s.shopName}`}
                type="number"
                className={`${inputCls} max-w-[110px]`}
                placeholder="شهور"
                value={extendMonths[s.id] ?? ""}
                onChange={(e) => setExtendMonths((m) => ({ ...m, [s.id]: e.target.value }))}
              />
              <button
                type="button"
                className={btnGhost}
                disabled={!extendMonths[s.id]}
                onClick={() => extendMut.mutate({ id: s.id, months: Number(extendMonths[s.id]) })}
              >
                تقديم مدة (هدية/تمديد)
              </button>
              <button type="button" className={btnGhost} onClick={() => setPayFor(payFor === s.id ? null : s.id)}>
                تسجيل دفعة
              </button>
              <button
                type="button"
                className={btnGhost}
                onClick={() => freezeMut.mutate({ id: s.id, frozen: s.storedStatus !== "frozen" })}
              >
                {s.storedStatus === "frozen" ? "إعادة التفعيل" : "تجميد مؤقت"}
              </button>
            </div>
            {payFor === s.id && (
              <form
                className="mt-3 flex flex-wrap items-end gap-2 rounded-lg bg-[var(--bg)] p-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  payMut.mutate();
                }}
              >
                <label className="text-sm font-bold">
                  المبلغ
                  <input {...FIELDS.recordPayment.amount} aria-label="مبلغ الدفعة" type="number" className={inputCls} value={pay.amount} onChange={(e) => setPay((p) => ({ ...p, amount: e.target.value }))} />
                </label>
                <label className="text-sm font-bold">
                  طريقة الدفع
                  <select {...FIELDS.recordPayment.method} aria-label="طريقة الدفع" className={inputCls} value={pay.method} onChange={(e) => setPay((p) => ({ ...p, method: e.target.value as typeof p.method }))}>
                    <option value="cash">كاش</option>
                    <option value="vodafone">فودافون كاش</option>
                    <option value="instapay">انستا باي</option>
                    <option value="bank">تحويل بنكي</option>
                  </select>
                </label>
                <label className="text-sm font-bold">
                  شهور مدفوعة
                  <input {...FIELDS.recordPayment.months} aria-label="شهور الدفعة" type="number" className={inputCls} value={pay.months} onChange={(e) => setPay((p) => ({ ...p, months: e.target.value }))} />
                </label>
                <label className="text-sm font-bold">
                  ملاحظة
                  <input {...FIELDS.recordPayment.note} aria-label="ملاحظة الدفعة" className={inputCls} value={pay.note} onChange={(e) => setPay((p) => ({ ...p, note: e.target.value }))} />
                </label>
                <button type="submit" className={btnCls} disabled={payMut.isPending}>
                  حفظ الدفعة وتمديد الاشتراك
                </button>
              </form>
            )}
          </div>
        ))}
        {subs.length === 0 && <p className="text-sm text-[var(--dim)]">لا مشتركين بعد.</p>}
      </div>

      <SectionHead title="إرسال رسالة لمشترك أو للجميع" />
      <form
        className="grid grid-cols-1 gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 sm:grid-cols-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!msg.title.trim()) {
            setOwnerErr("اكتب عنوان الرسالة أولاً");
            return;
          }
          if (!msg.body.trim()) {
            setOwnerErr("اكتب نص الرسالة أولاً");
            return;
          }
          if (msg.deliver && !(new Date(msg.deliver).getTime() > Date.now())) {
            setOwnerErr("موعد الظهور يجب أن يكون في المستقبل، أو اتركه فارغاً للظهور فوراً عند الاستلام");
            return;
          }
          setOwnerErr("");
          msgMut.mutate();
        }}
      >
        <label className="text-sm font-bold">
          إلى
          <select aria-label="مستلم الرسالة" className={inputCls} value={msg.target} onChange={(e) => setMsg((m) => ({ ...m, target: e.target.value }))}>
            <option value="">الجميع — رسالة من الإدارة</option>
            {subs.map((s) => (
              <option key={s.id} value={s.id}>{s.shopName}</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-bold">
          طريقة الظهور
          <select aria-label="طريقة ظهور الرسالة" className={inputCls} value={msg.kind} onChange={(e) => setMsg((m) => ({ ...m, kind: e.target.value as "inbox" | "popup" }))}>
            <option value="inbox">في الانبوكس فقط (بدون إزعاج أثناء الشغل)</option>
            <option value="popup">نافذة منبثقة متوسطة على الشاشة</option>
          </select>
        </label>
        <label className="text-sm font-bold sm:col-span-2">
          عنوان الرسالة
          <input {...FIELDS.sendMessage.title} aria-label="عنوان الرسالة" className={inputCls} value={msg.title} onChange={(e) => setMsg((m) => ({ ...m, title: e.target.value }))} />
        </label>
        <label className="text-sm font-bold sm:col-span-2">
          نص الرسالة
          <textarea {...FIELDS.sendMessage.body} aria-label="نص الرسالة" className={inputCls} rows={3} value={msg.body} onChange={(e) => setMsg((m) => ({ ...m, body: e.target.value }))} />
        </label>
        <label className="text-sm font-bold sm:col-span-2">
          موعد الظهور (اختياري — جدولة)
          <input type="datetime-local" aria-label="موعد ظهور الرسالة" className={inputCls} value={msg.deliver} onChange={(e) => setMsg((m) => ({ ...m, deliver: e.target.value }))} />
          <span className="mt-1 block text-xs font-normal leading-5 text-[var(--dim)]">
            اتركه فارغاً للظهور فوراً عند استلام المشترك لها. ولو اخترت موعداً:
            الرسالة تُستلم وتُخزَّن داخل نسخة المشترك نفسه عند أي اتصال بالإنترنت،
            ولا تظهر له إلا في موعدها بالضبط — حتى لو كان البرنامج أوف لاين في
            ذلك الوقت.
          </span>
        </label>
        <button type="submit" className={`${btnCls} sm:col-span-2`} disabled={msgMut.isPending}>
          إرسال الرسالة عبر الخادم
        </button>
      </form>

      <SectionHead title="سجل النشاط — مين عمل إيه ومتى" />
      <div className="max-h-80 space-y-1 overflow-y-auto">
        {(actQ.data?.entries ?? []).map((e) => (
          <p key={e.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
            <b>{e.actor}</b> — {e.action}
            {e.detail ? ` — ${e.detail}` : ""}{" "}
            <span className="text-xs text-[var(--dim)]">{fmtTime(e.createdAt)}</span>
          </p>
        ))}
        {(actQ.data?.entries ?? []).length === 0 && <p className="text-sm text-[var(--dim)]">السجل فارغ.</p>}
      </div>

      <SectionHead title="كلمة سر مالك البرنامج" />
      <p className="mb-2 text-sm leading-6 text-[var(--dim)]">
        كلمة سرك واحدة مركزية على الخادم وتسري على كل النسخ. تغييرها يتطلب
        إدخال كلمة السر الحالية أولاً، وبعد التغيير تنتهي جلسات المالك الأخرى
        وتبقى جلستك هذه مفتوحة.
      </p>
      <form
        className="grid gap-2 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (pw.next.length < 4) {
            setOwnerErr("كلمة السر الجديدة 4 أحرف على الأقل");
            return;
          }
          if (pw.next !== pw.confirm) {
            setOwnerErr("تأكيد كلمة السر الجديدة غير مطابق");
            return;
          }
          setOwnerErr("");
          pwMut.mutate();
        }}
      >
        <label className="block text-sm font-bold">
          كلمة السر الحالية
          <input {...FIELDS.changeOwnerPassword.currentPin} aria-label="كلمة السر الحالية للمالك" type="password" inputMode="numeric" className={inputCls} value={pw.current} onChange={(e) => setPw((s) => ({ ...s, current: e.target.value }))} />
        </label>
        <label className="block text-sm font-bold">
          كلمة السر الجديدة
          <input {...FIELDS.changeOwnerPassword.newPin} aria-label="كلمة السر الجديدة للمالك" type="password" inputMode="numeric" className={inputCls} value={pw.next} onChange={(e) => setPw((s) => ({ ...s, next: e.target.value }))} />
        </label>
        <label className="block text-sm font-bold">
          تأكيد كلمة السر الجديدة
          <input {...FIELDS.changeOwnerPassword.confirmPin} aria-label="تأكيد كلمة السر الجديدة للمالك" type="password" inputMode="numeric" className={inputCls} value={pw.confirm} onChange={(e) => setPw((s) => ({ ...s, confirm: e.target.value }))} />
        </label>
        <button type="submit" className={`${btnCls} sm:col-span-3`} disabled={pwMut.isPending}>
          تغيير كلمة السر على الخادم
        </button>
      </form>

      <SectionHead title="كود الوصول السري لإعداد كلمة السر" />
      <p className="mb-2 text-sm leading-6 text-[var(--dim)]">
        شاشة إعداد كلمة سر المالك مخفية تماماً عن كل الناس: لا تظهر في شاشة
        الدخول ولا في الإعداد الأول لأي نسخة. الطريقة الوحيدة لاستدعائها هي
        الضغط 5 مرات متتالية على اسم البرنامج في شاشة الدخول ثم إدخال كود
        الوصول السري الذي تضبطه أنت هنا بنفسك. الكود يُحفظ على الخادم
        مشفّراً، ولا يظهر في أي شاشة ولا رسالة ولا سجل — ولا يوجد أي كود
        افتراضي: قبل أن تضبط كودك بنفسك لا تظهر الشاشة لأحد بأي طريقة.
        ضبط الكود أو تغييره يتطلب كلمة سرك الحالية.
      </p>
      <p className="mb-2 text-sm font-bold">
        الحالة:{" "}
        {state.ownerAccessCodeSet
          ? "يوجد كود وصول سري مضبوط على الخادم (قيمته لا تظهر هنا أبداً)."
          : "لا يوجد كود وصول سري مضبوط بعد — شاشة إعداد كلمة السر لا يمكن أن تظهر لأحد الآن."}
      </p>
      <form
        className="grid gap-2 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (ac.code.length < 4) {
            setOwnerErr("كود الوصول السري 4 أحرف على الأقل");
            return;
          }
          if (ac.code !== ac.confirm) {
            setOwnerErr("تأكيد كود الوصول السري غير مطابق");
            return;
          }
          setOwnerErr("");
          acMut.mutate();
        }}
      >
        <label className="block text-sm font-bold">
          كلمة السر الحالية
          <input {...FIELDS.setOwnerAccessCode.currentPin} aria-label="كلمة السر الحالية لضبط كود الوصول" type="password" inputMode="numeric" className={inputCls} value={ac.current} onChange={(e) => setAc((s) => ({ ...s, current: e.target.value }))} />
        </label>
        <label className="block text-sm font-bold">
          كود الوصول السري الجديد
          <input {...FIELDS.setOwnerAccessCode.newCode} aria-label="كود الوصول السري الجديد" type="password" className={inputCls} value={ac.code} onChange={(e) => setAc((s) => ({ ...s, code: e.target.value }))} />
        </label>
        <label className="block text-sm font-bold">
          تأكيد كود الوصول السري
          <input {...FIELDS.setOwnerAccessCode.confirmCode} aria-label="تأكيد كود الوصول السري" type="password" className={inputCls} value={ac.confirm} onChange={(e) => setAc((s) => ({ ...s, confirm: e.target.value }))} />
        </label>
        <button type="submit" className={`${btnCls} sm:col-span-3`} disabled={acMut.isPending}>
          حفظ كود الوصول السري على الخادم
        </button>
      </form>
    </div>
  );
}

function AiTab({ user }: { user: SessionUser }) {
  const qc = useQueryClient();
  const chatsQ = useQuery({ queryKey: ["ai-chats"], queryFn: () => api.listAiChats({ sessionToken: user.sessionToken }) });
  const featsQ = useQuery({ queryKey: ["features"], queryFn: () => api.listFeatures({ sessionToken: user.sessionToken }) });
  const relQ = useQuery({ queryKey: ["releases"], queryFn: () => api.listReleases({ sessionToken: user.sessionToken }) });
  const [text, setText] = useState("");
  const [pub, setPub] = useState({ version: "", notes: "", graceDays: "7", price: "0" });
  const [note, setNote] = useState("");
  const [aiErr, setAiErr] = useState("");
  const invalidate = () => void qc.invalidateQueries();
  const chatMut = useMutation({
    mutationFn: async () => api.aiChat({ text, actor: user.name, sessionToken: user.sessionToken }),
    onSuccess: () => {
      setText("");
      invalidate();
    },
  });
  const draftMut = useMutation({
    mutationFn: async (v: { key: string; enabled: boolean }) =>
      api.setFeatureDraft({ key: v.key, enabled: v.enabled, sessionToken: user.sessionToken }),
    onSuccess: invalidate,
  });
  const applySelfMut = useMutation({
    mutationFn: async () => api.applyDraftToSelf({ actor: user.name, sessionToken: user.sessionToken }),
    onSuccess: () => {
      setNote("تم تطبيق المسودة على نسختك — جرّبها الآن قبل النشر.");
      invalidate();
    },
  });
  const pubMut = useMutation({
    mutationFn: async () =>
      api.publishRelease({
        version: pub.version,
        notes: pub.notes,
        graceDays: Number(pub.graceDays),
        price: Number(pub.price) || 0,
        actor: user.name,
        sessionToken: user.sessionToken,
      }),
    onSuccess: () => {
      setNote("تم نشر التحديث على الخادم. المشتركون سيرونه في نسخهم ويحدّثون بأنفسهم من زر «تحديث الآن من الإنترنت» — أنت لا تحدّث لهم.");
      setPub({ version: "", notes: "", graceDays: "7", price: "0" });
      invalidate();
    },
  });
  return (
    <div>
      <div className="mt-4 rounded-[var(--radius)] border border-teal-600/40 bg-teal-700/5 p-3 text-sm leading-6">
        <b>خانتك الخاصة يا {user.name}.</b> اؤمر المساعد بأي تعديل (تفعيل أو إيقاف قسم،
        تغيير اسم النشاط أو نوعه) فينفذه كمسودة على الخادم. جرّبه على نسختك أولاً،
        وعندما يعجبك اضغط «نشر التحديث» فيصل لكل المشتركين عبر الإنترنت ويحدّثون
        بأنفسهم. التحديثات المدفوعة أو انتهاء الاشتراك بعد المهلة يوقف نسختهم حتى
        يحدّثوا ويدفعوا — وهكذا تدخلك التحديثات دخلاً بجانب الاشتراك الشهري.
      </div>

      <SectionHead title="محادثة مساعد الذكاء الاصطناعي" />
      <div className="max-h-96 space-y-2 overflow-y-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3">
        {(chatsQ.data?.chats ?? []).map((c) => (
          <div key={c.id} className={`flex ${c.role === "user" ? "justify-start" : "justify-end"}`}>
            <p
              className={`max-w-[85%] whitespace-pre-wrap rounded-2xl px-3 py-2 text-sm leading-6 ${
                c.role === "user" ? "bg-[var(--bg)] border border-[var(--border)]" : "bg-teal-700 text-white"
              }`}
            >
              {c.text}
            </p>
          </div>
        ))}
        {(chatsQ.data?.chats ?? []).length === 0 && (
          <p className="text-sm text-[var(--dim)]">
            جرّب: «اوقف قسم الجرد» أو «فعّل تنبيهات الصلاحية» أو «غيّر اسم النشاط إلى …».
          </p>
        )}
      </div>
      <form
        className="mt-2 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!text.trim()) {
            setAiErr("اكتب الأمر أولاً");
            return;
          }
          setAiErr("");
          chatMut.mutate();
        }}
      >
        <input
          {...FIELDS.aiChat.text} aria-label="أمر لمساعد الذكاء الاصطناعي"
          className={inputCls}
          placeholder="اكتب الأمر… مثال: اوقف وضع البيع السريع"
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className={btnCls} disabled={chatMut.isPending}>
          {chatMut.isPending ? "جارٍ التنفيذ…" : "تنفيذ"}
        </button>
      </form>

      <SectionHead title="المميزات — الحالة الحالية والمسودة" />
      <div className="space-y-2">
        {(featsQ.data?.features ?? []).map((f) => {
          const draft = f.draftEnabled;
          const effective = draft ?? f.enabled;
          return (
            <div key={f.key} className="flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 text-sm">
              <span className="min-w-40 flex-1 font-bold">{f.label}</span>
              <span className="text-xs text-[var(--dim)]">
                الحالية: {f.enabled ? "مفعّلة" : "موقوفة"}
                {draft !== null && ` • المسودة: ${draft ? "مفعّلة" : "موقوفة"}`}
              </span>
              <button
                type="button"
                className={effective ? btnAmber : btnCls}
                disabled={draftMut.isPending}
                onClick={() => draftMut.mutate({ key: f.key, enabled: !effective })}
                aria-label={`${effective ? "إيقاف" : "تفعيل"} ${f.label} في المسودة`}
              >
                {effective ? "إيقاف في المسودة" : "تفعيل في المسودة"}
              </button>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={btnGhost} disabled={applySelfMut.isPending} onClick={() => applySelfMut.mutate()}>
          تجربة المسودة على نسختي أولاً
        </button>
      </div>

      <SectionHead title="نشر تحديث لباقي النسخ" />
      <form
        className="grid grid-cols-2 gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 sm:grid-cols-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!pub.version.trim()) {
            setAiErr("اكتب رقم الإصدار الجديد أولاً");
            return;
          }
          setAiErr("");
          pubMut.mutate();
        }}
      >
        <label className="text-sm font-bold">
          رقم الإصدار الجديد
          <input {...FIELDS.publishRelease.version} aria-label="رقم الإصدار الجديد" className={inputCls} placeholder="مثال: 1.1.0" value={pub.version} onChange={(e) => setPub((p) => ({ ...p, version: e.target.value }))} />
        </label>
        <label className="text-sm font-bold">
          مهلة التحديث (أيام)
          <input {...FIELDS.publishRelease.graceDays} aria-label="مهلة التحديث بالأيام" type="number" className={inputCls} value={pub.graceDays} onChange={(e) => setPub((p) => ({ ...p, graceDays: e.target.value }))} />
        </label>
        <label className="text-sm font-bold">
          سعر التحديث (0 = مشمول في الاشتراك)
          <input {...FIELDS.publishRelease.price} aria-label="سعر التحديث" type="number" className={inputCls} value={pub.price} onChange={(e) => setPub((p) => ({ ...p, price: e.target.value }))} />
        </label>
        <label className="text-sm font-bold">
          رسالة التحديث للمشتركين
          <input {...FIELDS.publishRelease.notes} aria-label="رسالة التحديث" className={inputCls} placeholder="ما الجديد في هذا الإصدار؟" value={pub.notes} onChange={(e) => setPub((p) => ({ ...p, notes: e.target.value }))} />
        </label>
        <button type="submit" className={`${btnAmber} col-span-2 sm:col-span-4`} disabled={pubMut.isPending}>
          تطبيق على باقي النسخ — نشر التحديث على الخادم
        </button>
      </form>
      {note && <p className="mt-2 rounded-lg bg-teal-700/10 px-3 py-2 text-sm font-bold text-teal-800 dark:text-teal-200">{note}</p>}
      {aiErr && <p className="mt-2 text-sm font-bold text-[#bc4440]">{aiErr}</p>}
      <p className="mt-2 text-sm leading-6 text-[var(--dim)]">
        بعد انتهاء المهلة تتوقف نسخة المشترك تلقائياً حتى يضغط «تحديث الآن» بنفسه
        (ويدفع سعر التحديث أو يجدد اشتراكه إن كان منتهياً). أنت تنشر مرة واحدة فقط
        من هنا، وهم من يحدّثون.
      </p>

      <SectionHead title="التحديثات المنشورة" />
      <div className="space-y-1">
        {(relQ.data?.releases ?? []).map((r) => (
          <p key={r.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
            <b>الإصدار {r.version}</b> — {r.notes || "بدون رسالة"} — مهلة {r.graceDays} يوم
            {r.price > 0 ? ` — السعر ${money(r.price)}` : " — مشمول في الاشتراك"} — نُشر {fmtTime(r.publishedAt)}
          </p>
        ))}
        {(relQ.data?.releases ?? []).length === 0 && <p className="text-sm text-[var(--dim)]">لا تحديثات منشورة بعد. الإصدار الحالي {relQ.data?.installedVersion}.</p>}
      </div>
    </div>
  );
}

function CreditTab({ user, state }: { user: SessionUser; state: State }) {
  const qc = useQueryClient();
  const creditQ = useQuery({ queryKey: ["credit-sales"], queryFn: () => api.listCreditSales({}) });
  const productsQ = useQuery({ queryKey: ["products"], queryFn: () => api.listProducts({}) });
  const peopleQ = useQuery({ queryKey: ["people"], queryFn: () => api.listPeople({}) });
  const [customerId, setCustomerId] = useState("");
  const [lines, setLines] = useState<CartLine[]>([]);
  const [pick, setPick] = useState("");
  const [down, setDown] = useState("");
  const [count, setCount] = useState("3");
  const [firstDue, setFirstDue] = useState("");
  const [interval, setIntervalDays] = useState("30");
  const [payEdits, setPayEdits] = useState<Record<number, string>>({});
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const invalidate = () => void qc.invalidateQueries();
  const products = productsQ.data?.products ?? [];
  const customers = peopleQ.data?.customers ?? [];
  const sales = creditQ.data?.sales ?? [];
  const linesTotal = lines.reduce((s, l) => s + l.product.salePrice * l.qty, 0);
  const defaultFirstDue = useMemo(() => {
    const d = new Date(`${state.today}T00:00:00`);
    d.setDate(d.getDate() + 30);
    return d.toISOString().slice(0, 10);
  }, [state.today]);

  const createMut = useMutation({
    mutationFn: async () => {
      const cust = customers.find((c) => c.id === Number(customerId));
      if (!cust) throw new Error("اختر العميل أولاً — البيع الآجل لعميل مسجل باسمه");
      return api.createCreditSale({
        customerId: cust.id,
        customerName: cust.name,
        downPayment: Number(down) || 0,
        installmentsCount: Number(count),
        firstDueDate: firstDue || defaultFirstDue,
        intervalDays: Number(interval) || 30,
        items: lines.map((l) => ({ productId: l.product.id, qty: l.qty })),
        actor: user.name,
      });
    },
    onSuccess: (r) => {
      setNote(`تم تسجيل البيع الآجل — الإجمالي ${money(r.total)} والمتبقي على العميل ${money(r.remaining)}.`);
      setLines([]);
      setDown("");
      setErr("");
      invalidate();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر تسجيل البيع الآجل"),
  });
  const payMut = useMutation({
    mutationFn: async (v: { id: number; amount: number }) =>
      api.recordCreditPayment({ creditSaleId: v.id, amount: v.amount, note: "", actor: user.name }),
    onSuccess: () => {
      setNote("تم تسجيل دفعة التحصيل وتوزيعها على الأقساط المستحقة أولاً.");
      setErr("");
      invalidate();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر تسجيل الدفعة"),
  });

  return (
    <div>
      <SectionHead title="أرصدة العملاء والمتأخرات" />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <StatCard label="إجمالي المتبقي على العملاء" value={money(creditQ.data?.totalOutstanding ?? 0)} accent />
        <StatCard label="متأخرات مستحقة التحصيل" value={money(creditQ.data?.totalOverdue ?? 0)} />
        <StatCard label="عمليات آجلة مفتوحة" value={fmt(sales.filter((s) => s.remaining > 0).length)} />
      </div>
      {(creditQ.data?.totalOverdue ?? 0) > 0 && (
        <div className="mt-3 space-y-1">
          {sales
            .filter((s) => s.overdueAmount > 0)
            .map((s) => (
              <p key={s.id} className="rounded-lg bg-[#a63d40]/10 px-3 py-2 text-sm font-bold text-[#a63d40] dark:text-red-300">
                تذكير تحصيل: {s.customerName} متأخر عليه {money(s.overdueAmount)} — أقرب قسط مستحق كان {s.nextDueDate}. تواصل معه للتحصيل.
              </p>
            ))}
        </div>
      )}

      <SectionHead title="بيع آجل / تقسيط جديد" />
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-sm font-bold">
            العميل (مسجل)
            <select aria-label="عميل البيع الآجل" className={inputCls} value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
              <option value="">اختر العميل</option>
              {customers.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
          <label className="text-sm font-bold">
            منتج
            <select aria-label="منتج البيع الآجل" className={inputCls} value={pick} onChange={(e) => setPick(e.target.value)}>
              <option value="">اختر منتجاً لإضافته</option>
              {products.map((p) => (
                <option key={p.id} value={p.id}>{p.name} — {money(p.salePrice)} (متاح {p.stock})</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className={btnGhost}
            disabled={!pick}
            onClick={() => {
              const p = products.find((x) => x.id === Number(pick));
              if (!p) return;
              setLines((ls) => {
                const ex = ls.find((l) => l.product.id === p.id);
                if (ex) return ls.map((l) => (l.product.id === p.id ? { ...l, qty: l.qty + 1 } : l));
                return [...ls, { product: p, qty: 1 }];
              });
            }}
          >
            إضافة المنتج
          </button>
        </div>
        {customers.length === 0 && (
          <p className="mt-2 text-sm font-bold text-amber-700 dark:text-amber-300">
            لا عملاء مسجلين بعد — أضف العميل أولاً من خانة «العملاء وسجلهم والموردون»، فالبيع الآجل يكون لعميل معروف باسمه.
          </p>
        )}
        {lines.length > 0 && (
          <div className="mt-3 space-y-2">
            {lines.map((l) => (
              <div key={l.product.id} className="flex flex-wrap items-center gap-2 border-b border-[var(--border)] pb-2 text-sm">
                <span className="min-w-32 flex-1 font-bold">{l.product.name}</span>
                <button type="button" aria-label={`إنقاص ${l.product.name}`} className={btnGhost} onClick={() => setLines((ls) => ls.map((x) => (x.product.id === l.product.id ? { ...x, qty: Math.max(1, x.qty - 1) } : x)))}>−</button>
                <span className="num w-8 text-center">{l.qty}</span>
                <button type="button" aria-label={`زيادة ${l.product.name}`} className={btnGhost} onClick={() => setLines((ls) => ls.map((x) => (x.product.id === l.product.id ? { ...x, qty: x.qty + 1 } : x)))}>+</button>
                <span className="num w-24">{money(l.product.salePrice * l.qty)}</span>
                <button type="button" aria-label={`حذف ${l.product.name}`} className="rounded-lg bg-[#a63d40] px-2 py-1 text-xs font-bold text-white" onClick={() => setLines((ls) => ls.filter((x) => x.product.id !== l.product.id))}>حذف</button>
              </div>
            ))}
          </div>
        )}
        <div className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-sm font-bold">
            دفعة مقدمة (ج.م)
            <input {...FIELDS.createCreditSale.downPayment} aria-label="الدفعة المقدمة" type="number" className={inputCls} value={down} onChange={(e) => setDown(e.target.value)} placeholder="0" />
          </label>
          <label className="text-sm font-bold">
            عدد الأقساط
            <input {...FIELDS.createCreditSale.installmentsCount} aria-label="عدد الأقساط" type="number" className={inputCls} value={count} onChange={(e) => setCount(e.target.value)} />
          </label>
          <label className="text-sm font-bold">
            أول قسط يستحق في
            <input {...FIELDS.createCreditSale.firstDueDate} aria-label="تاريخ أول قسط" type="date" className={inputCls} value={firstDue || defaultFirstDue} onChange={(e) => setFirstDue(e.target.value)} />
          </label>
          <label className="text-sm font-bold">
            كل قسط كل (يوم)
            <input {...FIELDS.createCreditSale.intervalDays} aria-label="الفاصل بين الأقساط بالأيام" type="number" className={inputCls} value={interval} onChange={(e) => setIntervalDays(e.target.value)} />
          </label>
        </div>
        <div className="num mt-3 text-sm">
          إجمالي البيع: <b>{money(linesTotal)}</b> — المتبقي للتقسيط:{" "}
          <b>{money(Math.max(0, linesTotal - (Number(down) || 0)))}</b>
        </div>
        <button
          type="button"
          className={`${btnCls} mt-3`}
          disabled={createMut.isPending || lines.length === 0}
          onClick={() => {
            if (!customerId) {
              setErr("اختر العميل أولاً");
              return;
            }
            setErr("");
            createMut.mutate();
          }}
        >
          تسجيل البيع الآجل وإنشاء جدول الأقساط
        </button>
        {note && <p className="mt-2 text-sm font-bold text-teal-700 dark:text-teal-300">{note}</p>}
        {err && <p className="mt-2 text-sm font-bold text-[#bc4440]">{err}</p>}
      </div>

      <SectionHead title="عمليات البيع الآجل وأقساطها" />
      <div className="space-y-2">
        {sales.map((s) => (
          <div key={s.id} className={`rounded-[var(--radius)] border p-4 ${s.overdueAmount > 0 ? "border-red-600/50 bg-red-600/5" : "border-[var(--border)] bg-[var(--surface)]"}`}>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
              <span className="font-black">{s.customerName}</span>
              <span>{s.date}</span>
              <span>الإجمالي: <b className="num">{money(s.total)}</b></span>
              <span>المدفوع: <b className="num">{money(s.paidTotal)}</b></span>
              <span>المتبقي: <b className="num">{money(s.remaining)}</b></span>
              {s.remaining <= 0 && <span className="rounded bg-teal-700/10 px-2 py-0.5 text-xs font-bold text-teal-700 dark:text-teal-300">مسددة بالكامل</span>}
              {s.overdueAmount > 0 && <span className="rounded bg-[#a63d40]/15 px-2 py-0.5 text-xs font-bold text-[#a63d40] dark:text-red-300">متأخر {money(s.overdueAmount)}</span>}
              {s.remaining > 0 && s.nextDueDate && <span>أقرب قسط: {s.nextDueDate}</span>}
            </div>
            <ul className="mt-2 space-y-1 border-t border-[var(--border)] pt-2 text-sm">
              {s.items.map((it, i) => (
                <li key={i} className="flex justify-between gap-2">
                  <span>{it.productName} × {it.qty}</span>
                  <span className="num">{money(it.salePrice * it.qty)}</span>
                </li>
              ))}
            </ul>
            {s.installments.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-1.5">
                {s.installments.map((inst, i) => (
                  <span
                    key={inst.id}
                    className={`rounded px-2 py-1 text-xs font-bold ${
                      inst.paidAmount >= inst.amount
                        ? "bg-teal-700/10 text-teal-700 dark:text-teal-300"
                        : inst.overdue
                          ? "bg-[#a63d40]/15 text-[#a63d40] dark:text-red-300"
                          : "bg-[var(--bg)] border border-[var(--border)]"
                    }`}
                  >
                    قسط {i + 1}: {money(inst.amount)} — {inst.dueDate}
                    {inst.paidAmount > 0 && inst.paidAmount < inst.amount ? ` (دُفع ${money(inst.paidAmount)})` : ""}
                    {inst.paidAmount >= inst.amount ? " ✓" : inst.overdue ? " — متأخر" : ""}
                  </span>
                ))}
              </div>
            )}
            {s.remaining > 0 && (
              <form
                className="mt-3 flex flex-wrap gap-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const amt = Number(payEdits[s.id]);
                  if (!(amt > 0)) {
                    setErr("اكتب مبلغ دفعة تحصيل صحيح");
                    return;
                  }
                  setErr("");
                  payMut.mutate({ id: s.id, amount: amt });
                }}
              >
                <input
                  {...FIELDS.recordCreditPayment.amount} aria-label={`مبلغ تحصيل من ${s.customerName}`}
                  type="number"
                  className={`${inputCls} max-w-[180px]`}
                  placeholder="مبلغ التحصيل"
                  value={payEdits[s.id] ?? ""}
                  onChange={(e) => setPayEdits((m) => ({ ...m, [s.id]: e.target.value }))}
                />
                <button type="submit" className={btnCls} disabled={payMut.isPending}>
                  تسجيل دفعة تحصيل
                </button>
              </form>
            )}
            {s.payments.length > 0 && (
              <div className="mt-2 space-y-1 text-xs text-[var(--dim)]">
                {s.payments.slice(0, 5).map((p) => (
                  <p key={p.id}>
                    دفعة {money(p.amount)} في {p.date} — {p.note || "تحصيل"} — سجّلها {p.createdBy}
                  </p>
                ))}
              </div>
            )}
          </div>
        ))}
        {sales.length === 0 && <p className="text-sm text-[var(--dim)]">لا عمليات بيع آجل بعد.</p>}
      </div>
    </div>
  );
}

function BranchesTab({ user }: { user: SessionUser }) {
  const qc = useQueryClient();
  const branchesQ = useQuery({ queryKey: ["branches"], queryFn: () => api.listBranches({}) });
  const productsQ = useQuery({ queryKey: ["products"], queryFn: () => api.listProducts({}) });
  const [branchName, setBranchName] = useState("");
  const [selectedBranch, setSelectedBranch] = useState<number | null>(null);
  const [tProduct, setTProduct] = useState("");
  const [tBranch, setTBranch] = useState("");
  const [tDir, setTDir] = useState<"to_branch" | "from_branch">("to_branch");
  const [tQty, setTQty] = useState("1");
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const invalidate = () => void qc.invalidateQueries();
  const branches = branchesQ.data?.branches ?? [];
  const stockRows = branchesQ.data?.stock ?? [];
  const transfers = branchesQ.data?.transfers ?? [];
  const products = productsQ.data?.products ?? [];
  const effBranch = selectedBranch ?? branches[0]?.id ?? null;
  const branchQty = (branchId: number, productId: number) =>
    stockRows.find((s) => s.branchId === branchId && s.productId === productId)?.qty ?? 0;

  const addBranchMut = useMutation({
    mutationFn: async () => api.addBranch({ name: branchName, actor: user.name }),
    onSuccess: () => {
      setBranchName("");
      setNote("تمت إضافة الفرع.");
      invalidate();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر إضافة الفرع"),
  });
  const transferMut = useMutation({
    mutationFn: async () =>
      api.createTransfer({
        productId: Number(tProduct),
        qty: Number(tQty),
        branchId: Number(tBranch),
        direction: tDir,
        actor: user.name,
      }),
    onSuccess: () => {
      setNote("تم إنشاء التحويل — الكمية خرجت من المصدر وتنتظر الاستلام في الجهة الأخرى.");
      setErr("");
      invalidate();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر التحويل"),
  });
  const receiveMut = useMutation({
    mutationFn: async (id: number) => api.receiveTransfer({ transferId: id, actor: user.name }),
    onSuccess: () => {
      setNote("تم استلام التحويل ودخلت الكمية مخزون الجهة المستلمة.");
      invalidate();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر الاستلام"),
  });

  return (
    <div>
      <SectionHead title="الفروع" />
      <p className="-mt-2 mb-3 text-sm leading-6 text-[var(--dim)]">
        المخزون العام هو مخزون هذا المكان الرئيسي. أنشئ فروعاً، وحوّل منتجات بين
        المخزون العام وأي فرع، والاستلام يؤكد وصول الكمية للجهة الأخرى.
      </p>
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!branchName.trim()) {
            setErr("اكتب اسم الفرع أولاً");
            return;
          }
          setErr("");
          addBranchMut.mutate();
        }}
      >
        <input {...FIELDS.addBranch.name} aria-label="اسم الفرع الجديد" className={`${inputCls} max-w-xs`} placeholder="اسم الفرع الجديد" value={branchName} onChange={(e) => setBranchName(e.target.value)} />
        <button type="submit" className={btnCls} disabled={addBranchMut.isPending}>إضافة فرع</button>
      </form>
      <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="اختيار الفرع">
        {branches.map((b) => (
          <button
            key={b.id}
            type="button"
            aria-pressed={effBranch === b.id}
            onClick={() => setSelectedBranch(b.id)}
            className={`rounded-lg px-3 py-2 text-sm font-bold ${
              effBranch === b.id ? "bg-[#0f766e] text-white" : "border border-[var(--border)] bg-[var(--surface)]"
            }`}
          >
            فرع: {b.name}
          </button>
        ))}
        {branches.length === 0 && <p className="text-sm text-[var(--dim)]">لا فروع بعد — أضف أول فرع من النموذج بالأعلى.</p>}
      </div>

      {effBranch && (
        <>
          <SectionHead title="مخزون الفرع والمخزون العام" />
          <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="border-b border-[var(--border)] text-right text-xs text-[var(--dim)]">
                  <th className="p-2">المنتج</th>
                  <th className="p-2">المخزون العام</th>
                  <th className="p-2">مخزون الفرع</th>
                </tr>
              </thead>
              <tbody>
                {products.map((p) => (
                  <tr key={p.id} className="border-b border-[var(--border)] last:border-0">
                    <td className="p-2 font-bold">{p.name}</td>
                    <td className="num p-2">{p.stock}</td>
                    <td className="num p-2">{branchQty(effBranch, p.id)}</td>
                  </tr>
                ))}
                {products.length === 0 && (
                  <tr><td className="p-3 text-[var(--dim)]" colSpan={3}>لا منتجات بعد.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      <SectionHead title="تحويل جديد" />
      <form
        className="grid grid-cols-2 gap-2 rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 sm:grid-cols-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!tProduct) {
            setErr("اختر المنتج المراد تحويله");
            return;
          }
          if (!tBranch) {
            setErr("اختر الفرع");
            return;
          }
          if (!(Number(tQty) > 0)) {
            setErr("اكتب كمية صحيحة أكبر من صفر");
            return;
          }
          setErr("");
          transferMut.mutate();
        }}
      >
        <label className="text-sm font-bold">
          المنتج
          <select aria-label="منتج التحويل" className={inputCls} value={tProduct} onChange={(e) => setTProduct(e.target.value)}>
            <option value="">اختر منتجاً</option>
            {products.map((p) => (
              <option key={p.id} value={p.id}>{p.name} (عام: {p.stock})</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-bold">
          الفرع
          <select aria-label="فرع التحويل" className={inputCls} value={tBranch} onChange={(e) => setTBranch(e.target.value)}>
            <option value="">اختر فرعاً</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>{b.name}</option>
            ))}
          </select>
        </label>
        <label className="text-sm font-bold">
          الاتجاه
          <select aria-label="اتجاه التحويل" className={inputCls} value={tDir} onChange={(e) => setTDir(e.target.value as "to_branch" | "from_branch")}>
            <option value="to_branch">من المخزون العام إلى الفرع</option>
            <option value="from_branch">من الفرع إلى المخزون العام</option>
          </select>
        </label>
        <label className="text-sm font-bold">
          الكمية
          <input {...FIELDS.createTransfer.qty} aria-label="كمية التحويل" type="number" className={inputCls} value={tQty} onChange={(e) => setTQty(e.target.value)} />
        </label>
        <div className="flex items-end">
          <button type="submit" className={btnCls} disabled={transferMut.isPending}>إنشاء التحويل</button>
        </div>
      </form>
      {note && <p className="mt-2 text-sm font-bold text-teal-700 dark:text-teal-300">{note}</p>}
      {err && <p className="mt-2 text-sm font-bold text-[#bc4440]">{err}</p>}

      <SectionHead title="سجل التحويلات والاستلام" />
      <div className="space-y-1">
        {transfers.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
            <span className="font-bold">{t.productName} × {t.qty}</span>
            <span>
              {t.direction === "to_branch" ? `المخزون العام ← فرع ${t.branchName}` : `فرع ${t.branchName} ← المخزون العام`}
            </span>
            <span className="text-[var(--dim)]">{t.date} — بواسطة {t.createdBy}</span>
            <span className={`rounded px-2 py-0.5 text-xs font-bold ${t.status === "received" ? "bg-teal-700/10 text-teal-700 dark:text-teal-300" : "bg-[#b98a2f]/15 text-amber-700 dark:text-amber-300"}`}>
              {t.status === "received" ? "تم الاستلام" : "في الطريق — بانتظار الاستلام"}
            </span>
            {t.status === "pending" && (
              <button type="button" className={btnCls} disabled={receiveMut.isPending} onClick={() => receiveMut.mutate(t.id)}>
                تأكيد الاستلام
              </button>
            )}
          </div>
        ))}
        {transfers.length === 0 && <p className="text-sm text-[var(--dim)]">لا تحويلات بعد.</p>}
      </div>
    </div>
  );
}

const PRIORITY_LABEL: Record<string, string> = {
  high: "أولوية عالية",
  medium: "أولوية متوسطة",
  low: "أولوية منخفضة",
};

function TeamTab({ user, state }: { user: SessionUser; state: State }) {
  const qc = useQueryClient();
  const isManager = user.role === "manager";
  const today = state.today;
  const monthFrom = `${today.slice(0, 8)}01`;
  const usersQ = useQuery({ queryKey: ["users-all"], queryFn: () => api.listUsers({}) });
  const attQ = useQuery({
    queryKey: ["attendance", monthFrom, today],
    queryFn: () => api.listAttendance({ from: monthFrom, to: today }),
    enabled: !!today,
  });
  const tasksQ = useQuery({ queryKey: ["tasks"], queryFn: () => api.listTasks({}) });
  const [nu, setNu] = useState({ name: "", pin: "", role: "cashier" as "manager" | "cashier" });
  const [pinEdits, setPinEdits] = useState<Record<number, string>>({});
  const [salaryEdits, setSalaryEdits] = useState<Record<number, string>>({});
  const [renameEdits, setRenameEdits] = useState<Record<number, string>>({});
  const [taskForm, setTaskForm] = useState({ title: "", assignee: "", priority: "medium" as "high" | "medium" | "low" });
  const [note, setNote] = useState("");
  const [err, setErr] = useState("");
  const invalidate = () => void qc.invalidateQueries();

  const addUserMut = useMutation({
    mutationFn: async () => api.addUser({ ...nu, actor: user.name }),
    onSuccess: () => {
      setNu({ name: "", pin: "", role: "cashier" });
      setNote("تمت إضافة المستخدم وسيظهر اسمه في شاشة الدخول فوراً.");
      invalidate();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر الإضافة"),
  });
  const pinMut = useMutation({
    mutationFn: async (v: { userId: number; newPin: string }) =>
      api.updateUserPin({ userId: v.userId, newPin: v.newPin, actor: user.name }),
    onSuccess: () => {
      setNote("تم تغيير الرقم السري.");
      invalidate();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر تغيير الرقم السري"),
  });
  const activeMut = useMutation({
    mutationFn: async (v: { userId: number; active: boolean }) =>
      api.setUserActive({ userId: v.userId, active: v.active, actor: user.name }),
    onSuccess: invalidate,
  });
  const salaryMut = useMutation({
    mutationFn: async (v: { userId: number; salary: number }) =>
      api.setUserSalary({ userId: v.userId, salary: v.salary, actor: user.name }),
    onSuccess: () => {
      setNote("تم حفظ المرتب الشهري.");
      invalidate();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر حفظ المرتب"),
  });
  const renameMut = useMutation({
    mutationFn: async (v: { userId: number; newName: string }) =>
      api.renameCashier({ userId: v.userId, newName: v.newName, actor: user.name }),
    onSuccess: () => {
      setNote("تمت تسمية الكاشير باسم صاحب الوردية.");
      invalidate();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر التسمية"),
  });
  const checkInMut = useMutation({
    mutationFn: async () => api.checkIn({ userId: user.id, userName: user.name }),
    onSuccess: () => {
      setNote("تم تسجيل حضورك اليوم.");
      setErr("");
      invalidate();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر تسجيل الحضور"),
  });
  const checkOutMut = useMutation({
    mutationFn: async () => api.checkOut({ userId: user.id, userName: user.name }),
    onSuccess: () => {
      setNote("تم تسجيل انصرافك اليوم.");
      setErr("");
      invalidate();
    },
    onError: (e) => setErr(e instanceof Error ? e.message : "تعذر تسجيل الانصراف"),
  });
  const taskMut = useMutation({
    mutationFn: async () =>
      api.addTask({ title: taskForm.title, assignee: taskForm.assignee, priority: taskForm.priority, actor: user.name }),
    onSuccess: () => {
      setTaskForm({ title: "", assignee: "", priority: "medium" });
      invalidate();
    },
  });
  const taskStatusMut = useMutation({
    mutationFn: async (v: { id: number; status: "open" | "done" }) =>
      api.setTaskStatus({ id: v.id, status: v.status, actor: user.name }),
    onSuccess: invalidate,
  });

  const allUsers = usersQ.data?.users ?? [];
  const shopUsers = allUsers.filter((u) => u.role !== "owner");
  const entries = attQ.data?.entries ?? [];
  const myToday = entries.find((e) => e.userId === user.id && e.date === today);
  const daysPresent = (uid: number) =>
    entries.filter((e) => e.userId === uid && e.checkInAt).length;
  const tasks = tasksQ.data?.tasks ?? [];
  const visibleTasks = isManager ? tasks : tasks.filter((t) => !t.assignee || t.assignee === user.name);
  const openTasks = visibleTasks.filter((t) => t.status === "open");
  const doneTasks = visibleTasks.filter((t) => t.status === "done");

  return (
    <div>
      <SectionHead title="حسابات الدخول — فريق العمل" />
      <p className="-mt-2 mb-3 text-sm leading-6 text-[var(--dim)]">
        {isManager
          ? "هنا فريقك كله: الكاشير (أصحاب الورديات) وأي مدير مساعد. تدير حساباتهم وأرقامهم السرية ومرتباتهم — وصلاحيات مالك البرنامج (الاشتراكات ونشر التحديثات ومساعده الذكي) ليست هنا، فهي منطقته المنفصلة."
          : "فريق العمل الذي تعمل معه. حسابات الدخول وأرقامها السرية يديرها مدير المكان من هنا."}
      </p>
      <div className="space-y-2">
        {shopUsers.map((u) => (
          <div key={u.id} className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-3 text-sm">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="font-black">{u.shiftName && u.role === "cashier" ? u.shiftName : u.name}</span>
              <span className="rounded bg-teal-700/10 px-2 py-0.5 text-[11px] font-bold text-teal-700 dark:text-teal-300">
                {ROLE_LABEL[u.role] ?? u.role}
              </span>
              {u.shiftName && u.role === "cashier" && u.name !== u.shiftName && <span className="text-[var(--dim)]">الاسم الأساسي: {u.name}</span>}
              <span>المرتب الشهري: <b className="num">{money(u.monthlySalary)}</b></span>
              <span className={u.active ? "text-teal-700 dark:text-teal-300 font-bold" : "text-[#bc4440] font-bold"}>
                {u.active ? "حساب مفعّل — يظهر في شاشة الدخول" : "حساب موقوف — لا يظهر في الدخول"}
              </span>
            </div>
            {isManager && (
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="text-xs font-bold">
                  رقم سري جديد
                  <input
                    {...FIELDS.updateUserPin.newPin} aria-label={`رقم سري جديد لـ ${u.name}`}
                    type="password"
                    inputMode="numeric"
                    className={`${inputCls} max-w-[150px]`}
                    value={pinEdits[u.id] ?? ""}
                    onChange={(e) => setPinEdits((m) => ({ ...m, [u.id]: e.target.value }))}
                  />
                </label>
                <button
                  type="button"
                  className={btnGhost}
                  disabled={!(pinEdits[u.id] ?? "").trim() || pinMut.isPending}
                  onClick={() => pinMut.mutate({ userId: u.id, newPin: pinEdits[u.id] ?? "" })}
                >
                  تغيير الرقم السري
                </button>
                <label className="text-xs font-bold">
                  المرتب الشهري (ج.م)
                  <input
                    {...FIELDS.setUserSalary.salary} aria-label={`مرتب ${u.name} الشهري`}
                    type="number"
                    className={`${inputCls} max-w-[130px]`}
                    placeholder={String(u.monthlySalary)}
                    value={salaryEdits[u.id] ?? ""}
                    onChange={(e) => setSalaryEdits((m) => ({ ...m, [u.id]: e.target.value }))}
                  />
                </label>
                <button
                  type="button"
                  className={btnGhost}
                  disabled={!(salaryEdits[u.id] ?? "").trim() || salaryMut.isPending}
                  onClick={() => salaryMut.mutate({ userId: u.id, salary: Number(salaryEdits[u.id]) || 0 })}
                >
                  حفظ المرتب
                </button>
                {u.role === "cashier" && (
                  <>
                    <label className="text-xs font-bold">
                      اسم صاحب الوردية
                      <input
                        {...FIELDS.renameCashier.newName} aria-label={`اسم وردية ${u.name}`}
                        className={`${inputCls} max-w-[160px]`}
                        value={renameEdits[u.id] ?? ""}
                        onChange={(e) => setRenameEdits((m) => ({ ...m, [u.id]: e.target.value }))}
                      />
                    </label>
                    <button
                      type="button"
                      className={btnGhost}
                      disabled={!(renameEdits[u.id] ?? "").trim() || renameMut.isPending}
                      onClick={() => renameMut.mutate({ userId: u.id, newName: renameEdits[u.id] ?? "" })}
                    >
                      تسمية الوردية
                    </button>
                  </>
                )}
                <button
                  type="button"
                  className={btnGhost}
                  disabled={activeMut.isPending}
                  onClick={() => activeMut.mutate({ userId: u.id, active: !u.active })}
                >
                  {u.active ? "إيقاف الحساب" : "تفعيل الحساب"}
                </button>
              </div>
            )}
          </div>
        ))}
        {shopUsers.length === 0 && <p className="text-sm text-[var(--dim)]">لا موظفين مسجلين بعد.</p>}
      </div>

      {isManager && (
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!nu.name.trim()) {
              setErr("اكتب اسم الموظف الجديد أولاً");
              return;
            }
            if (nu.pin.length < 4) {
              setErr("الرقم السري 4 أرقام على الأقل");
              return;
            }
            setErr("");
            addUserMut.mutate();
          }}
        >
          <input {...FIELDS.addUser.name} aria-label="اسم الموظف الجديد" className={`${inputCls} max-w-xs`} placeholder="اسم الكاشير / الموظف الجديد" value={nu.name} onChange={(e) => setNu((s) => ({ ...s, name: e.target.value }))} />
          <input {...FIELDS.addUser.pin} aria-label="الرقم السري للموظف الجديد" type="password" inputMode="numeric" className={`${inputCls} max-w-[160px]`} placeholder="رقم سري (4+)" value={nu.pin} onChange={(e) => setNu((s) => ({ ...s, pin: e.target.value }))} />
          <select aria-label="دور الموظف الجديد" className={`${inputCls} max-w-[170px]`} value={nu.role} onChange={(e) => setNu((s) => ({ ...s, role: e.target.value as "manager" | "cashier" }))}>
            <option value="cashier">كاشير — أمين صندوق</option>
            <option value="manager">مدير مكان — مشغّل مسؤول</option>
          </select>
          <button type="submit" className={btnCls} disabled={addUserMut.isPending}>إضافة للفريق</button>
        </form>
      )}
      {note && <p className="mt-2 text-sm font-bold text-teal-700 dark:text-teal-300">{note}</p>}
      {err && <p className="mt-2 text-sm font-bold text-[#bc4440]">{err}</p>}

      <SectionHead title="الحضور والانصراف" />
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span>
            حالتك اليوم:{" "}
            <b>
              {!myToday?.checkInAt
                ? "لم تسجل حضوراً بعد"
                : myToday.checkOutAt
                  ? `حضرت ${fmtTime(myToday.checkInAt)} وانصرفت ${fmtTime(myToday.checkOutAt)}`
                  : `حاضر من ${fmtTime(myToday.checkInAt)}`}
            </b>
          </span>
          <button type="button" className={btnCls} disabled={checkInMut.isPending || !!myToday?.checkInAt} onClick={() => checkInMut.mutate()}>
            تسجيل حضوري
          </button>
          <button type="button" className={btnGhost} disabled={checkOutMut.isPending || !myToday?.checkInAt || !!myToday?.checkOutAt} onClick={() => checkOutMut.mutate()}>
            تسجيل انصرافي
          </button>
        </div>
        <div className="mt-3 space-y-1">
          {entries
            .filter((e) => e.date === today)
            .map((e) => (
              <p key={e.id} className="rounded-lg bg-[var(--bg)] px-3 py-2 text-sm">
                <b>{e.userName}</b> — حضور: {e.checkInAt ? fmtTime(e.checkInAt) : "—"} — انصراف: {e.checkOutAt ? fmtTime(e.checkOutAt) : "لم ينصرف بعد"}
              </p>
            ))}
          {entries.filter((e) => e.date === today).length === 0 && (
            <p className="text-sm text-[var(--dim)]">لا حضور مسجل اليوم بعد.</p>
          )}
        </div>
      </div>

      <SectionHead title="الرواتب وحضور هذا الشهر" />
      <div className="overflow-x-auto rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)]">
        <table className="w-full min-w-[520px] text-sm">
          <thead>
            <tr className="border-b border-[var(--border)] text-right text-xs text-[var(--dim)]">
              <th className="p-2">الموظف</th>
              <th className="p-2">الدور</th>
              <th className="p-2">أيام الحضور هذا الشهر</th>
              <th className="p-2">المرتب الشهري</th>
            </tr>
          </thead>
          <tbody>
            {(attQ.data?.employees ?? []).map((e) => (
              <tr key={e.id} className="border-b border-[var(--border)] last:border-0">
                <td className="p-2 font-bold">{e.name}</td>
                <td className="p-2">{ROLE_LABEL[e.role] ?? e.role}</td>
                <td className="num p-2">{daysPresent(e.id)} يوم</td>
                <td className="num p-2">{money(e.monthlySalary)}</td>
              </tr>
            ))}
            {(attQ.data?.employees ?? []).length === 0 && (
              <tr><td className="p-3 text-[var(--dim)]" colSpan={4}>لا موظفين بعد.</td></tr>
            )}
          </tbody>
        </table>
      </div>
      <p className="mt-1 text-xs text-[var(--dim)]">
        إجمالي مرتبات الفريق الشهري: <b className="num">{money((attQ.data?.employees ?? []).reduce((s, e) => s + e.monthlySalary, 0))}</b>
      </p>

      <SectionHead title="لوحة مهام الفريق وأولوياتها" />
      {isManager && (
        <form
          className="mb-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!taskForm.title.trim()) {
              setErr("اكتب عنوان المهمة أولاً");
              return;
            }
            setErr("");
            taskMut.mutate();
          }}
        >
          <input {...FIELDS.addTask.title} aria-label="عنوان المهمة" className={`${inputCls} max-w-md flex-1`} placeholder="مهمة جديدة للفريق…" value={taskForm.title} onChange={(e) => setTaskForm((s) => ({ ...s, title: e.target.value }))} />
          <select aria-label="المسؤول عن المهمة" className={`${inputCls} max-w-[180px]`} value={taskForm.assignee} onChange={(e) => setTaskForm((s) => ({ ...s, assignee: e.target.value }))}>
            <option value="">الفريق كله</option>
            {shopUsers.map((u) => (
              <option key={u.id} value={u.shiftName && u.role === "cashier" ? u.shiftName : u.name}>
                {u.shiftName && u.role === "cashier" ? u.shiftName : u.name}
              </option>
            ))}
          </select>
          <select aria-label="أولوية المهمة" className={`${inputCls} max-w-[160px]`} value={taskForm.priority} onChange={(e) => setTaskForm((s) => ({ ...s, priority: e.target.value as "high" | "medium" | "low" }))}>
            <option value="high">أولوية عالية</option>
            <option value="medium">أولوية متوسطة</option>
            <option value="low">أولوية منخفضة</option>
          </select>
          <button type="submit" className={btnCls} disabled={taskMut.isPending}>إضافة مهمة</button>
        </form>
      )}
      <div className="space-y-1">
        {openTasks.map((t) => (
          <div key={t.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
            <span className={`rounded px-2 py-0.5 text-[11px] font-bold text-white ${t.priority === "high" ? "bg-[#a63d40]" : t.priority === "medium" ? "bg-[#b98a2f]" : "bg-slate-500"}`}>
              {PRIORITY_LABEL[t.priority] ?? t.priority}
            </span>
            <span className="font-bold">{t.title}</span>
            <span className="text-[var(--dim)]">{t.assignee ? `المسؤول: ${t.assignee}` : "الفريق كله"} — أضافها {t.createdBy}</span>
            <button type="button" className={btnGhost} disabled={taskStatusMut.isPending} onClick={() => taskStatusMut.mutate({ id: t.id, status: "done" })}>
              تمت المهمة
            </button>
          </div>
        ))}
        {openTasks.length === 0 && <p className="text-sm text-[var(--dim)]">لا مهام مفتوحة — الفريق متابع لكل شيء.</p>}
        {doneTasks.slice(0, 10).map((t) => (
          <div key={t.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm opacity-70">
            <span className="rounded bg-teal-700/10 px-2 py-0.5 text-[11px] font-bold text-teal-700 dark:text-teal-300">منجزة</span>
            <span className="line-through">{t.title}</span>
            <span className="text-[var(--dim)]">{t.assignee || "الفريق كله"}</span>
            {isManager && (
              <button type="button" className={btnGhost} disabled={taskStatusMut.isPending} onClick={() => taskStatusMut.mutate({ id: t.id, status: "open" })}>
                إعادة فتح
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

function SettingsTab({ user, state }: { user: SessionUser; state: State }) {
  const qc = useQueryClient();
  const actQ = useQuery({ queryKey: ["activity"], queryFn: () => api.listActivity({}) });
  const backupQ = useQuery({ queryKey: ["backup"], queryFn: () => api.getBackupStatus({}) });
  const [nu, setNu] = useState({ name: "", pin: "", role: "cashier" as "manager" | "cashier" });
  const [rename, setRename] = useState({ userId: "", newName: "" });
  const [vatInput, setVatInput] = useState("");
  const savedCustom = !isBuiltInType(state.businessType);
  const [btSel, setBtSel] = useState(savedCustom ? "أخرى" : normalizeBizType(state.businessType));
  const [btCustom, setBtCustom] = useState(savedCustom ? state.businessType : "");
  const [cp, setCp] = useState({
    warranty: state.customProfile.warranty,
    expiry: state.customProfile.expiry,
    activeIngredient: state.customProfile.activeIngredient,
    health: state.customProfile.health,
    variantLabel: state.customProfile.variantLabel,
    d1: state.customProfile.details[0] ?? "",
    d2: state.customProfile.details[1] ?? "",
    d3: state.customProfile.details[2] ?? "",
    categoriesText: state.customProfile.categories.join("\n"),
  });
  const [note, setNote] = useState("");
  const [settingsErr, setSettingsErr] = useState("");
  const invalidate = () => void qc.invalidateQueries();
  const addUserMut = useMutation({
    mutationFn: async () => api.addUser({ ...nu, actor: user.name }),
    onSuccess: () => {
      setNu({ name: "", pin: "", role: "cashier" });
      setNote("تمت إضافة المستخدم.");
      invalidate();
    },
  });
  const renameMut = useMutation({
    mutationFn: async () =>
      api.renameCashier({ userId: Number(rename.userId), newName: rename.newName, actor: user.name }),
    onSuccess: () => {
      setNote("تمت التسمية، وانتقلت فواتير الكاشير القديمة للاسم الجديد.");
      setRename({ userId: "", newName: "" });
      invalidate();
    },
  });
  const backupMut = useMutation({
    mutationFn: async () => {
      const r = await api.exportAll({});
      downloadFile(`backup-${state.today}.json`, r.json, "application/json");
      return api.markBackupDone({ actor: user.name });
    },
    onSuccess: invalidate,
  });
  const vatMut = useMutation({
    mutationFn: async () => api.setVatRate({ rate: Number(vatInput) || 0, actor: user.name }),
    onSuccess: () => {
      setNote("تم حفظ نسبة ضريبة القيمة المضافة وستُطبق على الفواتير الجديدة.");
      setVatInput("");
      invalidate();
    },
    onError: (e) => setSettingsErr(e instanceof Error ? e.message : "تعذر حفظ الضريبة"),
  });
  const btFinal =
    btSel === "أخرى" ? (btCustom.trim() ? btCustom.trim() : "أخرى") : btSel;
  const btMut = useMutation({
    mutationFn: async () =>
      api.setBusinessType({
        sessionToken: user.sessionToken,
        businessType: btFinal,
      }),
    onSuccess: () => {
      setNote("تم حفظ نوع النشاط — أعد فتح الخانات لترى خانات نشاطك الجديد. لم يُحذف أي بيانات؛ خانات الأنشطة الأخرى مخفية فقط وتعود كما هي إن رجعت لنوعها.");
      invalidate();
    },
    onError: (e) => setSettingsErr(e instanceof Error ? e.message : "تعذر حفظ نوع النشاط"),
  });
  const cpMut = useMutation({
    mutationFn: async () =>
      api.setCustomProfile({
        sessionToken: user.sessionToken,
        warranty: cp.warranty,
        expiry: cp.expiry,
        activeIngredient: cp.activeIngredient,
        health: cp.health,
        variantLabel: cp.variantLabel.trim(),
        details: [cp.d1, cp.d2, cp.d3],
        categoriesText: cp.categoriesText,
      }),
    onSuccess: () => {
      setNote("تم حفظ حقول نشاطك — أعد فتح الخانات لتراها مطبقة على منتجاتك ومبيعاتك.");
      invalidate();
    },
    onError: (e) => setSettingsErr(e instanceof Error ? e.message : "تعذر حفظ حقول النشاط"),
  });
  const cashiers = state.users.filter((u) => u.role === "cashier");
  return (
    <div>
      <SectionHead title="معلومات النسخة" />
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-sm leading-7">
        <div>إصدار البرنامج على هذه النسخة: <b className="num">{state.installedVersion}</b></div>
        <div>
          النسخة الاحتياطية اليوم:{" "}
          <b>{backupQ.data?.backupDoneToday ? "تمت اليوم" : "لم تُعمل بعد اليوم"}</b>
        </div>
        <button type="button" className={`${btnCls} mt-2`} disabled={backupMut.isPending} onClick={() => backupMut.mutate()}>
          تنزيل نسخة احتياطية كاملة (JSON)
        </button>
        <p className="mt-1 text-xs text-[var(--dim)]">
          البيانات محفوظة على الخادم أصلاً؛ النسخة الاحتياطية نسخة إضافية عندك للأمان.
          نوع النشاط تختاره أنت بنفسك من الخانة التالية بما يناسب شغلك.
        </p>
      </div>

      <SectionHead title="نوع نشاطك — اختر شغلك" />
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-sm">
        <p className="leading-6">
          القائمة مرتبة بعناوين رئيسية، وكل عنوان تحته أنواعه الفرعية — وكل
          نوع فرعي بحاجته التفصيلية: مطعم السمك فواتيره فيها نوع السمك وسعر
          الكيلو ووزن السمكة وطريقة الطهي والسلطات، ونشاط الملابس فيه البراند
          والمقاس واللون والموسم، ومصنع الأسمدة فيه التركيز والعبوة والطن وخط
          الإنتاج. اختر نوع شغلك وسيتظبط البرنامج كله عليه، وإن لم تجد نشاطك
          اختر «نشاط آخر» واكتبه بنفسك واضبط حقوله من الخانة التالية.
        </p>
        <form
          className="mt-3 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (btSel === "أخرى" && btCustom.trim().length === 1) {
              setSettingsErr("اكتب اسم نشاطك كاملاً (حرفان على الأقل) أو اتركه فارغاً لنشاط عام");
              return;
            }
            setSettingsErr("");
            btMut.mutate();
          }}
        >
          <label className="block text-sm font-bold">
            نوع النشاط
            <select {...FIELDS.setBusinessType.businessType} aria-label="نوع النشاط" className={inputCls} value={btSel} onChange={(e) => setBtSel(e.target.value)}>
              <BusinessTypeOptions />
            </select>
          </label>
          {btSel === "أخرى" && (
            <label className="block text-sm font-bold">
              اسم نشاطك — اكتبه بنفسك
              <input {...FIELDS.setBusinessType.businessType} aria-label="اسم النشاط الخاص" className={inputCls} value={btCustom} onChange={(e) => setBtCustom(e.target.value)} placeholder="مثال: نشاط عصافير وزينة" />
            </label>
          )}
          <button type="submit" className={btnCls} disabled={btMut.isPending || btFinal === state.businessType}>
            حفظ نوع النشاط
          </button>
        </form>
        <p className="mt-2 rounded-lg bg-teal-700/10 px-3 py-2 text-sm font-bold leading-6">
          {btSel === "أخرى"
            ? btCustom.trim()
              ? "بعد الحفظ، اضبط حقول نشاطك وأقسامه بنفسك من خانة «حقول نشاطي» — وستظهر في منتجاتك ومبيعاتك فوراً."
              : bizProfile("أخرى").tagline
            : bizProfile(btSel).tagline}
        </p>
      </div>

      {savedCustom && (
        <>
          <SectionHead title="حقول نشاطي" />
          <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-sm">
            <p className="leading-6">
              نشاطك كتبته بنفسك، فاضبط حقوله بنفسك: فعّل ما يناسب شغلك فقط،
              وسمِّ حقول التفاصيل كما تسميها في نشاطك (مقاس، لون، براند،
              تركيز، خط إنتاج…) واكتب أقسامه الجاهزة.
            </p>
            <form
              className="mt-3 space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                setSettingsErr("");
                cpMut.mutate();
              }}
            >
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {(
                  [
                    ["warranty", "الضمان ومتابعته بعد البيع"],
                    ["expiry", "تنبيهات تاريخ انتهاء الصلاحية"],
                    ["activeIngredient", "المادة الفعالة والبحث عن البدائل"],
                    ["health", "السجل الصحي للعملاء وتحذيرات الموانع"],
                  ] as const
                ).map(([k, label]) => (
                  <label key={k} className="flex items-center gap-2 font-bold">
                    <input
                      type="checkbox"
                      aria-label={label}
                      className="h-5 w-5"
                      checked={cp[k]}
                      onChange={(e) => setCp((s) => ({ ...s, [k]: e.target.checked }))}
                    />
                    {label}
                  </label>
                ))}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="block font-bold">
                  اسم حقل الوصف الرئيسي (اختياري)
                  <input {...FIELDS.setCustomProfile.variantLabel} aria-label="اسم حقل الوصف الرئيسي" className={inputCls} value={cp.variantLabel} onChange={(e) => setCp((s) => ({ ...s, variantLabel: e.target.value }))} placeholder="مثال: المقاس واللون — فارغ = مخفي" />
                </label>
                <label className="block font-bold">
                  حقل تفصيلي 1 (اختياري)
                  <input {...FIELDS.setCustomProfile.details} aria-label="اسم الحقل التفصيلي الأول" className={inputCls} value={cp.d1} onChange={(e) => setCp((s) => ({ ...s, d1: e.target.value }))} placeholder="مثال: البراند" />
                </label>
                <label className="block font-bold">
                  حقل تفصيلي 2 (اختياري)
                  <input {...FIELDS.setCustomProfile.details} aria-label="اسم الحقل التفصيلي الثاني" className={inputCls} value={cp.d2} onChange={(e) => setCp((s) => ({ ...s, d2: e.target.value }))} placeholder="مثال: الموسم" />
                </label>
                <label className="block font-bold">
                  حقل تفصيلي 3 (اختياري)
                  <input {...FIELDS.setCustomProfile.details} aria-label="اسم الحقل التفصيلي الثالث" className={inputCls} value={cp.d3} onChange={(e) => setCp((s) => ({ ...s, d3: e.target.value }))} placeholder="مثال: خط الإنتاج" />
                </label>
              </div>
              <label className="block font-bold">
                أقسام نشاطك الجاهزة (قسم في كل سطر، حتى 12 قسماً)
                <textarea {...FIELDS.setCustomProfile.categoriesText} aria-label="أقسام النشاط الجاهزة" className={`${inputCls} min-h-24`} value={cp.categoriesText} onChange={(e) => setCp((s) => ({ ...s, categoriesText: e.target.value }))} placeholder={"مثال:\nأقفاص\nأكل عصافير\nإكسسوارات"} />
              </label>
              <button type="submit" className={btnCls} disabled={cpMut.isPending}>
                حفظ حقول نشاطي
              </button>
            </form>
          </div>
        </>
      )}

      <SectionHead title="ضريبة القيمة المضافة (قابلة للضبط)" />
      <div className="rounded-[var(--radius)] border border-[var(--border)] bg-[var(--surface)] p-4 text-sm">
        <p>
          النسبة الحالية: <b className="num">{state.vatRate}%</b> — تُضاف على فواتير
          البيع الجديدة بعد الخصم، وتظهر سطراً مستقلاً في الفاتورة وإيصال الطباعة،
          ولا تدخل في حساب الربح. اجعلها 0 إن كان نشاطك غير خاضع للضريبة.
        </p>
        <form
          className="mt-2 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const v = Number(vatInput);
            if (vatInput.trim() === "" || !(v >= 0 && v <= 100)) {
              setSettingsErr("اكتب نسبة ضريبة صحيحة بين 0 و100");
              return;
            }
            setSettingsErr("");
            vatMut.mutate();
          }}
        >
          <input {...FIELDS.setVatRate.rate} aria-label="نسبة ضريبة القيمة المضافة" type="number" className={`${inputCls} max-w-[160px]`} placeholder="مثال: 14" value={vatInput} onChange={(e) => setVatInput(e.target.value)} />
          <button type="submit" className={btnCls} disabled={vatMut.isPending}>حفظ نسبة الضريبة</button>
        </form>
      </div>

      <SectionHead title="المستخدمون والأدوار" />
      <div className="space-y-1">
        {state.users.map((u) => (
          <p key={u.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
            <b>{u.name}</b> — {ROLE_LABEL[u.role] ?? u.role}
            {u.shiftName && u.role === "cashier" && <span className="text-[var(--dim)]"> (اسم الوردية: {u.shiftName})</span>}
          </p>
        ))}
      </div>
      {user.role === "manager" && (
        <form
          className="mt-3 flex flex-wrap gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (!nu.name.trim()) {
              setSettingsErr("اكتب اسم المستخدم الجديد أولاً");
              return;
            }
            if (nu.pin.length < 4) {
              setSettingsErr("الرقم السري 4 أرقام على الأقل");
              return;
            }
            setSettingsErr("");
            addUserMut.mutate();
          }}
        >
          <input {...FIELDS.addUser.name} aria-label="اسم المستخدم الجديد" className={`${inputCls} max-w-xs`} placeholder="اسم المستخدم الجديد" value={nu.name} onChange={(e) => setNu((s) => ({ ...s, name: e.target.value }))} />
          <input {...FIELDS.addUser.pin} aria-label="الرقم السري للمستخدم الجديد" type="password" inputMode="numeric" className={`${inputCls} max-w-[160px]`} placeholder="رقم سري (4+)" value={nu.pin} onChange={(e) => setNu((s) => ({ ...s, pin: e.target.value }))} />
          <select aria-label="دور المستخدم الجديد" className={`${inputCls} max-w-[160px]`} value={nu.role} onChange={(e) => setNu((s) => ({ ...s, role: e.target.value as "manager" | "cashier" }))}>
            <option value="cashier">كاشير</option>
            <option value="manager">مدير مكان</option>
          </select>
          <button type="submit" className={btnCls} disabled={addUserMut.isPending}>إضافة مستخدم</button>
        </form>
      )}

      <SectionHead title="تسمية الكاشير باسم صاحب الوردية" />
      <form
        className="flex flex-wrap gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!rename.userId) {
            setSettingsErr("اختر الكاشير المراد تسميته أولاً");
            return;
          }
          if (!rename.newName.trim()) {
            setSettingsErr("اكتب اسم صاحب الوردية الجديد");
            return;
          }
          setSettingsErr("");
          renameMut.mutate();
        }}
      >
        <select
          aria-label="اختيار الكاشير للتسمية"
          className={`${inputCls} max-w-xs`}
          value={rename.userId}
          onChange={(e) => setRename((r) => ({ ...r, userId: e.target.value }))}
        >
          <option value="">اختر الكاشير</option>
          {cashiers.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
          {user.role === "cashier" && !cashiers.some((c) => c.id === user.id) && (
            <option value={user.id}>{user.name}</option>
          )}
        </select>
        <input {...FIELDS.renameCashier.newName} aria-label="اسم صاحب الوردية الجديد" className={`${inputCls} max-w-xs`} placeholder="اسم صاحب الوردية" value={rename.newName} onChange={(e) => setRename((r) => ({ ...r, newName: e.target.value }))} />
        <button type="submit" className={btnCls} disabled={renameMut.isPending}>حفظ الاسم</button>
      </form>
      {note && <p className="mt-2 text-sm font-bold text-teal-700 dark:text-teal-300">{note}</p>}
      {settingsErr && <p className="mt-2 text-sm font-bold text-[#bc4440]">{settingsErr}</p>}

      <SectionHead title="سجل فتح وقفل الأيام" />
      <div className="space-y-1">
        {(actQ.data?.daySessions ?? []).map((d, i) => (
          <p key={i} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
            {fmtDate(d.date)} — فتحه {d.openedBy} الساعة {fmtTime(d.openedAt)}
            {d.status === "closed" && d.closedAt ? ` — أُقفل ${fmtTime(d.closedAt)}` : " — مفتوح"}
          </p>
        ))}
        {(actQ.data?.daySessions ?? []).length === 0 && <p className="text-sm text-[var(--dim)]">لا أيام مسجلة بعد.</p>}
      </div>

      <SectionHead title="سجل التدقيق الكامل — مين عمل إيه ومتى" />
      <div className="max-h-96 space-y-1 overflow-y-auto">
        {(actQ.data?.entries ?? []).map((e) => (
          <p key={e.id} className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2 text-sm">
            <b>{e.actor}</b> — {e.action}
            {e.detail ? ` — ${e.detail}` : ""}{" "}
            <span className="text-xs text-[var(--dim)]">{fmtTime(e.createdAt)}</span>
          </p>
        ))}
        {(actQ.data?.entries ?? []).length === 0 && <p className="text-sm text-[var(--dim)]">السجل فارغ.</p>}
      </div>
    </div>
  );
}
