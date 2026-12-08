import crypto from 'node:crypto';
import http from 'node:http';
import type net from 'node:net';
import readline from 'node:readline';
import { listToolsForProfile } from '@kubition/plugin-agent-autopilot';
import { computeWsAcceptKey, encodeWsFrame, tryDecodeWsFrame } from './ws-protocol.js';

export type BridgeToolProfile = 'compact' | 'granular';

export interface AgentBridgeOptions {
  readonly host?: string;
  readonly port?: number;
  readonly token?: string;
  readonly requestTimeoutMs?: number;
  readonly toolProfile?: BridgeToolProfile;
}

export interface JsonRpcRequest {
  readonly jsonrpc?: string;
  readonly id?: string | number | null;
  readonly method: string;
  readonly params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  readonly jsonrpc: '2.0';
  readonly id: string | number | null;
  readonly result?: unknown;
  readonly error?: { readonly code: number; readonly message: string };
}

export interface AgentBridgeServer {
  start(): Promise<{ readonly host: string; readonly port: number; readonly wsUrl: string; readonly mcpUrl: string }>;
  stop(): Promise<void>;
  isBrowserConnected(): boolean;
  handleMcpRequest(req: JsonRpcRequest): Promise<JsonRpcResponse | null>;
  attachStdioMcp(): void;
}

