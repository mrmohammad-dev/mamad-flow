// Translate new copies from the library. Existing workflow names belong to the user.
const templates = {
  "Order routing": {
    name: "تفکیک سفارش‌ها",
    description: "سفارش‌های دو میلیون تومانی و بالاتر رو در صف اولویت‌دار ثبت کن.",
    steps: {
      start: "سفارش جدید",
      format: "آماده‌سازی سفارش",
      value: "اولویت‌دار؟",
      priority: "صف اولویت‌دار",
      standard: "صف عادی",
    },
  },
  "Support triage": {
    name: "درخواست‌های پشتیبانی",
    description: "درخواست فوری رو به تلگرام بفرست و بقیه رو در سیستم ثبت کن.",
    steps: { start: "درخواست جدید", check: "فوریه؟", alert: "اطلاع به پشتیبانی", archive: "ثبت درخواست" },
  },
  "AI digest": {
    name: "خلاصهٔ جلسه",
    description: "یادداشت‌ها رو با مدل محلی خلاصه کن و نتیجه رو ایمیل کن.",
    steps: { start: "یادداشت‌های جلسه", summarize: "خلاصه‌سازی", send: "ارسال خلاصه" },
  },
  "API snapshot": {
    name: "ثبت دوره‌ای پاسخ API",
    description: "هر ساعت پاسخ یک نشانی HTTPS رو دریافت و ذخیره کن.",
    steps: { start: "هر ساعت", get: "دریافت داده", log: "ذخیرهٔ پاسخ" },
  },
  "Iranian contacts": {
    name: "شماره‌های موبایل ایران",
    description: "شماره‌ها رو به قالب ‎+98 تبدیل کن. اول افزونهٔ «موبایل ایران» رو فعال کن.",
    steps: { start: "اطلاعات مخاطب", mobile: "تبدیل شماره", save: "ذخیرهٔ مخاطب" },
  },
  "Invoice check": {
    name: "بررسی فاکتور",
    description: "اگر مبلغ صفر یا منفی بود، ثبت فاکتور رو متوقف کن.",
    steps: { start: "فاکتور جدید", validate: "بررسی مبلغ", save: "ثبت فاکتور" },
  },
};

const plugins = {
  iran_mobile: { name: "موبایل ایران", description: "تبدیل شماره‌های محلی و ارقام فارسی به قالب ‎+98" },
  toman: { name: "مبلغ به تومان", description: "جداسازی سه‌رقمی مبلغ و افزودن واحد تومان" },
  clean: { name: "پاک‌سازی متن", description: "حذف فاصله‌های اضافه از متن" },
};

export function persianCatalog(space) {
  return {
    ...space,
    plugins: space.plugins.map((p) => (Object.hasOwn(plugins, p.key) ? { ...p, ...plugins[p.key] } : p)),
    templates: space.templates.map((item) => {
      if (!Object.hasOwn(templates, item.name)) return item;
      const { name, description, steps } = templates[item.name];
      const nodes = item.flow.nodes.map((n) => ({
        ...n,
        label: Object.hasOwn(steps, n.id) ? steps[n.id] : n.label,
      }));
      return { name, description, flow: { ...item.flow, name, nodes } };
    }),
  };
}
