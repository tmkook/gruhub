import os from "node:os";
import { statfsSync } from "node:fs";
import { sql } from "drizzle-orm";
import { db } from "#database";

export interface DiskUsage {
  total: number;
  free: number;
  used: number;
}

export interface SystemHealth {
  checked_at: Date;
  hostname: string;
  platform: string;
  arch: string;
  cpu_count: number;
  uptime_seconds: number;
  load: [number, number, number];
  memory_total: number;
  memory_free: number;
  memory_used: number;
  disk: DiskUsage | null;
  database: {
    ok: boolean;
    latency_ms: number | null;
    version: string | null;
    connections: number | null;
    error?: string;
  };
}

export const healthService = {
  async snapshot(): Promise<SystemHealth> {
    const startedAt = Date.now();
    let database: SystemHealth["database"] = {
      ok: false,
      latency_ms: null,
      version: null,
      connections: null,
    };

    try {
      const rows = await db.execute<{
        version: string;
        connections: number;
      }>(sql`
        select
          current_setting('server_version') as version,
          (select count(*)::int from pg_stat_activity where datname = current_database()) as connections
      `);
      const row = rows[0];
      database = {
        ok: true,
        latency_ms: Date.now() - startedAt,
        version: row?.version ?? null,
        connections: row ? Number(row.connections) : null,
      };
    } catch (err) {
      database = {
        ...database,
        latency_ms: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const memoryTotal = os.totalmem();
    const memoryFree = os.freemem();
    const load = os.loadavg() as [number, number, number];

    return {
      checked_at: new Date(),
      hostname: os.hostname(),
      platform: `${os.platform()} ${os.release()}`,
      arch: os.arch(),
      cpu_count: os.cpus().length,
      uptime_seconds: Math.round(os.uptime()),
      load,
      memory_total: memoryTotal,
      memory_free: memoryFree,
      memory_used: memoryTotal - memoryFree,
      disk: readDisk("/"),
      database,
    };
  },
};

function readDisk(path: string): DiskUsage | null {
  try {
    const stats = statfsSync(path);
    const total = stats.blocks * stats.bsize;
    const free = stats.bavail * stats.bsize;
    return { total, free, used: total - free };
  } catch {
    return null;
  }
}
