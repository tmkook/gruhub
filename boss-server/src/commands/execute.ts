import schedules from "../../schedules.json";
import { run } from "./run";

const job = Bun.argv[2];
if (!job || !Object.hasOwn(schedules, job))
  throw new Error("可用任务 " + Object.keys(schedules).join(", "));
await run(job as keyof typeof schedules);
