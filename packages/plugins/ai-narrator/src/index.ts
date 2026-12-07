import type { DomainEvent, GamePluginPort, GameViewModel, PluginContext } from '@kubition/application';

export interface NarratorProvider {
  narrate(vm: GameViewModel, events: readonly DomainEvent[]): Promise<string>;
}

export function formatOfflineNarration(vm: GameViewModel, events: readonly DomainEvent[]): string {
  const parts: string[] = [];
  for (const ev of events) {
    if (ev.type === 'BUILDING_CHANGED') parts.push(`营地里的「${ev.buildingId}」落成了（Lv.${ev.newLevel}），火光在夜色里稳了一分。`);
    else if (ev.type === 'COMBAT_STARTED') parts.push(`阴影中窜出「${ev.monsterName}」，你握紧了手里的武器。`);
    else if (ev.type === 'COMBAT_ENDED' && ev.outcome === 'victory') parts.push('敌人倒下了，你喘着粗气清点战利品。');
    else if (ev.type === 'DUNGEON_STEPPED' && ev.action === 'next_stair') parts.push(`顺着潮湿的石阶，你下潜到了地牢第 ${ev.stair} 层。`);
    else if (ev.type === 'EVENT_RESOLVED') parts.push(`「${ev.name}」的谜题解开了：${ev.dialog[0] ?? '前路已明。'}`);
    else if (ev.type === 'SEASON_CHANGED') parts.push(`风向骤变，季节从 ${ev.from} 滑入了 ${ev.to}。`);
    else if (ev.type === 'PLAYER_DIED') parts.push(`第 ${ev.day} 天，你的意识在荒野中彻底熄灭（${ev.cause}）。`);
  }
  if (parts.length === 0) {
    return `第 ${vm.clock.day} 天 ${Math.floor(vm.clock.hour)}:00（${vm.clock.season}），荒野归于短暂的沉寂。`;
  }
  return parts.join(' ');
}

export interface NarratorHandle {
  readonly plugin: GamePluginPort;
  getEntries(): readonly string[];
}

export function createAiNarratorPlugin(options?: {
  readonly provider?: NarratorProvider;
  readonly onEntry?: (text: string) => void;
}): NarratorHandle {
  const entries: string[] = [];
  let unsub: (() => void) | null = null;

  const plugin: GamePluginPort = {
    id: 'ai-narrator',
    kind: 'narrator',
    mount(ctx: PluginContext): void {
      unsub = ctx.subscribe((vm, events) => {
        if (events.length === 0) return;
        const emit = (line: string) => {
          entries.unshift(line);
          if (entries.length > 40) entries.length = 40;
          options?.onEntry?.(line);
        };
        if (options?.provider) {
          void options.provider.narrate(vm, events).then(emit, () => emit(formatOfflineNarration(vm, events)));
        } else {
          emit(formatOfflineNarration(vm, events));
        }
      });
    },
    unmount(): void {
      if (unsub) {
        unsub();
        unsub = null;
      }
    },
  };

  return {
    plugin,
    getEntries: () => entries,
  };
}
