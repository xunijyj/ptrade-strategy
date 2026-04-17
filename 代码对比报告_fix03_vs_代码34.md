# 代码对比报告：fix03 vs 代码34

> 生成时间：2026-04-13 22:00
> fix03：`04092155实盘代码22_fix03.txt`（4075行，v202604132130）
> 代码34：`04092155实盘代码34.txt`（3854行，v202604131250）

---

## 一、版本与修复范围对比

| 维度 | fix03 | 代码34 |
|------|-------|--------|
| 基线版本 | fix02（已含修复48, 65, 69~68） | 原始代码（已含修复48~68 + FIX系列） |
| 额外修复 | 修复70~82（共16个追加修复） | FIX-2 ~ FIX-9（独立修复系列） |
| 总修复数 | 48, 65, 69~82（16个） | 48~68 + FIX-2~9（约10+9个） |
| 代码行数 | 4075行（多221行） | 3854行 |
| 新增独立函数 | `_ensure_position_subscribed()`、`normalize_code()`（fix03版） | `normalize_code()`（代码34版） |

---

## 二、核心差异逐项分析

### 差异1：normalize_code 归一化方向（最关键差异）⚠️

| | fix03 | 代码34 |
|---|-------|--------|
| **方向** | SS→XSHG, SZ→XSHE（统一为全称） | XSHG→SS, XSHE→SZ（统一为简称） |
| **代码位置** | 第287~307行 | 第240~249行 |
| **实现方式** | `rsplit('.', 1)` + `upper()` 拆分后判断 | `endswith()` + `replace()` 直接替换 |

**分析：**
- fix03 的方向（统一为全称 XSHG/XSHE）**更优**
- 根因：`get_positions()` 返回 XSHG/XSHE 格式，选股用的 `get_Ashares()` 返回 SS/SZ 格式
- fix03 方案：在内部全部用 XSHG/XSHE，与 `get_positions()` 天然对齐；选股时从 `get_Ashares()` 得到的 SS/SZ 在写入 trade_stock_dict 之前先归一化
- 代码34方案：统一为 SS/SZ，与选股天然对齐；但 `get_positions()` 返回值每次使用都要归一化
- **核心问题**：无论选哪个方向，都必须在所有 `get_positions()` 返回值的使用处做归一化。fix03 在 pkl 加载时一次性归一化所有 dict key（第1392~1426行），从根源消除双格式，后续使用不需要再归一化

### 差异2：is_mainboard_stock 函数

| | fix03（修复69/BUG-01） | 代码34 |
|---|-------|--------|
| **后缀支持** | 4种：`.SS/.XSHG/.SZ/.XSHE` | 2种：`.SS/.SZ` |
| **实现** | `rsplit('.', 1)` + `upper()` + `in()` 判断 | `endswith()` 判断 |

**分析：**
- **fix03 明显优于代码34**
- 代码34 不支持 XSHG/XSHE，意味着任何以全称格式出现的股票代码（如 get_positions 返回值、某些 get_snapshot 返回值）都会被误判为非主板
- fix03 通过修复69彻底解决了这个问题

### 差异3：pkl 持久化加载逻辑

**fix03（第1392~1426行）：**
```python
# 先归一化所有 dict key，再过滤非主板
g.trade_stock_dict = {}
for k, v in data.get('trade_stock_dict', {}).items():
    nk = normalize_code(k)
    g.trade_stock_dict[nk] = v
# ... 其他dict同理
# 归一化完成后再过滤
g.trade_stock_dict = {k: v for k, v in g.trade_stock_dict.items() if is_mainboard_stock(k)}
```

**代码34（第1272~1284行）：**
```python
# 直接过滤，无归一化步骤
g.trade_stock_dict = {k: v for k, v in data.get('trade_stock_dict', {}).items()
                      if is_mainboard_stock(k)}
```

**分析：**
- **fix03 的归一化+过滤两步法更安全**
- 如果 pkl 中存储的是 SS 格式，而 is_mainboard_stock 只识别 SS（代码34的情况），则代码34能正常过滤
- 但如果 pkl 中存储的是 XSHG 格式（比如前次运行用的是 XSHG 版本），代码34 的 is_mainboard_stock 会直接把所有记录过滤掉
- fix03 先归一化再过滤，无论 pkl 中是哪种格式都能正确处理

### 差异4：盘前清理 self_cost 逻辑

