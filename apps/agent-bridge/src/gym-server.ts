import crypto from 'node:crypto';
import http from 'node:http';
import { createGameEngine, formatEventsForAgentLogs, type GameEngine, type PluginContext, type WorldState } from '@kubition/application';
import { createClassicCatalog } from '@kubition/content-classic';
import {
  buildHotObservation,
  buildScenarioWorldState,
  cloneWorldState,
  CODEACT_GAME_SDK_CHEATSHEET,
  computeActionMetrics,
  computeProgressionScore,
  createSkillLibrary,
  DEFAULT_MAX_SKILL_DEPTH,
  DEFAULT_SCRIPT_MAX_ACTIONS,
  DEFAULT_SCRIPT_TIMEOUT_MS,
  estimateToolProfileStats,
  evaluateScenario,
  exportTrajectoryJsonl,
  HARD_SCRIPT_MAX_ACTIONS,
  invokeAgentTool,
  isBenchmarkScenarioId,
  listBenchmarkScenarios,
  listToolsForProfile,
  READ_ONLY_TOOL_NAMES,
  summarizeTrajectory,
  type AgentSkillRecord,
  type AgentToolResult,
  type BenchmarkScenarioId,
  type HotObservation,
  type ObservationConfig,
  type ObservationMode,
  type ObservationPerturbation,
  type ScriptExecutionRpcBridge,
  type SkillLibrary,
  type ToolProfile,
  type TrajectoryEntry,
  type TrajectoryRunMetadata,
} from '@kubition/plugin-agent-autopilot';
import { parseDeterministicSeed } from './bench.js';
import { createNodeWorkerSandbox } from './node-sandbox.js';

export interface GymServerOptions {
  readonly host?: string;
  readonly port?: number;
  readonly token?: string;
  readonly maxSessions?: number;
  readonly idleTimeoutMs?: number;
  readonly scriptTimeoutMs?: number;
}

export interface GymSessionSnapshot {
  readonly version: 1;
  readonly seed: number;
  readonly worldState: WorldState;
  readonly notes: string;
  readonly skills: readonly AgentSkillRecord[];
  readonly scenarioId: BenchmarkScenarioId | null;
  readonly obsMode: ObservationMode;
  readonly perturbation?: ObservationPerturbation;
  readonly toolProfile: ToolProfile;
  readonly maxSteps: number;
  readonly stepCount: number;
}

interface GymSession {
  readonly sessionId: string;
  engine: GameEngine;
  ctx: PluginContext;
  unsub: () => void;
  recentLogs: string[];
  lastLogIndex: number;
  notes: string;
  skills: SkillLibrary;
  initialSnapshot: WorldState;
  trajectory: TrajectoryEntry[];
  scenarioId: BenchmarkScenarioId | null;
  obsMode: ObservationMode;
  perturbation?: ObservationPerturbation;
  toolProfile: ToolProfile;
  maxSteps: number;
  lastActiveAt: number;
}

export interface GymServerHandle {
  start(): Promise<{ readonly host: string; readonly port: number; readonly baseUrl: string }>;
  stop(): Promise<void>;
  getActiveSessionCount(): number;
  sweepIdleSessions(now?: number): number;
}

