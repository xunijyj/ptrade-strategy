# v22_fix05 vs v35 代码级详细对比报告

> 生成时间：2026-04-14 06:53  
> v22_fix05 路径：`d:\Users\fyxx\Desktop\量化\Debug\04092155实盘代码22_fix05.txt`（4235行）  
> v35 路径：`d:\Users\fyxx\Desktop\量化\Debug\04092155实盘代码35.txt`（3901行）

---

## 一、基础结构对比

| 维度 | v22_fix05 | v35 | 差异说明 |
|------|-----------|-----|---------|
| 总行数 | 4235 | 3901 | fix05 多 334 行 |
| 函数数量 | 39 | 38 | fix05 多 `_update_sell_cooldown` |
| 版本标识 | v202604132247（fix05） | v202604071704_v35_merged | fix05 基于v22主线 + 阿Q版功能 |
| normalize_code 方向 | SS/SZ → XSHG/XSHE | XSHG/XSHE → SS/SZ | **方向相反！fix05 全部归一为全称** |

### 函数定义对比

| 函数名 | v22_fix05 行号 | v35 行号 | 说明 |
|--------|---------------|----------|------|
| normalize_code | 298 | 240 | fix05 有完整注释+修复79标注 |
| is_mainboard_stock | 321 | 204 | v35 在前（fix05 注释更多） |
| _update_sell_cooldown | **3168** | **无** | **fix05 独有（A2功能）** |
| execute_sell_logic_live | 3176 | 2935 | fix05 多约 290 行 |
| execute_buy_logic_live | 3549 | 3252 | fix05 多约 300 行 |
| on_order_response | 3869 | 3566 | fix05 多 A6+A7+A10 逻辑 |
| after_trading_end | 3923 | 3609 | fix05 多 A8+A9+A4 持久化 |

---

## 二、v22_fix05 独有功能（A1~A10 + A14）

### A1：卖出条件开关化 + 委托方式参数化

**参数定义（fix05 行 1098~1109）：**
```python
g.stop_loss_enabled = True          # 止损开关
g.morning_profit_enabled = True     # 早盘冲高止盈开关
g.high_waterfall_enabled = True     # 高位回落止盈开关
g.limit_break_enabled = True        # 涨停打开止盈开关
g.eod_clear_enabled = True          # 尾盘清仓开关
# 委托方式
g.morning_profit_order_type = 'limit'    # 早盘冲高：限价
g.morning_profit_limit_ratio = 0.98
g.high_waterfall_order_type = 'market'   # 高位回落：市价
g.high_waterfall_limit_ratio = 0.98
g.limit_break_order_type = 'market'      # 涨停打开：市价
g.limit_break_limit_ratio = 0.98
```

**逻辑使用（fix05 卖出逻辑 3333~3448）：**
- 早盘冲高增加 `getattr(g, 'morning_profit_enabled', True)` 开关判断（行 3334）
- 高位回落增加 `getattr(g, 'high_waterfall_enabled', True)` 开关判断（行 3357）
- 涨停打开增加 `getattr(g, 'limit_break_enabled', True)` 开关判断（行 3384）
- 委托方式分支判断（行 3417~3439）：止损→强制市价、涨停打开→可配置、高位回落→可配置、早盘冲高→限价×0.98、尾盘清仓→强制市价

**v35 对应位置（行 3082~3178）：**
- 无任何开关参数，所有卖出条件始终启用
- 委托方式单一：统一 `current_price * 0.99` 限价或跌停时市价

**风险评估：** 低。开关默认全开，行为与v35一致。

---

### A2：卖出后冻结期

**fix05 独有函数（行 3168~3173）：**
```python
def _update_sell_cooldown(g, stock, now):
    """【A2】卖出后冻结期：卖出成功后记录冻结截止日期"""
    cd = getattr(g, 'sell_cooldown_days', 0)
    if cd > 0 and stock:
        g.banned_until[stock] = (now.date() + timedelta(days=cd)).strftime('%Y%m%d')
```

