import type { GameCommand, GamePluginPort, GameViewModel, PluginContext } from '@kubition/application';
import {
  buildHotObservation,
  queryColdFacilities,
  queryColdPlaces,
  queryColdRecipes,
  queryColdStorage,
  queryColdTechAndSkills,
  type HotObservation,
  type ObservationConfig,
  type ObservationMode,
  type ObservationPerturbation,
  type NumericVitals,
  type NarrativeVitals,
  type HotBagItem,
} from './observation.js';
import {
  describeErrorCode,
  invokeAgentTool,
  listAgentTools,
  listOpenAiTools,
  READ_ONLY_TOOL_NAMES,
  type AgentToolInvokeOptions,
  type AgentToolJsonSchema,
  type AgentToolResult,
  type AgentToolSpec,
} from './tools.js';
import {
  checkSafetyGuardrails,
  createLlmAgentRunner,
  DEFAULT_LLM_SAFETY_GUARDRAILS,
  DEFAULT_SAFETY_GUARDRAILS,
  EMPTY_SCRATCHPAD_PLACEHOLDER,
  isZeroTimeOrReadOnlyTool,
  MAX_TOOL_RESULT_DATA_CHARS,
  sanitizeModelThought,
  serializeToolResultForLlm,
  cloneWorldState,
  computeActionMetrics,
  computeProgressionScore,
  detectFailureTags,
  exportTrajectoryJsonl,
  parseTrajectoryJsonl,
  summarizeTrajectory,
  type AgentLogEntry,
  type TokenUsage,
  type TrajectoryEntry,
  type FailureTag,
  type ParsedTrajectoryBundle,
  type TrajectoryRunMetadata,
  type TrajectorySummary,
  type FetchLike,
  type LlmAgentRunner,
  type LlmClientConfig,
  type HistoryToolCallItem,
  type HistoryTurn,
  type TrajectoryToolCallRecord,
  type LlmStepResult,
  type OpenAiChatMessage,
  type SafetyGuardrails,
} from './llm-client.js';
import {
  createBrowserBridgeClient,
  type BridgeConnectionStatus,
  type BrowserBridgeClient,
  type BrowserBridgeClientOptions,
} from './ws-client.js';

export {
  buildHotObservation,
  queryColdFacilities,
  queryColdPlaces,
  queryColdRecipes,
  queryColdStorage,
  queryColdTechAndSkills,
  describeErrorCode,
  invokeAgentTool,
  listAgentTools,
  listOpenAiTools,
  READ_ONLY_TOOL_NAMES,
  checkSafetyGuardrails,
  createLlmAgentRunner,
  DEFAULT_LLM_SAFETY_GUARDRAILS,
  DEFAULT_SAFETY_GUARDRAILS,
  EMPTY_SCRATCHPAD_PLACEHOLDER,
  isZeroTimeOrReadOnlyTool,
  MAX_TOOL_RESULT_DATA_CHARS,
  sanitizeModelThought,
  serializeToolResultForLlm,
  cloneWorldState,
  computeActionMetrics,
  computeProgressionScore,
  detectFailureTags,
  exportTrajectoryJsonl,
  parseTrajectoryJsonl,
  summarizeTrajectory,
  createBrowserBridgeClient,
  type HotObservation,
  type ObservationConfig,
  type ObservationMode,
  type ObservationPerturbation,
  type NumericVitals,
  type NarrativeVitals,
  type HotBagItem,
  type AgentToolInvokeOptions,
  type AgentToolJsonSchema,
  type AgentToolResult,
  type AgentToolSpec,
  type AgentLogEntry,
  type FetchLike,
  type LlmAgentRunner,
  type LlmClientConfig,
  type HistoryToolCallItem,
  type HistoryTurn,
  type TrajectoryToolCallRecord,
  type LlmStepResult,
  type OpenAiChatMessage,
  type SafetyGuardrails,
  type TokenUsage,
  type TrajectoryEntry,
  type FailureTag,
  type ParsedTrajectoryBundle,
  type TrajectoryRunMetadata,
  type TrajectorySummary,
  type BridgeConnectionStatus,
  type BrowserBridgeClient,
  type BrowserBridgeClientOptions,
};

