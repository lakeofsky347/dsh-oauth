# 模型参数补全（3.0.0）

插件在 DSH 的「设置 → 模型」页注册了两个扩展席位，用来补全 **任何 pi-ai 路由**（含「自定义模型 API」手写的路由）的模型参数。写入走 `llm-pi-ai` 设置命名空间本身，不引入第二份配置。

## 面板里出现什么

- **每个提供商卡片**：「模型参数」一行。点「预览」先看差异，点「补全」写入。默认**只补空缺**，已有字段不动。
- **列表末尾（footer）**：「全部补全」。对设置里声明过的每个路由做一次只补空缺的写入，**不包含推测项**。
- **OAuth 面板**：手写路由会以「自定义路由」分组出现在列表里，可「拉取模型参数」；对话框只补所选模型缺少的字段。

## 参数从哪来

按可信度分层，逐字段取第一个有值的来源：

| 层 | 来源 | 能给出什么 |
| --- | --- | --- |
| 1 | 路由自己的 `GET /models` | id、名称、上下文、输出上限、输入模态、工具、思考档位（Anthropic 的 `capabilities.effort`） |
| 2 | 已安装的 pi-ai 目录 | 上下文、输出上限、输入模态、`thinkingLevelMap` 档位 |
| 3 | 公共目录 models.dev | `limit.context` / `limit.output`、`modalities.input`、`reasoning_options` 档位 |
| 4 | 厂商惯例推测 | 仅思考档位与 `compat.thinkingFormat`，UI 标为「推测」 |

协议支持：`openai-completions`、`openai-responses`、`anthropic-messages`、`google-generative-ai`（Gemini），并额外识别 LiteLLM 的 `/model/info` 与 `models{}` 映射形式。无法读取的协议会明确报错，请手工填写。

第 3 层可关闭（请求参数 `includeThirdParty:false`），第 4 层可关闭（`includeGuesses:false`）。公共目录只在接口与已装目录仍缺字段时才会请求，进程内缓存 6 小时。

## 写什么、不写什么

只写 pi-ai 模型条目承认的字段：`id`、`name`、`contextWindow`、`maxTokens`、`input`、`reasoningEfforts`、`compat`。

- 输出模态、工具支持只用于展示：pi-ai 的模型条目没有对应字段，插件不会把它们伪装成 `compat` 开关。
- `reasoningEfforts` 必须满足适配器规则：键是 `off/minimal/low/medium/high/xhigh/max`，除 `off` 外值非空，且至少有一个非 `off` 档位。违反规则的候选会被丢弃，不会写入。
- `compat` 只保留本构建认识的开关与枚举值。
- 路由不在设置里声明、或者由部署层（`cordis.patch.yml` 上层）添加时，写入会被宿主的配置编辑器拒绝，插件把该拒绝原样显示。

## 安全边界

- 只访问 https 端点，拒绝带用户名/密码/查询串/片段的地址。
- 探测只发生在你点了「预览 / 补全」之后； 默认不会带凭据去访问任意地址。
- 响应上限 4 MB，超时 20 秒，禁止重定向。
- 凭据按适配器相同顺序解析（本插件连接 → 配置里的 `apiKeyEnv` → 已保存登录 → 插件派生引用），不写入日志，不写进设置。
- 写入前保留该路由上一次的模型数组；同一次运行内可「回滚」。

## 与 DSH 原生「拉取可用模型」的区别

DSH 原生 discovery 的返回结构只有 `id/name/contextWindow/maxTokens/inputModalities`，且 `llm-pi-ai` 命名空间的 discovery 已被适配器独占，插件无法替换。本插件改为自己读取端点并补齐 `reasoningEfforts`、`input`、`compat`，再用同一份设置写回，两者可以并存：原生按钮负责列出模型，插件负责补全参数。

## 兼容性

- 席位由 `@deepseek-ai/dsh-client-ui-settings-models` 声明。宿主没有声明时，`ctx.slots.inject` 不会触发，插件**不报错、不降级失败**，只保留 OAuth 面板。
- 宿主服务一律通过 `ctx.get()` 读取，缺失时返回「未知」而不是抛错。
- 不锁定 DSH 版本：字段白名单集中在 `src/capabilities/validate.js`，适配器新增字段时只需改这一处。