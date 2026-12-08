import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { createAgentGymServer } from '../../apps/agent-bridge/src/gym-server.js';

const execFileAsync = promisify(execFile);

describe('M57: Headless Multi-Session Gym HTTP Environment Server & Python Quickstart', () => {
  it('supports concurrent isolated sessions, deterministic seeds, snapshot/restore MCTS branching, isolated script stepping, and Python quickstart script', async () => {
    const gym = createAgentGymServer({
      host: '127.0.0.1',
      port: 0,
      maxSessions: 8,
      idleTimeoutMs: 60_000,
    });
    const info = await gym.start();

    const callGym = async (method: string, route: string, body?: Record<string, unknown>) => {
      const resp = await fetch(`${info.baseUrl}${route}`, {
        method,
        headers: { 'Content-Type': 'application/json' },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
      const json = (await resp.json()) as Record<string, unknown>;
      return { status: resp.status, json };
    };

    try {
      // 1. Scenarios & Tools discovery endpoints
      const scRes = await callGym('GET', '/env/scenarios');
      expect(scRes.status).toBe(200);
      expect((scRes.json.scenarios as unknown[]).length).toBe(4);

      const toolsCompact = await callGym('GET', '/env/tools?profile=compact');
      const toolsGranular = await callGym('GET', '/env/tools?profile=granular');
      expect((toolsCompact.json.tools as unknown[]).length).toBe(10);
      expect((toolsGranular.json.tools as unknown[]).length).toBeGreaterThanOrEqual(48);

      // 2. Multi-session isolation + deterministic seed reproduction
      const [sessA, sessB, sessWinter] = await Promise.all([
        callGym('POST', '/env/reset', { sessionId: 'alpha', seed: 'gym-det-seed' }),
        callGym('POST', '/env/reset', { sessionId: 'beta', seed: 'gym-det-seed' }),
        callGym('POST', '/env/reset', { sessionId: 'winter', scenarioId: 's2_winter_crisis', obsMode: 'narrative' }),
      ]);
      expect(sessA.json.seed).toBe(sessB.json.seed);
      expect((sessWinter.json.observation as { observationMode?: string }).observationMode).toBe('narrative');
      expect(((sessWinter.json.observation as { time: { day: number } }).time).day).toBe(51);

      // Step alpha to forest while winter sleeps; verify zero cross-session bleed
      const stepTravelA = await callGym('POST', '/env/step', {
        sessionId: 'alpha',
        tool: 'explore',
        args: { action: 'travel', placeId: 'forest' },
      });
      expect(stepTravelA.status).toBe(200);
      expect(((stepTravelA.json.observation as { time: { placeId: string } }).time).placeId).toBe('forest');

      const stepCheckB = await callGym('POST', '/env/step', {
        sessionId: 'beta',
        tool: 'query',
        args: { scope: 'state' },
      });
      expect(((stepCheckB.json.observation as { time: { scene: string } }).time).scene).toBe('home');

      // 3. Snapshot & Restore counterfactual MCTS branching with identical RNG cursor
      const snapRes = await callGym('GET', '/env/snapshot?sessionId=alpha');
      expect(snapRes.status).toBe(200);
      const snapshot = snapRes.json.snapshot as Record<string, unknown>;

      // Clone alpha's forest snapshot into two independent branches and execute stochastic `scavenge` on both
      const branch1 = await callGym('POST', '/env/restore', { sessionId: 'branch-1', snapshot });
      const branch2 = await callGym('POST', '/env/restore', { sessionId: 'branch-2', snapshot });
      expect(branch1.status).toBe(200);
      expect(branch2.status).toBe(200);

      const [scav1, scav2] = await Promise.all([
        callGym('POST', '/env/step', {
          sessionId: 'branch-1',
          tool: 'explore',
          args: { action: 'scavenge', placeId: 'forest' },
        }),
        callGym('POST', '/env/step', {
          sessionId: 'branch-2',
          tool: 'explore',
          args: { action: 'scavenge', placeId: 'forest' },
        }),
      ]);
      expect(scav1.json.observation).toEqual(scav2.json.observation);

      // 4. Isolated Worker Sandbox `script` execution via POST /env/step
      const scriptStep = await callGym('POST', '/env/step', {
        sessionId: 'beta',
        script: `
          await game.call('update_notes', { notes: 'Gym 脚本自省笔记' });
          const r = await game.call('camp_facility', { action: 'sleep', hours: 3 });
          return { sleptOk: r.ok, hourAfter: r.hotObservation.time.hour, hasWindow: typeof window !== 'undefined' };
        `,
      });
      expect(scriptStep.status).toBe(200);
      const actionResult = scriptStep.json.actionResult as {
        ok: boolean;
        data?: { value?: { sleptOk: boolean; hasWindow: boolean } };
      };
      expect(actionResult.ok).toBe(true);
      expect(actionResult.data?.value?.sleptOk).toBe(true);
      expect(actionResult.data?.value?.hasWindow).toBe(false);

      // 5. Trajectory export & session deletion
      const trajRes = await callGym('GET', '/env/trajectory?sessionId=beta');
      expect(trajRes.status).toBe(200);
      const summary = trajRes.json.summary as { totalSteps: number; finalNotes: string; validActionRate: number };
      expect(summary.totalSteps).toBe(2);
      expect(summary.finalNotes).toBe('Gym 脚本自省笔记');
      expect(summary.validActionRate).toBe(1);
      expect(typeof trajRes.json.jsonl).toBe('string');

      const delRes = await callGym('DELETE', '/env/session?sessionId=branch-2');
      expect(delRes.json.deleted).toBe(true);

      // 6. Execute zero-dependency Python quickstart end-to-end against live server
      const scriptPath = path.join(process.cwd(), 'examples/python_gym_quickstart.py');
      const { stdout } = await execFileAsync('python3', [scriptPath], {
        env: { ...process.env, KUBITION_GYM_URL: info.baseUrl },
      });
      expect(stdout).toContain('[reset]');
      expect(stdout).toContain('[step 1]');
      expect(stdout).toContain('[restore]');
    } finally {
      await gym.stop();
    }
  }, 15_000);

  it('enforces Bearer token auth, maxSessions cap, and idle session auto-eviction', async () => {
    const gym = createAgentGymServer({
      host: '127.0.0.1',
      port: 0,
      token: 'gym-secret-57',
      maxSessions: 2,
      idleTimeoutMs: 1000,
    });
    const info = await gym.start();

    try {
      // Unauthorized rejected with 401
      const unauth = await fetch(`${info.baseUrl}/env/scenarios`);
      expect(unauth.status).toBe(401);

      const authHeaders = {
        'Content-Type': 'application/json',
        Authorization: 'Bearer gym-secret-57',
      };

      const r1 = await fetch(`${info.baseUrl}/env/reset`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ sessionId: 's1' }),
      });
      const r2 = await fetch(`${info.baseUrl}/env/reset`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ sessionId: 's2' }),
      });
      expect(r1.status).toBe(200);
      expect(r2.status).toBe(200);

      // 3rd distinct session rejected with 429 TOO_MANY_SESSIONS
      const r3 = await fetch(`${info.baseUrl}/env/reset`, {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({ sessionId: 's3' }),
      });
      expect(r3.status).toBe(429);

      // Simulate idle expiration and verify sweepIdleSessions reclaims both slots
      const evicted = gym.sweepIdleSessions(Date.now() + 2500);
      expect(evicted).toBe(2);
      expect(gym.getActiveSessionCount()).toBe(0);
    } finally {
      await gym.stop();
    }
  });
});
