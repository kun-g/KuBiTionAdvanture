import type { GameCommand, GamePluginPort, GameViewModel, PluginContext } from '@kubition/application';

export type AutopilotGoal = 'survive' | 'gather_wood' | 'dungeon_push';

export interface AutopilotPolicy {
  readonly minHpInterrupt: number;
  readonly minFullConsume: number;
  readonly minMoistConsume: number;
  readonly minStaminaSleep: number;
  readonly pauseOnCombat: boolean;
  readonly pauseOnDeath: boolean;
  readonly goal: AutopilotGoal;
}

export const DEFAULT_AUTOPILOT_POLICY: AutopilotPolicy = {
  minHpInterrupt: 35,
  minFullConsume: 45,
  minMoistConsume: 45,
  minStaminaSleep: 25,
  pauseOnCombat: true,
  pauseOnDeath: true,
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
}

export function decideNextCommand(vm: GameViewModel, policy: AutopilotPolicy): AutopilotStepOutcome {
  if (vm.dead && policy.pauseOnDeath) {
    return { status: 'paused_for_human', reason: 'DEATH_INTERRUPT' };
  }
  if (vm.battle && policy.pauseOnCombat) {
    return { status: 'paused_for_human', reason: 'COMBAT_INTERRUPT' };
  }
  if (vm.player.vitals.hp < policy.minHpInterrupt) {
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

/** MCP / External LLM Tool-Calling Schema Adapter */
export interface AgentToolSpec {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, string>;
}

export function listAgentTools(): readonly AgentToolSpec[] {
  return [
    { name: 'sleep', description: 'Rest at camp to recover stamina, hp, and sanity', parameters: { hours: 'number (1-12)' } },
    { name: 'travel', description: 'Travel to a named overworld place', parameters: { placeId: 'string' } },
    { name: 'collect', description: 'Collect resource at a place', parameters: { placeId: 'string', resourceId: 'string', times: 'number' } },
    { name: 'build', description: 'Build or upgrade a camp building', parameters: { buildingId: 'string' } },
    { name: 'dungeon_step', description: 'Enter, explore, descend, or leave the 16-floor dungeon', parameters: { action: 'enter|next_room|next_stair|leave' } },
    { name: 'combat_action', description: 'Attack or flee during active combat', parameters: { action: 'attack|flee' } },
  ];
}

export function invokeAgentTool(
  ctx: PluginContext,
  toolName: string,
  args: Record<string, unknown>
): { readonly ok: boolean; readonly errorCode?: string } {
  switch (toolName) {
    case 'sleep':
      return ctx.dispatch({ type: 'SLEEP', hours: Number(args.hours ?? 6) });
    case 'travel':
      return ctx.dispatch({ type: 'TRAVEL_TO', placeId: String(args.placeId ?? '') });
    case 'collect':
      return ctx.dispatch({
        type: 'COLLECT_RESOURCE',
        placeId: String(args.placeId ?? ''),
        resourceId: String(args.resourceId ?? ''),
        times: Number(args.times ?? 1),
      });
    case 'build':
      return ctx.dispatch({ type: 'BUILD_OR_UPGRADE', buildingId: String(args.buildingId ?? '') });
    case 'dungeon_step':
      return ctx.dispatch({
        type: 'DUNGEON_STEP',
        action: String(args.action ?? 'enter') as 'enter' | 'next_room' | 'next_stair' | 'leave',
      });
    case 'combat_action':
      return ctx.dispatch({
        type: 'COMBAT_ACTION',
        action: String(args.action ?? 'attack') as 'attack' | 'flee',
      });
    default:
      return { ok: false, errorCode: `UNKNOWN_AGENT_TOOL:${toolName}` };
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
        if (vm.dead && policy.pauseOnDeath) options?.onInterrupt?.('DEATH_INTERRUPT', vm);
        else if (vm.battle && policy.pauseOnCombat) options?.onInterrupt?.('COMBAT_INTERRUPT', vm);
        else if (vm.player.vitals.hp < policy.minHpInterrupt) options?.onInterrupt?.('LOW_HP_INTERRUPT', vm);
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
