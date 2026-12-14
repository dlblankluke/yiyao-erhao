# 「医药二号」中长期策略 HTML 自动化看板

本工程实现「医药二号」账户的 **09:25 早盘集合竞价策略生成** 与 **15:05 收盘净值结算**，采用 **Mac 本机零依赖 Python 定时任务 + GitHub 私有仓库 + Cloudflare Pages 静态托管**，零服务器费用且手机端可随时加密访问。

---

## 一、目录结构

```text
yiyao-erhao/
├── index.html                      # 响应式金融终端看板（含 PIN 锁 + 6 大模块 + ECharts）
├── assets/
│   ├── app.js                      # 前端渲染与 PIN SHA-256 校验逻辑
│   └── style.css                   # 金融终端深色主题样式
├── data/
│   ├── config.json                 # 策略规则、5 核心+温度计配置、节假日表、PIN 哈希
│   ├── portfolio_ledger.json       # 账户基线(12-11收盘)、持仓、通达信指标与交易流水
│   ├── nav_history.json            # 自 12-14 起份额净值曲线、Alpha 与回撤历史（含 12-11 T=0 锚点）
│   └── daily_data.json             # 09:25/15:05 自动生成的当日全景行情与策略 JSON
├── scripts/
│   ├── market_api.py               # 腾讯/新浪/东财行情、均线、7x24快讯与个股公告抓取（纯标准库）
│   ├── portfolio_math.py           # T+1 锁仓校验、万2.5佣金/印花税、份额净值法计算引擎
│   ├── strategy_engine.py          # 50%红线、红利二选一、消费不追高、正T提前挂单策略引擎
│   ├── git_sync.py                 # 自动 git commit & push
│   ├── run_morning.py              # 09:25:15 早盘执行入口
│   ├── run_close.py                # 15:05:00 收盘结算入口
│   ├── log_trade.py                # 10秒极速记账 / 通达信指标录入 / 现金校准 / PIN 修改
│   └── test_suite.py               # 单元测试套件
├── deploy/
│   ├── com.yiyao2.morning.plist    # macOS launchd 工作日 09:25 任务
│   ├── com.yiyao2.close.plist      # macOS launchd 工作日 15:05 任务
│   ├── install_launchd.sh          # 一键安装定时任务脚本
│   └── run_manual.sh               # 手动补抓与本地预览快捷脚本
└── logs/                           # launchd 运行日志目录
```

---

## 二、本地预览与 12-14 开盘前微调

1. **本地启动网页看板预览**：
   ```bash
   cd /Users/admin/.gemini/antigravity/scratch/yiyao-erhao
   ./deploy/run_manual.sh serve
   ```
   浏览器打开 `http://127.0.0.1:8080`，输入默认口令 **`0925`** 解锁。

2. **修改默认网页 PIN 口令**：
   ```bash
   python3 scripts/log_trade.py --set-pin 你的新口令 --no-push
   ```

3. **12-14 早盘按券商实际可用余额微调校准**（如 12-11 收盘利息或资金细微差异）：
   ```bash
   python3 scripts/log_trade.py --calibrate-cash 22442.48 --no-push
   ```

---

## 三、部署到 GitHub 私有仓库 + Cloudflare Pages（手机随时查看）

### 第 1 步：创建 GitHub 私有仓库并首次推送
1. 登录 GitHub，点击 **New repository**，仓库名填 `yiyao-erhao`，务必勾选 **Private（私有）**，不要勾选 Add README。
2. 在 Mac 终端执行（将 `<你的用户名>` 替换为实际 GitHub 账号）：
   ```bash
   cd /Users/admin/.gemini/antigravity/scratch/yiyao-erhao
   git init
   git branch -M main
   git add .
   git commit -m "feat: 初始化医药二号自动化策略看板"
   git remote add origin git@github.com:<你的用户名>/yiyao-erhao.git
   git push -u origin main
   ```
   > 提示：建议使用 SSH Key（或已配置凭据助手的 HTTPS Token），确保后续 `launchd` 后台执行 `git push` 无需人工输密码。

