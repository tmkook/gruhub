import { fmtAmount } from "../shared/orders";
import {
  ColumnFilter,
  EmptyRow,
  ListFooter,
  ListHeader,
  ListPanel,
  TableToolbar,
  TableWrap,
} from "../shared/ui";

export interface MerchantProductRow {
  id: number;
  product_id: number;
  code: string | null;
  name: string | null;
  direction: string;
  fee_rate: number;
  fee_fixed: number;
  enabled: boolean;
}

export function MerchantProductsPage(props: { products: MerchantProductRow[] }) {
  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/merchant" },
          { label: "产品授权" },
        ]}
      />
      <ListPanel>
        <TableToolbar
          left={
            <ColumnFilter
              id="merchant-products"
              columns={[
                { key: "code", label: "产品编码" },
                { key: "fee", label: "费率" },
                { key: "status", label: "状态" },
              ]}
            />
          }
          right={
            <span class="text-sm text-muted-foreground">
              费率由平台配置，如有异议请联系客服
            </span>
          }
        />
        <TableWrap plain>
          <table class="table data-table" data-column-scope="merchant-products">
            <thead>
              <tr>
                <th data-column="code">产品编码</th>
                <th>产品名称</th>
                <th>方向</th>
                <th data-column="fee" class="text-right">费率（bp）</th>
                <th class="text-right">固定费</th>
                <th data-column="status">状态</th>
              </tr>
            </thead>
            <tbody>
              {props.products.length === 0 ? (
                <EmptyRow colSpan={6} text="暂无授权产品" />
              ) : (
                props.products.map((product) => (
                  <tr>
                    <td data-column="code" class="font-mono text-xs">
                      {product.code ?? "-"}
                    </td>
                    <td class="font-medium">{product.name ?? "-"}</td>
                    <td>{product.direction === "payin" ? "代收" : "代付"}</td>
                    <td data-column="fee" class="text-right tabular-nums">
                      {product.fee_rate}
                    </td>
                    <td class="text-right tabular-nums">
                      {fmtAmount(product.fee_fixed)}
                    </td>
                    <td data-column="status">
                      <span
                        class={
                          product.enabled
                            ? "badge inline-flex items-center gap-1.5 bg-emerald-50 text-emerald-700"
                            : "badge inline-flex items-center gap-1.5"
                        }
                        data-variant={product.enabled ? undefined : "secondary"}
                      >
                        {product.enabled ? "启用" : "停用"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </TableWrap>
        <ListFooter total={props.products.length} />
      </ListPanel>
    </>
  );
}
