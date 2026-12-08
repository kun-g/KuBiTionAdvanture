import type { HotObservation } from './observation.js';
import type { AgentToolResult } from './tools.js';

export const DEFAULT_SCRIPT_TIMEOUT_MS = 5000;
export const DEFAULT_SCRIPT_MAX_ACTIONS = 25;
export const HARD_SCRIPT_MAX_ACTIONS = 60;
export const DEFAULT_MAX_SKILL_DEPTH = 4;

export interface ScriptExecutionRequest {
  readonly code: string;
  readonly args?: Record<string, unknown>;
  readonly timeoutMs?: number;
  readonly maxActions?: number;
  readonly maxSkillDepth?: number;
}

export interface ScriptExecutionRpcBridge {
  getState(): Promise<HotObservation>;
  query(toolName: string, args: Record<string, unknown>): Promise<AgentToolResult>;
  call(toolName: string, args: Record<string, unknown>): Promise<AgentToolResult>;
  checkGuardrail(): string | null;
  getSkillCode(name: string): string | null;
  recordSkillOutcome?(name: string, ok: boolean): void;
}

export interface ScriptExecutionResult {
  readonly ok: boolean;
  readonly value?: unknown;
  readonly logs: readonly string[];
  readonly actionsExecuted: number;
  readonly terminatedBy?: 'timeout' | 'max_actions' | 'guardrail' | 'max_depth' | 'error';
  readonly errorReason?: string;
  readonly hotObservation?: HotObservation;
}

export interface ScriptSandboxPort {
  execute(req: ScriptExecutionRequest, bridge: ScriptExecutionRpcBridge): Promise<ScriptExecutionResult>;
}

const BROWSER_WORKER_BOOTSTRAP = `
'use strict';
const _post = self.postMessage.bind(self);
const _pending = new Map();
let _reqSeq = 0;

function _rpc(kind, payload) {
  return new Promise((resolve, reject) => {
    const id = ++_reqSeq;
    _pending.set(id, { resolve, reject });
    _post({ type: 'rpc', id, kind, payload });
  });
}

self.onmessage = async (ev) => {
  const msg = ev.data || {};
  if (msg.type === 'rpc_reply') {
    const p = _pending.get(msg.id);
    if (!p) return;
    _pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error));
    else p.resolve(msg.result);
    return;
  }
  if (msg.type === 'run') {
    const logs = [];
    const log = (...items) => {
      if (logs.length >= 40) return;
      logs.push(items.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ').slice(0, 240));
    };
    let skillDepth = 0;
    const maxSkillDepth = msg.maxSkillDepth || 4;

    const runCodeWithScope = async (source, skillArgs) => {
      // Explicitly shadow network/storage/worker globals inside the isolated worker function scope
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      const fn = new AsyncFunction(
        'game', 'log', 'args',
        'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches', 'BroadcastChannel', 'self', 'globalThis', 'postMessage',
        source
      );
      return await fn(
        game, log, skillArgs || {},
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined
      );
    };

    const game = Object.freeze({
      getState: () => _rpc('getState', {}),
      query: (toolName, toolArgs) => _rpc('query', { toolName, args: toolArgs || {} }),
      call: (toolName, toolArgs) => _rpc('call', { toolName, args: toolArgs || {} }),
      runSkill: async (name, skillArgs) => {
        if (skillDepth >= maxSkillDepth) {
          throw new Error('MAX_SKILL_DEPTH_EXCEEDED');
        }
        const code = await _rpc('getSkillCode', { name });
        if (typeof code !== 'string') {
          throw new Error('SKILL_NOT_FOUND:' + String(name));
        }
        skillDepth += 1;
        try {
          const out = await runCodeWithScope(code, skillArgs || {});
          await _rpc('recordSkillOutcome', { name, ok: true });
          return out;
        } catch (err) {
          await _rpc('recordSkillOutcome', { name, ok: false });
          throw err;
        } finally {
          skillDepth -= 1;
        }
      },
    });

    try {
      const value = await runCodeWithScope(msg.code, msg.args || {});
      _post({ type: 'done', ok: true, value, logs });
    } catch (err) {
      _post({ type: 'done', ok: false, error: err && err.message ? err.message : String(err), logs });
    }
  }
};
`;

/**
 * Browser-side zero-shared-memory sandbox using an isolated Web Worker.
 * Physically terminates the worker on timeout, maxActions, or guardrail trigger.
 */
