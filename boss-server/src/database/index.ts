import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { env } from "#env";
import * as schema from "./schema";

const connectionString = env.DATABASE_URL;

/** 全局 PG 连接池（HTTP 进程与 Jobs 进程各自持有一份） */
export const client = postgres(connectionString, {
  max: env.DATABASE_POOL_MAX,
  onnotice: () => {},
});

export const db = drizzle(client, { schema });
export * as tables from "./schema";
