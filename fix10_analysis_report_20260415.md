# 04092155实盘代码22_fix10.txt 分析报告

## 一、语法检查

**结果：✅ 通过**

- AST 解析无错误
- 代码结构完整，4623 行，279,250 bytes
- 函数数量：41 个

---

## 二、功能完整度检查

| 功能模块 | 状态 | 数量 | 说明 |
|---------|------|------|------|
| normalize_code | ✅ | 18 处 | 代码归一化（消除 SS/SZ 与 XSHG/XSHE 双格式） |
| filter_stock_by_status | ✅ | 有定义 | ST/停牌/退市过滤函数（L485-560） |
| _batch_cache | ✅ | 6 处 | 批量缓存预取，减少 API 调用 |
| _last_suspended | ✅ | 4 处 | 停牌检查独立计时器 |
| sell_cooldown_days | ✅ | 4 处 | 卖出后冻结期 A2 |
| _update_sell_cooldown | ✅ | 有定义 | L3402-3407 |
| max_position_count | ✅ | 5 处 | 持仓数量上限 A3 |
| overheat_limit_up | ✅ | 6 处 | 涨停过热限制 A4 |
| max_total_position | ✅ | 9 处 | 总仓位比例上限 A14 |
| first_bought | ✅ | 13 处 | 防重复买入标记 |
| banned_until | ✅ | 23 处 | 冷却期字典，pkl 持久化 |
| whitelist/blacklist | ✅ | 有 | 白/黑名单，盘中 5 分钟重载 |
| dry_run | ✅ | 有 | 模拟模式，买入卖出均处理 |
| pkl 持久化 | ✅ | 有 | L1627-1720 加载，L4556-4581 保存 |

---

## 三、策略完整逻辑说明

### 3.1 持仓管理

**核心数据结构：**
- `g.trade_stock_dict` — 策略持仓字典 `{norm_stock: {buy_date, strategy_shares, buy_price, ...}}`
- `g.self_cost` — 自维护成本 `{norm_stock: {cost, shares, buy_date}}`
- `g.stock_status` — 股票状态 `{stock: {first_bought, reentry_bought, limit_confirm_count, ...}}`
- `g.banned_until` — 冷却期 `{norm_stock: 'YYYYMMDD'}`

**持仓来源铁律（FIX-POS，L2760-2857）：**
1. **铁律 A**：`trade_stock_dict` 唯一真实来源 = order() 成交回调写入
2. **铁律 B**：`broker` 持仓只做"确认/删除"，不作为新增来源
3. **铁律 C**：`broker` 没单 → 从 `trade_stock_dict` 删除（含 `self_cost`）
4. **铁律 D**：白名单/黑名单持仓独立维护，不混入策略持仓

**盘后持仓核对（after_trading_end, L4248-4397）：**
- 白名单持仓：买入不受情绪限制，卖出不受策略持仓限制
- 黑名单持仓：禁止一切操作
- 策略持仓：可操作止损/止盈/尾盘
- 非策略持仓：手动买入，不受策略管理

**实时补漏（execute_sell_logic_live L3442-3494）：**
- 检测 `self_cost` 有但 `trade_stock_dict` 无的持仓
- 用 `enable_amount < total_amount` 判断是否今日买入
- 补入 `trade_stock_dict` 并设置 `strategy_amount`

---

### 3.2 选股逻辑

**入口函数：before_trading_start (L2219-2911)**

**选股流程：**
1. **涨停选股**：`_select_limit_up_stocks()` — N 连板股票（`board_n=2`，`board_mode='above'`）
2. **首板选股**：`_select_first_board_stocks()` — 首板涨停（另有参数控制）
3. **白名单强制入池**：`whitelist` 股票绕过选股条件
4. **状态过滤**：`filter_stock_by_status()` — 过滤 ST/停牌/退市
5. **情绪过滤**：`market_sentiment_enabled=True` 时，涨停>=25 且跌停<=15 才可买入
6. **共振评分**：`intelligent_sector_resonance_analysis()` — 板块共振双维度评分

**关键参数：**
- `g.board_mode = 'above'` — 选 2 板以上
- `g.board_n = 2` — 目标连板数
- `g.stop_buy_time = "14:30"` — 停止买入时间
- `g.max_position_count = 20` — 持仓股数上限
- `g.max_total_position = 0.95` — 总仓位上限 95%
- `g.overheat_limit_up = 200` — 涨停过热阈值（全市场涨停超 200 只停买）

