import { env } from "#env";
import { and, eq } from "drizzle-orm";
import { auth } from "../auth";
import { client, db } from "./index";
import {
  admin_menu_items,
  channel_gateways,
  channels,
  gateways,
  merchant_apps,
  merchant_products,
  merchants,
  permissions,
  product_channels,
  products,
  role_permissions,
  roles,
  settings,
  user,
} from "./schema";
import { PERMISSION_CATALOG, ROLE_SEEDS } from "#library/rbac";

/**
 * 初始化种子数据（幂等）
 *
 * - 只维护配置类数据：商户、应用、产品、通道、网关及关联关系
 * - 不清空 orders，可反复执行
 * - 运行：bun run seed:system / seed:business / seed:demo
 */

const DEMO_PASSWORD = "123456";

const DEMO_MERCHANT = {
  username: "demo",
  password: DEMO_PASSWORD,
  full_name: "演示商户有限公司",
  short_name: "演示商户",
  legal_name: "演示法人",
  legal_phone: "13800000000",
  legal_email: "merchant@demo.com",
  legal_idcard: "110101199001011234",
  legal_address: "演示市演示区演示路 1 号",
  legal_entity_type: "company",
  currency: "USD",
  contract_agreed: true,
  enabled: true,
} as const;

const DEMO_APP = {
  app_id: "app_demo_000000000001",
  app_key: "demo_secret_key_0000000000000001",
  app_name: "演示应用",
  notify_url: "https://demo.example.com/callback",
  allowed_ips: [] as string[],
  enabled: true,
};

const DEMO_PRODUCT = { code: "888", name: "演示代收" } as const;
const DEMO_PAYOUT_PRODUCT = { code: "999", name: "演示代付" } as const;
const DEMO_TEST_PRODUCT = { code: "886", name: "演示收银台" } as const;
const DEMO_CHANNEL = { name: "演示模拟通道", remark: "本地模拟测试通道" } as const;
const DEMO_TEST_CHANNEL = { name: "演示收银台通道", remark: "测试收银台专用通道" } as const;

type GatewaySeed = {
  name: string;
  currency: string;
  direction: "payin" | "payout";
  pay_type: string;
  fee_rate: number;
  fee_fixed: number;
  adapter_uri: string;
  adapter_config: Record<string, unknown>;
  enabled: boolean;
};

const DEMO_GATEWAYS = [
  {
    name: "演示代收网关 A",
    currency: "USD",
    direction: "payin",
    pay_type: "other",
    fee_rate: 80,
    fee_fixed: 0,
    adapter_uri: "mock",
    adapter_config: { latencyMs: 20 },
    enabled: true,
  },
  {
    name: "演示代收网关 B",
    currency: "USD",
    direction: "payin",
    pay_type: "other",
    fee_rate: 120,
    fee_fixed: 0,
    adapter_uri: "mock",
    adapter_config: { latencyMs: 20 },
    enabled: true,
  },
] as const;

/** 代付网关：模拟银行转账 */
const DEMO_PAYOUT_GATEWAY: GatewaySeed = {
  name: "演示代付网关",
  currency: "USD",
  direction: "payout",
  pay_type: "bank",
  fee_rate: 50,
  fee_fixed: 0,
  adapter_uri: "mock",
  adapter_config: { latencyMs: 20 },
  enabled: true,
} as const;

const ADMIN_MENU_SEEDS: Array<
  | { label: string; icon: string; href: string; sort_order: number }
  | {
      label: string;
      icon: string;
      sort_order: number;
      children: Array<{ label: string; icon: string; href: string; sort_order: number }>;
    }
