# AGENTS.md — 通用开发约定

本文件是与具体项目无关的通用协作约定，适用于任何代码仓库。
项目自身的架构、业务规则、接口契约与文档索引，以项目内文档为准。
实现与文档不一致时，先与用户确认再统一对齐，不擅自改文档迁就代码。
在实现功能时请问问自己你的方案是业界最优吗？是当前最佳方案吗？
---

## 文档入口

改动前阅读对应目录的 AGENTS 和 OVERVIEW。跨服务变更核对两端契约。

| 系统 | 安装与运维 | 智能体约定 | 系统标准 |
| --- | --- | --- | --- |
| boss-server | [README](boss-server/README.md) | [AGENTS](boss-server/AGENTS.md) | [OVERVIEW](boss-server/OVERVIEW.md) |
| client-server | [README](client-server/README.md) | [AGENTS](client-server/AGENTS.md) | [OVERVIEW](client-server/OVERVIEW.md) |
| client-app | [README](client-app/README.md) | [AGENTS](client-app/AGENTS.md) | [OVERVIEW](client-app/OVERVIEW.md) |

[商户对接文档](boss-server/merchant-docking.md)、[商户操作手册](boss-server/merchant-guide.md)、[后台操作手册](boss-server/manager-guide.md) 直接提供给登录用户下载。不要写入内部凭证。

## 工作原则

1. **先读后改**：修改前先阅读相关代码、配置与文档，不基于猜测动手。
2. **最小改动**：只做任务要求或明确必要的修改，不顺手重构，不新增未被要求的抽象、配置或兼容层。
3. **文档先行**：涉及接口、数据模型、目录层级、错误码等规范性变更时，先更新对应文档，再改代码。
4. **完成即验证**：项目完成后统一运行已有的类型检查、测试或构建命令直到验收通过。
5. **破坏性变更先确认**：表结构、公共接口、数据迁移等不可逆变更，先与用户确认。

## 不要做的事

- ❌ 不要跳过文档直接做规范性改动。
- ❌ 不要发明项目文档中不存在的目录层级或技术选型。
- ❌ 表格只能显示本表自有字段或通过外键直接向外关联的名称/链接，禁止显示本表不存在的字段或裸露原始外键 ID。
- ❌ 不要提交无法通过类型检查或测试的代码（除非明确说明）。
- ❌ 不要提交临时调试代码、注释掉的代码或本地环境配置。
- ❌ 不要输出与当前任务无关的大段重构或说明。

## 沟通

- 回答简洁，先给结论或动作，再给必要说明。
- 引用代码时使用带路径（和行号）的可点击链接。
