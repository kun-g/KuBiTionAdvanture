# Agent-Native 接入指南（《超苦逼冒险者》重制版）

本作提供两条开箱即用的 Agent 接入通道，共用 `packages/plugins/agent-autopilot` 协议底座（两层热/冷观察模型 + 全量 `GameCommand` 工具化 + 安全护栏）。

## 1. 通道 A：浏览器直连 LLM（OpenAI 兼容）
无需启动任何本地后端，点击页面顶栏 **`🤖 Agent`** -> 切换至 **`直连 LLM`**：
1. 填入兼容 OpenAI Chat Completions Tool-Calling 的 `Base URL`（支持 OpenAI、DeepSeek、OpenRouter、本地 Ollama `http://127.0.0.1:11434/v1`、本地 oMLX `http://127.0.0.1:8000/v1`）。
2. 填入 `Model` 与可选 `API Key`（仅保存在浏览器本机 `localStorage`，提供一键「清除 Key」按钮；本地端点可留空）。
3. 输入自然语言目标，按需配置安全护栏（低血暂停、战斗暂停、事件弹窗暂停、死亡暂停），即可「单步执行」或「启动自动」。

## 2. 通道 B：外部 Agent 接入（本地 MCP + WebSocket 桥）

### 启动本地桥接服务
```bash
# 默认监听 ws://127.0.0.1:4190 与 Streamable HTTP http://127.0.0.1:4190/mcp
npm run agent-bridge

# 如需启用配对 Token 或自定义端口
npm run agent-bridge -- --port 4190 --token my-secret-token
```
随后在游戏页面顶栏 **`🤖 Agent`** -> **`外部 MCP`** 点击 **「连接本地桥」**。如需随时人工接管，点击 **「暂停接管」** 后，外部 MCP 写入指令将被实时拦截并返回 `PAUSED_BY_HUMAN`（只读查询仍可用）。

### Claude Code / Codex（MCP `stdio` 配置示例）
```json
{
  "mcpServers": {
    "kubition-game": {
      "command": "npm",
      "args": ["run", "--silent", "agent-bridge", "--", "--stdio"],
      "cwd": "/path/to/kubition-remake"
    }
  }
}
```

### Hibernaut / 远程 MCP 客户端（Streamable HTTP `/mcp` 配置示例）
- **Endpoint URL**: `http://127.0.0.1:4190/mcp`
- **Health Check**: `GET http://127.0.0.1:4190/health`
- 如设置了 `--token`，请求头携带 `Authorization: Bearer <token>` 即可。

## 3. CLI 无头跑分器（Agent Lab 固定 Seed 评测）

无需打开浏览器，零渲染延迟直接运行任意 OpenAI 兼容模型并导出标准 JSONL 轨迹与汇总指标：

```bash
# 固定 Seed 开新档跑 50 步并导出轨迹
npm run agent-bench -- \
  --seed 20261208 \
  --base-url https://api.openai.com/v1 \
  --model gpt-4o-mini \
  --max-steps 50 \
  --temperature 0.2 \
  --window 6 \
  --goal "尽可能长久生存并优先解锁科研与营地设施" \
  --out ./runs/gpt4o-mini-seed20261208.jsonl

# 从已有 JSON 存档起点 + 自定义 System Prompt 文件评测
npm run agent-bench -- \
  --save ./my-save.json \
  --prompt-file ./prompts/survival-lab.txt \
  --base-url http://127.0.0.1:11434/v1 \
  --model qwen2.5:14b \
  --max-steps 100 \
  --out ./runs/qwen-run.jsonl
```

支持参数：`--seed`、`--save`、`--base-url`、`--api-key`（默认读 `OPENAI_API_KEY`）、`--model`、`--max-steps`、`--goal`、`--prompt-file`、`--temperature`、`--window`、`--out`。
