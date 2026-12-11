import { betterAuth } from "better-auth";
import { twoFactor } from "better-auth/plugins";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "#database";
import * as schema from "#database/schema";
import { env } from "#env";

/** 后台角色：admin/operator/finance 属管理端，merchant 属商户端 */
export const ROLES = ["admin", "operator", "finance", "merchant"] as const;
export type Role = (typeof ROLES)[number];

/**
 * Better Auth：email + password 登录，session 存 DB。
 * 角色与所属商户挂在 user 上，由后台/种子数据维护，注册时不可自填。
 */
export const auth = betterAuth({
  basePath: "/api/auth",
  baseURL: env.APP_URL,
  secret: env.APP_KEY,

  database: drizzleAdapter(db, { provider: "pg", schema }),

  emailAndPassword: {
    enabled: true,
    autoSignIn: true,
    minPasswordLength: 6,
  },

  user: {
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "merchant",
        input: false,
      },
      merchant_id: {
        type: "number",
        required: false,
        input: false,
      },
      enabled: {
        type: "boolean",
        required: false,
        defaultValue: true,
        input: false,
      },
      bio: {
        type: "string",
        required: false,
      },
    },
  },

  plugins: [
    twoFactor({
      issuer: "Payment Gateway",
      totpOptions: {
        digits: 6,
        period: 30,
      },
    }),
  ],
});

export type AuthSession = typeof auth.$Infer.Session;
