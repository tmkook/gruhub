import { run } from "./run";
export default { scheduled: () => run("stats-daily") };