---

### 3.3 买入逻辑

**入口函数：execute_buy_logic_live (L3805-4160)**

**两套买入路径：**

| 路径 | 触发条件 | 特点 |
|------|---------|------|
| 回封买入 | 一字板开板后回封 | 开板后 N 分钟内回封，放量确认 |
| 追涨停 | 非一字板接近涨停 | 涨停价确认 N 个 tick 后买入 |

**买入前检查：**
1. T+1 防重复：`already_bought_today`
2. 冷却期：`banned_until >= current_date_str`（F-01 修复）
3. 新股限制：`is_new_stock()`
4. 单股仓位：`current_pos_pct >= max_position_per_stock`
5. 持仓数：`pos_count >= max_position_count`
6. 总仓位：`total_pos_pct >= max_total_position`
7. 每日买入：`daily_buy_count >= max_daily_buy`

**买入执行：**
- 计算买入金额：`buy_cash = portfolio_value * single_buy_ratio`
- 委托方式：`limit_bid_strategy='limit'` 涨停价挂单
- 成交后更新：
  - `trade_stock_dict[norm_stock]['strategy_shares']` 累加（修复 DuLm-7）
  - `self_cost[norm_stock]` 加权合并（修复 73/BUG-06）
  - `banned_until[norm_stock]` 设置冷却期
  - `daily_buy_count += 1`

**DryRun 模式（fix77/BUG-15）：**
- 设置 `status['first_bought'] = True`
- `g.daily_buy_count += 1`
- 不执行真实下单

---

### 3.4 卖出逻辑

**入口函数：execute_sell_logic_live (L3410-3770)**

**五条卖出规则（优先级从高到低）：**

| 规则 | 触发条件 | 卖出量 | 委托方式 |
|------|---------|--------|---------|
| 止损 | `loss_ratio >= stop_loss_ratio (8%)` | 策略持仓全卖 | 市价 |
| 早盘冲高 | 09:30~10:00，涨幅>=7% | 半仓 | 限价×0.98 或市价 |
| 涨停打开 | `ever_limit=True` 且 `not is_limit` | 策略持仓全卖 | 可配置 |
| 高位回落 | 从日内高点跌>=4% | 策略持仓全卖 | 市价 |
| 尾盘清仓 | 14:55 且不涨停 | 策略持仓全卖 | 市价 |

**卖出前检查：**
1. 白名单：认领为策略持仓（`strategy_amount = total_amount`）
2. 黑名单：禁止卖出，记录日志
3. 策略持仓：`strategy_amount > 0`
4. T+1 可卖：`enable_amount > 0`

**卖出执行：**
- 计算 `actual_sell = min(sell_amount, enable_amount)`
- 根据卖出原因选委托方式（A1 参数化）
- 跌停保护：限价不低于跌停价（A10）
- 成交后更新：
  - `selling_stocks[norm_stock] = now`
  - `sell_record[norm_stock].append({...})`（修复 76/BUG-09，列表累积）
  - `_last_sell_order_id`（修复 F-04，精确匹配）

**关键修复（B08/S01/F-04）：**
- 涨停打开改为独立 if（原 elif 挂在 waterfall 之后导致永远跳不到）
- 报单代码从尾盘清仓内部提取到同级
- DryRun 不写 `sell_record`（正常行为）

---

### 3.5 持久化逻辑

**initialize 加载（L1627-1720）：**
```python
pkl: strategy_data.pkl
内容：
  - trade_stock_dict（归一化后）
  - position_high
  - sell_record
  - banned_until（归一化后）
  - self_cost（归一化后）
  - last_day_asset
  - daily_buy_count（A8）：盘中重启恢复
  - selling_stocks（A9）：委托状态恢复
  - overheat_halted（A4）
  - 情绪解禁状态
```

**after_trading_end 保存（L4556-4581）：**
- 白名单自动维护：策略持仓写入 whitelist.txt（L4430-4554）
- 保存全部状态到 pkl
- 交叉核对：`trade_stock_dict` vs `self_cost` 一致性

---

## 四、fix10 关键修复列表

### P0 级（致命）修复

