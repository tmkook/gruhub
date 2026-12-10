/** 权限点定义：code 与路由 requirePermission() 校验码一致 */
export interface PermissionDef {
  code: string;
  name: string;
  group: string;
  description: string;
}

/** 后台权限点目录（内置，供种子数据与文档对齐） */
export const PERMISSION_CATALOG: PermissionDef[] = [
  // 系统
  { code: "system.account.view", name: "账号查看", group: "系统", description: "查看管理员账号列表" },
  { code: "system.account.write", name: "账号管理", group: "系统", description: "新增、编辑、停用、删除账号与重置密码" },
  { code: "system.role.view", name: "角色查看", group: "系统", description: "查看角色列表与授权" },
  { code: "system.role.write", name: "角色管理", group: "系统", description: "新增、编辑、删除角色并分配权限" },
  { code: "system.permission.view", name: "权限查看", group: "系统", description: "查看权限点目录" },
  { code: "system.permission.write", name: "权限管理", group: "系统", description: "新增、编辑、删除权限点" },
  { code: "system.settings.view", name: "配置查看", group: "系统", description: "查看系统配置" },
  { code: "system.settings.write", name: "配置管理", group: "系统", description: "新增、编辑、启停、删除系统配置" },
  { code: "system.menu.view", name: "菜单查看", group: "系统", description: "查看侧栏菜单配置" },
  { code: "system.menu.write", name: "菜单管理", group: "系统", description: "编辑侧栏菜单名称、顺序与显示状态" },
  // 看板
  { code: "dashboard.gateway.view", name: "网关看板", group: "看板", description: "查看网关交易与成功率" },
  { code: "dashboard.merchant.view", name: "商户看板", group: "看板", description: "查看商户交易走势" },
  { code: "dashboard.system.view", name: "系统看板", group: "看板", description: "查看全站交易与利润" },
  // 商户
  { code: "merchant.manage.view", name: "商户查看", group: "商户", description: "查看商户列表与详情" },
  { code: "merchant.manage.write", name: "商户管理", group: "商户", description: "新增、编辑、删除商户，充值调账，绑定应用与产品" },
  { code: "merchant.app.view", name: "商户应用查看", group: "商户", description: "查看商户应用" },
  { code: "merchant.app.write", name: "商户应用管理", group: "商户", description: "新增、编辑、删除应用与重置密钥" },
  { code: "merchant.stats.view", name: "商户统计", group: "商户", description: "查看商户日统计" },
  { code: "merchant.wallet.view", name: "商户钱包查看", group: "商户", description: "查看商户钱包余额" },
  { code: "merchant.wallet.write", name: "商户钱包管理", group: "商户", description: "充值、调账、停用、启用钱包" },
  { code: "merchant.bill.view", name: "商户账单", group: "商户", description: "查看商户钱包流水账单" },
  // 产品
  { code: "product.manage.view", name: "产品查看", group: "产品", description: "查看产品列表" },
  { code: "product.manage.write", name: "产品管理", group: "产品", description: "新增、编辑、删除产品与绑定通道" },
  { code: "channel.manage.view", name: "通道查看", group: "产品", description: "查看通道列表" },
  { code: "channel.manage.write", name: "通道管理", group: "产品", description: "新增、编辑、删除通道与绑定网关" },
  { code: "gateway.manage.view", name: "网关查看", group: "产品", description: "查看网关列表" },
  { code: "gateway.manage.write", name: "网关管理", group: "产品", description: "新增、编辑、删除网关与适配器配置" },
  { code: "interface.manage.view", name: "支付接口查看", group: "产品", description: "查看适配器注册表" },
  { code: "interface.manage.write", name: "支付接口管理", group: "产品", description: "登记、编辑、删除适配器" },
  // 上游管理
  { code: "upstream.client.view", name: "核销客户查看", group: "上游管理", description: "查询客户、余额、限额与统计" },
  { code: "upstream.client.write", name: "核销客户管理", group: "上游管理", description: "管理客户资料、限额与启用状态" },
  { code: "upstream.client.balance", name: "核销客户调账", group: "上游管理", description: "增加或扣减核销客户余额" },
  { code: "upstream.device.view", name: "核销设备查看", group: "上游管理", description: "查询设备状态与统计" },
  { code: "upstream.device.write", name: "核销设备管理", group: "上游管理", description: "管理设备优先级与启用状态" },
  { code: "upstream.account.view", name: "核销账号查看", group: "上游管理", description: "查询账号授权状态与统计" },
  { code: "upstream.account.write", name: "核销账号管理", group: "上游管理", description: "管理账号优先级与启用状态" },
  { code: "upstream.pool.view", name: "核销码池查看", group: "上游管理", description: "查询支付、分配与通知状态" },
  { code: "upstream.pool.write", name: "核销码池管理", group: "上游管理", description: "管理预订单批量任务和通知异常" },
  // 订单
  { code: "order.payin.view", name: "代收订单查看", group: "订单", description: "查看代收订单" },
  { code: "order.payin.operate", name: "代收订单操作", group: "订单", description: "查单、冲正代收订单" },
  { code: "order.payout.view", name: "代付订单查看", group: "订单", description: "查看代付订单" },
  { code: "order.payout.operate", name: "代付订单操作", group: "订单", description: "查单、冲正、退单代付订单" },
  { code: "order.settlement.view", name: "结算管理", group: "订单", description: "查看结算订单" },
  { code: "order.settlement.operate", name: "结算重试", group: "订单", description: "将失败结算重新排队" },
  { code: "order.callback.view", name: "回调管理", group: "订单", description: "查看回调与通知日志" },
  { code: "order.callback.operate", name: "回调重试", group: "订单", description: "重试商户通知" },
];

export const PERMISSION_ALL = PERMISSION_CATALOG.map((item) => item.code);

export const PERMISSION_CATALOG_BY_CODE = new Map(
  PERMISSION_CATALOG.map((item) => [item.code, item]),
);

export interface RoleSeed {
  code: string;
  name: string;
  description: string;
  builtin: boolean;
  permissions: string[] | "*";
}

/** 默认角色与权限矩阵 */
export const ROLE_SEEDS: RoleSeed[] = [
  {
    code: "admin",
    name: "管理员",
    description: "内置超级角色，拥有全部权限",
    builtin: true,
    permissions: "*",
  },
  {
    code: "operator",
    name: "运营",
    description: "订单、网关、通道查看与统计报表",
    builtin: true,
    permissions: [
      "dashboard.gateway.view",
      "dashboard.merchant.view",
      "dashboard.system.view",
      "merchant.manage.view",
      "merchant.stats.view",
      "product.manage.view",
      "channel.manage.view",
      "gateway.manage.view",
      "interface.manage.view",
      "order.payin.view",
      "order.payout.view",
      "order.settlement.view",
      "order.callback.view",
    ],
  },
  {
    code: "finance",
    name: "财务",
    description: "钱包、结算、统计与账单",
    builtin: true,
    permissions: [
      "dashboard.merchant.view",
      "dashboard.system.view",
      "merchant.manage.view",
      "merchant.stats.view",
      "merchant.wallet.view",
      "merchant.bill.view",
      "order.settlement.view",
    ],
  },
  {
    code: "merchant",
    name: "商户",
    description: "商户后台角色，仅访问自己商户的数据",
    builtin: true,
    permissions: [],
  },
];