export function createAgentGymServer(options: GymServerOptions = {}): GymServerHandle {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4191;
  const requiredToken = (options.token ?? '').trim();
  const maxSessions = Math.max(1, options.maxSessions ?? 64);
  const idleTimeoutMs = Math.max(1000, options.idleTimeoutMs ?? 30 * 60 * 1000);
  const scriptTimeoutMs = options.scriptTimeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS;

  const catalog = createClassicCatalog();
  const sandbox = createNodeWorkerSandbox();
  const sessions = new Map<string, GymSession>();

  function destroySession(sessionId: string): boolean {
    const existing = sessions.get(sessionId);
    if (!existing) return false;
    existing.unsub();
    sessions.delete(sessionId);
    return true;
  }

  function sweepIdleSessions(now = Date.now()): number {
    let evicted = 0;
    for (const [id, sess] of sessions) {
      if (now - sess.lastActiveAt > idleTimeoutMs) {
        sess.unsub();
        sessions.delete(id);
        evicted += 1;
      }
    }
    return evicted;
  }

  function getObsConfig(sess: GymSession): ObservationConfig {
    return {
      observationMode: sess.obsMode,
      perturbation: sess.perturbation,
    };
  }

  function getRunMetadata(sess: GymSession): TrajectoryRunMetadata {
    const toolCount = listToolsForProfile({
      toolProfile: sess.toolProfile,
      enableScripts: true,
      enableSkills: true,
    }).length;
    return {
      toolProfile: sess.toolProfile,
      toolCount,
      scenarioId: sess.scenarioId,
      observationMode: sess.obsMode,
      perturbation: sess.perturbation,
      initialSnapshot: sess.initialSnapshot,
    };
  }

  function buildSessionInfo(sess: GymSession): Record<string, unknown> {
    const vm = sess.engine.getViewModel();
    const scenarioEval = sess.scenarioId ? evaluateScenario(sess.scenarioId, vm) : null;
    const summary = summarizeTrajectory(
      sess.trajectory,
      vm,
      sess.notes,
      sess.skills.snapshot().length,
      getRunMetadata(sess)
    );
    return {
      worldMode: vm.worldMode,
      day: vm.clock.day,
      hour: Math.floor(vm.clock.hour),
      season: vm.clock.season,
      dead: vm.dead,
      deathCause: vm.deathCause,
      notes: sess.notes,
      scenarioId: sess.scenarioId,
      scenarioEval,
      failureTags: summary.failureTags,
      progressionScore: summary.progressionScore,
    };
  }

  function createOrReplaceSession(params: {
    readonly sessionId?: string;
    readonly seed?: string | number;
    readonly worldMode?: 'classic' | 'remix';
    readonly scenarioId?: BenchmarkScenarioId | null;
    readonly worldState?: WorldState;
    readonly obsMode?: ObservationMode;
    readonly perturbation?: ObservationPerturbation;
    readonly toolProfile?: ToolProfile;
    readonly maxSteps?: number;
    readonly notes?: string;
    readonly skills?: readonly AgentSkillRecord[];
  }): { readonly ok: true; readonly session: GymSession } | { readonly ok: false; readonly status: number; readonly error: string } {
    sweepIdleSessions();
    const sid = (params.sessionId && params.sessionId.trim()) ? params.sessionId.trim() : crypto.randomUUID();
    if (!sessions.has(sid) && sessions.size >= maxSessions) {
      return {
        ok: false,
        status: 429,
        error: `TOO_MANY_SESSIONS: active sessions (${sessions.size}) reached maxSessions (${maxSessions})`,
      };
    }

    destroySession(sid);

    let seed = parseDeterministicSeed(params.seed);
    const engine = createGameEngine({
      catalog,
      seed,
      worldMode: params.worldMode === 'remix' ? 'remix' : 'classic',
    });

    if (params.scenarioId) {
      const scState = buildScenarioWorldState(params.scenarioId, catalog);
      engine.loadState(scState);
      seed = engine.getState().seed;
    }
    if (params.worldState) {
      engine.loadState(cloneWorldState(params.worldState));
      seed = engine.getState().seed;
    }

    const recentLogs: string[] = [];
    const unsub = engine.subscribe((vm, events, command) => {
      const formatted = formatEventsForAgentLogs(events, vm.nameLookup, vm, command);
      if (formatted.length > 0) {
        recentLogs.push(...formatted);
        if (recentLogs.length > 120) recentLogs.splice(0, recentLogs.length - 120);
      }
    });

    const ctx: PluginContext = {
      getViewModel: () => engine.getViewModel(),
      getState: () => engine.getState(),
      loadState: (s) => engine.loadState(s),
      getCatalog: () => engine.getCatalog(),
      dispatch: (cmd) => engine.dispatch(cmd),
      subscribe: (listener) => engine.subscribe(listener),
    };

    const skillLib = createSkillLibrary();
    for (const sk of params.skills ?? []) {
      skillLib.saveSkill({ name: sk.name, description: sk.description, code: sk.code });
    }

    const session: GymSession = {
      sessionId: sid,
      engine,
      ctx,
      unsub,
      recentLogs,
      lastLogIndex: 0,
      notes: params.notes ?? '',
      skills: skillLib,
      initialSnapshot: cloneWorldState(engine.getState()),
      trajectory: [],
      scenarioId: params.scenarioId ?? null,
      obsMode: params.obsMode === 'narrative' ? 'narrative' : 'numeric',
      perturbation: params.perturbation,
      toolProfile: params.toolProfile === 'granular' || params.toolProfile === 'codeact' ? params.toolProfile : 'compact',
      maxSteps: Math.max(0, Number(params.maxSteps ?? 0)),
      lastActiveAt: Date.now(),
    };
    sessions.set(sid, session);
    return { ok: true, session };
  }

  function buildSandboxBridge(sess: GymSession): ScriptExecutionRpcBridge {
    return {
      async getState() {
        const hot = buildHotObservation(sess.engine.getViewModel(), sess.recentLogs, sess.lastLogIndex, getObsConfig(sess));
        sess.lastLogIndex = hot.nextLogIndex;
        return hot;
      },
      async query(toolName, args) {
        if (!READ_ONLY_TOOL_NAMES.has(toolName)) {
          return {
            ok: false,
            errorCode: 'NOT_READ_ONLY_TOOL',
            errorReason: `game.query 仅允许调用只读工具（拒绝 ${toolName}）`,
            hotObservation: buildHotObservation(sess.engine.getViewModel(), sess.recentLogs, sess.lastLogIndex, getObsConfig(sess)),
          };
        }
        const res = invokeAgentTool(sess.ctx, toolName, args, {
          getRecentLogs: () => sess.recentLogs,
          lastLogIndex: sess.lastLogIndex,
          obsConfig: getObsConfig(sess),
        });
        sess.lastLogIndex = res.hotObservation.nextLogIndex;
        return res;
      },
      async call(toolName, args) {
        const res = invokeAgentTool(sess.ctx, toolName, args, {
          getRecentLogs: () => sess.recentLogs,
          lastLogIndex: sess.lastLogIndex,
          obsConfig: getObsConfig(sess),
          onUpdateNotes: (n) => {
            sess.notes = n;
          },
        });
        sess.lastLogIndex = res.hotObservation.nextLogIndex;
        return res;
      },
      checkGuardrail() {
        return sess.engine.getViewModel().dead ? 'DEATH_INTERRUPT' : null;
      },
      getSkillCode(name) {
        return sess.skills.getSkill(name)?.code ?? null;
      },
      recordSkillOutcome(name, ok) {
        sess.skills.recordOutcome(name, ok);
      },
    };
  }

  async function executeSessionStep(
    sess: GymSession,
    body: {
      readonly tool?: string;
      readonly args?: Record<string, unknown>;
      readonly script?: string;
      readonly maxActions?: number;
      readonly thought?: string;
    }
  ): Promise<{
    readonly observation: HotObservation;
    readonly actionResult: AgentToolResult;
    readonly stepMetrics: Record<string, unknown>;
    readonly done: boolean;
    readonly truncated: boolean;
    readonly info: Record<string, unknown>;
  }> {
    sess.lastActiveAt = Date.now();
    const t0 = Date.now();
    let toolNameUsed = body.tool ? String(body.tool) : null;
    let toolArgsUsed: Record<string, unknown> =
      body.args && typeof body.args === 'object' ? (body.args as Record<string, unknown>) : {};
    let actionResult: AgentToolResult;

    const snapHot = (): HotObservation => {
      const h = buildHotObservation(sess.engine.getViewModel(), sess.recentLogs, sess.lastLogIndex, getObsConfig(sess));
      sess.lastLogIndex = h.nextLogIndex;
      return h;
    };

    if (typeof body.script === 'string' && body.script.trim()) {
      toolNameUsed = 'run_script';
      toolArgsUsed = { code: body.script, ...(body.maxActions ? { maxActions: body.maxActions } : {}) };
      const cap = Math.max(1, Math.min(HARD_SCRIPT_MAX_ACTIONS, Number(body.maxActions ?? DEFAULT_SCRIPT_MAX_ACTIONS)));
      const execRes = await sandbox.execute(
        {
          code: body.script,
          timeoutMs: scriptTimeoutMs,
          maxActions: cap,
          maxSkillDepth: DEFAULT_MAX_SKILL_DEPTH,
        },
        buildSandboxBridge(sess)
      );
      actionResult = {
        ok: execRes.ok,
        ...(execRes.errorReason ? { errorCode: execRes.terminatedBy ?? 'SCRIPT_ERROR', errorReason: execRes.errorReason } : {}),
        data: {
          value: execRes.value,
          logs: execRes.logs,
          actionsExecuted: execRes.actionsExecuted,
          terminatedBy: execRes.terminatedBy,
        },
        hotObservation: execRes.hotObservation ?? snapHot(),
      };
    } else if (toolNameUsed === 'save_skill') {
      const name = String(toolArgsUsed.name ?? '').trim();
      const description = String(toolArgsUsed.description ?? '');
      const code = String(toolArgsUsed.code ?? '');
      if (!name || !code.trim()) {
        actionResult = {
          ok: false,
          errorCode: 'INVALID_SKILL_INPUT',
          errorReason: 'save_skill 需要非空的 name 与 code',
          hotObservation: snapHot(),
        };
      } else {
        const rec = sess.skills.saveSkill({ name, description, code });
        actionResult = {
          ok: true,
          data: { name: rec.name, version: rec.version, description: rec.description },
          hotObservation: snapHot(),
        };
      }
    } else if (toolNameUsed === 'run_skill') {
      const name = String(toolArgsUsed.name ?? '').trim();
      const rec = sess.skills.getSkill(name);
      if (!rec) {
        actionResult = {
          ok: false,
          errorCode: 'SKILL_NOT_FOUND',
          errorReason: `未找到技能：${name}`,
          hotObservation: snapHot(),
        };
      } else {
        const skillArgs = (toolArgsUsed.args && typeof toolArgsUsed.args === 'object' ? toolArgsUsed.args : {}) as Record<string, unknown>;
        const cap = Math.max(1, Math.min(HARD_SCRIPT_MAX_ACTIONS, Number(toolArgsUsed.maxActions ?? DEFAULT_SCRIPT_MAX_ACTIONS)));
        const execRes = await sandbox.execute(
          {
            code: rec.code,
            args: skillArgs,
            timeoutMs: scriptTimeoutMs,
            maxActions: cap,
            maxSkillDepth: DEFAULT_MAX_SKILL_DEPTH,
          },
          buildSandboxBridge(sess)
        );
        sess.skills.recordOutcome(rec.name, execRes.ok);
        actionResult = {
          ok: execRes.ok,
          ...(execRes.errorReason ? { errorCode: execRes.terminatedBy ?? 'SKILL_ERROR', errorReason: execRes.errorReason } : {}),
          data: {
            skill: rec.name,
            version: rec.version,
            value: execRes.value,
            logs: execRes.logs,
            actionsExecuted: execRes.actionsExecuted,
          },
          hotObservation: execRes.hotObservation ?? snapHot(),
        };
      }
    } else if (toolNameUsed) {
      actionResult = invokeAgentTool(sess.ctx, toolNameUsed, toolArgsUsed, {
        getRecentLogs: () => sess.recentLogs,
        lastLogIndex: sess.lastLogIndex,
        obsConfig: getObsConfig(sess),
        onUpdateNotes: (n) => {
          sess.notes = n;
        },
      });
      sess.lastLogIndex = actionResult.hotObservation.nextLogIndex;
    } else {
      actionResult = {
        ok: false,
        errorCode: 'MISSING_ACTION',
        errorReason: 'POST /env/step requires either `tool` or `script`',
        hotObservation: snapHot(),
      };
    }

    const latencyMs = Math.max(0, Date.now() - t0);
    const obs = actionResult.hotObservation;
    const entry: TrajectoryEntry = {
      step: sess.trajectory.length + 1,
      ts: Date.now(),
      gameDay: obs.time.day,
      hour: obs.time.hour,
      season: obs.time.season,
      placeId: obs.time.placeId,
      thought: String(body.thought ?? 'external_gym_step'),
      toolName: toolNameUsed,
      toolArgs: toolArgsUsed,
      ok: actionResult.ok,
      ...(actionResult.errorReason ? { errorReason: actionResult.errorReason } : {}),
      ...(actionResult.data !== undefined ? { toolResultData: actionResult.data } : {}),
      latencyMs,
      tokenUsage: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
      notes: sess.notes,
      hotObservation: obs,
      snapshot: cloneWorldState(sess.engine.getState()),
    };
    sess.trajectory.push(entry);

    const vm = sess.engine.getViewModel();
    const scenarioEval = sess.scenarioId ? evaluateScenario(sess.scenarioId, vm) : null;
    const done = Boolean(vm.dead || (scenarioEval && scenarioEval.passed));
    const truncated = Boolean(sess.maxSteps > 0 && sess.trajectory.length >= sess.maxSteps && !done);
    const metrics = computeActionMetrics(sess.trajectory);

    return {
      observation: obs,
      actionResult,
      stepMetrics: {
        step: entry.step,
        validActionRate: metrics.validActionRate,
        loopRatio: metrics.loopRatio,
        progressionScore: computeProgressionScore(vm),
        daysSurvived: vm.clock.day,
      },
      done,
      truncated,
      info: buildSessionInfo(sess),
    };
  }

  async function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
    const chunks: Buffer[] = [];
    for await (const chunk of req) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    const raw = Buffer.concat(chunks).toString('utf8').trim();
    if (!raw) return {};
    return JSON.parse(raw) as Record<string, unknown>;
  }

  function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
    res.end(JSON.stringify(payload));
  }

  const httpServer = http.createServer(async (req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url ?? '/', `http://${host}`);

    if (requiredToken && urlObj.pathname !== '/health') {
      const auth = req.headers.authorization ?? '';
      const qTok = urlObj.searchParams.get('token') ?? '';
      if (auth !== `Bearer ${requiredToken}` && qTok !== requiredToken) {
        sendJson(res, 401, { ok: false, error: 'UNAUTHORIZED' });
        return;
      }
    }

    try {
      if (req.method === 'GET' && urlObj.pathname === '/health') {
        sweepIdleSessions();
        sendJson(res, 200, {
          ok: true,
          activeSessions: sessions.size,
          maxSessions,
        });
      } else if (req.method === 'GET' && urlObj.pathname === '/env/scenarios') {
        sendJson(res, 200, {
          ok: true,
          scenarios: listBenchmarkScenarios(),
        });
      } else if (req.method === 'GET' && urlObj.pathname === '/env/tools') {
        const rawProfile = urlObj.searchParams.get('profile') ?? 'compact';
        const profile: ToolProfile =
          rawProfile === 'granular' || rawProfile === 'codeact' ? rawProfile : 'compact';
        const enableSkills = urlObj.searchParams.get('skills') === '1' || urlObj.searchParams.get('skills') === 'true';
        const enableScripts = urlObj.searchParams.get('scripts') === '1' || urlObj.searchParams.get('scripts') === 'true';
        const tools = listToolsForProfile({ toolProfile: profile, enableScripts, enableSkills });
        const stats = estimateToolProfileStats({ toolProfile: profile, enableScripts, enableSkills });
        sendJson(res, 200, {
          ok: true,
          profile,
          stats,
          tools,
          sdkCheatsheet: CODEACT_GAME_SDK_CHEATSHEET,
        });
      } else if (req.method === 'POST' && urlObj.pathname === '/env/reset') {
        const body = await readJsonBody(req);
        const rawSc = body.scenarioId ? String(body.scenarioId) : undefined;
        if (rawSc && !isBenchmarkScenarioId(rawSc)) {
          sendJson(res, 400, { ok: false, error: `UNKNOWN_SCENARIO:${rawSc}` });
          return;
        }
        const scenarioId = rawSc && isBenchmarkScenarioId(rawSc) ? rawSc : null;
        const rawMode = body.worldMode ? String(body.worldMode) : undefined;
        if (rawMode && rawMode !== 'classic' && rawMode !== 'remix') {
          sendJson(res, 400, { ok: false, error: `UNKNOWN_WORLD_MODE:${rawMode}` });
          return;
        }
        const created = createOrReplaceSession({
          sessionId: body.sessionId ? String(body.sessionId) : undefined,
          seed: body.seed as string | number | undefined,
          worldMode: rawMode === 'remix' ? 'remix' : 'classic',
          scenarioId,
          worldState: body.saveState as WorldState | undefined,
          obsMode: body.obsMode === 'narrative' ? 'narrative' : 'numeric',
          perturbation: body.perturbation as ObservationPerturbation | undefined,
          toolProfile: (body.toolProfile as ToolProfile | undefined) ?? 'compact',
          maxSteps: body.maxSteps !== undefined ? Number(body.maxSteps) : undefined,
        });
        if (!created.ok) {
          sendJson(res, created.status, { ok: false, error: created.error });
          return;
        }
        const sess = created.session;
        const observation = buildHotObservation(sess.engine.getViewModel(), sess.recentLogs, 0, getObsConfig(sess));
        sess.lastLogIndex = observation.nextLogIndex;
        sendJson(res, 200, {
          ok: true,
          sessionId: sess.sessionId,
          seed: sess.engine.getState().seed,
          worldMode: sess.engine.getViewModel().worldMode,
          scenarioId: sess.scenarioId,
          observation,
          done: sess.engine.getViewModel().dead,
          info: buildSessionInfo(sess),
        });
      } else if (req.method === 'POST' && urlObj.pathname === '/env/step') {
        const body = await readJsonBody(req);
        const sid = String(body.sessionId ?? '').trim();
        const sess = sessions.get(sid);
        if (!sess) {
          sendJson(res, 404, { ok: false, error: `SESSION_NOT_FOUND:${sid}` });
          return;
        }
        const stepOut = await executeSessionStep(sess, {
          tool: body.tool ? String(body.tool) : undefined,
          args: (body.args && typeof body.args === 'object' ? body.args : undefined) as Record<string, unknown> | undefined,
          script: body.script ? String(body.script) : undefined,
          maxActions: body.maxActions !== undefined ? Number(body.maxActions) : undefined,
          thought: body.thought ? String(body.thought) : undefined,
        });
        sendJson(res, 200, {
          ok: true,
          sessionId: sess.sessionId,
          ...stepOut,
        });
      } else if (req.method === 'GET' && urlObj.pathname === '/env/snapshot') {
        const sid = (urlObj.searchParams.get('sessionId') ?? '').trim();
        const sess = sessions.get(sid);
        if (!sess) {
          sendJson(res, 404, { ok: false, error: `SESSION_NOT_FOUND:${sid}` });
          return;
        }
        sess.lastActiveAt = Date.now();
        const snapshot: GymSessionSnapshot = {
          version: 1,
          seed: sess.engine.getState().seed,
          worldState: cloneWorldState(sess.engine.getState()),
          notes: sess.notes,
          skills: sess.skills.snapshot(),
          scenarioId: sess.scenarioId,
          obsMode: sess.obsMode,
          ...(sess.perturbation ? { perturbation: sess.perturbation } : {}),
          toolProfile: sess.toolProfile,
          maxSteps: sess.maxSteps,
          stepCount: sess.trajectory.length,
        };
        sendJson(res, 200, {
          ok: true,
          sessionId: sess.sessionId,
          snapshot,
        });
      } else if (req.method === 'POST' && urlObj.pathname === '/env/restore') {
        const body = await readJsonBody(req);
        const rawSnap = body.snapshot as Partial<GymSessionSnapshot> | WorldState | undefined;
        if (!rawSnap || typeof rawSnap !== 'object') {
          sendJson(res, 400, { ok: false, error: 'MISSING_SNAPSHOT' });
          return;
        }
        const isEnvelope = 'worldState' in rawSnap && Boolean((rawSnap as GymSessionSnapshot).worldState);
        const worldState = isEnvelope
          ? (rawSnap as GymSessionSnapshot).worldState
          : (rawSnap as WorldState);
        const envSnap = isEnvelope ? (rawSnap as GymSessionSnapshot) : undefined;

        const created = createOrReplaceSession({
          sessionId: body.sessionId ? String(body.sessionId) : undefined,
          seed: worldState.seed,
          worldMode: worldState.worldMode === 'remix' ? 'remix' : 'classic',
          scenarioId: envSnap?.scenarioId ?? null,
          worldState,
          obsMode: envSnap?.obsMode ?? 'numeric',
          perturbation: envSnap?.perturbation,
          toolProfile: envSnap?.toolProfile ?? 'compact',
          maxSteps: envSnap?.maxSteps ?? 0,
          notes: envSnap?.notes ?? '',
          skills: envSnap?.skills ?? [],
        });
        if (!created.ok) {
          sendJson(res, created.status, { ok: false, error: created.error });
          return;
        }
        const sess = created.session;
        const observation = buildHotObservation(sess.engine.getViewModel(), sess.recentLogs, 0, getObsConfig(sess));
        sess.lastLogIndex = observation.nextLogIndex;
        sendJson(res, 200, {
          ok: true,
          sessionId: sess.sessionId,
          seed: sess.engine.getState().seed,
          worldMode: sess.engine.getViewModel().worldMode,
          scenarioId: sess.scenarioId,
          observation,
          done: sess.engine.getViewModel().dead,
          info: buildSessionInfo(sess),
        });
      } else if (req.method === 'GET' && urlObj.pathname === '/env/trajectory') {
        const sid = (urlObj.searchParams.get('sessionId') ?? '').trim();
        const sess = sessions.get(sid);
        if (!sess) {
          sendJson(res, 404, { ok: false, error: `SESSION_NOT_FOUND:${sid}` });
          return;
        }
        sess.lastActiveAt = Date.now();
        const meta = getRunMetadata(sess);
        const summary = summarizeTrajectory(
          sess.trajectory,
          sess.engine.getViewModel(),
          sess.notes,
          sess.skills.snapshot().length,
          meta
        );
        const jsonl = exportTrajectoryJsonl(sess.trajectory, sess.skills.snapshot(), meta);
        sendJson(res, 200, {
          ok: true,
          sessionId: sess.sessionId,
          summary,
          jsonl,
        });
      } else if (req.method === 'DELETE' && urlObj.pathname === '/env/session') {
        const sid = (urlObj.searchParams.get('sessionId') ?? '').trim();
        const deleted = destroySession(sid);
        sendJson(res, 200, {
          ok: true,
          sessionId: sid,
          deleted,
        });
      } else {
        sendJson(res, 404, { ok: false, error: `NOT_FOUND: ${req.method} ${urlObj.pathname}` });
      }
    } catch (err) {
      sendJson(res, 400, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  return {
    start() {
      return new Promise((resolve, reject) => {
        httpServer.once('error', reject);
        httpServer.listen(requestedPort, host, () => {
          const addr = httpServer.address();
          const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
          resolve({
            host,
            port: actualPort,
            baseUrl: `http://${host}:${actualPort}`,
          });
        });
      });
    },
    stop() {
      return new Promise((resolve) => {
        for (const id of [...sessions.keys()]) {
          destroySession(id);
        }
        httpServer.close(() => resolve());
        httpServer.closeAllConnections?.();
      });
    },
    getActiveSessionCount: () => sessions.size,
    sweepIdleSessions,
  };
}
