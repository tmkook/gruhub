import { and, eq } from "drizzle-orm";
import { auth } from "../auth";
import { client, db } from "./index";
import {
  channel_gateways,
  channels,
  gateways,
  merchant_apps,
  merchant_products,
  merchant_wallets,
  merchants,
  payment_interfaces,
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
 * - 运行：bun run seed
 */

const DEMO_MERCHANT = {
  username: "demo",
  password: "dev-only-plain-password",
  full_name: "演示商户有限公司",
  short_name: "演示商户",
  legal_name: "张三",
  legal_phone: "13800000000",
  legal_email: "demo@example.com",
  legal_idcard: "110101199001011234",
  legal_address: "示例市示例区示例路 1 号",
  legal_entity_type: "company",
  contract_agreed: true,
  enabled: true,
} as const;

const DEMO_APP = {
  app_id: "app_demo_000000000001",
  app_key: "demo_secret_key_change_me_0000000001",
  app_name: "demo-app",
  notify_url: "https://merchant.example.com/callback",
  allowed_ips: [] as string[],
  enabled: true,
};

const DEMO_PRODUCT = { code: "888", name: "标准代收" } as const;
const DEMO_PAYOUT_PRODUCT = { code: "999", name: "标准代付" } as const;
const DEMO_CHANNEL = { name: "mock-channel", remark: "本地模拟通道" } as const;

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
    name: "Mock Gateway A",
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
    name: "Mock Gateway B",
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
  name: "Mock Gateway Payout",
  currency: "USD",
  direction: "payout",
  pay_type: "bank",
  fee_rate: 50,
  fee_fixed: 0,
  adapter_uri: "mock",
  adapter_config: { latencyMs: 20 },
  enabled: true,
} as const;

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
] as const;

async function main() {
  const merchant = await ensureMerchant();
  const app = await ensureApp(merchant.id);
  const product = await ensureProduct(DEMO_PRODUCT);
  const payoutProduct = await ensureProduct(DEMO_PAYOUT_PRODUCT);
  const channel = await ensureChannel();
  const gatewayA = await ensureGateway(DEMO_GATEWAYS[0]);
  const gatewayB = await ensureGateway(DEMO_GATEWAYS[1]);
  const payoutGateway = await ensureGateway(DEMO_PAYOUT_GATEWAY);

  await ensureMerchantProduct(merchant.id, product.id, "payin", 100);
  await ensureMerchantProduct(merchant.id, payoutProduct.id, "payout", 150);
  await ensureProductChannel(product.id, channel.id);
  await ensureProductChannel(payoutProduct.id, channel.id);
  await ensureChannelGateway(channel.id, gatewayA.id, 1, 10);
  await ensureChannelGateway(channel.id, gatewayB.id, 2, 1);
  await ensureChannelGateway(channel.id, payoutGateway.id, 1, 1);
  await ensureWallet(merchant.id, "USD");
  await ensureSettings();
  await ensureRbac();
  await ensurePaymentInterfaces();
  await ensureUsers(merchant.id);

  console.log("seed ok（幂等，可重复执行）");
  console.log({
    merchant_id: merchant.id,
    app_id: app.app_id,
    app_key: app.app_key,
    product_code: product.code,
    payout_product_code: payoutProduct.code,
    channel: channel.name,
    gateways: [gatewayA.name, gatewayB.name, payoutGateway.name],
    settings: DEFAULT_SETTINGS.map((item) => item.key),
    admin_login: "admin@example.com / admin123456",
    operator_login: "operator@example.com / operator123456",
    finance_login: "finance@example.com / finance123456",
    merchant_login: "merchant@example.com / merchant123456",
  });
}

async function ensureMerchant() {
  const [existing] = await db
    .select()
    .from(merchants)
    .where(eq(merchants.username, DEMO_MERCHANT.username))
    .limit(1);
  const context = await auth.$context;
  const passwordHash = await context.password.hash(DEMO_MERCHANT.password);
  if (existing) {
    await db
      .update(merchants)
      .set({ password: passwordHash })
      .where(eq(merchants.id, existing.id));
    return existing;
  }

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
async function ensureChannel() {
  const [existing] = await db
    .select()
    .from(channels)
    .where(eq(channels.name, DEMO_CHANNEL.name))
    .limit(1);
  if (existing) return existing;

  const [created] = await db
    .insert(channels)
    .values({ ...DEMO_CHANNEL, enabled: true })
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
  const [created] = await db
    .insert(product_channels)
    .values({
      product_id: productId,
      channel_id: channelId,
      strategy: "fee",
      priority: 1,
      weight: 1,
      enabled: true,
    })
    .onConflictDoUpdate({
      target: [product_channels.product_id, product_channels.channel_id],
      set: { strategy: "fee", priority: 1, weight: 1, enabled: true },
    })
    .returning();
  return created!;
}

async function ensureChannelGateway(
  channelId: number,
  gatewayId: number,
  priority: number,
  weight: number,
) {
  const [created] = await db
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
    .onConflictDoUpdate({
      target: [channel_gateways.channel_id, channel_gateways.gateway_id],
      set: { priority, weight, enabled: true },
    })
    .returning();
  return created!;
}

main()
  .then(() => client.end())
  .catch(async (err) => {
    console.error("seed failed", err);
    await client.end();
    process.exit(1);
  });

/** 商户钱包：每个币种一条，初始余额 0 */
async function ensureWallet(merchantId: number, currency: string) {
  const [created] = await db
    .insert(merchant_wallets)
    .values({ merchant_id: merchantId, currency, balance: 0, enabled: true })
    .onConflictDoUpdate({
      target: [merchant_wallets.merchant_id, merchant_wallets.currency],
      set: { enabled: true },
    })
    .returning();
  return created!;
}

/** 后台账号：管理员 + 演示商户，幂等（已存在则同步角色与绑定） */
async function ensureUsers(merchantId: number) {
  await ensureUser({
    email: "admin@example.com",
    password: "admin123456",
    name: "演示管理员",
    role: "admin",
    merchantId: null,
  });
  await ensureUser({
    email: "operator@example.com",
    password: "operator123456",
    name: "演示运营",
    role: "operator",
    merchantId: null,
  });
  await ensureUser({
    email: "finance@example.com",
    password: "finance123456",
    name: "演示财务",
    role: "finance",
    merchantId: null,
  });
  await ensureUser({
    email: "merchant@example.com",
    password: "merchant123456",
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
    await db
      .update(user)
      .set({ role: values.role, merchant_id: values.merchantId, enabled: true })
      .where(eq(user.id, existing.id));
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
      .onConflictDoUpdate({
        target: settings.key,
        set: { name: item.name, value: item.value, remark: item.remark, enabled: true },
      });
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
      .onConflictDoUpdate({
        target: roles.code,
        set: {
          name: seed.name,
          description: seed.description,
          builtin: seed.builtin,
          enabled: true,
          deleted_at: null,
        },
      })
      .returning();
    if (!role) continue;

    await db.delete(role_permissions).where(eq(role_permissions.role_id, role.id));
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

/** 支付接口（适配器）注册表 */
async function ensurePaymentInterfaces() {
  await db
    .insert(payment_interfaces)
    .values({
      uri: "mock",
      name: "Mock 适配器",
      description: "本地模拟网关，用于开发联调与自动化测试",
      builtin: true,
      enabled: true,
    })
    .onConflictDoUpdate({
      target: payment_interfaces.uri,
      set: { name: "Mock 适配器", builtin: true, enabled: true, deleted_at: null },
    });
}
