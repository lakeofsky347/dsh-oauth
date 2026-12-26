# 3.0.1 宿主兼容与发布包验证

日期：2026-12-26。npm 的 `latest` / `next` 指向 DSH `0.3.0-rc.5`，`alpha` 指向 `0.4.0-alpha.2`。本机桌面宿主版本与 `alpha` 一致。已发布的 OAuth `3.0.0` 在该宿主会被版本上限拒绝。`3.0.1` 保留已验证的最低版本，移除上限。

| DSH | pi-ai | 检查 |
| --- | --- | --- |
| `0.2.0-rc.2` | `0.87.1` | 宿主和客户端席位冒烟测试 |
| `0.2.2-rc.3` | `1.5.2` | 压缩包离线安装、宿主集成、六阶段持久化 |
| `0.3.0-rc.2` | `1.12.0` | 同上 |
| `0.3.0-rc.5` | `1.12.0` | 同上 |
| `0.4.0-alpha.2` | `1.11.0` | 同上，另用桌面发行版的安装器完成隔离安装与 profile 组合检查 |

`npm test` 共 361 项。宿主测试使用真实 Cordis 服务和模拟供应商，覆盖两种请求结束事件、认证失败后最多一次重试、成功请求正常结束、模型能力写入及席位卸载。`verify:package` 使用空缓存和标准 npm peer 解析，并在可用时调用 DSH 自身的版本判定，验证当前版本和模拟的未来正式版、预发行版都能通过声明检查。真实账号登录与付费推理不在本轮验证范围内。

对照 DSH 的升级指南，`agent/request-finish` 迁移影响 xAI 会话恢复。pi-ai 1.10 与 1.11 调整了模型目录，过去依赖内置目录默认值的部分模型需要核对。工具根注册表与会话投影的变化影响离线测试装配。工作区、会话搜索、子代理、计时器和电脑操作的迁移不涉及此插件的接口。

# 3.0.0 桌面端 UI 实测（CUA）

日期：2026-12-16。用一个隔离的临时 `DSH_HOME`（`/tmp/dsh-oauth-e2e`）另起 Web 实例（端口 3081），安装本仓库 3.0.0，再用 CUA 驱动 Chrome 走完真实界面。**不触碰用户正在使用的 desktop profile。**

## 场景与结果

| 步骤 | 结果 |
| --- | --- |
| 设置 → 模型：手写路由 Acme Relay / Acme Offline / Acme Fresh | 每张卡片都出现「模型参数」，含预览与补全按钮 |
| 列表末尾 | 出现「统一补全所有已声明路由的模型参数」与「全部补全」 |
| 预览 Acme Relay（OpenRouter 公共目录，2 个模型） | 8 项，全部标注「接口目录」；上下文本地 1,000,000 / 输出 64,000；**没有**给 `deepseek/deepseek-chat` 编造推理档位 |
| 补全 | 写入 `cordis.patch.yml`，仅 `name/contextWindow/maxTokens/input`，无 schema 默认值噪声 |
| 再次预览 | 「可补全 0 项」「当前配置已是最新」，补全按钮禁用 |
| 预览 Acme Offline（端点不可达） | 4 项来自「公共目录」，并原样显示「无法访问 https://127.0.0.1:9/v1/models」 |
| 全部补全 | 「已补全 4 项 / 2 个路由」，acme-offline 补齐 200,000 / 64,000 |
| 添加模型提供商（草稿卡） | 不再出现「模型参数」；接口层也会拒绝为未保存的路由写入 |
| OAuth 面板 | 两条自定义路由带「自定义路由」徽标、只保留「拉取模型参数」，无到期时间控件 |
| 面板拉取 → 写入 | 对话框列出带能力的模型，写入幂等、无报错 |

## 这一步发现并修掉的缺陷