**参数定义（行 1093）：**
```python
g.sell_cooldown_days = 0  # 默认0天（不冻结），与v35行为一致
```

**调用位置：**
- 早盘冲高卖出后（行 3344）：`_update_sell_cooldown(g, norm_stock, now)`
- 高位回落卖出后（行 3381）
- 涨停打开卖出后（行 3392）
- 尾盘清仓卖出后（行 3401）

**v35：** 无此函数、无此参数、无此逻辑。

**风险评估：** 极低。默认 `sell_cooldown_days = 0`，不产生任何冻结行为。设为正值后才生效。

---

### A3：持仓股数量上限参数化

**fix05（行 1095 + 行 3622~3630）：**
```python
# initialize 中
g.max_position_count = 20  # 原硬编码20改为可调

# execute_buy_logic_live 中
pos_count = sum(1 for s in positions if get_pos_attr(positions[s], 'amount', 0) > 0)
if pos_count >= g.max_position_count:
```

**v35（行 3326）：**
```python
if pos_count >= 20:  # 硬编码 20
```

**差异：** fix05 用 `g.max_position_count` 替代硬编码 20，其余逻辑完全一致。

**风险评估：** 无。默认值相同（20），行为一致。

---

### A4：涨停过热停买

**fix05 新增参数（行 1094 + 行 1418）：**
```python
# initialize 中
g.overheat_limit_up = 200  # 昨日涨停数超过此值则全天停买
g.overheat_halted = False   # 运行时状态

# before_trading_start 中（行 2102~2122）——第零步，最高级别风控
if getattr(g, 'overheat_limit_up', 0) > 0:
    # 计算昨日涨停数...
    if lu > g.overheat_limit_up:
        g.overheat_halted = True
        g.market_filter = False
        log.warning('[过热停买] 昨日涨停=%d>%d，全天停买（不可盘中解禁）')
```

**execute_buy_logic_live 入口检查（行 2907）：**
```python
if getattr(g, 'overheat_halted', False):
    return  # 最高级别，直接跳过整个买入逻辑
```

**pkl 持久化保存（行 4186）：**
```python
'overheat_halted': getattr(g, 'overheat_halted', False),
```

**v35：** 无此功能。无 `overheat_limit_up`、`overheat_halted` 参数，无过热检查逻辑。

**风险评估：** 低。默认 `overheat_limit_up = 200`（极高阈值），A股单日涨停超200极为罕见，几乎不会触发。

---

### A5：尾盘清仓独立兜底检查（铁律）

**fix05（行 3394~3402）——从 elif 链提取为独立 if：**
```python
# 【A5】尾盘清仓铁律（独立兜底检查，不可与前述条件互斥）
if current_time_str >= '14:55' and not is_limit and strategy_amount > 0:
    triggered = True
    sell_reason = '尾盘清仓'
    sell_amount = strategy_amount
    _update_sell_cooldown(g, norm_stock, now)
    log.info('[尾盘清仓] %s 14:55不涨停，强制清仓（铁律）' % norm_stock)
```

**v35（行 3140~3151）——嵌套在 elif 链中：**
```python
# 尾盘清仓（铁律：14:55不涨停必须清；涨停才保护）
elif current_time_str >= '14:55':
    if is_limit:
        # 14:55涨停中 → 涨停保护，不卖
        ...
    else:
        # 铁律：14:55不涨停，无条件清仓
        triggered = True
        sell_reason = '尾盘清仓'
        sell_amount = strategy_amount
```

**关键差异分析：**

