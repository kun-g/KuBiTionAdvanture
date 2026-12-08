import type { DomainEvent, WorldState } from '@kubition/domain';
import type { ContentCatalogPort } from './content-catalog.js';
import type { CommandResult, GameCommand } from '../commands.js';
import type { GameEngine } from '../engine.js';
import type { GameViewModel } from '../view-model.js';

export interface PluginContext {
  getViewModel(): GameViewModel;
  dispatch(command: GameCommand): CommandResult;
  subscribe(listener: (vm: GameViewModel, events: readonly DomainEvent[], command?: GameCommand) => void): () => void;
  getState?(): Readonly<WorldState>;
  loadState?(state: WorldState): void;
  getCatalog?(): ContentCatalogPort;
}

export interface GamePluginPort {
  readonly id: string;
  readonly kind: 'renderer' | 'audio' | 'narrator' | 'agent';
  mount(ctx: PluginContext, container?: HTMLElement): void | Promise<void>;
  unmount(): void | Promise<void>;
}

export interface PluginHost {
  mount(plugin: GamePluginPort, container?: HTMLElement): Promise<void>;
  unmount(pluginId: string): Promise<void>;
  switchRenderer(nextRenderer: GamePluginPort, container?: HTMLElement): Promise<void>;
  getActiveRendererId(): string | null;
  listMountedIds(): readonly string[];
}

export function createPluginHost(engine: GameEngine): PluginHost {
  const mounted = new Map<string, { plugin: GamePluginPort; unsubscribers: Set<() => void> }>();
  let activeRendererId: string | null = null;

  function makeScopedContext(unsubscribers: Set<() => void>): PluginContext {
    return {
      getViewModel: () => engine.getViewModel(),
      getState: () => engine.getState(),
      loadState: (next) => engine.loadState(next),
      getCatalog: () => engine.getCatalog(),
      dispatch: (cmd) => engine.dispatch(cmd),
      subscribe(listener) {
        const unsub = engine.subscribe(listener);
        unsubscribers.add(unsub);
        return () => {
          unsubscribers.delete(unsub);
          unsub();
        };
      },
    };
  }

  async function unmount(pluginId: string): Promise<void> {
    const entry = mounted.get(pluginId);
    if (!entry) return;
    mounted.delete(pluginId);
    for (const unsub of entry.unsubscribers) unsub();
    entry.unsubscribers.clear();
    await entry.plugin.unmount();
    if (activeRendererId === pluginId) activeRendererId = null;
  }

  async function mount(plugin: GamePluginPort, container?: HTMLElement): Promise<void> {
    if (mounted.has(plugin.id)) await unmount(plugin.id);
    const unsubscribers = new Set<() => void>();
    mounted.set(plugin.id, { plugin, unsubscribers });
    await plugin.mount(makeScopedContext(unsubscribers), container);
    if (plugin.kind === 'renderer') activeRendererId = plugin.id;
  }

  return {
    mount,
    unmount,
    async switchRenderer(nextRenderer: GamePluginPort, container?: HTMLElement): Promise<void> {
      if (nextRenderer.kind !== 'renderer') {
        throw new Error(`INVALID_RENDERER_PLUGIN: ${nextRenderer.id} has kind=${nextRenderer.kind}`);
      }
      if (activeRendererId) await unmount(activeRendererId);
      await mount(nextRenderer, container);
    },
    getActiveRendererId: () => activeRendererId,
    listMountedIds: () => [...mounted.keys()],
  };
}
