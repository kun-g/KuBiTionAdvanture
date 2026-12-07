# KuBiTionAdvanture · 超苦逼冒险者（TypeScript 现代重制版）

基于原版 `v0.32` HTML5 沙盒生存文字游戏的 TypeScript Clean Architecture 现代重制（M3）。

## 在线试玩（GitHub Pages 自动部署）

- **最新重制版**：https://kun-g.github.io/KuBiTionAdvanture/
- **原版 v0.32 对照**：https://kun-g.github.io/KuBiTionAdvanture/legacy/
- **当前部署版本信息**：https://kun-g.github.io/KuBiTionAdvanture/version.json

## CI / CD 工作流

- **CI（`.github/workflows/ci.yml`）**：每次 PR 或功能分支推送自动运行 `npm run check`（架构/SDP 依赖门禁 + 美术资源校验 + strict `tsc` + Vitest 端到端测试 + Vite 构建）以及 `npm run build:pages`，并上传 7 天有效期的预览包制品。
- **CD（`.github/workflows/deploy-pages.yml`）**：合入 `master`（或通过 Actions 手动触发 `workflow_dispatch`）时自动执行完整质量门禁并部署最新重制版与 `legacy/` 原版到 GitHub Pages。

## 本地开发

```bash
npm ci
npm run migrate:data   # 从 legacy/src/data_*.js 迁移并校验全部 22 张 JSON 数据表
npm run check          # 静态依赖门禁 + 资源校验 + strict tsc + E2E 测试 + Vite 构建
npm run build:pages    # 构建带 /KuBiTionAdvanture/ 路径与 legacy/ 对照版的 Pages 产物
npm run dev:web        # 启动本地开发服务器
```

## 分层结构

- `packages/domain`：纯 TS 世界状态、确定性 Seeded PRNG（Mulberry32）与规则公式（零外部依赖）
- `packages/application`：Command Bus (`GameEngine`)、`ViewModel` 投影与 Ports 契约
- `packages/content-classic`：原版 8,300+ 行数据迁移后的 JSON 数据包 + Zod 跨表引用校验
- `packages/plugins/renderer-2d`：PixiJS v8 暗黑版画 2D 渲染插件
- `packages/plugins/renderer-text`：复古文字回归插件（支持运行中热切换）
- `packages/plugins/audio`：Web Audio 合成音效插件
- `packages/plugins/agent-autopilot`：可选 Agent 托管与人工接管中断插件
- `packages/plugins/ai-narrator`：可选 AI 叙事插件（支持离线降级）
- `apps/web`：Vite + React 19 Composition Root + IndexedDB/JSON 存档适配器
- `legacy/`：原始 `v0.32` 游戏归档（随 Pages 部署至 `/legacy/` 方便对照）
- `docs/ARCHITECTURE_BLUEPRINT.md`：架构蓝图文档