export type AutopilotGoal = 'survive' | 'gather_wood' | 'dungeon_push';

export interface AutopilotPolicy {
  readonly minHpInterrupt: number;
  readonly minFullConsume: number;
  readonly minMoistConsume: number;
  readonly minStaminaSleep: number;
  readonly pauseOnCombat: boolean;
  readonly pauseOnDeath: boolean;
  readonly pauseOnEvent?: boolean;
  readonly goal: AutopilotGoal;
}

export const DEFAULT_AUTOPILOT_POLICY: AutopilotPolicy = {
  minHpInterrupt: 35,
  minFullConsume: 45,
  minMoistConsume: 45,
  minStaminaSleep: 25,
  pauseOnCombat: true,
  pauseOnDeath: true,
  pauseOnEvent: false,
  goal: 'survive',
};

export interface AutopilotStepOutcome {
  readonly status: 'acted' | 'paused_for_human' | 'idle';
  readonly reason: string;
  readonly command?: GameCommand;
}

export interface AutopilotHandle {
  readonly plugin: GamePluginPort;
  stepOnce(): AutopilotStepOutcome;
  setPolicy(patch: Partial<AutopilotPolicy>): void;
  getPolicy(): AutopilotPolicy;
  getContext(): PluginContext | null;
}

export function decideNextCommand(vm: GameViewModel, policy: AutopilotPolicy): AutopilotStepOutcome {
  if (vm.dead && policy.pauseOnDeath) {
    return { status: 'paused_for_human', reason: 'DEATH_INTERRUPT' };
  }
  if (vm.battle && policy.pauseOnCombat) {
    return { status: 'paused_for_human', reason: 'COMBAT_INTERRUPT' };
  }
  if (policy.pauseOnEvent && vm.events.some((e) => e.canResolve && !e.experienced)) {
    return { status: 'paused_for_human', reason: 'EVENT_INTERRUPT' };
  }
  const hpPct = (vm.player.vitals.hp / Math.max(1, vm.player.maxVitals.hp)) * 100;
  const psPct = (vm.player.vitals.ps / Math.max(1, vm.player.maxVitals.ps)) * 100;
  const sanPct = (vm.player.vitals.san / Math.max(1, vm.player.maxVitals.san)) * 100;
  const fullPct = (vm.player.vitals.full / Math.max(1, vm.player.maxVitals.full)) * 100;
  const moistPct = (vm.player.vitals.moist / Math.max(1, vm.player.maxVitals.moist)) * 100;

  if (hpPct < policy.minHpInterrupt) {
    return { status: 'paused_for_human', reason: 'LOW_HP_INTERRUPT' };
  }

  // 1. Sustain food / water
  if (fullPct < policy.minFullConsume) {
    const food = vm.bag.items.find((i) => i.canUse && i.restoreTags.includes('nutrition'));
    if (food) return { status: 'acted', reason: 'consume_food', command: { type: 'USE_ITEM', itemId: food.itemId } };
  }
  if (moistPct < policy.minMoistConsume) {
    const drink = vm.bag.items.find((i) => i.canUse && i.restoreTags.includes('hydration'));
    if (drink) return { status: 'acted', reason: 'consume_water', command: { type: 'USE_ITEM', itemId: drink.itemId } };
  }

  // 2. Sleep ONLY when stamina, sanity, or HP genuinely need rest (never as a healthy fallback!)
  const needsRest = psPct < policy.minStaminaSleep || sanPct < 30 || hpPct < 55;
  if (needsRest) {
    if (vm.scene.current === 'home') {
      if (vm.sleepSummary.canSleep) {
        return {
          status: 'acted',
          reason: psPct < policy.minStaminaSleep ? 'recover_stamina' : 'recover_vitals',
          command: { type: 'SLEEP', hours: 6 },
        };
      }
    } else if (vm.scene.current === 'place') {
      return { status: 'acted', reason: 'return_home_to_rest', command: { type: 'RETURN_HOME' } };
    }
  }

  // 3. Dungeon push goal
  if (policy.goal === 'dungeon_push') {
    if (!vm.dungeon.active) {
      return { status: 'acted', reason: 'enter_dungeon', command: { type: 'DUNGEON_STEP', action: 'enter' } };
    }
    return { status: 'acted', reason: 'explore_dungeon_room', command: { type: 'DUNGEON_STEP', action: 'next_room' } };
  }

  // 4. Camp workflow when healthy: harvest ready facilities -> store materials -> depart to gather
  if (vm.scene.current === 'home') {
    const readyFarm = vm.facilities.farm.slots.find((s) => s.ready);
    if (readyFarm) {
      return { status: 'acted', reason: 'harvest_farm', command: { type: 'HARVEST_CROP', slotId: readyFarm.id } };
    }
    const readyTrap = vm.facilities.traps.slots.find((s) => s.triggered);
    if (readyTrap) {
      return { status: 'acted', reason: 'harvest_trap', command: { type: 'HARVEST_TRAP', slotId: readyTrap.id } };
    }
    const readyAlco = vm.facilities.alco.slots.find((s) => s.ready);
    if (readyAlco) {
      return { status: 'acted', reason: 'harvest_alco', command: { type: 'HARVEST_BREWING', slotId: readyAlco.id } };
    }

    if (vm.bigBox.accessible && vm.bag.used >= Math.max(1, vm.bag.capacity - 2)) {
      return { status: 'acted', reason: 'deposit_materials', command: { type: 'TRANSFER_MATERIALS_TO_BOX' } };
    }

    // Pick an unlocked non-dungeon overworld gathering place (preferring shortest travel time)
    const gatherPlaces = vm.places
      .filter((p) => p.unlocked && !p.isDungeonEntry && Boolean(p.resourceSummary))
      .sort((a, b) => a.timeNeed - b.timeNeed);
    const targetPlace = gatherPlaces[0] ?? vm.places.find((p) => p.unlocked && !p.isDungeonEntry);
    if (targetPlace) {
      return {
        status: 'acted',
        reason: 'travel_to_gather',
        command: { type: 'TRAVEL_TO', placeId: targetPlace.placeId },
      };
    }

    return { status: 'idle', reason: 'camp_healthy_no_targets' };
  }

  // 5. Wilderness workflow: loot ground -> return home if bag full -> collect -> scavenge -> return home
  if (vm.scene.current === 'place') {
    if (vm.groundLoot.length > 0 && vm.bag.used < vm.bag.capacity) {
      return { status: 'acted', reason: 'take_ground_loot', command: { type: 'TAKE_GROUND_LOOT', itemId: 'all', count: 'all' } };
    }
    if (vm.bag.used >= vm.bag.capacity) {
      return { status: 'acted', reason: 'return_home_bag_full', command: { type: 'RETURN_HOME' } };
    }

    const collectRes = vm.placeResources.find((r) => r.canCollect);
    if (collectRes && vm.scene.placeId) {
      return {
        status: 'acted',
        reason: 'gather_resource',
        command: { type: 'COLLECT_RESOURCE', placeId: vm.scene.placeId, resourceId: collectRes.resourceId, times: 1 },
      };
    }

    const collectAction = vm.availableActions.find((a) => a.enabled && a.command.type === 'COLLECT_RESOURCE');
    if (collectAction) {
      return { status: 'acted', reason: 'gather_resource', command: collectAction.command };
    }

    if (vm.placeExploration.canScavenge && vm.scene.placeId) {
      return { status: 'acted', reason: 'scavenge_place', command: { type: 'SCAVENGE', placeId: vm.scene.placeId } };
    }

    return { status: 'acted', reason: 'return_home_done', command: { type: 'RETURN_HOME' } };
  }

  // Never fall back to SLEEP when healthy
  const nonSleepFallback = vm.availableActions.find((a) => a.enabled && a.command.type !== 'SLEEP');
  if (nonSleepFallback) {
    return { status: 'acted', reason: 'fallback_action', command: nonSleepFallback.command };
  }

  return { status: 'idle', reason: 'no_available_actions' };
}