### 第 2 步：绑定 Cloudflare Pages 自动部署
1. 登录 [Cloudflare Dashboard](https://dash.cloudflare.com/) -> 左侧菜单 **Workers & Pages** -> **Create** -> **Pages** -> **Connect to Git**。
2. 授权连接你的 GitHub 账号，选择私有仓库 **`yiyao-erhao`**。
3. 构建设置（纯静态网页，无需打包）：
   - **Production branch**: `main`
   - **Framework preset**: `None`
   - **Build command**: 留空
   - **Build output directory**: `/`（或 `.`）
4. 点击 **Save and Deploy**。约 20–40 秒后获得专属 `https://yiyao-erhao.pages.dev` 域名（可绑定个人域名），每次本机推送 `data/*.json` 后会自动在 20–40 秒内刷新。

### 第 3 步（可选加固）：启用 Cloudflare Zero Trust Access
虽然前端已内置 **SHA-256 PIN 访问口令锁**（未解锁不渲染持仓数据），但 `data/*.json` 在静态托管下仍建议配合 Cloudflare Access 做网络层鉴权：
1. 进入 Cloudflare **Zero Trust** -> **Access** -> **Applications** -> **Add an application** -> **Self-hosted**。
2. 域名填你的 Pages 域名（如 `yiyao-erhao.pages.dev`）。
3. Policy 规则选择 `Allow`，Include `Emails` 填写你自己的邮箱（支持一次性邮件验证码 OTP 登录）。

---

## 四、配置 Mac 本机双定时任务与防休眠唤醒

### 第 1 步：安装 `launchd` 定时任务
```bash
cd /Users/admin/.gemini/antigravity/scratch/yiyao-erhao
chmod +x deploy/install_launchd.sh deploy/run_manual.sh
./deploy/install_launchd.sh
```
- `com.yiyao2.morning`：周一至周五 **09:25:00** 触发，内置 `--delay 15` 于 **09:25:15** 抓取已撮合的集合竞价并推送。
- `com.yiyao2.close`：周一至周五 **15:05:00** 触发，结算当日净值、收益率、Alpha 与回撤并推送。
- 脚本内置中国 A 股周末及法定节假日判断（`data/config.json -> holidays`），休市日自动跳过。

### 第 2 步：配置 `pmset` 定时唤醒（防止 Mac 睡眠错过 09:25）
在终端执行（需输入开机密码）：
```bash
# 1) 工作日每天 09:20 自动唤醒 Mac（在 09:25 任务前 5 分钟就绪）
sudo pmset repeat wakeorpoweron MTWRF 09:20:00

# 2) （推荐）接通电源时禁止自动休眠，保证 15:05 收盘准点运行
sudo pmset -c sleep 0

# 查看当前电源唤醒计划
pmset -g sched
```
> 注：macOS `pmset repeat` 仅支持保留一条循环规则，因此将 `wakeorpoweron` 设在早盘前 `09:20:00` 配合接电不休眠（`sleep 0`）或日常使用即可同时覆盖 09:25 与 15:05。如果平时合盖或外出未触发，开机后运行下方补抓命令即可。

---

## 五、日常使用与快捷补跑命令

### 1. 未开机时手动补抓并推送
```bash
# 一键补跑早盘+收盘并推送
/Users/admin/.gemini/antigravity/scratch/yiyao-erhao/deploy/run_manual.sh all

# 或仅补跑早盘 / 收盘
/Users/admin/.gemini/antigravity/scratch/yiyao-erhao/deploy/run_manual.sh morning
/Users/admin/.gemini/antigravity/scratch/yiyao-erhao/deploy/run_manual.sh close
```

### 2. 成交后 10 秒极速记账 & 盘后录入通达信指标
```bash
cd /Users/admin/.gemini/antigravity/scratch/yiyao-erhao

# 交互式菜单（录入买入/卖出/日内正T/分红/银证转账、通达信指标、校准现金）
python3 scripts/log_trade.py

# 直接录入通达信盘后指标
python3 scripts/log_trade.py --tdx
```

### 3. 固定数据吸收协议（【09:25】与【15:00】策略包模板）
直接把下列结构化文本发给对话中的 Antigravity（或通过 `python3 scripts/absorb_packet.py < packet.txt` 吸收），即可自动触发新交易日 T+1 老仓解锁并同步模块 B/C：

```text
【09:25 反重力竞价更新包】
日期: 2026-12-15
[账户校准]
可用现金: 17789.43
[事件提醒]
今日 | 千禾味业临时股东会 | 关注内需调味品政策催化与量能异动 | 603027
2026-12-21 | 九洲药业第四次临时股东大会 | 关注公司治理、业务订单预期及量能异动 | 603456
[持仓策略]
603456 | 底仓锁仓 / 仅做正T | 15.35-15.52 10:00后缩量止跌买300股 | 15.85-15.95 提前挂卖300股占坑 | 可正T | 20日线15.52 / 主力成本15.85
601939 | 只守不补 / 压舱石 | 11.40-11.50 除权深踩再看 | 11.85-12.00 填权遇阻再看 | 无做T机会 | 成本11.633 / 控盘267.67
```

```text
【15:00 反重力盘后全量策略包】
日期: 2026-12-15
[观察个股]
603027 | 千禾味业 | 消费进攻·第一顺位 | 7.10-7.25 | 400 | 10:00后缩量回踩且控盘企稳低吸
600258 | 首旅酒店 | 消费进攻·备选 | 13.60-13.85 | 200 | 仅深踩支撑再考虑
[通达信指标]
九洲药业(603456): 飞龙 波44.46/段42.44 | 控盘 77.82/100 | 捉妖 游资+33.34 散户-33.34 成本15.85
```
