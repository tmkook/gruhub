import { Hono } from "hono";
import { csrf } from "hono/csrf";
import { logger } from "#library/logger";
import { type AuthContext, requirePermission, hasPermission } from "../../middlewares/auth";
import { execute, pageOf, resources, serviceHealth, type Resource } from "../../modules/verification";
import { ClientServerError } from "../../clients/client-server";
import { VerificationPage } from "../../views/admin/verification";
import { errorRedirect, formValues, noticeRedirect, parsePagination } from "./utils";

export const verificationRouter = new Hono<AuthContext>();
verificationRouter.use("/verification/*", csrf());

for (const kind of Object.keys(resources) as Resource[]) {
  const path = "/verification/" + kind;
  const permission = "verification." + kind;
  verificationRouter.get(path, requirePermission(permission + ".view"), async (c) => {
    const query = c.req.query();
    const { page, limit } = parsePagination(query);
    const [result, health] = await Promise.all([
      pageOf(kind, query, page, limit).catch(() => null),
      kind === "device" ? serviceHealth().catch(() => null) : null,
    ]);
    return c.render(
      <VerificationPage
        {...{ kind, page, limit, result, health, query }}
        write={kind !== "ledger" && hasPermission(c, permission + ".write")}
        balance={kind === "user" && hasPermission(c, "verification.user.balance")}
      />,
      { title: resources[kind].title, user: c.get("user") },
    );
  });

  if (kind === "ledger") continue;
  verificationRouter.post(path + "/:action", requirePermission(permission + ".view"), async (c) => {
    const action = c.req.param("action")!;
    if (!hasPermission(c, permission + (action === "balance" ? ".balance" : ".write")))
      return c.text("Forbidden", 403);
    const form = formValues(await c.req.parseBody());
    const log = logger.child({ actor: c.get("user").id, kind, action, target: form.key });
    try {
      const msg = await execute(kind, action, form);
      log.info("核销管理操作完成");
      return c.redirect(noticeRedirect("/admin" + path, msg), 303);
    } catch (err) {
      log.warn("核销管理操作失败");
      return c.redirect(
        errorRedirect(
          "/admin" + path,
          err instanceof ClientServerError && err.status < 500
            ? err.message
            : "操作未确认，请检查输入或核销服务状态",
        ),
        303,
      );
    }
  });
}