**fix03（修复81，第1967~1975行）：**
```python
# 构建归一化后的持仓集合
positions_normalized = {normalize_code(s): pos for s, pos in positions.items()}
for stock in list(g.self_cost.keys()):
    norm_stock = normalize_code(stock)
    pos = positions_normalized.get(norm_stock)
    if pos is None or get_pos_attr(pos, 'amount', 0) == 0:
        del g.self_cost[stock]
```

**代码34（第1787~1790行）：**
```python
positions = get_positions() or {}
for stock in list(g.self_cost.keys()):
    if stock not in positions or get_pos_attr(positions[stock], 'amount', 0) == 0:
        del g.self_cost[stock]
```

**分析：**
- **这是 BUG-03（P0/严重）的核心修复点**
- 代码34 存在 BUG：self_cost 的 key 是 SS/SZ 格式，positions 的 key 是 XSHG/XSHE 格式 → `stock not in positions` 永远 True → 全部删除
- fix03 通过归一化解决了这个问题

### 差异5：补漏加强（持仓身份验证）

**fix03（修复80，四层身份验证）：**
1. `stock in g.trade_stock_dict` → 跳过
2. `not is_mainboard_stock(stock)` → 跳过（排除ETF/可转债/北交所/科创板/创业板）
3. 归一化后的 stock 在 self_cost 有记录 → 补入（极大概率是策略持仓）
4. 归一化后的 stock 在 self_cost 无记录 → 仅日志，不补入

**代码34（无独立修复，使用原始的简单逻辑）：**
- 只判断 `stock not in trade_stock_dict` 就补入
- 无 is_mainboard_stock 过滤
- 无 self_cost 身份验证

**分析：**
- **fix03 的四层身份验证远优于代码34的简单补漏**
- 代码34 会导致 ETF（512660/515980）等被误认策略持仓

### 差异6：风控暂停时持仓订阅保障

**fix03（修复71）：**
```python
def _ensure_position_subscribed(context):
    """独立辅助函数，3处 return 前调用"""
    positions = get_positions()
    if positions:
        pos_stocks = [s for s in positions.keys() if s]
        set_universe(pos_stocks)
```
- 在 suspend_next_day return 前 ✅
- 在 suspend_month return 前 ✅
- 在情绪不佳 return 前 ✅

**代码34（FIX-3 + FIX-4）：**
- 在 suspend_next_day return 前 ✅（FIX-3）
- 在 suspend_month return 前 ❌ **缺失！**
- 在情绪不佳 return 前 ✅（FIX-4，但用内联代码）

**分析：**
- **fix03 的独立函数方案更完整**
- 代码34 在月度暂停 return 前没有持仓订阅保障，这意味着月度暂停期间持仓股失去行情订阅

### 差异7：consecutive_nodown_days 每日计数修复

**fix03（修复72/BUG-07）：**
```python
# 用 _last_cumulative_check_date 记录上次检查日期
_last_check = getattr(g, '_last_cumulative_check_date', None)
today_date_str = now.strftime('%Y%m%d')
if _last_check != today_date_str:
    g.consecutive_nodown_days += 1
    g._last_cumulative_check_date = today_date_str
```

**代码34（FIX-5，存在逻辑顺序问题）：**
```python
# _nodown_days_date 判断在 +=1 之后
g.consecutive_nodown_days += 1
if getattr(g, '_nodown_days_date', '') != now.strftime('%Y%m%d'):
    g._nodown_days_date = now.strftime('%Y%m%d')
else:
    g.consecutive_nodown_days -= 1  # 回退
```

**分析：**
- **fix03 的方案更干净**
- 代码34 的 FIX-5 用了"先+1再回退"的方式，虽然逻辑上等价，但：
  - 如果两次检查同一天触发，第一次+1后设置了 `_nodown_days_date`，第二次+1后回退 → 正确
  - 但如果第一次执行到 `+=1` 后就崩溃了（极端情况），日期没被设置 → 下次重启会再次+1 → 可能多算一天
- fix03 的"先判断再+1"更安全

### 差异8：get_all_limit_up_stocks 的 include=True 修复

**fix03（修复74/BUG-10，第542~543行）：**
```python
stock = row.get('code', '') or str(row.name) if row.name else ''
```

**代码34（FIX-9，第426~429行）：**
```python
for idx, row in df_today.iterrows():
    if idx >= len(batch):
        continue
    stock = batch[idx]  # 用 index 映射
```

