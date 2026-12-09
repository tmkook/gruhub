# Better Auth：一等公民式集成

## 为什么重要

Better Auth 以一等公民的方式集成到 Hono，负责认证、社交登录、session 管理和 RBAC。
理解它的配置模式、钩子语义和管理插件，可以避免常见陷阱，例如漏掉 session 校验、
OAuth 流程断裂，或者角色授予过于宽松。

## 基于 Hono + Drizzle 的核心配置

```typescript
// src/auth.ts
import { betterAuth, APIError } from "better-auth";
import { openAPI, bearer } from "better-auth/plugins";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "#database";
import * as schema from "#database/schema";

export const auth = betterAuth({
  baseURL: env.BETTER_AUTH_URL,
  basePath: "/api/auth",

  database: drizzleAdapter(db, { provider: "pg", schema }),
  trustedOrigins: env.CORS_ALLOWED_ORIGINS,
  plugins: [openAPI(), bearer()],

  advanced: { database: { generateId: "uuid" } },
  rateLimit: { window: 10, max: 100 },
});
```

## 社交登录（Google OAuth）

```typescript
socialProviders: {
  google: {
    clientId: env.GOOGLE_CLIENT_ID,
    clientSecret: env.GOOGLE_CLIENT_SECRET,
    // 回调地址会自动注册在：/api/auth/callback/google
  },
},

account: {
  accountLinking: {
    enabled: true,              // 将 OAuth 关联到已有邮箱账号
    ensureEmailVerified: true,  // 只关联已验证的邮箱
  },
},
```

**前端跳转：**
```typescript
window.location.href = `${API_URL}/api/auth/sign-in/social?provider=google&callbackURL=${FRONTEND_URL}/dashboard`;
```

**添加更多 provider：**
```typescript
socialProviders: {
  google: { clientId: "...", clientSecret: "..." },
  github: { clientId: "...", clientSecret: "..." },
},
```

## 自定义用户字段与角色

```typescript
user: {
  additionalFields: {
    role: {
      type: "string",
      required: false,
      defaultValue: "school_personnel",
      input: false,  // 注册时用户无法自行设置
    },
    status: {
      type: "string",  // "pending" | "active" | "suspended"
      required: true,
      defaultValue: "pending",
      input: false,
    },
    nip: { type: "string", required: false, input: true },
    nuptk: { type: "string", required: false, input: true },
    position: { type: "string", required: false, input: true },
    approvalStatus: {
      type: "string",  // "PENDING" | "APPROVED" | "REJECTED"
      required: false,
      defaultValue: "PENDING",
      input: false,
    },
  },
},
```

## 用于 RBAC 的管理插件

```typescript
import { admin } from "better-auth/plugins";

export const auth = betterAuth({
  plugins: [
    openAPI(),
    bearer(),
    admin({
      defaultRole: "school_personnel",
      adminRoles: ["admin", "principal"],
      defaultBanReason: "Policy violation",
      bannedUserMessage: "Your account has been suspended",
    }),
  ],
});
```

**管理插件会向 schema 增加：** `user.role`、`user.banned`、`user.banReason`、`user.banExpires`、`session.impersonatedBy`

**全部 13 个管理 API 端点：**

| Endpoint | Method | Body/Query |
|----------|--------|------------|
| `/admin/set-role` | POST | `{ userId, role }` |
| `/admin/list-users` | GET | `?searchValue&searchField&limit&offset&sortBy&sortDirection&filterField&filterValue` |
| `/admin/get-user` | GET | `?id` |
| `/admin/create-user` | POST | `{ email, name, password?, role?, data? }` |
| `/admin/update-user` | POST | `{ userId, data }` |
| `/admin/ban-user` | POST | `{ userId, banReason?, banExpiresIn? }` |
| `/admin/unban-user` | POST | `{ userId }` |
| `/admin/remove-user` | POST | `{ userId }` |
| `/admin/set-user-password` | POST | `{ userId, newPassword }` |
| `/admin/impersonate-user` | POST | `{ userId }` |
| `/admin/stop-impersonating` | POST | -- |
| `/admin/revoke-user-session` | POST | `{ sessionToken }` |
| `/admin/revoke-user-sessions` | POST | `{ userId }` |

## 细粒度访问控制（RBAC）

```typescript
import { createAccessControl, role } from "better-auth/plugins/access";
import { admin } from "better-auth/plugins";

// 1. 定义 resource -> action 语句
const ac = createAccessControl({
  user: ["create", "list", "set-role", "ban", "delete", "get", "update"],
  session: ["list", "revoke", "delete"],
  news: ["create", "read", "update", "delete", "publish"],
  achievement: ["create", "read", "update", "delete"],
  dailyActivity: ["create", "read", "update", "delete"],
} as const);

// 2. 定义带权限的角色
const adminRole = ac.newRole({
  user: ["create", "list", "set-role", "ban", "delete", "get", "update"],
  session: ["list", "revoke"],
  news: ["create", "read", "update", "delete", "publish"],
  achievement: ["create", "read", "update", "delete"],
  dailyActivity: ["create", "read", "update", "delete"],
});

const principalRole = ac.newRole({
  user: ["list", "get", "set-role", "ban"],
  news: ["create", "read", "update", "publish"],
  achievement: ["create", "read", "update", "delete"],
});

const personnelRole = ac.newRole({
  news: ["create", "read", "update"],
  dailyActivity: ["create", "read", "update"],
});

// 3. 接入管理插件
export const auth = betterAuth({
  plugins: [
    admin({
      ac,
      roles: { admin: adminRole, principal: principalRole, school_personnel: personnelRole },
      defaultRole: "school_personnel",
      adminRoles: ["admin", "principal"],
    }),
  ],
});

// 4. 在 handler 中校验权限
export const publishNewsHandler = async (c: AuthContext) => {
  const user = c.get("user")!;
  const hasPermission = await auth.api.userHasPermission({
    body: { userId: user.id, permissions: { news: ["publish"] } },
  });
  if (!hasPermission.success) throw new ForbiddenError("Cannot publish news");
};
```