const REASON_LABELS: Readonly<Record<string, string>> = {
  DEATH_INTERRUPT: '角色阵亡',
  COMBAT_INTERRUPT: '进入战斗',
  EVENT_INTERRUPT: '触发事件弹窗',
  LOW_HP_INTERRUPT: '生命偏低',
  consume_food: '补充满腹',
  consume_water: '补充水分',
  recover_stamina: '体力不足',
  recover_vitals: '状态休整',
  return_home_to_rest: '体征偏低回营休整',
  return_home_bag_full: '背包已满回营整理',
  return_home_done: '当地采集完毕回营',
  harvest_farm: '收获成熟农田',
  harvest_trap: '收取已触发陷阱',
  harvest_alco: '取出酿好酒品',
  deposit_materials: '背包将满存入材料',
  travel_to_gather: '外出采集',
  take_ground_loot: '拾取地面物资',
  gather_resource: '采集资源',
  scavenge_place: '野外拾荒',
  enter_dungeon: '探索地牢',
  explore_dungeon_room: '推进地牢房间',
  camp_healthy_no_targets: '状态良好，当前无外出目标',
  no_available_actions: '当前无可执行动作',
};

/** Formats an AutopilotStepOutcome into a concise, human-readable Chinese console log string. */
export function formatAutopilotOutcome(outcome: AutopilotStepOutcome, vm: GameViewModel): string {
  const reasonLabel = REASON_LABELS[outcome.reason] ?? outcome.reason;
  if (outcome.status === 'paused_for_human') {
    return `安全暂停（${reasonLabel}）`;
  }
  if (outcome.status === 'idle' || !outcome.command) {
    return `待命（${reasonLabel}）`;
  }
  const cmd = outcome.command;
  const lookup = vm.nameLookup;
  switch (cmd.type) {
    case 'SLEEP':
      return `睡觉 ${cmd.hours}h（${reasonLabel}）`;
    case 'TRAVEL_TO': {
      const pName = vm.places.find((p) => p.placeId === cmd.placeId)?.name ?? lookup[cmd.placeId] ?? cmd.placeId;
      return `前往 ${pName}（${reasonLabel}）`;
    }
    case 'RETURN_HOME':
      return `返回营地（${reasonLabel}）`;
    case 'COLLECT_RESOURCE': {
      const rName = vm.placeResources.find((r) => r.resourceId === cmd.resourceId)?.name ?? lookup[cmd.resourceId] ?? cmd.resourceId;
      return `采集 ${rName} ×${cmd.times ?? 1}`;
    }
    case 'USE_ITEM': {
      const iName = lookup[cmd.itemId] ?? cmd.itemId;
      return `使用 ${iName} ×1（${reasonLabel}）`;
    }
    case 'HARVEST_CROP':
      return `收获农田（${reasonLabel}）`;
    case 'HARVEST_TRAP':
      return `收取陷阱（${reasonLabel}）`;
    case 'HARVEST_BREWING':
      return `取出酿酒桶成品（${reasonLabel}）`;
    case 'TRANSFER_MATERIALS_TO_BOX':
      return `一键存材料至大箱子（${reasonLabel}）`;
    case 'TAKE_GROUND_LOOT':
      return `拾取地面物资（${reasonLabel}）`;
    case 'SCAVENGE':
      return `野外拾荒（${reasonLabel}）`;
    case 'DUNGEON_STEP':
      return `地牢行动：${cmd.action}（${reasonLabel}）`;
    default:
      return `${cmd.type}（${reasonLabel}）`;
  }
}

