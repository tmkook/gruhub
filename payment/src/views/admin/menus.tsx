import type { AdminMenuItem } from "../../services/admin-menus.service";
import { ADMIN_MENU_ROUTES } from "../layouts";
import {
  EmptyRow,
  ErrorAlert,
  FormDialog,
  ListFooter,
  ListHeader,
  ListPanel,
  NoticeAlert,
  OpenDialogButton,
  RowActions,
  SelectField,
  StatusBadge,
  TableToolbar,
  TableWrap,
  TextField,
} from "../shared/ui";

export function MenusPage(props: {
  menus: AdminMenuItem[];
  edit?: number;
  canWrite: boolean;
  error?: string;
  notice?: string;
}) {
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
  const allAssigned = new Set(props.menus.map((row) => row.href));

  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/admin" },
          { label: "系统管理" },
          { label: "菜单管理" },
        ]}
      />
      {props.error ? <ErrorAlert message={props.error} /> : null}
      {props.notice ? <NoticeAlert message={props.notice} tone="success" /> : null}

      <ListPanel>
        <TableToolbar
          left={
            <span class="text-sm text-muted-foreground">
              调整侧边栏分组、页面归属与展示顺序
            </span>
          }
          right={
            props.canWrite ? (
              <OpenDialogButton dialogId="create-menu">新建</OpenDialogButton>
            ) : null
          }
        />

        <TableWrap plain>
          <table class="table data-table">
            <thead>
              <tr>
                <th>菜单</th>
                <th>类型</th>
                <th>页面路径</th>
                <th class="text-right">顺序</th>
                <th>状态</th>
                {props.canWrite ? <th class="text-right">操作</th> : null}
              </tr>
            </thead>
            <tbody>
              {tree.length === 0 ? (
                <EmptyRow colSpan={props.canWrite ? 6 : 5} text="暂无菜单" />
              ) : (
                tree.map(({ row, depth }) => {
                  const hasChildren = (children.get(row.id)?.length ?? 0) > 0;
                  return (
                    <tr>
                      <td class={depth === 0 ? "font-medium" : undefined}>
                        <span
                          style={`padding-inline-start:${Math.min(depth, 12) * 1.25}rem`}
                        >
                          {depth > 0 ? "└ " : ""}
                          {row.label}
                        </span>
                      </td>
                      <td>
                        <span class="badge" data-variant="secondary">
                          {row.href ? "页面" : "分组"}
                        </span>
                      </td>
                      <td class="font-mono text-xs text-muted-foreground">
                        {row.href ?? "-"}
                      </td>
                      <td class="text-right tabular-nums">{row.sort_order}</td>
                      <td>
                        <StatusBadge
                          enabled={row.enabled}
                          activeLabel="显示"
                          inactiveLabel="隐藏"
                        />
                      </td>
                      {props.canWrite ? (
                        <td class="text-right">
                          <RowActions
                            id={`menu-${row.id}`}
                            items={[
                              {
                                label: "编辑",
                                dialog: `edit-menu-${row.id}`,
                              },
                              {
                                label: "删除",
                                action: `/admin/menus/${row.id}/delete`,
                                confirm: "确定删除该菜单？",
                                disabled: hasChildren,
                                tone: "danger",
                                divider: true,
                              },
                            ]}
                          />
                        </td>
                      ) : null}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </TableWrap>
        <ListFooter total={tree.length} />
      </ListPanel>

      {props.canWrite ? (
        <>
          <FormDialog
            id="create-menu"
            label="新建菜单"
            description="不选择页面时创建为导航分组。"
            action="/admin/menus"
            submitLabel="创建"
          >
            <TextField
              id="create-menu-label"
              label="名称"
              name="label"
              maxlength={64}
              required
            />
            <SelectField
              id="create-menu-parent"
              label="父级"
              name="parent_id"
              value=""
              options={[
                { value: "", label: "一级菜单" },
                ...tree
                  .filter(({ row }) => !row.href)
                  .map(({ row, depth }) => ({
                    value: String(row.id),
                    label: `${"　".repeat(depth)}${row.label}`,
                  })),
              ]}
            />
            <SelectField
              id="create-menu-href"
              label="页面"
              name="href"
              value=""
              options={[
                { value: "", label: "分组（无页面链接）" },
                ...ADMIN_MENU_ROUTES.filter(
                  (route) => !allAssigned.has(route.href),
                ).map((route) => ({
                  value: route.href,
                  label: `${route.label} (${route.href})`,
                })),
              ]}
            />
            <TextField
              id="create-menu-sort"
              label="顺序"
              name="sort_order"
              type="number"
              value="10"
              min={0}
              max={9999}
              required
            />
            <SelectField
              id="create-menu-enabled"
              label="状态"
              name="enabled"
              value="true"
              options={[
                { value: "true", label: "显示" },
                { value: "false", label: "隐藏" },
              ]}
            />
          </FormDialog>

          {tree.map(({ row }) => {
            const unavailableParents = new Set([
              row.id,
              ...flatten(row.id).map((item) => item.row.id),
            ]);
            const assignedOthers = new Set(
              props.menus
                .filter((item) => item.id !== row.id)
                .map((item) => item.href),
            );
            return (
              <FormDialog
                id={`edit-menu-${row.id}`}
                label={`编辑菜单 · ${row.label}`}
                action="/admin/menus"
                submitLabel="保存"
              >
                <input type="hidden" name="id" value={String(row.id)} />
                <TextField
                  id={`edit-menu-${row.id}-label`}
                  label="名称"
                  name="label"
                  value={row.label}
                  maxlength={64}
                  required
                />
                <SelectField
                  id={`edit-menu-${row.id}-parent`}
                  label="父级"
                  name="parent_id"
                  value={row.parent_id ? String(row.parent_id) : ""}
                  options={[
                    { value: "", label: "一级菜单" },
                    ...tree
                      .filter(
                        ({ row: candidate }) =>
                          !candidate.href && !unavailableParents.has(candidate.id),
                      )
                      .map(({ row: candidate, depth }) => ({
                        value: String(candidate.id),
                        label: `${"　".repeat(depth)}${candidate.label}`,
                      })),
                  ]}
                />
                <SelectField
                  id={`edit-menu-${row.id}-href`}
                  label="页面"
                  name="href"
                  value={row.href ?? ""}
                  options={[
                    { value: "", label: "分组（无页面链接）" },
                    ...ADMIN_MENU_ROUTES.filter(
                      (route) => !assignedOthers.has(route.href),
                    ).map((route) => ({
                      value: route.href,
                      label: `${route.label} (${route.href})`,
                    })),
                  ]}
                />
                <TextField
                  id={`edit-menu-${row.id}-sort`}
                  label="顺序"
                  name="sort_order"
                  type="number"
                  value={String(row.sort_order)}
                  min={0}
                  max={9999}
                  required
                />
                <SelectField
                  id={`edit-menu-${row.id}-enabled`}
                  label="状态"
                  name="enabled"
                  value={row.enabled ? "true" : "false"}
                  options={[
                    { value: "true", label: "显示" },
                    { value: "false", label: "隐藏" },
                  ]}
                />
              </FormDialog>
            );
          })}
        </>
      ) : null}
    </>
  );
}