| 场景 | fix05（独立if） | v35（elif链） | 实际行为差异 |
|------|----------------|---------------|-------------|
| 止损触发 + 14:55不涨停 | 止损 + 尾盘清仓（两次卖出） | 仅止损 | ⚠️ fix05 会双重卖出 |
| 高位回落触发 + 14:55不涨停 | 高位回落 + 尾盘清仓 | 仅高位回落 | ⚠️ fix05 会双重卖出 |
| 涨停打开触发 + 14:55不涨停 | 涨停打开 + 尾盘清仓 | 仅涨停打开 | ⚠️ fix05 会双重卖出 |
| 止损未触发 + 14:55不涨停 | 尾盘清仓 | 尾盘清仓 | ✅ 一致 |
| 14:55涨停中 | 不触发（is_limit=True） | 涨停保护 | ✅ 一致 |

**⚠️ 重要风险：** fix05 的 A5 实现存在结构性BUG！当止损/高位回落/涨停打开在 14:55 同时触发时，会尝试对同一只股票卖出两次。第一次卖出的 `order()` 调用后，`g.selling_stocks[stock] = now` 被设置，但第二次检查（尾盘清仓独立if）中 `if norm_stock in g.selling_stocks` 在行 3286 已经跳过，**实际不会重复下单**。

等一下——让我重新确认：尾盘清仓独立 if 的位置在行 3394，是在 `if norm_stock in g.selling_stocks: continue`（行 3286）**之后**的，所以：

1. 止损触发 → `triggered=True` → 进入下单 → `g.selling_stocks[stock] = now` → **continue 到下一只股票**
2. 下一轮循环不会再到同一只股票

**修正结论：** 由于第一次触发卖出后会 continue 跳到下一只股票，**不会双重卖出**。但如果第一次卖出是 DryRun 模式（`order_id=None`），则不会写入 `selling_stocks`，也不会 continue——此时尾盘清仓会再次触发 DryRun，但不下单，**不影响实盘安全**。

**最终风险评估：** 安全。虽然代码结构可能导致 DryRun 下重复日志，但不影响实盘交易。

---

### A6+A7：成交回调同步更新 buy_price + strategy_shares

**fix05（行 3873~3911）——on_order_response 扩展：**
```python
# 【A6】加权成本后同步更新 trade_stock_dict 的 buy_price
if norm_stock in g.trade_stock_dict:
    g.trade_stock_dict[norm_stock]['buy_price'] = round(new_cost, 3)
    log.info('[成本同步-A6] %s buy_price 更新为 %.3f')

# 【A7】首次成交时补入 strategy_shares
if norm_stock in g.trade_stock_dict:
    g.trade_stock_dict[norm_stock]['strategy_shares'] = filled_amount
    log.info('[成本同步-A7] %s strategy_shares 更新为 %d')
```

**v35（行 3566~3607）——on_order_response 原始版：**
```python
# 只更新 self_cost，不同步 trade_stock_dict
if stock in g.self_cost:
    old_cost = g.self_cost[stock].get('cost', 0)
    # ...加权计算...
    g.self_cost[stock] = {'cost': new_cost, 'shares': total_shares, ...}
```

**差异：** fix05 在成交回调中额外同步更新 `trade_stock_dict` 的 `buy_price` 和 `strategy_shares`，保持 self_cost 和 trade_stock_dict 的一致性。

**风险评估：** 正向改进。增强数据一致性，无风险。

---

### A8：daily_buy_count 持久化

**fix05（行 4183）——pkl 保存：**
```python
'daily_buy_count': g.daily_buy_count,  # 【A8】
```

**v35（行 3859~3874）——pkl 保存：**
```python
data = {
    'trade_stock_dict': g.trade_stock_dict,
    # ...（无 daily_buy_count）
}
```

**差异：** v35 依赖 `trade_stock_dict` 统计恢复（修复48），fix05 额外直接持久化 `daily_buy_count`。

**风险评估：** 正向改进。双保险恢复机制更可靠。

---

### A9：selling_stocks 持久化

