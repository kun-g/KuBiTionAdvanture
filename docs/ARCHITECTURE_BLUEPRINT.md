# 《超苦逼冒险者》TypeScript 整洁架构重制蓝图（v1）

目标：基于 [kun-g/KuBiTionAdvanture](https://github.com/kun-g/KuBiTionAdvanture)（v0.32）进行 TypeScript 现代重制，采用**务实的整洁架构（Pragmatic Clean Architecture）**与**图形化插件体系（路线 A：营地视图 + 节点大地图 + 演出战斗）**，支持 Web 独立站优先验证并平滑演进至 Tauri + Steam 发行。

## 1. 原版代码全量体检（已通过 Node 沙箱验证）

对原版 `src/data_*.js` 与 `src/main.js` 的静态与运行时体检得出三个关键结论：

1. **数据资产极度干净，适合零手工自动化迁移**

   * 全部 14 张主表及附属配置表内 **0 个内嵌 JS 函数**，均为纯声明式数据对象。

   * 全量交叉引用校验（配方产出/材料、科技前置、地牢怪物/掉落）**0 处死链**。

   * 核心规模：`ITEM_DATA`（409 物品，31 种 `type`）、`MST_DATA`（99 怪物）+ `PREFIX_DATA`（6 词缀）、`SCIENCE_DATA`（74 科技）、`EVENT_DATA`（68 事件）、`MAKE_DATA`（60 制造）、`MAGIC_DATA`（33 魔法）、`PLACE_DATA`（20 地点）、`DUNGEON_DATA`（16 层地牢）、`BUILDING_DATA`（13 建筑）+ `BUILDING_UPDATE_DATA`（5 升级）、`ALCHEMY_DATA`（12 炼金）、`TRAP_DATA`（6 陷阱），另含 `CROP_DATA`、`ALCO_DATA`、`COOK_DATA`、`TRADE_DATA`、`SKILL_DATA`、`TEMP_DATA`、`ROBBER_DATA`。

2. **`MainComponent` 是典型的 God Object（6,492 行 / 52 个组件 / 59 个方法）**

   * 将**持久化世界状态**（`playerState`、`buildingSaveData`、`boxSaveData`、`dungeonSaveData`、`robberSaveData`、`time`、`season`、`generation` 等）与**瞬态 UI 状态**（`showMenu`、`detailedItem`、`detailedList`、`menuHint`、`progress`）混在同一个 `this.state`，经 50+ 项 `childContextTypes` 透传。

   * 业务逻辑（时间流逝、饥饿/口渴/理智衰减、战斗结算、装备耐久、强盗袭击、转生）与 React 渲染、jQuery AJAX、`<audio>` 播放强耦合。

3. **存档与运行时已过期**

   * 原版无 `localStorage` 存档，`SAVE_URL` 指向已失效的 `kubitionadvanture.sinaapp.com/save.php`。

   * 浏览器内实时跑 Babel 5 (`browser.min.js`) 编译 React 0.14/15。

### `MainComponent` 59 个核心方法拆解映射

| 原版职责簇 | 原版代表方法 | 新架构归属 | 
| ----- | ----- | ----- | 
| 时间、昼夜与季节环境 | `useTime`, `addTime`, `handleDayOver`, `getSeason`, `getEnveronmentTemperature`, `isInNight`, `getTimeInNight` | `domain/time` + `application/use-cases/advance-time` | 
| 角色生存、死亡与转生 | `playerStateChange`, `playerStateUse`, `getMaxState`, `checkDeath`, `handleDeath`, `reBorn` | `domain/survival` + `application/use-cases/reincarnate` | 
| 背包、箱子、装备与耐久 | `changeItem`, `useItem`, `handleExchange`, `cancelEquip`, `durableChange`, `getMaxDurable`, `checkHaveResource` | `domain/inventory` + `application/use-cases/inventory` | 
| 营地建造、采集、制作、交易 | `getBuildingLevel`, `getScienceLevel`, `getTimeNeed`, `getcoolDownSaveData` | `domain/camp` + `domain/crafting` + `application/use-cases/*` | 
| 战斗、地牢、强盗与事件 | `setDueling`, `mstStateChange`, `getMstCircle`, `setCurrentScene` | `domain/combat` + `domain/dungeon` + `domain/events` | 
| 存档与数据加载 | `loadState`, `loadData`, `download`, `upload` | `application/ports/SaveStoragePort` + 平台 Adapter | 
| UI 弹窗、提示、音量、选中态 | `callWindow`, `showMsg`, `setProgress`, `setMisk`, `setVolume` | 下沉至各 `RendererPlugin` / `AudioPlugin` 内部状态 | 

## 2. 务实的整洁架构与 Monorepo 布局

核心原则：**依赖单向指向稳定内核**；**只在真正易变或需要测试隔离的边界抽 Port/Interface**，不搞按表拆 Entity/DTO/Mapper 的过度抽象。

```
kubition-remake/
  pnpm-workspace.yaml
  .dependency-cruiser.cjs          # 静态依赖边界硬门禁
  scripts/
    migrate-classic-data.ts        # 一次性脚本：原版 src/data_*.js -> packages/content-classic
  packages/
    domain/                        # Layer 1: 纯 TS 世界状态、公式、不变量（零外部依赖）
      src/
        state/                     # WorldState 定义与工厂函数（含版本号 schemaVersion）
        rules/                     # survival / time / combat / crafting / camp / dungeon / trade
        prng.ts                    # Seeded PRNG 接口（不直接用 Math.random / Date.now）
    application/                   # Layer 2: Command Bus、UseCases、ViewModel 投影、4 个 Ports
      src/
        engine.ts                  # GameEngine（唯一状态演进入口）
        commands.ts                # 全部 GameCommand 联合类型
        events.ts                  # 全部 DomainEvent 联合类型
        view-model.ts              # 只读 GameViewModel 投影器（Query 侧）
        ports/
          content-catalog.ts       # ContentCatalogPort
          save-storage.ts          # SaveStoragePort
          plugin.ts                # GamePluginPort & PluginHost
        use-cases/                 # 对应各类 Command 的编排用例
    content-classic/               # Layer 3: 强类型静态数据包 + Zod 校验（由迁移脚本生成）
      src/
        schema.ts                  # Zod Schema（物品/怪物/配方/地点/事件/地牢/建筑）
        data/                      # items.json, monsters.json, recipes.json, ...
        index.ts                   # 实现 ContentCatalogPort
    plugins/
      renderer-text/               # Layer 4: 复古文字插件（零美术回归验证 + 老玩家模式）
      renderer-2d/                 # Layer 4: 路线 A 图形插件（PixiJS 营地/节点地图/战斗 + React HUD）
        src/
          assets/manifest.ts       # itemId/buildingId/mstId -> Sprite/Texture 映射（缺图自动降级）
          scenes/                  # CampScene, WorldMapScene, BattleScene, DungeonScene
          hud/                     # 响应式 React HUD（PC 宽屏 / 移动端底部栏分离布局）
      audio/                       # Layer 4: 音效插件（订阅 DomainEvent 播放 Web Audio）
      ai-narrator/                 # Layer 4 (可选): 消费 DomainEvent 生成叙事日志/奇遇（离线可拔除）
      agent-autopilot/             # Layer 4 (可选): 读 ViewModel、发 Command（人机共玩 / Benchmark）
  apps/
    web/                           # Composition Root: Vite + PWA + IndexedDB/JSON 存档
    desktop/                       # Composition Root (M3): Tauri + Steamworks（成就/云存档/创意工坊）

```

### 静态依赖门禁（`.dependency-cruiser.cjs` 硬规则）

| 模块 | 允许依赖 | 严格禁止 | 
| ----- | ----- | ----- | 
| `packages/domain` | 无（仅纯 TypeScript 标准库） | 任何其他包、DOM、React、PixiJS、`Math.random`、`Date.now` | 
| `packages/application` | `packages/domain` | `plugins/*`、`apps/*`、`content-classic` 具体实现、UI 框架 | 
| `packages/content-classic` | `packages/application`（仅类型/Port）、`zod` | `domain` 内部规则、`plugins/*`、`apps/*` | 
| `packages/plugins/*` | `packages/application`（公开契约与只读 ViewModel） | 直接 import `packages/domain` 或直接修改 `WorldState` | 
| `apps/*` | 所有包（作为唯一 Composition Root 组装依赖） | 包含核心游戏公式或状态机逻辑 | 

## 3. 核心 TypeScript 契约设计

### 3.1 纯粹的持久化世界状态（`packages/domain/src/state/world-state.ts`）

```
export type Season = 'spring' | 'summer' | 'autumn' | 'winter';
export type EquipSlot = 'head' | 'body' | 'hand' | 'foot';
export type SceneId = 'home' | 'map' | 'place' | 'dungeon' | 'battle' | 'event';

export interface WorldState {
  readonly schemaVersion: number;
  readonly seed: number;
  readonly rngState: number;          // 序列化 PRNG 状态，保证读档后随机序列严格延续
  readonly generation: number;        // 转生周目数
  readonly maouLevel: number;

  readonly time: { readonly day: number; readonly hour: number };
  readonly startSeason: 'spring' | 'autumn';
  readonly season: Season;
  readonly wind: string | null;

  readonly scene: {
    readonly current: SceneId;
    readonly placeId: string | null;
    readonly activeEventId: string | null;
  };

  readonly player: {
    readonly vitals: {
      readonly hp: number;
      readonly full: number;
      readonly moist: number;
      readonly ps: number;            // 体力
      readonly san: number;           // 理智
      readonly temp: number;
    };
    readonly equip: Record<EquipSlot, string | null>;
    readonly durable: Record<string, number>;
    readonly skills: Record<string, number>;
    readonly cooldowns: Record<string, number>;
  };

  readonly containers: Record<string, {
    readonly items: Record<string, number>;
    readonly capacity: number;
    readonly isDone?: boolean;
  }>;

  readonly buildings: Record<string, { readonly owned: boolean; readonly level: number }>;
  readonly places: Record<string, { readonly visited: boolean; readonly remainingResources: Record<string, number> }>;
  readonly dungeon: {
    readonly stairCount: number;
    readonly roomCount: number;
    readonly deepest: number;
    readonly floorState: Record<string, unknown>;
  };
  readonly battle: {
    readonly active: boolean;
    readonly monsterId: string | null;
    readonly prefixId: string | null;
    readonly monsterHp: number;
    readonly monsterMaxHp: number;
  };
  readonly robber: { readonly active: boolean; readonly cooldownDays: number };
  readonly events: Record<string, { readonly experienced: boolean; readonly progress?: number }>;
  readonly trades: ReadonlyArray<{ readonly itemId: string; readonly refreshTimer: number }>;
}

```

### 3.2 单一写入口与领域事件（`packages/application/src/commands.ts` & `events.ts`）

```
export type GameCommand =
  | { type: 'TRAVEL_TO'; placeId: string }
  | { type: 'RETURN_HOME' }
  | { type: 'COLLECT_RESOURCE'; placeId: string; resourceId: string; times?: number }
  | { type: 'CRAFT_ITEM'; station: 'make' | 'alchemy' | 'cook' | 'magic'; recipeId: string; count?: number }
  | { type: 'RESEARCH_SCIENCE'; scienceId: string }
  | { type: 'BUILD_OR_UPGRADE'; buildingId: string }
  | { type: 'USE_ITEM'; itemId: string; target?: string }
  | { type: 'EQUIP_ITEM'; itemId: string }
  | { type: 'UNEQUIP_SLOT'; slot: EquipSlot }
  | { type: 'TRANSFER_ITEM'; fromBox: string; toBox: string; itemId: string; count: number }
  | { type: 'SLEEP'; hours: number }
  | { type: 'COMBAT_ACTION'; action: 'attack' | 'skill' | 'item' | 'flee'; payload?: string }
  | { type: 'DUNGEON_STEP'; action: 'enter' | 'next_room' | 'next_stair' | 'leave' }
  | { type: 'RESOLVE_EVENT'; eventId: string; choiceId: string }
  | { type: 'TRADE'; tradeIndex: number; count: number }
  | { type: 'REINCARNATE'; inheritChoice?: string };

export type DomainEvent =
  | { type: 'TIME_ADVANCED'; hours: number; day: number; hour: number; isNight: boolean }
  | { type: 'SEASON_CHANGED'; from: Season; to: Season }
  | { type: 'VITALS_CHANGED'; delta: Partial<WorldState['player']['vitals']>; reason: string }
  | { type: 'ITEM_GAINED'; boxId: string; itemId: string; count: number }
  | { type: 'ITEM_CONSUMED'; boxId: string; itemId: string; count: number }
  | { type: 'BUILDING_CHANGED'; buildingId: string; newLevel: number }
  | { type: 'SCENE_CHANGED'; from: SceneId; to: SceneId; placeId?: string }
  | { type: 'COMBAT_STARTED'; monsterId: string; prefixId: string | null }
  | { type: 'COMBAT_HIT'; actor: 'player' | 'monster'; damage: number; critical?: boolean; remainingHp: number }
  | { type: 'COMBAT_ENDED'; outcome: 'victory' | 'fled' | 'defeat'; loot?: Record<string, number> }
  | { type: 'ROBBER_RAIDED'; stolenItems: Record<string, number> }
  | { type: 'PLAYER_DIED'; cause: string; day: number }
  | { type: 'REINCARNATED'; generation: number }
  | { type: 'ACTION_REJECTED'; commandType: GameCommand['type']; reasonCode: string };

export interface CommandResult {
  readonly ok: boolean;
  readonly events: readonly DomainEvent[];
  readonly errorCode?: string;
}

```

### 3.3 核心 Ports 与“图形化即插件”协议（`packages/application/src/ports/plugin.ts`）

```
export interface GameViewModel {
  readonly clock: { day: number; hour: number; season: Season; isNight: boolean; envTemp: number };
  readonly player: {
    vitals: WorldState['player']['vitals'];
    maxVitals: Record<'hp' | 'full' | 'moist' | 'ps' | 'san', number>;
    equip: WorldState['player']['equip'];
  };
  readonly scene: WorldState['scene'];
  readonly availableActions: ReadonlyArray<{
    id: string;
    label: string;
    command: GameCommand;
    enabled: boolean;
    disabledReason?: string;
    timeCostHours?: number;
  }>;
  readonly camp: ReadonlyArray<{
    buildingId: string;
    name: string;
    owned: boolean;
    level: number;
    canUpgrade: boolean;
  }>;
  readonly bag: { used: number; capacity: number; items: ReadonlyArray<{ itemId: string; name: string; count: number }> };
  readonly battle: WorldState['battle'] | null;
}

export interface PluginContext {
  getViewModel(): GameViewModel;
  dispatch(command: GameCommand): CommandResult;
  subscribe(listener: (vm: GameViewModel, events: readonly DomainEvent[]) => void): () => void;
}

export interface GamePluginPort {
  readonly id: string;
  readonly kind: 'renderer' | 'audio' | 'narrator' | 'agent';
  mount(ctx: PluginContext, container?: HTMLElement): void | Promise<void>;
  unmount(): void | Promise<void>;
}

export interface SaveStoragePort {
  save(slotId: string, state: WorldState): Promise<void>;
  load(slotId: string): Promise<WorldState | null>;
  listSlots(): Promise<ReadonlyArray<{ slotId: string; day: number; generation: number; updatedAt: number }>>;
  exportJson(state: WorldState): string;
  importJson(raw: string): WorldState;
}

```

**为什么这套协议能让图形化真正“可插拔且热切换”**：

* 任意时刻调用 `pluginHost.switchRenderer('renderer-2d')` 或 `pluginHost.switchRenderer('renderer-text')`，只需 `unmount()` 旧渲染器并 `mount()` 新渲染器，`WorldState` 和 `GameEngine` 纹丝不动。

* `renderer-2d`（PixiJS）通过独立 `AssetManifest` 把 `buildingId` / `placeId` / `monsterId` 映射到精灵图；某个 ID 还没画好时自动回退到矢量占位符 + 中文标签，内容扩展永远不被美术阻塞。

* `audio`、`ai-narrator`、`agent-autopilot` 复用同一套 `GamePluginPort`，拔掉任意插件都不影响核心离线单机运行。

## 4. 三阶段里程碑与行为验收标准

### M1：数据迁移 + Headless 内核 + 复古文字插件（地基阶段）

* **交付物**：pnpm Monorepo + `.dependency-cruiser.cjs` 门禁；`migrate-classic-data.ts` 将原版 8,300 行数据转为 `packages/content-classic`（Zod 校验通过）；`packages/domain` + `packages/application` 跑通核心生存循环；`plugin-renderer-text` + `apps/web` 本地 IndexedDB/JSON 存档上线。

* **端到端行为验收（真实 headless 剧本，非 mock 单元测试）**：

  1. 固定 `seed`，执行“采集木材→制造工具→建造睡袋/工作台→烹饪进食→跨昼夜与换季→遭遇并击败怪物→保存 JSON→重载继续”全流程，验证确定性重放结果 100% 一致。

  2. 验证低饱食/水分/理智触发死亡结算，以及转生（`REINCARNATE`）保留周目计数。

  3. 静态门禁通过：`domain` 零外部依赖，`plugins/*` 零直接状态修改。

### M2：路线 A 2D 图形插件 MVP + 独立站上线

* **交付物**：`packages/plugins/renderer-2d`（PixiJS 营地演化画布 + 节点大地图 + 立绘/卡牌式战斗演出 + PC/移动端分离布局的 React HUD）与 `packages/plugins/audio`（复用并升级原版 13 个音效事件）。

* **行为验收**：

  1. 建造/升级建筑时营地画面实时演进，昼夜与四季切换有对应光影/天气粒子，战斗受击有飘字与反馈。

  2. 运行中可在 `renderer-2d` 与 `renderer-text` 之间无损热切换，存档完全互通。

  3. Web 独立站支持 PWA 安装与导入/导出存档码。

### M3：内容增强 + 可选 AI/Agent 插件 + Steam 桌面端

* **交付物**：接入可选的 `plugin-ai-narrator`（BYOK/本地模型，默认关闭）与 `plugin-agent-autopilot`（托管日常采集与遇险中断）；新增 `apps/desktop`（Tauri + Steamworks 成就/云存档/创意工坊数据包加载）。

* **版权备注**：若 M3 进入公开商业化/Steam 发行，建议在此前完成原版作者授权，或通过替换 `packages/content-classic` 为全新原创内容包（`packages/content-original`）完成“精神续作”无痛切换——这套架构让“换皮肤与世界观”只需替换一个包。