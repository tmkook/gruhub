import { defineConfig } from "drizzle-kit";
import { env } from "#env";

export default defineConfig({
  schema: [
    "./src/database/schema/core-schema.ts",
    "./src/database/schema/upstream-schema.ts",
    "./src/database/schema/auth-schema.ts",
    "./src/database/schema/rbac-schema.ts",
    "./src/database/schema/routing-schema.ts",
    "./src/database/schema/orders-schema.ts",
    "./src/database/schema/stats-schema.ts",
  ],
  out: "./drizzle",
  dialect: "postgresql",
  dbCredentials: { url: env.DATABASE_URL },
  verbose: true,
  strict: false,
});
