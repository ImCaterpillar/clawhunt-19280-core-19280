# 任务说明：物业维保小程序 · 工单列表与详情联动修复

## 1. 背景
你接手了一个已在运行的微信小程序工程「物业维保工单」（代码位于 `workspace/`）。工单列表页支持 Tab（全部 / 待处理 / 处理中 / 已完成）筛选、关键字搜索、下拉刷新与一键推进状态；详情页支持查看工单、修改备注与推进工单状态。数据通过 `miniprogram/services/mockApi.js` 提供的离线异步接口获取。

近期用户反馈：网络抖动时列表数据“串台”、切 Tab 偶尔显示上一个搜索词的结果、详情页修改状态返回列表后仍是旧数据、顶部 Tab 角标计数不准。请你在**保留现有页面结构与既有功能**的前提下修复并完善工程。

## 2. 运行与验收命令
- 所有代码改动仅限 `workspace/` 目录内（不得修改、复制或覆盖 `verifier/`）。
- 零外部依赖，Node.js 20+ 直接运行：
  ```bash
  node verifier/run_all.js
  # 或指定被测目录：
  WORKSPACE_DIR=/path/to/workspace node verifier/run_all.js
  ```
- 初始代码直接运行 `verifier` 不通过（退出码 1）；完整正确修复后退出码为 0 并输出 `REWARD: 1.0`。

## 3. 离线接口契约（既有服务，可保持签名调用）
`const api = require('../../services/mockApi')` → `api.request(endpoint, params)` 返回 Promise：

1. `listOrders`：参数 `{ status, keyword, page, pageSize }`
   - 返回 `{ list, total, counts, serverTime }`
   - `list` 已按 `priority` 升序、`createdAt` 降序排序；
   - `counts` 为**符合当前 keyword 但在全部状态下统计**的分面角标 `{ all, pending, processing, done }`，可直接用于 Tab 角标展示。
2. `getOrder`：参数 `{ id }` → `{ order, serverTime }`
3. `transitionOrder`：参数 `{ id, targetStatus, remark }` → `{ order, serverTime }`
   - 合法状态流转：`pending → processing`、`processing → done`；`done` 为终态；`pending` 不可直接跳 `done`。
   - 非法跳转或找不到工单会 reject。

## 4. 必须满足的行为规范（Verifier 逐条覆盖）
1. **纯函数与状态机（`miniprogram/utils/orderRules.js`）**
   - `canTransition(from, to)` 只允许 `pending->processing` 与 `processing->done`。
   - `sortOrders(list)` 按优先级升序、同优先级按 `createdAt` 降序返回**新数组**，不得原地修改传入数组。
   - `mergeById(existing, incoming)` 按 `id` 合并并用新记录覆盖旧记录，返回新数组且不得修改入参。
   - `matchesQuery(order, status, keyword)` 与 `normalizeKeyword` 正确处理状态过滤和去空白关键字匹配。
2. **异步竞态防护（列表页 `pages/orders/orders.js`）**
   - 快速连续切换 Tab（例如 `pending` 慢请求后发起 `done` 快请求），**较晚发起且当前仍为选中条件的请求结果必须生效**，旧 Tab 的迟到响应不得覆盖新 Tab 的 `orders` / `counts`。
   - 快速输入关键字触发多次搜索（例如先输入“泵房”再改为“空调”），旧关键字迟到响应不得覆盖最新关键字结果。
   - 不得用 `setTimeout` 人为延时糊住竞态（防作弊静态检查会拒绝页面里的 `setTimeout(`）。
3. **缓存正确性（`utils/orderCache.js` + 列表页）**
   - `makeKey(status, keyword)` 必须同时区分 `status` 与规范化后的 `keyword`（不同关键字/不同状态得到不同 key，相同条件稳定）。
   - `createOrderCache({ ttlMs, now })` 支持自定义时钟与过期时间，`get(key)` 对超过 TTL 的条目返回 `null` 并清除。
   - `invalidatePrefix(prefix)` 清除**所有以 prefix 开头**的缓存键（前缀失效，而非仅精确匹配单个 key）。
   - 缓存命中时可以展示缓存，但切换关键字/Tab 时绝不能把另一个查询条件的缓存结果当成当前结果展示。
4. **跨页联动与缓存失效（详情页 + 列表页）**
   - 在详情页推进工单状态成功（`advanceStatus`）后，返回/切回列表页待处理 Tab，已推进的工单**不得**继续因本地旧缓存留在待处理列表中；在处理中 Tab 能看到该工单。
   - 详情页保存备注（`submitRemark`）与列表页快捷推进（`onQuickAdvance`）成功后也应使相关缓存失效并同步视图。
5. **角标与快捷操作、异常恢复**
   - Tab 角标 `counts` 使用后端返回的分面统计（或等价准确口径）：初始为 `{ all: 8, pending: 4, processing: 2, done: 2 }`。
   - `onQuickAdvance` 通过 `transitionOrder` 接口推进状态后：列表对应项更新、缓存失效，`pending` 角标从 4 变为 3、`processing` 从 2 变为 3、`all` 保持 8。
   - `onPullDownRefresh` 完成后 `refreshing=false`、`loading=false` 且清空历史 `errorMsg`。
   - 列表请求失败时必须结束 `loading` 并写入非空 `errorMsg`；后续重试成功后清除 `errorMsg` 并恢复数据展示。
6. **工程完整性**
   - 保留全部原有页面、组件模板与配置文件路径；保留对 `mockApi.request` 的真实网络调用，不可硬编码列表或本地假数据绕过服务层。

## 5. 允许的实现方式
- 请求序号（request sequence / token）、AbortController 封装或基于当前查询条件的响应校验均可。
- 跨页缓存失效可调用共享 `orderCache` 实例上的 `invalidatePrefix` / `clear`，或维护版本号等机制。
- 本包附带的 `solution/reference.patch`（请求序号方案）与 `solution/alternative.patch`（查询条件校验 + 乐观合并方案）代表两种不同正确实现，均通过全部测试。
