# meowDot

**本地优先的个人 AI 助手与多 Bot 协作工作台。** 在你自己的电脑上运行多位具名 AI Bot，支持 Web 端与桌面端界面、3D 交互灵宠造型、本机私有长期记忆、飞书全生态免配扫码接入、Google NotebookLM 官方 MCP 以及全链路安全审批。

[English](README.md) · [中文](README.zh-CN.md)

## 核心特性

- **多 Bot 私聊与群聊协作**：为每个 Bot 定制 3D 造型、角色、模型、技能与私有记忆，支持私聊、置顶快捷区与多 Bot 群聊协同。
- **飞书全生态接入（免填配置 · 扫码即用）**：基于官方 `lark-cli` 设备授权流，覆盖收发与搜索消息、云文档 / Wiki 知识库、多维表格 / 电子表格、日程、待办任务与会议妙记，外发消息自动进入确认草稿。
- **Google NotebookLM 官方 MCP**：内置 `https://notebook.googleapis.com/mcp` 接入向导，支持 Google OAuth 2.0 自动续期、标准 MCP OAuth 直连以及 Bearer Token / `gcloud` ADC。
- **多模型自由切换**：支持自定义 OpenAI 兼容接口（如 Muse Spark、DeepSeek、通义千问、Gemini、Claude、OpenRouter、本地 Ollama），密钥仅加密保存在本机。
- **本地优先与安全边界**：所有工具调用经过统一策略引擎、命令沙箱与操作审计；聊天记录、长期记忆与凭据均只保存在本地目录，不向第三方上传遥测数据。

## 快速启动（Web 工作台）

环境要求：Node.js 22+ 与 `pnpm` 12。

```sh
pnpm install
pnpm web:build
pnpm web:start
```

启动后在浏览器访问 <http://localhost:3100>。

## 常用命令

| 命令 | 用途 |
|---|---|
| `pnpm web:build` | 构建 meowDot Web 前端、纯 Node 服务端与本地 MCP 桥接 |
| `pnpm web:start` | 在 `3100` 端口启动 meowDot Web 工作台 |
| `pnpm dev` | 开发模式启动 Electron 桌面应用 |
| `pnpm build` | 构建 Electron 桌面端产物 |
| `pnpm typecheck` | 全仓库 TypeScript 类型检查 |
| `pnpm test` | 运行 Vitest 单元测试 |

## 许可证

基于 [Apache License 2.0](LICENSE) 开源；第三方声明见 [NOTICE](NOTICE) 与 [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES)。
