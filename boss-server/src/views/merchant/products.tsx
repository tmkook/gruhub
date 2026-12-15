import { fmtAmount, fmtPercentBp } from "../shared/orders";
import {
  ColumnFilter,
  SimpleFilterBar,
  FilterInput,
  FilterSelect,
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

export function MerchantProductsPage(props: { filters?: { q?: string; enabled?: string; direction?: string }; products: MerchantProductRow[] }) {
  return (
    <>
      <ListHeader
        breadcrumbs={[
          { label: "首页", href: "/merchant" },
          { label: "主通道授权" },
        ]}
      />
      <ListPanel>
        <SimpleFilterBar action="/merchant/products" resetHref="/merchant/products">
          <FilterInput label="主通道名称 / 编码" name="q" value={props.filters?.q} />
          <FilterSelect label="状态" name="enabled" value={props.filters?.enabled ?? ""} options={[
            {value: "", label: "全部状态"}, {value: "true", label: "启用"}, {value: "false", label: "停用"},
          ]} />
          <FilterSelect label="方向" name="direction" value={props.filters?.direction ?? ""} options={[
            {value: "", label: "全部方向"}, {value: "payin", label: "代收"}, {value: "payout", label: "代付"},
          ]} />
        </SimpleFilterBar>
        <TableToolbar
          left={
            <ColumnFilter
              id="merchant-products"
              columns={[
                { key: "code", label: "主通道编码" },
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
                <th data-column="code">主通道编码</th>
                <th>主通道名称</th>
                <th>方向</th>
                <th data-column="fee" class="text-right">费率</th>
                <th class="text-right">固定费</th>
                <th data-column="status">状态</th>
              </tr>
            </thead>
            <tbody>
              {props.products.length === 0 ? (
                <EmptyRow colSpan={6} text="暂无已授权的主通道" />
              ) : (
                props.products.map((product) => (
                  <tr>
                    <td data-column="code" class="font-mono text-xs">
                      {product.code ?? "-"}
                    </td>
                    <td class="font-medium">{product.name ?? "-"}</td>
                    <td>{product.direction === "payin" ? "代收" : "代付"}</td>
                    <td data-column="fee" class="text-right tabular-nums">
                      {fmtPercentBp(product.fee_rate)}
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