export function createAgentAutopilotPlugin(options?: {
  readonly policy?: Partial<AutopilotPolicy>;
  readonly onInterrupt?: (reason: string, vm: GameViewModel) => void;
}): AutopilotHandle {
  let policy: AutopilotPolicy = { ...DEFAULT_AUTOPILOT_POLICY, ...(options?.policy ?? {}) };
  let ctxRef: PluginContext | null = null;
  let unsub: (() => void) | null = null;

  const plugin: GamePluginPort = {
    id: 'agent-autopilot',
    kind: 'agent',
    mount(ctx: PluginContext): void {
      ctxRef = ctx;
      unsub = ctx.subscribe((vm) => {
        const hpPct = (vm.player.vitals.hp / Math.max(1, vm.player.maxVitals.hp)) * 100;
        if (vm.dead && policy.pauseOnDeath) options?.onInterrupt?.('DEATH_INTERRUPT', vm);
        else if (vm.battle && policy.pauseOnCombat) options?.onInterrupt?.('COMBAT_INTERRUPT', vm);
        else if (policy.pauseOnEvent && vm.events.some((e) => e.canResolve && !e.experienced)) {
          options?.onInterrupt?.('EVENT_INTERRUPT', vm);
        } else if (hpPct < policy.minHpInterrupt) options?.onInterrupt?.('LOW_HP_INTERRUPT', vm);
      });
    },
    unmount(): void {
      if (unsub) {
        unsub();
        unsub = null;
      }
      ctxRef = null;
    },
  };

  return {
    plugin,
    setPolicy(patch) {
      policy = { ...policy, ...patch };
    },
    getPolicy: () => policy,
    getContext: () => ctxRef,
    stepOnce(): AutopilotStepOutcome {
      if (!ctxRef) return { status: 'idle', reason: 'plugin_not_mounted' };
      const vm = ctxRef.getViewModel();
      const decision = decideNextCommand(vm, policy);
      if (decision.status === 'paused_for_human') {
        options?.onInterrupt?.(decision.reason, vm);
        return decision;
      }
      if (decision.status === 'acted' && decision.command) {
        const res = ctxRef.dispatch(decision.command);
        if (!res.ok) return { status: 'idle', reason: res.errorCode ?? 'dispatch_rejected' };
      }
      return decision;
    },
  };
}