**分析：**
- **代码34 的 FIX-9 方案更可靠**
- PTrade 实盘版 include=True 时，DataFrame index 的顺序与 batch 列表一一对应
- fix03 用 `row.get('code', '') or str(row.name)` 有风险：如果 code 列存在但为空字符串/NaN，`str(row.name)` 可能拿到 index 对象而非股票代码
- 代码34 直接用 `batch[idx]` 映射，完全绕过 code 列问题，最可靠

### 差异9：get_continuous_limit_count 批量缓存优化

**fix03（修复78/BUG-16）：**
```python
def get_continuous_limit_count(stock, max_check, _batch_cache=None):
    if _batch_cache is not None and stock in _batch_cache:
        df = _batch_cache[stock]
    else:
        df = get_price(stock, count=max_check + 2, ...)
```
- 循环外批量预取日线数据
- 循环内从缓存读取
- 缓存失败自动降级

**代码34：**
```python
def get_continuous_limit_count(stock, max_check):
    df = get_price(stock, count=max_check + 2, ...)
```
- 逐股调用 get_price（原始逻辑）

**分析：**
- **fix03 的批量缓存是显著的性能优化**
- 100只候选股从 100 次 API 调用降为 1 次批量调用

### 差异10：sell_record 列表化（修复76/BUG-09）

**fix03：**
```python
# sell_record 改为 {stock: [list of {date, pnl}]}
# check_daily_loss_stop 兼容新旧两种格式
```

**代码34：**
```python
# sell_record 保持 {stock: {date, pnl}} 原始 dict 格式
# 同日同股多次卖出会覆盖
```

**分析：**
- **fix03 的列表化更正确**
- 同日早盘止盈+尾盘清仓场景下，代码34 会丢失第一次的 pnl 记录

### 差异11：停牌检查独立计时器（修复75/BUG-14）

**fix03：**
```python
# 用独立的 _last_suspended_check_minute
if current_minute % 5 == 0 and getattr(g, '_last_suspended_check_minute', -99) != current_minute:
    g._last_suspended_check_minute = current_minute
    check_suspended_stocks(...)
```

**代码34：**
```python
# 复用 g.last_update_minute（与情绪更新共用）
if current_minute % 5 == 0 and g.last_update_minute != current_minute:
    check_suspended_stocks(...)
```

**分析：**
- **fix03 的独立计时器更安全**
- 代码34 的 `g.last_update_minute` 在情绪更新后立即被赋值，导致后续停牌检查条件 `g.last_update_minute != current_minute` 几乎永远 False

### 差异12：DryRun 防重复触发（修复77/BUG-15）

**fix03：**
```python
# DryRun 分支中写入防重复标志
if g.dry_run:
    status['reentry_bought'] = True
    status['first_bought'] = True
    g.daily_buy_count += 1
```

**代码34：** 无此修复

**分析：**
- **fix03 修复了 DryRun 下每3秒重复打日志的问题**

### 差异13：self_cost 加权合并（修复73）

**fix03：**
```python
# 买入成功后检查已有记录，加权合并
if stock in g.self_cost:
    old = g.self_cost[stock]
    total = old['shares'] + shares
    new_cost = (old['cost'] * old['shares'] + buy_price * shares) / total
    g.self_cost[stock] = {'cost': new_cost, 'shares': total, 'buy_date': ...}
else:
    g.self_cost[stock] = {'cost': buy_price, 'shares': shares, 'buy_date': ...}
```

**代码34：**
```python
# 直接覆盖
g.self_cost[stock] = {'cost': buy_price, 'shares': shares, 'buy_date': ...}
```

**分析：**
- **fix03 的加权合并更正确**
- 代码34 加仓场景下会覆盖已有成本，导致盈亏计算偏差

### 差异14：execute_sell_logic_live amount → total_amount（修复70/BUG-02）

**fix03：** 已修复（第3122行 `amount` → `total_amount`）

**代码34：** 无此修复（可能因代码34基于不同版本的基线）

**分析：**
- **fix03 修复了卖出后 NameError 导致状态错乱的严重 BUG**

### 差异15：白名单写入归一化（修复82）

**fix03（第3982~3986行）：**
```python
strategy_stocks = set(normalize_code(s) for s in g.trade_stock_dict.keys())
manual_wl = set(normalize_code(s) for s in manual_wl)
auto_wl = set(normalize_code(s) for s in auto_wl)
```

**代码34（第3767行）：**
```python
strategy_stocks = set(g.trade_stock_dict.keys())
# 无归一化
```