export function createAgentBridgeServer(options: AgentBridgeOptions = {}): AgentBridgeServer {
  const host = options.host ?? '127.0.0.1';
  const requestedPort = options.port ?? 4190;
  const requiredToken = (options.token ?? '').trim();
  const requestTimeoutMs = options.requestTimeoutMs ?? 12000;
  const toolProfile: BridgeToolProfile = options.toolProfile === 'granular' ? 'granular' : 'compact';

  let browserSocket: net.Socket | null = null;
  const pendingCalls = new Map<
    string,
    {
      resolve: (val: unknown) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();

  function clearPending(reason: string): void {
    for (const [reqId, p] of pendingCalls) {
      clearTimeout(p.timer);
      p.reject(new Error(reason));
      pendingCalls.delete(reqId);
    }
  }

  function invokeBrowserTool(toolName: string, args: Record<string, unknown>): Promise<unknown> {
    if (!browserSocket || browserSocket.destroyed) {
      return Promise.resolve({
        ok: false,
        errorCode: 'NO_BROWSER_CONNECTED',
        errorReason: '尚未连接游戏浏览器实例，请在游戏顶栏「🤖 Agent -> 外部 MCP」点击连接',
      });
    }
    const requestId = crypto.randomUUID();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingCalls.delete(requestId);
        resolve({
          ok: false,
          errorCode: 'BRIDGE_TIMEOUT',
          errorReason: `浏览器执行工具 ${toolName} 超时 (${requestTimeoutMs}ms)`,
        });
      }, requestTimeoutMs);
      pendingCalls.set(requestId, { resolve, reject, timer });
      try {
        browserSocket!.write(
          encodeWsFrame(JSON.stringify({ type: 'invoke_tool', requestId, toolName, args }), 0x1, false)
        );
      } catch (err) {
        clearTimeout(timer);
        pendingCalls.delete(requestId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  async function handleMcpRequest(req: JsonRpcRequest): Promise<JsonRpcResponse | null> {
    const id = req.id ?? null;

    if (req.method === 'notifications/initialized') {
      return null;
    }

    if (req.method === 'initialize') {
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: {
            name: 'kubition-agent-bridge',
            version: '0.1.0',
          },
        },
      };
    }

    if (req.method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} };
    }

    if (req.method === 'tools/list') {
      const tools = listToolsForProfile({ toolProfile }).map((t) => ({
        name: t.name,
        description: t.description,
        inputSchema: t.inputSchema,
      }));
      return {
        jsonrpc: '2.0',
        id,
        result: { tools },
      };
    }

    if (req.method === 'tools/call') {
      const params = req.params ?? {};
      const toolName = String(params.name ?? '');
      const toolArgs = (params.arguments && typeof params.arguments === 'object' ? params.arguments : {}) as Record<string, unknown>;
      if (!toolName) {
        return {
          jsonrpc: '2.0',
          id,
          error: { code: -32602, message: 'Missing tool name' },
        };
      }
      const outcome = (await invokeBrowserTool(toolName, toolArgs)) as { ok?: boolean };
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(outcome) }],
          isError: outcome?.ok === false,
        },
      };
    }

    return {
      jsonrpc: '2.0',
      id,
      error: { code: -32601, message: `Method not found: ${req.method}` },
    };
  }

  const httpServer = http.createServer(async (req, res) => {
    // Allow local browser / MCP clients CORS cleanly
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Mcp-Session-Id');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const urlObj = new URL(req.url ?? '/', `http://${host}`);

    if (req.method === 'GET' && urlObj.pathname === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          browserConnected: Boolean(browserSocket && !browserSocket.destroyed),
          toolProfile,
          toolsCount: listToolsForProfile({ toolProfile }).length,
        })
      );
      return;
    }

    if (req.method === 'POST' && urlObj.pathname === '/mcp') {
      if (requiredToken) {
        const auth = req.headers.authorization ?? '';
        const queryToken = urlObj.searchParams.get('token') ?? '';
        if (auth !== `Bearer ${requiredToken}` && queryToken !== requiredToken) {
          res.writeHead(401, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'UNAUTHORIZED' }));
          return;
        }
      }

      const chunks: Buffer[] = [];
      for await (const chunk of req) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
      }
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as JsonRpcRequest;
        const rpcRes = await handleMcpRequest(body);
        if (!rpcRes) {
          res.writeHead(202);
          res.end();
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(rpcRes));
      } catch {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } }));
      }
      return;
    }

    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Not Found' }));
  });

  httpServer.on('upgrade', (req, socket: net.Socket) => {
    const urlObj = new URL(req.url ?? '/', `http://${host}`);
    const queryToken = urlObj.searchParams.get('token') ?? '';
    if (requiredToken && queryToken !== requiredToken) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const secKey = req.headers['sec-websocket-key'];
    if (typeof secKey !== 'string' || !secKey) {
      socket.write('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const acceptKey = computeWsAcceptKey(secKey);
    socket.write(
      [
        'HTTP/1.1 101 Switching Protocols',
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Accept: ${acceptKey}`,
        '',
        '',
      ].join('\r\n')
    );

    if (browserSocket && !browserSocket.destroyed) {
      browserSocket.destroy();
    }
    browserSocket = socket;

    let recvBuf = Buffer.alloc(0);
    socket.on('data', (chunk: Buffer) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      while (true) {
        const frame = tryDecodeWsFrame(recvBuf);
        if (!frame) break;
        recvBuf = recvBuf.subarray(frame.bytesConsumed);
        if (frame.opcode === 0x1) {
          try {
            const msg = JSON.parse(frame.payload.toString('utf8')) as {
              type?: string;
              requestId?: string;
              result?: unknown;
            };
            if (msg.type === 'tool_result' && msg.requestId) {
              const p = pendingCalls.get(msg.requestId);
              if (p) {
                clearTimeout(p.timer);
                pendingCalls.delete(msg.requestId);
                p.resolve(msg.result);
              }
            }
          } catch {
            // ignore malformed frames
          }
        } else if (frame.opcode === 0x9) {
          socket.write(encodeWsFrame(frame.payload, 0xa, false));
        } else if (frame.opcode === 0x8) {
          socket.end();
        }
      }
    });

    socket.on('close', () => {
      if (browserSocket === socket) {
        browserSocket = null;
        clearPending('BROWSER_DISCONNECTED');
      }
    });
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
            wsUrl: `ws://${host}:${actualPort}`,
            mcpUrl: `http://${host}:${actualPort}/mcp`,
          });
        });
      });
    },
    stop() {
      return new Promise((resolve) => {
        clearPending('BRIDGE_STOPPED');
        if (browserSocket && !browserSocket.destroyed) {
          browserSocket.destroy();
          browserSocket = null;
        }
        httpServer.close(() => resolve());
        httpServer.closeAllConnections?.();
      });
    },
    isBrowserConnected: () => Boolean(browserSocket && !browserSocket.destroyed),
    handleMcpRequest,
    attachStdioMcp() {
      const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
      rl.on('line', async (line) => {
        const trimmed = line.trim();
        if (!trimmed) return;
        try {
          const req = JSON.parse(trimmed) as JsonRpcRequest;
          const resp = await handleMcpRequest(req);
          if (resp) {
            process.stdout.write(`${JSON.stringify(resp)}\n`);
          }
        } catch {
          process.stdout.write(
            `${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`
          );
        }
      });
    },
  };
}