1. **假推理档位**：`deepseek/deepseek-chat` 被厂商推断加了 low/medium/high/max。修复：公共目录按 `vendor/model` 归一化查找，命中 `reasoning: false` 时抑制推断。
2. **默认值污染**：写入把 schema 默认的 `compat: {chatTemplateKwargs: {}, chatTemplateArgs: {}}` 落成了显式配置。修复：当前模型数组以用户层为基准，而不是解析后的有效值。
3. **空值显示**：差异里出现 `undefined → 1,000,000`。修复：显示为「—」。
4. **草稿写入风险**：草稿卡上也能点补全，会把未保存的路由直接写进配置。修复：卡片仅在已配置行渲染，接口层拒绝 `hasProfile !== true` 的路由。

## 复现方式

```sh
export HOME=/tmp/dsh-oauth-e2e/home DSH_HOME=/tmp/dsh-oauth-e2e/home/.dsh
dsh plugin --profile web add /path/to/dsh-oauth
dsh web --port 3081 --no-open
```

在 `profiles/web/cordis.patch.yml` 里声明一条 `llm-pi-ai.providers.acme-relay`（`baseURL: https://openrouter.ai/api/v1`）即可复现上面的界面路径。

# 3.0.0 验证记录

日期：2026-12-16。范围为「模型页参数补全」这一轮新增能力；此前的 1.0.x 记录保留在下方。

## 通过的检查

| 检查 | 结果 | 证明的范围 |
| --- | --- | --- |
| `npm test` | 360 / 360 | 新增 59 项：来源解析（OpenAI/Anthropic/Gemini/LiteLLM/enriched map）、分层合并、补空 diff、适配器规则校验、仅写所选、批量补全、回滚、未知字段保留 |
| `scripts/verify-host.mjs` DSH 0.2.0-rc.2 | 通过 | 席位注册与释放、自定义路由列出、能力计划/写入/回滚，写入通过真实适配器 schema |
| `scripts/verify-host.mjs` DSH 0.2.2-rc.3 | 通过 | 同上，新宿主 |
| `scripts/verify-package.mjs` | 通过 | 打包内容、离线安装、真实宿主加载、持久化脚本 |
| 0.3.0-rc.2 模型配置 schema 抽查 | 通过 | 用运行中的 0.3.0 适配器 `Config` 解析本插件写出的 profile（`contextWindow/maxTokens/input/reasoningEfforts/compat` 组合） |

## 关键场景

- 手写路由（`llm-pi-ai.providers.<id>`，无内置目录）出现在 OAuth 面板并标记为「自定义路由」。
- 端点缺思考档位时，按 models.dev 的 `reasoning_options` 补齐；端点与目录都缺时，按厂商惯例给出「推测」档位，批量补全不含推测。
- 已声明的 `reasoningEfforts` 不被覆盖（补空语义）。
- 端点 500、公共目录不可用时返回带原因的提示，不写入任何值。
- 写入失败（revision 冲突）自动重试一次；仍失败则原样返回宿主诊断。

## 尚未证明

- 未对真实中转站逐一实测；公共目录可能与具体中转站不一致。
- 未在 0.3.0-rc.2 上跑完整的 `verify-host`（asar 内的包无法用普通 Node 解析）；仅做了 schema 抽查。
- 模型页席位的真实浏览器渲染需在桌面端重启后人工确认。

# 本轮验证记录

日期：2026-11-16。本文件记录最初的离线验收；后续 `@lks347/dsh-oauth@1.0.1` 已增加 [Codex、OpenRouter、xAI 真实验收](LIVE-VALIDATION-1.0.1.md)。发布状态见 [发布说明](RELEASE-1.0.1.md)。原有工作区内容在实施前已备份。

## 通过的检查

| 检查 | 结果 | 证明的范围 |
| --- | --- | --- |
| `npm test` | 292 / 292 | 授权生命周期、模型目录与能力、固定本机来源、用量单位/窗口/权限、缓存与竞态、配置恢复 |
| DSH `0.2.0-rc.2` + pi-ai `0.87.1` | 通过 | 真实 Cordis、Authorization、Tools、客户端 Slot 和模型配置 schema |
| DSH `0.2.2-rc.3` + pi-ai `1.5.2` | 通过 | 新宿主同项集成；验证脚本提供新 Tools 接口要求的测试执行器，禁止实际执行工具 |
| 真实 `dsh-credentials-local 0.2.2-rc.3` | 六个独立进程通过 | 授权读回、刷新令牌轮换、失败保留、定时配置清理、永久模型能力、独立查询凭据和额度快照 |
| 订阅界面 Chromium | 19 / 19 | 中英、密钥与查询授权分开、来源选择、永久配置、状态显示、320/390px、键盘操作 |
| 原授权界面 Chromium | 11 / 11 | 手工输入、取消、弹窗、服务不可用、静态预览、xAI PKCE 和设备码备用 |
| 打包内容与格式检查 | 通过 | `npm pack --dry-run` 包含实现及中英文文档，不包含本地验证 artifacts；`git diff --check` 无格式错误 |