**分析：**
- **fix03 避免了白名单中出现 SS 和 XSHG 双记录的问题**

### 差异16：on_order_response 归一化

**fix03（第3745行）：** stock code 已归一化

**代码34（第3528行）：** stock code 直接使用 `order_info.get('stock_code')`

**分析：**
- 委托回调返回的 stock_code 可能是 SS 或 XSHG 格式（取决于券商）
- fix03 归一化后查找 self_cost 不会断裂
- 代码34 如果买入时用 SS 格式，回调时用 XSHG 格式，则 `if stock in g.self_cost` 会匹配失败

---

## 三、代码34 中值得 fix03 借鉴的部分

### 1. FIX-9：include=True 时用 batch[idx] 映射（差异8）

代码34 的 index 映射方式比 fix03 的 `row.get('code', '') or str(row.name)` 更可靠。
**建议合入 fix04。**

### 2. FIX-3：suspend_next_day 时持仓订阅（与 fix03 重复）

fix03 的 `_ensure_position_subscribed()` 已覆盖此修复，且更完整（3处 return 都处理了）。
**无需额外合入。**

### 3. FIX-5：consecutive_nodown_days 每日计数（差异7）

代码34 用"先+1再回退"方式，fix03 用"先判断再+1"方式。fix03 方案更安全。
**无需合入。**

### 4. 代码34 的 self_cost 直接覆盖（差异13）

代码34 保留了原始的直接覆盖行为（无加权合并），这是一个缺陷。
**fix03 已修复，无需合入代码34的任何内容。**

---

## 四、综合评估

### fix03 的优势（16个修复）
1. ✅ 归一化方向正确（XSHG/XSHE），从根源消除双格式
2. ✅ is_mainboard_stock 支持4种后缀（修复69）
3. ✅ pkl 加载时先归一化再过滤
4. ✅ 盘前清理 self_cost 用归一化比较（修复81）
5. ✅ 补漏加强四层身份验证（修复80）
6. ✅ 风控3处 return 前都有持仓订阅保障（修复71）
7. ✅ consecutive_nodown_days 每日+1（修复72）
8. ✅ self_cost 加权合并（修复73）
9. ✅ amount → total_amount（修复70/BUG-02）
10. ✅ sell_record 列表化（修复76）
11. ✅ 停牌检查独立计时器（修复75）
12. ✅ DryRun 防重复（修复77）
13. ✅ 连板计数批量缓存（修复78）
14. ✅ 白名单写入归一化（修复82）
15. ✅ on_order_response 归一化
16. ✅ pkl 保存前归一化所有 dict key

### 代码34 的优势（仅1个值得借鉴）
1. ✅ FIX-9：batch[idx] index 映射方式更可靠

### 代码34 的问题（相对于 fix03）
1. ❌ normalize_code 方向相反（统一为简称），不如 fix03
2. ❌ is_mainboard_stock 不支持 XSHG/XSHE
3. ❌ pkl 加载无归一化步骤
4. ❌ 盘前清理 self_cost 格式不匹配
5. ❌ 补漏加强无身份验证
6. ❌ 月度暂停 return 前无持仓订阅
7. ❌ FIX-5 逻辑顺序有潜在风险
8. ❌ sell_record 同日覆盖
9. ❌ 停牌检查计时器耦合
10. ❌ get_continuous_limit_count 无批量缓存
11. ❌ DryRun 重复触发
12. ❌ self_cost 直接覆盖
13. ❌ 白名单写入无归一化

---

## 五、合并建议

**结论：以 fix03 为基础，仅从代码34 合入 FIX-9 的 index 映射方式。**

具体操作：
1. 取 fix03 作为基础版本
2. 将 `get_all_limit_up_stocks_current_market()` 中的股票代码获取方式从：
   ```python
   stock = row.get('code', '') or str(row.name) if row.name else ''
   ```
   改为：
   ```python
   for idx, row in df_today.iterrows():
       if idx >= len(batch):
           continue
       stock = batch[idx]
   ```
3. 其余所有逻辑保持 fix03 不变

**合入影响评估：极低风险**
- 只改一个函数中的代码获取方式
- 不影响任何其他逻辑
- index 映射方式已在代码34中验证过

---

## 六、fix04 合入清单

| 项 | 来源 | 修改位置 | 风险 |
|----|------|---------|------|
| FIX-9 index 映射 | 代码34 | get_all_limit_up_stocks_current_market() | 低 |