export {
  createBrowserWorkerSandbox,
  DEFAULT_MAX_SKILL_DEPTH,
  DEFAULT_SCRIPT_MAX_ACTIONS,
  DEFAULT_SCRIPT_TIMEOUT_MS,
  HARD_SCRIPT_MAX_ACTIONS,
  type ScriptExecutionRequest,
  type ScriptExecutionResult,
  type ScriptExecutionRpcBridge,
  type ScriptSandboxPort,
} from './sandbox.js';
export {
  createSkillLibrary,
  type AgentSkillRecord,
  type AgentSkillSummary,
  type SkillLibrary,
} from './skill-library.js';
export {
  COMPACT_TOOL_SPECS,
  COMPACT_TOOL_NAMES,
  CODEACT_GAME_SDK_CHEATSHEET,
  resolveCompactToolCall,
  type ToolProfile,
  type CompactRouteResolution,
} from './compact-tools.js';
export {
  SCRIPT_TOOL_SPECS,
  SKILL_TOOL_SPECS,
  listToolsForProfile,
  estimateToolProfileStats,
  type ToolProfileStats,
} from './tools.js';

export {
  BENCHMARK_SCENARIOS,
  buildScenarioWorldState,
  evaluateScenario,
  getBenchmarkScenario,
  isBenchmarkScenarioId,
  listBenchmarkScenarios,
  type BenchmarkScenarioId,
  type BenchmarkScenarioSpec,
  type ScenarioCriterionResult,
  type ScenarioEvaluation,
} from './scenarios.js';

export {
  STORAGE_KEY_AGENT_MEMORY,
  clearPersistedAgentMemory,
  readPersistedAgentMemory,
  reconcileAgentMemoryWithWorld,
  writePersistedAgentMemory,
  type KeyValueStoragePort,
  type PersistedAgentMemory,
} from './memory-persistence.js';

export {
  SLOW_LLM_WARNING_THRESHOLD_MS,
  describeAgentRunPhase,
  describeCompactPhasePill,
  describeToolCallAction,
  summarizeToolCallLabel,
  formatGamifiedToolCard,
  type AgentRunPhase,
  type AgentPhaseBanner,
  type AgentPhaseStatusPill,
  type AgentQueryBadge,
  type AgentQueryPreview,
  type AgentActionRawDebug,
  type AgentActionCardMeta,
  type ToolDisplayDescriptor,
} from './log-card-formatter.js';
export {
  IMPROVISED_DM_SYSTEM_PROMPT,
  buildImprovisedDmUserPrompt,
  parseImprovisedDmVerdict,
  evaluateImprovisedTacticWithLlm,
  type ImprovisedDmLlmConfig,
} from './improvised-dm.js';
