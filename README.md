# meowDot

**A local-first personal AI assistant & multi-Bot workspace.** Run named AI Bots on your own computer with a Web and Desktop interface, 3D interactive mascots, long-term local memory, Feishu (飞书) full workspace integration, Google NotebookLM MCP, and policy-gated tool execution.

[English](README.md) · [中文](README.zh-CN.md)

## Features

- **Multi-Bot & Group Collaboration**: Create named Bots with distinct 3D mascots, roles, models, skills, and private local memory; collaborate in direct chats or multi-Bot groups.
- **Feishu (飞书) Zero-Input QR Integration**: Connect Feishu via official `lark-cli` Device Flow OAuth — send/search messages, manage cloud docs & Wiki, Bitable, Calendar, Tasks, and Meeting Minutes with full approval guardrails.
- **Google NotebookLM Official MCP**: Connect to `https://notebook.googleapis.com/mcp` with auto-refreshing OAuth 2.0, Standard MCP OAuth, or Bearer Token / `gcloud` ADC.
- **Flexible Model Providers**: Connect OpenAI-compatible endpoints (including Muse Spark, DeepSeek, Qwen, Gemini, Claude, OpenRouter, or local Ollama) with encrypted local key storage.
- **Local-First Security & Approvals**: Every tool call goes through a unified policy engine, sandboxed command execution, outbound send-draft confirmations, and an audit log. Data, memory, and secrets stay strictly on your machine.

## Quick Start (Web Workspace)

Requirements: Node.js 22+ and `pnpm` 12.

```sh
pnpm install
pnpm web:build
pnpm web:start
```

Then open <http://localhost:3100>.

## Development Commands

| Command | Purpose |
|---|---|
| `pnpm web:build` | Build meowDot Web frontend, Node Brain server, and local MCP bridges |
| `pnpm web:start` | Start meowDot Web workspace on port `3100` |
| `pnpm dev` | Start the Electron desktop app in development |
| `pnpm build` | Build Electron desktop app bundles |
| `pnpm typecheck` | Typecheck workspace packages |
| `pnpm test` | Run Vitest suites |

## License

Licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) and [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES) for third-party attributions.