| 编号 | 问题 | 根因 | 修复 |
|------|------|------|------|
| **F-01** | cooldown 失效 | 买入路径不检查 banned_until | L3868 增加 `banned_until >= current_date_str` 判断 |
| **F-02** | 黑名单失效 | load_whitelist/load_blacklist 未归一化 | L668 改为 `add(normalize_code(line))` |
| **B08** | 涨停打开永远跳不到 | elif 挂在 waterfall_triggered 为 True 之后 | L3642 改为独立 if |
| **F-05a** | 实时补漏 T+1 错误 | buy_date 固定为 yesterday | L3477 用 `enable_amount < total_amount` 判断今日买入 |

### P1 级（重要）修复

| 编号 | 问题 | 修复 |
|------|------|------|
| F-03 | 盘后分类未归一化 | 5 处改用 `normalize_code(stock)` |
| F-04 | S10 多扣 | 记录 `_last_sell_order_id` 精确匹配 |
| F-06 | 加仓 buy_date 不更新 | 两处买入路径增加 `buy_date = current_date_str` |
| S01 | 报单代码嵌套在尾盘 if 内 | 提取到 L3671（8空格缩进） |
| 77/BUG-15 | DryRun 重复触发 | DryRun 模式写 `first_bought=True` |

### P2 级（体验）修复

| 编号 | 问题 | 修复 |
|------|------|------|
| B07 | real_positions 作用域 | 改用 try/except NameError |
| P-02 | 纯手动持仓识别 | 增加疑似手动日志 |

---

## 五、潜在风险点

### 5.1 已确认无风险

| 风险项 | 结论 |
|--------|------|
| DryRun sell 后 `sell_record` | ✅ 正确跳过（order_id=None，`if order_id:` 不执行） |
| self_cost 直接覆盖 | ✅ 正确（else 分支，无已有记录时创建新记录） |
| banned_until 持久化 | ✅ 已在 pkl 中（L4561） |
| normalize_code 调用 | ✅ 18 处覆盖买入/卖出/盘后 |
| filter_stock_by_status 定义 | ✅ 已定义（L485-560），ST/停牌/退市过滤 |

### 5.2 需关注的边界情况

| 风险项 | 说明 | 建议 |
|--------|------|------|
| DryRun 卖出冻结期 | `_update_sell_cooldown` 在 order_id 检查前调用，DryRun 模式仍会设置 banned_until | 功能正确（DryRun 模拟应模拟全部行为），但需确保用户知情 |
| 高位回落 VWAP | `wavg_px=0` 时跳过 VWAP 检查继续卖出 | 符合设计（无数据时不过滤） |
| enable_amount 边界 | `_ea < total_amount and _ea >= 0`，包含 `_ea=0`（不可卖） | 正确，T+1 锁定股不触发补漏 |

---

## 六、代码质量评估

### 6.1 结构合理性

- ✅ 函数职责清晰：`initialize` / `before_trading_start` / `handle_data` / `execute_sell/buy_logic_live` / `on_order_response` / `after_trading_end`
- ✅ 防刷屏设计：各检查点有 `_xxx_logged` / `_xxx_warned` 标志
- ✅ 异常处理：关键 API 调用有 try/except 包裹
- ✅ 日志丰富：关键节点有详细日志，便于调试

### 6.2 与历史版本对比

| 版本 | fix10 改进 |
|------|-----------|
| v22_fix05 | 新增 F-01~F-06 修复，全权限模式风险闭合 |
| v35/v36 | 正确包含所有 fix10 修复 |
| v37（如存在） | 应基于 fix10 继续迭代 |

---

## 七、总结

**fix10 版本状态：✅ 可投入实盘**

1. **语法正确**：AST 解析通过，无语法错误
2. **逻辑完整**：持仓/选股/买入/卖出/持久化全部模块齐备
3. **关键修复**：F-01~F-06 + B07/B08/S01/DuLm-7 等全部就位
4. **边界处理**：DryRun/黑名单/T+1 等边界情况正确处理
5. **持久化健壮**：pkl 保存/加载完整，归一化一致

**建议：**
- 确保 `whitelist.txt` / `blacklist.txt` 使用归一化格式（SS/SZ）
- 盘后关注 `[持久化-核对]` 日志，确认 `trade_stock_dict` 与 `self_cost` 一致
- 首次运行 fix10 时对比 fix09 的持仓核对输出，确认无遗漏

---

*报告生成时间：2026-04-15*
*分析工具：Python AST + 多轮结构化扫描*
