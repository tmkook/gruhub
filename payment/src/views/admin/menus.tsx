import type { MenuOverride } from "../../services/admin-menus.service";
import { EDITABLE_ADMIN_MENU } from "../layouts";
import { ErrorAlert, ListHeader, ListPanel, TableWrap } from "../shared/ui";

export function MenusPage(props: { overrides: MenuOverride[]; canWrite: boolean; error?: string }) {
  const overrides = new Map(props.overrides.map((item) => [item.href, item]));
  return (
    <>
      {props.error && <ErrorAlert message={props.error} />}
      <ListHeader breadcrumbs={[{ label: "首页", href: "/admin" }, { label: "系统" }, { label: "菜单管理" }]} />
      <ListPanel>
        <TableWrap>
          <table class="table">
            <thead><tr><th>分组</th><th>路由</th><th>菜单设置</th></tr></thead>
            <tbody>
              {EDITABLE_ADMIN_MENU.map((item) => {
                const setting = overrides.get(item.href);
                return (
                  <tr>
                    <td>{item.group}</td><td>{item.href}</td>
                    <td>
                      <form method="post" action="/admin/menus" class="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="href" value={item.href} />
                        <label>名称<input class="input block" name="label" value={setting?.label ?? item.label}
                          required maxLength={64} disabled={!props.canWrite} /></label>
                        <label>顺序<input class="input block w-20" type="number" name="sort_order" min="0" max="9999"
                          value={setting?.sort_order ?? item.sort_order} required disabled={!props.canWrite} /></label>
                        <label>显示<select class="select block" name="enabled" disabled={!props.canWrite}>
                          <option value="true" selected={setting?.enabled !== false}>显示</option>
                          <option value="false" selected={setting?.enabled === false}>隐藏</option>
                        </select></label>
                        {props.canWrite && <button class="btn" type="submit">保存</button>}
                      </form>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableWrap>
      </ListPanel>
    </>
  );
}