## 关键场景

- OpenRouter 使用当前 Key 的模型目录，保留输入模态、工具能力、上下文和输出上限；永久配置通过宿主真实 schema 后写入 profile。
- 推理授权与管理授权分别发送到正确接口；提供商列表、模型路由与额度快照不包含密钥。
- MiniMax 使用 Anthropic 协议；Z.AI、阿里使用地区对应的 Coding/Token Plan 通道，保留已安装模型的协议参数。
- MiniMax counts 新旧方向、Kimi 固定点钱包、Claude cents、Nous basis points、Kilo 微美元与各家 reset 单位均有独立样例。
- 缺失数据、零、负余额、超额和无限标志分开；不从普通目录推断套餐权益，不从本地计数推断剩余额度。
- 连接失效、缺权限、缺配置、限流和临时错误显示为明确状态；未知响应不会显示成「余额 0」。
- 六个并发写入进程不会覆盖其他提供商的保存记录；损坏 JSON 保留原文件并报错。
- 来源退出、过期、旧读取晚到、断开后请求晚到、其他网页登录覆盖，都不会恢复旧账号的有效授权或额度展示。

## 复现命令

将 runtime 替换为需要验证的本地 DSH 安装目录，测试使用临时 profile。

```sh
npm test
node scripts/verify-host.mjs --runtime /absolute/path/to/runtime
node scripts/verify-persistence.mjs --runtime /absolute/path/to/runtime
node scripts/verify-browser.mjs --out-dir artifacts/subscriptions-implementation/authorization
node scripts/verify-subscriptions-ui.mjs --out-dir artifacts/subscriptions-implementation/ui
npm pack --dry-run --json
git diff --check
```

持久化脚本要求与该 runtime 的 `dsh-credentials` 同版本的 `dsh-credentials-local`。若 runtime 没有包含它，可通过脚本的 `--credentials-local` 参数指定独立准备的匹配版本。浏览器脚本支持 `DSH_PLAYWRIGHT_MODULE`。

## 本地证据

证据目录为仓库中的 `artifacts/subscriptions-implementation/`，不进入 npm 包：

- `validation.json`：结果摘要、时间、源码哈希和测试边界。
- `unit-tests.log`：单元测试输出。
- `host-0.2.0-rc.2.json`、`host-0.2.2-rc.3.json`：宿主版本、实际源码哈希和结果。
- `persistence.json`：六个进程的检查结果。
- `ui/report.json` 和 `authorization/browser-pkce.json`：浏览器场景、页面错误和网络检查。
- `ui/subscriptions-zh-desktop.png`、`ui/subscriptions-en-320.png`、`ui/models-en.png`：原结构下的中英和模型能力截图。

## 尚未由本轮验证证明的内容

本文件列出的离线测试没有读取用户默认凭据目录、登录真实账号、发送付费推理或请求真实账户余额；供应商请求是 mock，宿主/浏览器/文件存储是真实运行环境。后续已有三个提供商的真实只读验收，范围与结果另见 [真实验收记录](LIVE-VALIDATION-1.0.1.md)。

因此，本轮可以证明实现按当前合同解析样例、保存状态并接入宿主，不能证明所有供应商的每个套餐、组织角色和地区都仍开放相同接口，也不能证明授权能持续若干自然日不失效。Google 模型协议、Hermes 本机导入、OpenCode SQLite、团队 ACS3 等明确未实现项见 [支持清单](CONNECTIONS.md)。旧 artifacts 中此前的真实账号记录不作为这轮新增用量适配的验收证据。
