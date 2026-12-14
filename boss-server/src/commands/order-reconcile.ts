import { run } from "./run";
export default { scheduled: () => run("order-reconcile") };