**fix05（行 4184~4185）——pkl 保存：**
```python
'selling_stocks': {k: (v.strftime('%Y-%m-%d %H:%M:%S') if hasattr(v, 'strftime') else str(v))
                   for k, v in g.selling_stocks.items()},  # 【A9】
```

**v35：** pkl 不保存 `selling_stocks`。盘中重启后 `selling_stocks` 为空（before_trading_start 中 `g.selling_stocks.clear()`）。

**差异：** v35 重启后卖出委托标记丢失。如果重启时刚好有委托未完成（10秒内），可能重复卖出。fix05 恢复委托标记避免重复。

**风险评估：** 正向改进。防止盘中重启后的重复卖出风险。

---

### A10：卖出限价跌停保护

**fix05（行 3442~3448）：**
```python
# 【A10】关键保护：限价不能低于跌停价，否则变成僵单
if order_type == 'limit' and limit_ratio and current_price > 0:
    sell_price = round(current_price * limit_ratio, 2)
    if down_px > 0 and sell_price < down_px:
        log.warning('[卖出-限价修正] %s 限价%.2f<跌停价%.2f，修正为跌停价')
        sell_price = down_px
```

**v35（行 3161~3164）：**
```python
# 跌停时改用市价单（修复29）
down_px = snap.get('down_px', 0)
is_limit_down = (down_px > 0 and current_price > 0 and current_price <= down_px * 1.003)
sell_price = current_price if is_limit_down else (round(current_price * 0.99, 2) if current_price > 0 else None)
```

**差异分析：**
- v35：只在 `current_price <= down_px * 1.003` 时切换为市价单
- fix05：所有限价单都会检查是否低于跌停价，低于则修正

**边缘场景：** 当 `current_price` 略高于 `down_px * 1.003`（比如跌停价10.00，现价10.05），v35 用限价 `10.05 * 0.99 = 9.95`（低于跌停价），变成僵单。fix05 修正为 `max(9.95, 10.00) = 10.00`，能成交。

**风险评估：** 正向改进。v35 在边缘场景存在限价低于跌停价的风险。

---

### A14：总持仓上限实时检查

**fix05（行 1127 + 行 3633~3648）：** ✅ 存在
```python
g.max_total_position = 0.80
# 实时计算全部持仓市值，超过阈值暂停新买入
```

**v35（行 3333~3348）：** ✅ 也存在
```python
if total_pos_pct >= g.max_total_position:
```

**结论：** 两版一致，A14 确认存在。fix05 文件头标注"A14已存在确认完整"正确。

---

## 三、v22_fix05 独有的修复（修复79~82）

### 修复79：双格式兼容 + normalize_code() 全局统一

**核心改动：** 新增 `normalize_code()` 函数（行 298~318），统一转为 **XSHG/XSHE** 格式。

**v35 的 normalize_code（行 240~249）：** 方向相反！统一转为 **SS/SZ** 格式。

```python
# fix05：SS → XSHG, SZ → XSHE
def normalize_code(code):
    if suffix == 'SS': return num_part + '.XSHG'
    elif suffix == 'SZ': return num_part + '.XSHE'
    return code

# v35：XSHG → SS, XSHE → SZ
def normalize_code(code):
    if code.endswith('.XSHG'): return code.replace('.XSHG', '.SS')
    if code.endswith('.XSHE'): return code.replace('.XSHE', '.SZ')
    return code
```

**归一化方向差异的影响：**
- fix05 全部转为 XSHG/XSHE → 与 `get_positions()` 返回格式一致 → dict key 统一
- v35 全部转为 SS/SZ → 与 `monitor_stocks` 选股格式一致

**fix05 在 12 个关键调用点插入归一化：**
1. pkl 加载时（initialize）
2. 盘前清理 self_cost 时（before_trading_start）
3. 补漏加强写入 trade_stock_dict 时
4. 补漏加强同步 stock_status 时
5. 卖出循环 get_positions 遍历时
6. 实时补漏 self_cost 查询时
7. 实时补漏写入 trade_stock_dict 时
8. 白名单认领判断时
9. 卖出后删除 self_cost/trade_stock_dict 时
10. 白名单自动维护写入时
11. pkl 持久化保存前归一化所有 dict key
12. 交叉核对归一化比较

