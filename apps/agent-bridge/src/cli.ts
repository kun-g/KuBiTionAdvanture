import { createAgentBridgeServer, type BridgeToolProfile } from './server.js';

function parseArgs(argv: readonly string[]): {
  port: number;
  host: string;
  token: string;
  stdio: boolean;
  toolProfile: BridgeToolProfile;
} {
  let port = Number(process.env.AGENT_BRIDGE_PORT ?? 4190);
  let host = process.env.AGENT_BRIDGE_HOST ?? '127.0.0.1';
  let token = process.env.AGENT_BRIDGE_TOKEN ?? '';
  let stdio = false;
  let toolProfile: BridgeToolProfile = process.env.AGENT_BRIDGE_TOOL_PROFILE === 'granular' ? 'granular' : 'compact';

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--stdio') stdio = true;
    else if (arg === '--port' && argv[i + 1]) port = Number(argv[++i]);
    else if (arg === '--host' && argv[i + 1]) host = argv[++i]!;
    else if (arg === '--token' && argv[i + 1]) token = argv[++i]!;
    else if (arg === '--tool-profile' && argv[i + 1]) {
      toolProfile = argv[++i] === 'granular' ? 'granular' : 'compact';
    }
  }
  return { port, host, token, stdio, toolProfile };
}

async function main(): Promise<void> {
  const cfg = parseArgs(process.argv.slice(2));
  const bridge = createAgentBridgeServer({
    host: cfg.host,
    port: cfg.port,
    token: cfg.token || undefined,
    toolProfile: cfg.toolProfile,
  });

  const info = await bridge.start();
  // Always write banner to stderr so MCP stdio stdout stays pure JSON-RPC
  process.stderr.write(
    `[kubition-agent-bridge] Ready! Browser WS: ${info.wsUrl} | Streamable HTTP MCP: ${info.mcpUrl} | Tool Profile: ${cfg.toolProfile}${cfg.stdio ? ' | MCP stdio: ON' : ''}\n`
  );

  if (cfg.stdio) {
    bridge.attachStdioMcp();
  }

  const shutdown = async () => {
    await bridge.stop();
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void main();
