import { createAgentGymServer } from './gym-server.js';

function parseArgs(argv: readonly string[]): {
  host: string;
  port: number;
  token: string;
  maxSessions: number;
  idleTimeoutMs: number;
} {
  let host = process.env.AGENT_GYM_HOST ?? '127.0.0.1';
  let port = Number(process.env.AGENT_GYM_PORT ?? 4191);
  let token = process.env.AGENT_GYM_TOKEN ?? '';
  let maxSessions = Number(process.env.AGENT_GYM_MAX_SESSIONS ?? 64);
  let idleTimeoutMs = Number(process.env.AGENT_GYM_IDLE_TIMEOUT_MS ?? 30 * 60 * 1000);

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = argv[i + 1];
    if (a === '--host' && next) { host = next; i++; }
    else if (a === '--port' && next) { port = Number(next) || 4191; i++; }
    else if (a === '--token' && next) { token = next; i++; }
    else if (a === '--max-sessions' && next) { maxSessions = Math.max(1, Number(next) || 64); i++; }
    else if (a === '--idle-timeout-ms' && next) { idleTimeoutMs = Math.max(1000, Number(next) || 1800000); i++; }
  }

  return { host, port, token, maxSessions, idleTimeoutMs };
}

async function main(): Promise<void> {
  const cfg = parseArgs(process.argv.slice(2));
  const gym = createAgentGymServer({
    host: cfg.host,
    port: cfg.port,
    token: cfg.token || undefined,
    maxSessions: cfg.maxSessions,
    idleTimeoutMs: cfg.idleTimeoutMs,
  });

  const info = await gym.start();
  console.log(
    `[kubition-agent-gym] Ready! Multi-Session Gym HTTP API: ${info.baseUrl} | maxSessions=${cfg.maxSessions}${cfg.token ? ' | Auth: Bearer ON' : ''}`
  );

  const sweepTimer = setInterval(() => {
    gym.sweepIdleSessions();
  }, 60_000);
  sweepTimer.unref();

  const shutdown = async () => {
    clearInterval(sweepTimer);
    await gym.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main();