export function createBrowserWorkerSandbox(): ScriptSandboxPort {
  return {
    async execute(req, bridge) {
      if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
        return {
          ok: false,
          logs: [],
          actionsExecuted: 0,
          terminatedBy: 'error',
          errorReason: 'WEB_WORKER_UNAVAILABLE',
          hotObservation: await bridge.getState(),
        };
      }

      const timeoutMs = Math.max(200, Math.min(30000, req.timeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS));
      const maxActions = Math.max(1, Math.min(HARD_SCRIPT_MAX_ACTIONS, req.maxActions ?? DEFAULT_SCRIPT_MAX_ACTIONS));
      const maxSkillDepth = Math.max(1, Math.min(8, req.maxSkillDepth ?? DEFAULT_MAX_SKILL_DEPTH));

      const blob = new Blob([BROWSER_WORKER_BOOTSTRAP], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      const worker = new Worker(blobUrl);

      let settled = false;
      let actionsExecuted = 0;
      const partialLogs: string[] = [];

      return await new Promise<ScriptExecutionResult>((resolve) => {
        const finish = async (res: Omit<ScriptExecutionResult, 'hotObservation'>) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            worker.terminate();
          } catch {
            // ignore
          }
          URL.revokeObjectURL(blobUrl);
          const hotObservation = await bridge.getState();
          resolve({ ...res, hotObservation });
        };

        const timer = setTimeout(() => {
          void finish({
            ok: false,
            logs: partialLogs,
            actionsExecuted,
            terminatedBy: 'timeout',
            errorReason: `SCRIPT_TIMEOUT (${timeoutMs}ms)`,
          });
        }, timeoutMs);

        worker.onerror = (ev) => {
          void finish({
            ok: false,
            logs: partialLogs,
            actionsExecuted,
            terminatedBy: 'error',
            errorReason: ev.message || 'WORKER_RUNTIME_ERROR',
          });
        };

        worker.onmessage = async (ev: MessageEvent) => {
          if (settled) return;
          const msg = ev.data as {
            type?: string;
            id?: number;
            kind?: string;
            payload?: Record<string, unknown>;
            ok?: boolean;
            value?: unknown;
            logs?: string[];
            error?: string;
          };

          if (msg.type === 'done') {
            const errStr = msg.error ?? '';
            const terminatedBy = errStr.includes('MAX_SKILL_DEPTH_EXCEEDED') ? 'max_depth' : msg.ok ? undefined : 'error';
            await finish({
              ok: Boolean(msg.ok),
              value: msg.value,
              logs: Array.isArray(msg.logs) ? msg.logs : partialLogs,
              actionsExecuted,
              ...(terminatedBy ? { terminatedBy } : {}),
              ...(errStr ? { errorReason: errStr } : {}),
            });
            return;
          }

          if (msg.type === 'rpc' && msg.id !== undefined) {
            try {
              if (msg.kind === 'getState') {
                const st = await bridge.getState();
                worker.postMessage({ type: 'rpc_reply', id: msg.id, result: st });
              } else if (msg.kind === 'query') {
                const r = await bridge.query(String(msg.payload?.toolName ?? ''), (msg.payload?.args as Record<string, unknown>) ?? {});
                worker.postMessage({ type: 'rpc_reply', id: msg.id, result: r });
              } else if (msg.kind === 'getSkillCode') {
                const code = bridge.getSkillCode(String(msg.payload?.name ?? ''));
                worker.postMessage({ type: 'rpc_reply', id: msg.id, result: code });
              } else if (msg.kind === 'recordSkillOutcome') {
                bridge.recordSkillOutcome?.(String(msg.payload?.name ?? ''), Boolean(msg.payload?.ok));
                worker.postMessage({ type: 'rpc_reply', id: msg.id, result: true });
              } else if (msg.kind === 'call') {
                const preGuard = bridge.checkGuardrail();
                if (preGuard) {
                  await finish({
                    ok: false,
                    logs: partialLogs,
                    actionsExecuted,
                    terminatedBy: 'guardrail',
                    errorReason: `GUARDRAIL_TRIGGERED:${preGuard}`,
                  });
                  return;
                }
                if (actionsExecuted >= maxActions) {
                  await finish({
                    ok: false,
                    logs: partialLogs,
                    actionsExecuted,
                    terminatedBy: 'max_actions',
                    errorReason: `MAX_ACTIONS_EXCEEDED (${maxActions})`,
                  });
                  return;
                }
                actionsExecuted += 1;
                const r = await bridge.call(String(msg.payload?.toolName ?? ''), (msg.payload?.args as Record<string, unknown>) ?? {});
                const postGuard = bridge.checkGuardrail();
                if (postGuard) {
                  await finish({
                    ok: false,
                    logs: partialLogs,
                    actionsExecuted,
                    terminatedBy: 'guardrail',
                    errorReason: `GUARDRAIL_TRIGGERED:${postGuard}`,
                  });
                  return;
                }
                worker.postMessage({ type: 'rpc_reply', id: msg.id, result: r });
              } else {
                worker.postMessage({ type: 'rpc_reply', id: msg.id, error: `UNKNOWN_RPC:${String(msg.kind)}` });
              }
            } catch (err) {
              worker.postMessage({
                type: 'rpc_reply',
                id: msg.id,
                error: err instanceof Error ? err.message : String(err),
              });
            }
          }
        };

        worker.postMessage({
          type: 'run',
          code: req.code,
          args: req.args ?? {},
          maxSkillDepth,
        });
      });
    },
  };
}