**v35：** 仅在 5 个位置使用 normalize_code。

**风险评估：** 修复79 是 **P0 级严重BUG修复**。v35 存在 SS/SZ 与 XSHG/XSHE 双格式共存导致的 self_cost 全删、成本为0、白名单重复写入等连锁问题。

### 修复80：补漏加强无身份验证 → ETF/手动持仓被误认

**fix05（行 2551~2570）：** 增加 4 层过滤：
1. 已在 trade_stock_dict → 跳过
2. 非主板股票 → 跳过（排除 ETF/可转债/北交所/科创板/创业板）
3. self_cost 有记录 → 极大概率策略持仓 → 补入
4. self_cost 无记录 → 无法确定 → 仅记录日志，不补入

**v35（行 2330~2370）：** 只判断 `stock not in trade_stock_dict` 就补入，无类型过滤。

**风险评估：** P0 级。v35 存在手动买入 ETF 被误认为策略持仓的风险。

### 修复81：盘前清理 self_cost 时 key 格式不匹配

**fix05（行 2025~2033）：**
```python
positions = get_positions() or {}
positions_normalized = {normalize_code(s): pos for s, pos in positions.items()}
for stock in list(g.self_cost.keys()):
    norm_stock = normalize_code(stock)
    pos = positions_normalized.get(norm_stock)
    if pos is None or get_pos_attr(pos, 'amount', 0) == 0:
        del g.self_cost[stock]
```

**v35（行 1810~1812）：**
```python
for stock in list(g.self_cost.keys()):
    if stock not in positions or get_pos_attr(positions[stock], 'amount', 0) == 0:
        del g.self_cost[stock]  # SS key vs XSHG positions → 全部被删！
```

**风险评估：** P0 级。v35 存在 self_cost 被全部清空的风险。

### 修复82：白名单写入时未归一化

**fix05（行 4126~4142）：**
```python
strategy_stocks = set(normalize_code(s) for s in g.trade_stock_dict.keys())
manual_wl = set(normalize_code(s) for s in manual_wl)
auto_wl = set(normalize_code(s) for s in auto_wl)
```

**v35（行 3813~3825）：** 无归一化，直接写入。

**风险评估：** P1 级。v35 白名单可能出现 SS 和 XSHG 两条记录。

---

## 四、v35 独有内容（fix05 中没有的）

### ⚠️ FIX-POS 持仓治理（v35 特有）

**搜索结果：** 在 v35 中搜索 "FIX-POS"、"fix_pos"、"pos_fix" 均未找到匹配。

**实际发现：** 用户提到的 "FIX-POS 持仓治理（5步铁律）" 在 v35 代码中以不同标记存在。v35 的代码注释中提到了 `FIX-3`、`FIX-7` 等标记（在卖出逻辑和持仓相关位置），但没有统一的 "FIX-POS" 命名。

**v35 中的相关标记（从代码注释提取）：**
- `FIX-3`（行 1849）：风控暂停时持仓必须订阅行情
- `FIX-7`（行 3187）：sell_record 用 append 避免覆盖

**但注意：** fix05 中也有同样的 `FIX-7`（行 3479~3487）和持仓订阅逻辑（行 2161~2167）。这些是基础修复，不是 v35 独有的 "FIX-POS 5步铁律"。

**结论：** "FIX-POS 持仓治理（5步铁律）" 在当前 v35 代码中**未以明确标记出现**。可能是：
1. 存在于另一个版本的 v34 中
2. 已被合并为修复79~82 的形式（fix05 中更系统化）
3. 注释标记被清理

---

## 五、两版共同保留的核心逻辑

