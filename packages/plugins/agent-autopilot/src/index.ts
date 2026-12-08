import type { GameCommand, GamePluginPort, GameViewModel, PluginContext } from '@kubition/application';
import {
  buildHotObservation,
  queryColdPlaces,
  queryColdRecipes,
  queryColdStorage,
  queryColdTechAndSkills,
  type HotObservation,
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
  DEFAULT_SAFETY_GUARDRAILS,
  type AgentLogEntry,
  type FetchLike,
  type LlmAgentRunner,
  type LlmClientConfig,
  type LlmStepResult,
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
  DEFAULT_SAFETY_GUARDRAILS,
  createBrowserBridgeClient,
  type HotObservation,
  type AgentToolInvokeOptions,
  type AgentToolJsonSchema,
  type AgentToolResult,
  type AgentToolSpec,
  type AgentLogEntry,
  type FetchLike,
  type LlmAgentRunner,
  type LlmClientConfig,
  type LlmStepResult,
  type SafetyGuardrails,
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
  if (hpPct < policy.minHpInterrupt) {
    return { status: 'paused_for_human', reason: 'LOW_HP_INTERRUPT' };
  }

  // 1. Sustain food / water
  if (vm.player.vitals.full < policy.minFullConsume) {
    const food = vm.bag.items.find((i) => i.canUse && i.restoreTags.includes('nutrition'));
    if (food) return { status: 'acted', reason: 'consume_food', command: { type: 'USE_ITEM', itemId: food.itemId } };
  }
  if (vm.player.vitals.moist < policy.minMoistConsume) {
    const drink = vm.bag.items.find((i) => i.canUse && i.restoreTags.includes('hydration'));
    if (drink) return { status: 'acted', reason: 'consume_water', command: { type: 'USE_ITEM', itemId: drink.itemId } };
  }

  // 2. Recover stamina
  if (vm.player.vitals.ps < policy.minStaminaSleep) {
    return { status: 'acted', reason: 'recover_stamina', command: { type: 'SLEEP', hours: 6 } };
  }

  // 3. Goal-directed actions
  if (policy.goal === 'dungeon_push') {
    if (!vm.dungeon.active) {
      return { status: 'acted', reason: 'enter_dungeon', command: { type: 'DUNGEON_STEP', action: 'enter' } };
    }
    return { status: 'acted', reason: 'explore_dungeon_room', command: { type: 'DUNGEON_STEP', action: 'next_room' } };
  }

  const collectAction = vm.availableActions.find((a) => a.enabled && a.command.type === 'COLLECT_RESOURCE');
  if (collectAction) {
    return { status: 'acted', reason: 'gather_resource', command: collectAction.command };
  }

  const fallback = vm.availableActions.find((a) => a.enabled);
  if (fallback) {
    return { status: 'acted', reason: 'fallback_action', command: fallback.command };
  }

  return { status: 'idle', reason: 'no_available_actions' };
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