> = [
  { label: "主页", icon: "home", href: "/admin", sort_order: 1 },
  {
    label: "数据看板",
    icon: "stats",
    sort_order: 2,
    children: [
      { label: "系统统计", icon: "stats", href: "/admin/dashboard/system", sort_order: 1 },
      { label: "商户看板", icon: "merchants", href: "/admin/dashboard/merchants", sort_order: 2 },
      { label: "网关看板", icon: "gateways", href: "/admin/dashboard/gateways", sort_order: 3 },
    ],
  },
  {
    label: "订单管理",
    icon: "orders",
    sort_order: 3,
    children: [
      { label: "代收订单", icon: "orders", href: "/admin/orders?direction=payin", sort_order: 1 },
      { label: "代付订单", icon: "orders", href: "/admin/orders?direction=payout", sort_order: 2 },
      { label: "结算管理", icon: "check", href: "/admin/settlements", sort_order: 3 },
      { label: "回调管理", icon: "webhook", href: "/admin/callbacks", sort_order: 4 },
      { label: "测试建单", icon: "receipt", href: "/admin/test-orders", sort_order: 5 },
    ],
  },
  {
    label: "商户管理",
    icon: "merchants",
    sort_order: 4,
    children: [
      { label: "商户列表", icon: "merchants", href: "/admin/merchants", sort_order: 1 },
      { label: "商户应用", icon: "grid", href: "/admin/apps", sort_order: 2 },
      { label: "商户账单", icon: "receipt", href: "/admin/bills", sort_order: 3 },
      { label: "商户统计", icon: "stats", href: "/admin/stats", sort_order: 4 },
    ],
  },
  {
    label: "通道管理",
    icon: "route",
    sort_order: 5,
    children: [
      { label: "主通道管理", icon: "package", href: "/admin/products", sort_order: 1 },
      { label: "子通道管理", icon: "route", href: "/admin/channels", sort_order: 2 },
      { label: "网关管理", icon: "gateways", href: "/admin/gateways", sort_order: 3 },
    ],
  },
  {
    label: "上游核销",
    icon: "gateways",
    sort_order: 6,
    children: [
      { label: "核销客户", icon: "users", href: "/admin/upstream/clients", sort_order: 1 },
      { label: "核销设备", icon: "grid", href: "/admin/upstream/devices", sort_order: 2 },
      { label: "核销账号", icon: "key", href: "/admin/upstream/accounts", sort_order: 3 },
      { label: "核销码池", icon: "orders", href: "/admin/upstream/pool", sort_order: 4 },
    ],
  },
  {
    label: "系统管理",
    icon: "settings",
    sort_order: 7,
    children: [
      { label: "账号管理", icon: "users", href: "/admin/users", sort_order: 1 },
      { label: "角色管理", icon: "shield", href: "/admin/roles", sort_order: 2 },
      { label: "权限管理", icon: "key", href: "/admin/permissions", sort_order: 3 },
      { label: "菜单管理", icon: "menu", href: "/admin/menus", sort_order: 4 },
      { label: "系统配置", icon: "settings", href: "/admin/settings", sort_order: 5 },
    ],
  },
];

const DEFAULT_SETTINGS = [
  {
    key: "settlement_cron",
    name: "批量结算频率",
    value: "0 * * * *",
    remark: "cron 表达式，默认每小时",
  },
  {
    key: "order_expiry_minutes",
    name: "订单超时时间",
    value: "30",
    remark: "单位：分钟",
  },
  {
    key: "pool_code_expiry_minutes",
    name: "核销码池过期时间",
    value: "5",
    remark: "单位：分钟，过期后自动停用",
  },
  {
    key: "notify_retry_max",
    name: "通知最大重试次数",
    value: "5",
    remark: "商户通知失败重试上限",
  },
  {
    key: "data_retention_days",
    name: "数据归档保留天数",
    value: "90",
    remark: "订单/统计/流水归档周期",
  },
  {
    key: "otp_enabled",
    name: "登录两步验证",
    value: "false",
    remark: "开启后，已绑定 OTP 的账号登录需二次验证",
  },
  {
    key: "supported_currencies",
    name: "支持币种列表",
    value: "CNY,USD,HKD,EUR,GBP,JPY,SGD",
    remark: "逗号分隔的 3 位大写币种代码，用于后台币种下拉选择",
  },
] as const;

async function main() {
  const profile = process.argv[2];
  switch (profile) {
    case "system":
      await seedSystem();
      break;
    case "business":
      break;
    case "demo":
      if (env.NODE_ENV === "production") throw new Error("生产环境不能初始化演示数据");
      await seedSystem();
      await seedDemo();
      break;
    default:
      throw new Error("种子数据类型应为 system、business 或 demo");
  }
  console.log(`seed ${profile} 完成`);
}

async function seedSystem() {
  const email = process.env.SEED_ADMIN_EMAIL?.trim();
  const password = process.env.SEED_ADMIN_PASSWORD;
  if ((email || password) && (!email || !password || password.length < 6))
    throw new Error("请同时设置管理员邮箱和至少 6 个字符的密码");
  await ensureSettings();
  await ensureRbac();
  await ensureAdminMenus();
  if (email && password) {
    await ensureUser({ email, password, name: "系统管理员", role: "admin", merchantId: null });
  }
}