以下功能两版**完全一致**（代码结构和逻辑相同，仅行号不同）：

| 功能 | 说明 |
|------|------|
| 连板选股（严选/以上/首板） | board_mode + board_n 参数 |
| 智能双维度共振判断 | intelligent_sector_resonance_analysis |
| 全市场涨停扫描 | get_all_limit_up_stocks_current_market |
| 追涨停确认买入 | confirm_ticks + limit_confirm_ratio |
| 一字板回封 | DS-3 成交额验证 |
| 涨停价直接委托 | limit_bid_strategy（发哥方案A） |
| 止损止盈 | stop_loss_ratio + morning_profit_ratio |
| 混合持仓处理 | strategy_shares + 手动持仓分离 |
| 白名单/黑名单 | load_whitelist + load_blacklist |
| 盘中解禁 | intraday_sentiment 动态解禁 |
| 每日亏损风控 | check_daily_loss_stop |
| 日志防刷屏 | 修复46 全套 |
| 重启安全防重复 | already_bought_today 双保险 |
| 盘后白名单自动维护 | 修复66 |
| 持久化保存/恢复 | pkl trade_stock_dict + self_cost |

---

## 六、关键风险差异汇总

| 风险项 | v22_fix05 | v35 | 影响级别 |
|--------|-----------|-----|---------|
| **双格式共存导致 self_cost 全删** | ✅ 修复79 全局归一化 | ❌ 存在 | **P0/严重** |
| **ETF/手动持仓被误认策略持仓** | ✅ 修复80 四层过滤 | ❌ 存在 | **P0/严重** |
| **白名单 SS/XSHG 重复记录** | ✅ 修复82 归一化 | ❌ 存在 | P1 |
| **限价低于跌停价成僵单** | ✅ A10 保护 | ⚠️ 部分保护 | P1 |
| **卖出后冻结期误操作** | ⚠️ A2 默认0天安全 | ✅ 无此功能 | 无风险 |
| **过热误停买** | ⚠️ A4 默认200安全 | ✅ 无此功能 | 无风险 |
| **尾盘清仓双重卖出** | ⚠️ A5 结构变化但安全 | ✅ elif链 | 无风险 |

---

## 七、合并建议

### 如果要合并 v35 的内容到 fix05：

1. **FIX-POS 5步铁律**：需要确认具体代码来源（当前 v35 中未发现明确标记），可能需要从 v34 中提取
2. **v35 独有的 normalize_code 方向（SS/SZ）**：不建议合并。fix05 的 XSHG/XSHE 方向与 get_positions() 返回格式一致，更合理
3. **v35 中被 fix05 修复覆盖的 BUG**：不需要合并，fix05 已修复

### 如果要合并 fix05 的内容到 v35：

需要合入的功能（按优先级排序）：
1. **修复79~82**（P0 级，必须合入）
2. **A1 卖出开关化**（低风险，增强可配置性）
3. **A6+A7 成交回调同步**（正向改进）
4. **A8+A9 持久化增强**（正向改进）
5. **A10 跌停保护**（正向改进）
6. **A2~A5**（可选，默认值与v35行为一致）

---

## 八、总结

**v22_fix05 是 v35 的安全增强版：**
- 修复了 4 个 P0/P1 级 BUG（修复79~82）
- 合入了 10 个阿Q版优势功能（A1~A10），全部默认安全
- 代码量多 334 行，全部为功能增强和安全修复
- 核心交易逻辑（选股、买入、卖出）保持一致

**v35 存在的已知风险：**
- self_cost 可能被格式不匹配全部清空（P0）
- ETF/手动持仓可能被误认为策略持仓（P0）
- 白名单可能产生重复记录（P1）

**建议：** 以 fix05 作为主力版本继续开发。如果 v35 有 FIX-POS 持仓治理的独有内容，需要从源文件（v34）中提取后合入 fix05。
