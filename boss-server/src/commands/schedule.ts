import schedules from "../../schedules.json";

const install = Bun.argv.includes("--install");
for (const [name, period] of Object.entries(schedules)) {
  const path = new URL("./" + name + ".ts", import.meta.url);
  const next = Bun.cron.parse(period);
  if (!next || !(await Bun.file(path).exists())) throw new Error("无效计划任务 " + name);
  if (install) await Bun.cron(path.href, period, "boss-" + name);
  console.log(name, period, next.toISOString(), install ? "installed" : "preview");
}