async function seedDemo() {
  const merchant = await ensureMerchant();
  const app = await ensureApp(merchant.id);
  const product = await ensureProduct(DEMO_PRODUCT);
  const payoutProduct = await ensureProduct(DEMO_PAYOUT_PRODUCT);
  const channel = await ensureChannel();
  const gatewayA = await ensureGateway(DEMO_GATEWAYS[0]);
  const gatewayB = await ensureGateway(DEMO_GATEWAYS[1]);
  const payoutGateway = await ensureGateway(DEMO_PAYOUT_GATEWAY);
  const testProduct = await ensureProduct(DEMO_TEST_PRODUCT);
  const testChannel = await ensureChannel(DEMO_TEST_CHANNEL);
  const testGateway = await ensureGateway({
    ...DEMO_GATEWAYS[0], name: "演示收银台网关", adapter_config: {},
  });

  await ensureMerchantProduct(merchant.id, product.id, "payin", 100);
  await ensureMerchantProduct(merchant.id, payoutProduct.id, "payout", 150);
  await ensureProductChannel(product.id, channel.id);
  await ensureProductChannel(payoutProduct.id, channel.id);
  await ensureChannelGateway(channel.id, gatewayA.id, 1, 10);
  await ensureChannelGateway(channel.id, gatewayB.id, 2, 1);
  await ensureChannelGateway(channel.id, payoutGateway.id, 1, 1);
  await ensureMerchantProduct(merchant.id, testProduct.id, "payin", 100);
  await ensureProductChannel(testProduct.id, testChannel.id);
  await ensureChannelGateway(testChannel.id, testGateway.id, 1, 1);
  await ensureUsers(merchant.id);

  console.log("seed ok（幂等，可重复执行）");
  console.log({
    merchant_id: merchant.id,
    app_id: app.app_id,
    product_code: product.code,
    checkout_product_code: testProduct.code,
    payout_product_code: payoutProduct.code,
    channel: channel.name,
    gateways: [gatewayA.name, gatewayB.name, payoutGateway.name, testGateway.name],
    settings: DEFAULT_SETTINGS.map((item) => item.key),
    admin_login: `admin@demo.com / ${DEMO_PASSWORD}`,
    operator_login: `operator@demo.com / ${DEMO_PASSWORD}`,
    finance_login: `finance@demo.com / ${DEMO_PASSWORD}`,
    merchant_login: `merchant@demo.com / ${DEMO_PASSWORD}`,
  });
}

async function ensureMerchant() {
  const [existing] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.username, DEMO_MERCHANT.username))
    .limit(1);
  if (existing) return existing;
  const context = await auth.$context;
  const passwordHash = await context.password.hash(DEMO_MERCHANT.password);

  const [created] = await db
    .insert(merchants)
    .values({ ...DEMO_MERCHANT, password: passwordHash })
    .returning();
  return created!;
}

async function ensureApp(merchantId: number) {
  const [existing] = await db
    .select()
    .from(merchant_apps)
    .where(eq(merchant_apps.app_id, DEMO_APP.app_id))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(merchant_apps)
    .values({ ...DEMO_APP, merchant_id: merchantId })
    .returning();
  return created!;
}

async function ensureProduct(product: { code: string; name: string }) {
  const [existing] = await db
    .select()
    .from(products)
    .where(eq(products.code, product.code))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(products)
    .values({ ...product, enabled: true })
    .returning();
  return created!;
}

/** channels 没有唯一键，按名称去重 */
async function ensureChannel(values: { name: string; remark: string } = DEMO_CHANNEL) {
  const [existing] = await db
    .select()
    .from(channels)
    .where(eq(channels.name, values.name))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(channels)
    .values({ ...values, enabled: true })
    .returning();
  return created!;
}

/** gateways 没有唯一键，按名称 + 方向去重 */
async function ensureGateway(values: GatewaySeed) {
  const [existing] = await db
    .select()
    .from(gateways)
    .where(eq(gateways.name, values.name))
    .limit(1);
  if (existing) return existing;

  const [created] = await db.insert(gateways).values({ ...values }).returning();
  return created!;
}

async function ensureMerchantProduct(
  merchantId: number,
  productId: number,
  direction: "payin" | "payout",
  feeRate: number,
) {
  const [existing] = await db
    .select()
    .from(merchant_products)
    .where(
      and(
        eq(merchant_products.merchant_id, merchantId),
        eq(merchant_products.product_id, productId),
        eq(merchant_products.direction, direction),
      ),
    )
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(merchant_products)
    .values({
      merchant_id: merchantId,
      product_id: productId,
      fee_rate: feeRate,
      fee_fixed: 0,
      direction,
      enabled: true,
    })
    .onConflictDoUpdate({
      target: [
        merchant_products.merchant_id,
        merchant_products.product_id,
        merchant_products.direction,
      ],
      set: { enabled: true, fee_rate: feeRate, fee_fixed: 0 },
    })
    .returning();
  return created!;
}

async function ensureProductChannel(productId: number, channelId: number) {
  await db
    .insert(product_channels)
    .values({
      product_id: productId,
      channel_id: channelId,
      strategy: "fee",
      priority: 1,
      weight: 1,
      enabled: true,
    })
    .onConflictDoNothing({ target: [product_channels.product_id, product_channels.channel_id] });
}

