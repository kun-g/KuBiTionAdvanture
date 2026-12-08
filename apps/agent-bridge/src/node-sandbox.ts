import { Worker } from 'node:worker_threads';
import {
  DEFAULT_MAX_SKILL_DEPTH,
  DEFAULT_SCRIPT_MAX_ACTIONS,
  DEFAULT_SCRIPT_TIMEOUT_MS,
  HARD_SCRIPT_MAX_ACTIONS,
  type ScriptExecutionRequest,
  type ScriptExecutionResult,
  type ScriptExecutionRpcBridge,
  type ScriptSandboxPort,
} from '@kubition/plugin-agent-autopilot';

const NODE_WORKER_SCRIPT = `
'use strict';
const { parentPort, workerData } = require('node:worker_threads');
const vm = require('node:vm');

const pending = new Map();
let reqSeq = 0;

function rpc(kind, payload) {
  return new Promise((resolve, reject) => {
    const id = ++reqSeq;
    pending.set(id, { resolve, reject });
    parentPort.postMessage({ type: 'rpc', id, kind, payload });
  });
}

parentPort.on('message', (msg) => {
  if (msg && msg.type === 'rpc_reply') {
    const p = pending.get(msg.id);
    if (!p) return;
    pending.delete(msg.id);
    if (msg.error) p.reject(new Error(msg.error));
    else p.resolve(msg.result);
  }
});

(async () => {
  const logs = [];
  const log = (...items) => {
    if (logs.length >= 40) return;
    logs.push(items.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ').slice(0, 240));
  };

  let skillDepth = 0;
  const maxSkillDepth = workerData.maxSkillDepth || 4;

  const game = Object.freeze({
    getState: () => rpc('getState', {}),
    query: (toolName, toolArgs) => rpc('query', { toolName, args: toolArgs || {} }),
    call: (toolName, toolArgs) => rpc('call', { toolName, args: toolArgs || {} }),
    runSkill: async (name, skillArgs) => {
      if (skillDepth >= maxSkillDepth) {
        throw new Error('MAX_SKILL_DEPTH_EXCEEDED');
      }
      const code = await rpc('getSkillCode', { name });
      if (typeof code !== 'string') {
        throw new Error('SKILL_NOT_FOUND:' + String(name));
      }
      skillDepth += 1;
      try {
        const out = await runIsolated(code, skillArgs || {});
        await rpc('recordSkillOutcome', { name, ok: true });
        return out;
      } catch (err) {
        await rpc('recordSkillOutcome', { name, ok: false });
        throw err;
      } finally {
        skillDepth -= 1;
      }
    },
  });

  async function runIsolated(source, skillArgs) {
    // Null-prototype isolated vm context: zero process/require/fs/child_process/window/fetch/globalThis host refs
    const sandbox = Object.create(null);
    sandbox.game = game;
    sandbox.log = log;
    sandbox.args = Object.freeze(JSON.parse(JSON.stringify(skillArgs || {})));
    sandbox.Math = Math;
    sandbox.JSON = JSON;
    sandbox.Date = Date;
    sandbox.process = undefined;
    sandbox.require = undefined;
    sandbox.fs = undefined;
    sandbox.window = undefined;
    sandbox.localStorage = undefined;
    sandbox.fetch = undefined;
    sandbox.global = undefined;
    sandbox.globalThis = undefined;

    const context = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
    });
    const wrapped = '(async () => {\\n' + source + '\\n})()';
    const resultPromise = vm.runInContext(wrapped, context, {
      filename: 'agent-skill.vm.js',
    });
    return await resultPromise;
  }

  try {
    const value = await runIsolated(workerData.code, workerData.args || {});
    parentPort.postMessage({ type: 'done', ok: true, value, logs });
  } catch (err) {
    parentPort.postMessage({
      type: 'done',
      ok: false,
      error: err && err.message ? err.message : String(err),
      logs,
    });
  }
})();
`;

/**
 * Node.js CLI zero-shared-memory sandbox using worker_threads + isolated vm context.
 * Physically terminates the worker thread on timeout (even for while(true){}), maxActions, or guardrail trigger.
 */
export function createNodeWorkerSandbox(): ScriptSandboxPort {
  return {
    async execute(req: ScriptExecutionRequest, bridge: ScriptExecutionRpcBridge): Promise<ScriptExecutionResult> {
      const timeoutMs = Math.max(100, Math.min(30000, req.timeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS));
      const maxActions = Math.max(1, Math.min(HARD_SCRIPT_MAX_ACTIONS, req.maxActions ?? DEFAULT_SCRIPT_MAX_ACTIONS));
      const maxSkillDepth = Math.max(1, Math.min(8, req.maxSkillDepth ?? DEFAULT_MAX_SKILL_DEPTH));

      const worker = new Worker(NODE_WORKER_SCRIPT, {
        eval: true,
        workerData: {
          code: req.code,
          args: req.args ?? {},
          maxSkillDepth,
        },
      });

      let settled = false;
      let actionsExecuted = 0;
      const partialLogs: string[] = [];

      return await new Promise<ScriptExecutionResult>((resolve) => {
        const finish = async (res: Omit<ScriptExecutionResult, 'hotObservation'>) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try {
            await worker.terminate();
          } catch {
            // ignore
          }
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

        worker.on('error', (err) => {
          void finish({
            ok: false,
            logs: partialLogs,
            actionsExecuted,
            terminatedBy: 'error',
            errorReason: err.message || 'WORKER_THREAD_ERROR',
          });
        });

        worker.on('message', async (msg: {
          type?: string;
          id?: number;
          kind?: string;
          payload?: Record<string, unknown>;
          ok?: boolean;
          value?: unknown;
          logs?: string[];
          error?: string;
        }) => {
          if (settled) return;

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
        });
      });
    },
  };
}