**在 handler 中使用管理 API：**
```typescript
export const approveUserHandler = async (c: AuthContext) => {
  const { userId } = c.req.valid("param");
  await auth.api.setRole({ body: { userId, role: "school_personnel" } });
  await db.update(user).set({ status: "active", approvalStatus: "APPROVED" }).where(eq(user.id, userId));
  return c.json({ success: true }, HttpStatusCodes.OK);
};
```

## Session 管理

```typescript
session: {
  expiresIn: 60 * 60,    // 1 小时
  updateAge: 60 * 5,      // 每 5 分钟刷新一次
},

emailAndPassword: {
  enabled: true,
  autoSignIn: false,
  password: {
    hash: async (pw) => await Bun.password.hash(pw),
    verify: async ({ password, hash }) => await Bun.password.verify(password, hash),
  },
},
```

## 数据库钩子（用户生命周期）

**钩子返回值语义：**

| 返回值 | 效果 |
|--------|--------|
| `void` | 正常继续 |
| `false` | 静默取消操作 |
| `{ data: modified }` | 替换将要写入的数据（仅限 create/update 的 before 阶段） |
| `throw new APIError(...)` | 带错误响应取消操作 |

可用的钩子挂载点：`user`、`session`、`account`、`verification` —— 每个都支持 `create`、`update`、`delete` × `before`/`after`。

```typescript
databaseHooks: {
  session: {
    create: {
      before: async (session) => {
        const foundUser = await db.query.user.findFirst({
          where: (u, { eq }) => eq(u.id, session.userId),
          with: { accounts: true },
        });

        if (!foundUser || foundUser.role === "principal") return;

        // 拦截被停用的用户
        if (foundUser.status === "suspended") {
          throw new APIError("FORBIDDEN", { message: "ACCOUNT_SUSPENDED" });
        }

        // 强制 OAuth 用户补全资料
        const oauthAccount = foundUser.accounts.find((a) => a.providerId !== "credential");
        if (oauthAccount && (!foundUser.nuptk || !foundUser.position)) {
          const token = await createOAuthProfileToken({ /* user data */ });
          throw new APIError("FORBIDDEN", { message: `COMPLETE_YOUR_PROFILE:${token}` });
        }

        // 要求管理员审批
        if (foundUser.approvalStatus !== "APPROVED" || foundUser.status !== "active") {
          throw new APIError("FORBIDDEN", {
            message: "YOUR_ACCOUNT_IS_CURRENTLY_PENDING_APPROVAL_FROM_THE_ADMINISTRATOR",
          });
        }
      },
    },
  },
},
```

## 认证中间件

```typescript
// src/middlewares/auth.middleware.ts
import { auth } from "../auth";
import { factory } from "../factory";
import { UnauthorizedError, ForbiddenError } from "#library/errors";

export const requireAuth = (options = { allowPending: false }) => {
  return factory.createMiddleware(async (c, next) => {
    const session = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!session) throw new UnauthorizedError();

    const user = authUserSchema.parse(session.user);
    if (user.status === "suspended") throw new ForbiddenError("Account suspended");
    if (user.status === "pending" && !options.allowPending) throw new ForbiddenError("Account not active");

    c.set("user", user);
    c.set("session", session.session);
    await next();
  });
};

export const requireRole = (...roles: UserRole[]) => {
  return factory.createMiddleware(async (c, next) => {
    const user = c.get("user");
    if (!user) throw new UnauthorizedError();
    if (!roles.includes(user.role)) throw new ForbiddenError("Insufficient permissions");
    await next();
  });
};
```

## 在应用中挂载 Auth

```typescript
// src/app.ts
const authRouter = new Hono();

authRouter.route("/", oauthProfileRouter);

// NIP/NUPTK 登录拦截器
authRouter.post("/sign-in/email", async (c) => {
  const body = await c.req.json().catch(() => ({}));
  if (typeof body?.email === "string" && /^\d+$/.test(body.email)) {
    // 解析数字 ID -> 邮箱，转发给 Better Auth
  }
  return auth.handler(c.req.raw);
});

// Better Auth 兜底路由
authRouter.all("/*", async (c) => auth.handler(c.req.raw));

api.route("/auth", authRouter);
```

## 参考

- https://www.better-auth.com/docs
- https://www.better-auth.com/docs/plugins/admin
- https://www.better-auth.com/docs/plugins/access
- https://www.better-auth.com/docs/concepts/database-hooks
