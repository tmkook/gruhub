# 用 Bun Test Runner 实践 TDD

## 为什么重要

测试能在回归进入生产之前拦住它。Bun test runner 速度快且内置，并通过 `mock.module()`
提供原生模块 mock。遵循红-绿-重构（Red-Green-Refactor）循环、按层组织测试
（schema、service、route、集成测试），可以让测试套件保持可维护。

## 工作流：红 -> 绿 -> 重构

1. **红**：为想要的行为写一个失败的测试
2. **绿**：写最少的代码让它通过
3. **重构**：在测试保持绿色的前提下清理代码

## 测试文件组织

```
src/modules/[name]/__tests__/
  ├── [name].schema.test.ts    # 纯 Zod 校验（无需 mock）
  ├── [name].service.test.ts   # Service + 被 mock 的 DB
  ├── [name].routes.test.ts    # 通过 app.request() + mock 的 service 测试路由
  └── [name].integration.test.ts # 真实 DB + 事务回滚
```

## 用 `app.request()` 做路由测试

使用 `app.request()`（而不是 `testClient()`）——`testClient()` 要求路由定义以链式方式书写，
而本项目使用 `app.route()` 挂载。

```typescript
import { describe, it, expect, mock, afterEach } from "bun:test";

// 在导入 routes 之前先 mock service
mock.module("../achievements.service", () => ({
  achievementsService: {
    listAll: mock(() => Promise.resolve({
      total: 1, page: 1, limit: 20, totalPages: 1, items: [{ id: "1" }],
    })),
  },
}));

mock.module("../../../middlewares/auth.middleware", () => ({
  requireAuth: mock(() => async (c: any, next: any) => {
    c.set("user", { id: "u1", role: "admin", status: "active" });
    await next();
  }),
  requireRole: mock((..._: string[]) => async (_c: any, next: any) => {
    await next();
  }),
}));

import { achievementsRouter } from "../achievements.routes";

describe("GET /achievements", () => {
  afterEach(() => mock.restore());

  it("returns paginated list", async () => {
    const res = await achievementsRouter.request("/");
    expect(res.status).toBe(200);
    expect((await res.json()).items).toHaveLength(1);
  });
});
```

## Service 测试（mock DB）

```typescript
import { describe, it, expect, mock, afterEach } from "bun:test";

mock.module("#database", () => ({
  db: {
    query: { achievements: { findFirst: mock(() => Promise.resolve(null)) } },
    delete: mock(() => ({ where: mock(() => Promise.resolve()) })),
  },
}));

import { achievementsService, AchievementNotFoundError } from "../achievements.service";

describe("achievementsService.delete", () => {
  afterEach(() => mock.restore());
  it("throws when not found", () => {
    expect(achievementsService.delete("missing")).rejects.toThrow(AchievementNotFoundError);
  });
});
```

## Schema 测试（纯函数）

```typescript
import { describe, it, expect } from "bun:test";
import { insertSchema, listQuerySchema } from "../achievements.schema";

describe("insertSchema", () => {
  it("rejects short title", () => {
    expect(insertSchema.safeParse({ title: "Ab" }).success).toBe(false);
  });
  it("accepts valid input", () => {
    expect(insertSchema.safeParse({
      title: "Math Olympiad",
      type: "academic",
      level: "national",
      rank: 1,
      academicYearId: "550e8400-e29b-41d4-a716-446655440000",
    }).success).toBe(true);
  });
});

describe("listQuerySchema", () => {
  it("page 默认为 1，limit 默认为 20", () => {
    const r = listQuerySchema.parse({});
    expect(r.page).toBe(1);
    expect(r.limit).toBe(20);
  });
  it("coerces strings", () => {
    expect(listQuerySchema.parse({ page: "3" }).page).toBe(3);
  });
  it("rejects limit>100", () => {
    expect(listQuerySchema.safeParse({ limit: "200" }).success).toBe(false);
  });
});
```

## 集成测试（事务回滚）

```typescript
// src/__tests__/integration/achievements.test.ts
import { describe, it, expect } from "bun:test";
import { withTestTransaction } from "../helpers/test-db";
import { achievements } from "#database/schema";
import { eq } from "drizzle-orm";

describe("Achievements DB", () => {
  it("creates and retrieves", async () => {
    await withTestTransaction(async (tx) => {
      const [created] = await tx.insert(achievements).values({
        title: "Test", type: "academic", level: "national", rank: 1, academicYearId: "uuid",
      }).returning();
      const found = await tx.query.achievements.findFirst({
        where: eq(achievements.id, created!.id),
      });
      expect(found!.title).toBe("Test");
    });
  });
});
```

## 共享辅助函数

```typescript
// src/__tests__/helpers/mock-auth.ts
export function mockAuthMiddleware(user = { id: "u1", name: "Admin", role: "admin", status: "active" }) {
  mock.module("../../middlewares/auth.middleware", () => ({
    requireAuth: mock(() => async (c: any, next: any) => {
      c.set("user", user);
      await next();
    }),
    requireRole: mock((..._: string[]) => async (_c: any, next: any) => {
      await next();
    }),
  }));
}

// src/__tests__/helpers/test-db.ts
export async function withTestTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
  const db = createTestDb();
  let result: T;
  try {
    await db.transaction(async (tx) => {
      result = await fn(tx);
      throw new Error("__ROLLBACK__");
    });
  } catch (e: any) {
    if (e.message !== "__ROLLBACK__") throw e;
  }
  return result!;
}
```

## 运行测试

```bash
bun test                                     # 全部
bun test src/modules/achievements/__tests__/ # 指定目录
bun test --filter "service"                  # 按模式匹配
bun test --watch                             # 监听模式
bun test --coverage                          # 覆盖率
```

## 关键模式

1. **先 mock 再导入**：`mock.module()` 必须放在导入被测模块之前
2. **每个用例后恢复**：`afterEach(() => mock.restore())` 防止测试间污染
3. **用 `app.request()`**：不用 `testClient()`——前者兼容 `app.route()` 挂载方式
4. **Schema 测试保持纯净**：无需 mock，只做 `safeParse` 断言
5. **集成测试回滚**：`withTestTransaction` 自动撤销 DB 变更

## 参考

- https://bun.sh/docs/cli/test
- https://bun.sh/docs/test/mocks
