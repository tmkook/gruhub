import type { AdminMenuItem } from "../../services/admin-menus.service";
import { ADMIN_MENU_ROUTES } from "../layouts";
import {
  EmptyRow,
  ErrorAlert,
  ListHeader,
  ListPanel,
  NoticeAlert,
  TableWrap,
} from "../shared/ui";

export function MenusPage(props: {
  menus: AdminMenuItem[];
  edit?: number;
  canWrite: boolean;
  error?: string;
  notice?: string;
}) {
  const editing = props.menus.find((row) => row.id === props.edit);
  const children = new Map<number | null, AdminMenuItem[]>();
  for (const row of props.menus) {
    const siblings = children.get(row.parent_id) ?? [];
    siblings.push(row);
    children.set(row.parent_id, siblings);
  }
  function flatten(
    parent: number | null,
    depth = 0,
  ): { row: AdminMenuItem; depth: number }[] {
    return (children.get(parent) ?? []).flatMap((row) => [
      { row, depth },
      ...flatten(row.id, depth + 1),
    ]);
  }
  const tree = flatten(null);
  const unavailableParents = new Set(
    editing
      ? [editing.id, ...flatten(editing.id).map(({ row }) => row.id)]
      : [],
  );
  const assigned = new Set(
    props.menus.filter((row) => row.id !== editing?.id).map((row) => row.href),
  );
  return (
    <>
      <ListHeader
        breadcrumbs={[{ label: "首页", href: "/admin" }, { label: "菜单管理" }]}
      />
      {props.error && <ErrorAlert message={props.error} />}
      {props.notice && <NoticeAlert message={props.notice} tone="success" />}
      {props.canWrite && (
        <ListPanel>
          <form
            action="/admin/menus"
            method="post"
            class="space-y-4 p-4 sm:p-5"
          >
            <h2 class="font-semibold">{editing ? "编辑菜单" : "新增菜单"}</h2>
            <input type="hidden" name="id" value={editing?.id ?? ""} />
            <div class="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
              <label class="grid gap-1.5 text-sm">
                名称
                <input
                  name="label"
                  class="input h-9"
                  value={editing?.label}
                  required
                  maxLength={64}
                />
              </label>
              <label class="grid gap-1.5 text-sm">
                父级
                <select name="parent_id" class="select h-9">
                  <option value="">一级菜单</option>
                  {tree
                    .filter(
                      ({ row }) => !row.href && !unavailableParents.has(row.id),
                    )
                    .map(({ row, depth }) => (
                      <option
                        value={row.id}
                        selected={row.id === editing?.parent_id}
                      >
                        {"　".repeat(depth)}
                        {row.label}
                      </option>
                    ))}
                </select>
              </label>
              <label class="grid gap-1.5 text-sm">
                页面
                <select name="href" class="select h-9">
                  <option value="">分组</option>
                  {ADMIN_MENU_ROUTES.filter(
                    (route) => !assigned.has(route.href),
                  ).map((route) => (
                    <option
                      value={route.href}
                      selected={route.href === editing?.href}
                    >
                      {route.label}
                    </option>
                  ))}
                </select>
              </label>
              <label class="grid gap-1.5 text-sm">
                顺序
                <input
                  type="number"
                  name="sort_order"
                  class="input h-9"
                  value={editing?.sort_order ?? 10}
                  min="0"
                  max="9999"
                  required
                />
              </label>
              <label class="grid gap-1.5 text-sm">
                显示
                <select name="enabled" class="select h-9">
                  <option value="true" selected={editing?.enabled !== false}>
                    显示
                  </option>
                  <option value="false" selected={editing?.enabled === false}>
                    隐藏
                  </option>
                </select>
              </label>
            </div>
            <div class="flex gap-2">
              <button type="submit" class="btn">
                {editing ? "保存" : "添加菜单"}
              </button>
              {editing && (
                <a href="/admin/menus" class="btn" data-variant="outline">
                  取消
                </a>
              )}
            </div>
          </form>
        </ListPanel>
      )}
      <ListPanel>
        <TableWrap plain>
          <table class="table">
            <thead>
              <tr>
                <th>菜单</th>
                <th>页面路径</th>
                <th>顺序</th>
                <th>状态</th>
                {props.canWrite && <th>操作</th>}
              </tr>
            </thead>
            <tbody>
              {!tree.length && (
                <EmptyRow colSpan={props.canWrite ? 5 : 4} text="暂无菜单" />
              )}
              {tree.map(({ row, depth }) => (
                <tr>
                  <td>
                    <span
                      style={`padding-inline-start:${Math.min(depth, 12)}rem`}
                    >
                      {row.label}
                    </span>
                  </td>
                  <td class="text-muted-foreground">{row.href ?? "分组"}</td>
                  <td class="tabular-nums">{row.sort_order}</td>
                  <td>
                    <span
                      class="badge"
                      data-variant={row.enabled ? undefined : "secondary"}
                    >
                      {row.enabled ? "显示" : "隐藏"}
                    </span>
                  </td>
                  {props.canWrite && (
                    <td>
                      <div class="flex gap-1">
                        <a
                          href={`/admin/menus?edit=${row.id}`}
                          class="btn"
                          data-variant="ghost"
                        >
                          编辑
                        </a>
                        <form
                          method="post"
                          action={`/admin/menus/${row.id}/delete`}
                          onsubmit="return confirm('删除此菜单？')"
                        >
                          <button
                            class="btn"
                            data-variant="ghost"
                            type="submit"
                            disabled={children.has(row.id)}
                          >
                            删除
                          </button>
                        </form>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </TableWrap>
      </ListPanel>
    </>
  );
}