async function ensureChannelGateway(
  channelId: number,
  gatewayId: number,
  priority: number,
  weight: number,
) {
  await db
    .insert(channel_gateways)
    .values({
      channel_id: channelId,
      gateway_id: gatewayId,
      min_amount: 0,
      max_amount: 0,
      priority,
      weight,
      enabled: true,
    })
    .onConflictDoNothing({ target: [channel_gateways.channel_id, channel_gateways.gateway_id] });
}

main()
  .then(() => client.end())
  .catch(async (err) => {
    console.error("seed failed", err);
    await client.end();
    process.exit(1);
  });

/** 后台账号：管理员 + 演示商户，幂等（已存在则同步角色与绑定） */
async function ensureUsers(merchantId: number) {
  await ensureUser({
    email: "admin@demo.com",
    password: DEMO_PASSWORD,
    name: "演示管理员",
    role: "admin",
    merchantId: null,
  });
  await ensureUser({
    email: "operator@demo.com",
    password: DEMO_PASSWORD,
    name: "演示运营",
    role: "operator",
    merchantId: null,
  });
  await ensureUser({
    email: "finance@demo.com",
    password: DEMO_PASSWORD,
    name: "演示财务",
    role: "finance",
    merchantId: null,
  });
  await ensureUser({
    email: "merchant@demo.com",
    password: DEMO_PASSWORD,
    name: "演示商户",
    role: "merchant",
    merchantId,
  });
}

async function ensureUser(values: {
  email: string;
  password: string;
  name: string;
  role: string;
  merchantId: number | null;
}) {
  const [existing] = await db
    .select()
    .from(user)
    .where(eq(user.email, values.email))
    .limit(1);

  if (existing) {
    if (existing.role !== values.role || existing.merchant_id !== values.merchantId)
      throw new Error("初始化邮箱已被其他角色或商户占用");
    return;
  }

  const created = await auth.api.signUpEmail({
    body: {
      email: values.email,
      password: values.password,
      name: values.name,
    },
  });
  await db
    .update(user)
    .set({ role: values.role, merchant_id: values.merchantId, enabled: true })
    .where(eq(user.id, created.user.id));
}

/** 系统配置默认值 */
async function ensureSettings() {
  for (const item of DEFAULT_SETTINGS) {
    await db
      .insert(settings)
      .values({ ...item, enabled: true })
      .onConflictDoNothing({ target: settings.key });
  }
}

/** RBAC：同步内置权限点、角色与默认授权 */
async function ensureRbac() {
  for (const item of PERMISSION_CATALOG) {
    await db
      .insert(permissions)
      .values({
        code: item.code,
        name: item.name,
        group_name: item.group,
        description: item.description,
        builtin: true,
        enabled: true,
      })
      .onConflictDoUpdate({
        target: permissions.code,
        set: {
          name: item.name,
          group_name: item.group,
          description: item.description,
          builtin: true,
          enabled: true,
          deleted_at: null,
        },
      });
  }

  for (const seed of ROLE_SEEDS) {
    const [role] = await db
      .insert(roles)
      .values({
        code: seed.code,
        name: seed.name,
        description: seed.description,
        builtin: seed.builtin,
        enabled: true,
      })
      .onConflictDoNothing({ target: roles.code })
      .returning();
    if (!role) continue;
    const codes =
      seed.permissions === "*"
        ? PERMISSION_CATALOG.map((item) => item.code)
        : seed.permissions;
    if (codes.length === 0) continue;
    const permissionRows = await db
      .select({ id: permissions.id, code: permissions.code })
      .from(permissions);
    const ids = permissionRows
      .filter((row) => codes.includes(row.code))
      .map((row) => row.id);
    if (ids.length > 0) {
      await db
        .insert(role_permissions)
        .values(ids.map((permissionId) => ({ role_id: role.id, permission_id: permissionId })))
        .onConflictDoNothing();
    }
  }
}

/** 后台菜单：同步规范化的分组、名称与排序 */
async function ensureAdminMenus() {
  await db.transaction(async (tx) => {
    await tx.delete(admin_menu_items);
    for (const node of ADMIN_MENU_SEEDS) {
      if ("href" in node) {
        await tx.insert(admin_menu_items).values({
          parent_id: null,
          href: node.href,
          label: node.label,
          icon: node.icon,
          sort_order: node.sort_order,
          enabled: true,
        });
        continue;
      }
      const [group] = await tx
        .insert(admin_menu_items)
        .values({
          parent_id: null,
          href: null,
          label: node.label,
          icon: node.icon,
          sort_order: node.sort_order,
          enabled: true,
        })
        .returning();
      if (!group) continue;
      for (const child of node.children) {
        await tx.insert(admin_menu_items).values({
          parent_id: group.id,
          href: child.href,
          label: child.label,
          icon: child.icon,
          sort_order: child.sort_order,
          enabled: true,
        });
      }
    }
  });
}
