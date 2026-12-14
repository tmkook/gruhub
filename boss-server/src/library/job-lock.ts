import postgres from "postgres";
import { env } from "#env";

/** A session lock stays on one connection, independent of the worker's query pool. */
export async function acquireJobLock(name: string): Promise<(() => Promise<void>) | undefined> {
  const lockSession = postgres(env.DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    const [row] = await lockSession<{ locked: boolean }[]>`select pg_try_advisory_lock(hashtext(${name})) as locked`;
    if (row?.locked) return () => lockSession.end();
  } catch (error) {
    await lockSession.end();
    throw error;
  }
  await lockSession.end();
}
