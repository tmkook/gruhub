import { logger } from "#library/logger";
import schedules from "../../schedules.json";

type Job = keyof typeof schedules;

export function createDevTick(start: Date, execute: (job: Job) => Promise<void>) {
  const tasks = (Object.keys(schedules) as Job[]).map((job) => ({
    job,
    next: Bun.cron.parse(schedules[job], start),
    running: false,
  }));
  return (now: Date) => {
    for (const task of tasks) {
      if (!task.next || now < task.next) continue;
      task.next = Bun.cron.parse(schedules[task.job], now);
      if (task.running) continue;
      task.running = true;
      void execute(task.job)
        .catch((err) => logger.error({ job: task.job, err }, "开发环境计划任务失败"))
        .finally(() => { task.running = false; });
    }
  };
}

export function startDevJobs() {
  // 一次性命令结束时会关闭数据库连接，独立运行以免影响 HTTP 服务。
  const tick = createDevTick(new Date(), async (job) => {
    const child = Bun.spawn([process.execPath, import.meta.dir + "/execute.ts", job], {
      stdout: "inherit",
      stderr: "inherit",
    });
    const code = await child.exited;
    if (code !== 0) throw new Error(`退出码 ${code}`);
  });
  setInterval(() => tick(new Date()), 1000);
  logger.info({ schedules }, "开发环境计划任务已启动");
}
