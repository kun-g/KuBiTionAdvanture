import { formatEventsForAgentLogs, type PluginContext } from '@kubition/application';
import { invokeAgentTool } from './tools.js';

export type BridgeConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface BrowserBridgeClientOptions {
  readonly ctx: PluginContext;
  readonly url: string;
  readonly token?: string;
  readonly isHumanPaused: () => boolean;
  readonly getRecentLogs?: () => readonly string[];
  readonly onStatus?: (status: BridgeConnectionStatus, detail?: string) => void;
  readonly onLog?: (message: string) => void;
}

export interface BrowserBridgeClient {
  connect(nextUrl?: string, nextToken?: string): void;
  disconnect(): void;
  getStatus(): BridgeConnectionStatus;
}

export function createBrowserBridgeClient(options: BrowserBridgeClientOptions): BrowserBridgeClient {
  let ws: WebSocket | null = null;
  let status: BridgeConnectionStatus = 'disconnected';
  let currentUrl = options.url;
  let currentToken = options.token ?? '';
  let lastLogIndex = 0;

  const internalLogs: string[] = [];
  if (!options.getRecentLogs) {
    options.ctx.subscribe((vm, events, command) => {
      const formatted = formatEventsForAgentLogs(events, vm.nameLookup, vm, command);
      if (formatted.length > 0) {
        internalLogs.push(...formatted);
        if (internalLogs.length > 120) {
          const trimCount = internalLogs.length - 120;
          internalLogs.splice(0, trimCount);
          lastLogIndex = Math.max(0, lastLogIndex - trimCount);
        }
      }
    });
  }
  const readRecentLogs = (): readonly string[] =>
    options.getRecentLogs ? options.getRecentLogs() : internalLogs;

  const setStatus = (next: BridgeConnectionStatus, detail?: string) => {
    status = next;
    options.onStatus?.(next, detail);
  };

  const disconnect = () => {
    if (ws) {
      try {
        ws.close();
      } catch {
        // ignore close error
      }
      ws = null;
    }
    setStatus('disconnected');
  };

  const connect = (nextUrl?: string, nextToken?: string) => {
    disconnect();
    if (nextUrl !== undefined) currentUrl = nextUrl.trim();
    if (nextToken !== undefined) currentToken = nextToken.trim();
    if (!currentUrl) {
      setStatus('error', 'WebSocket 地址不能为空');
      return;
    }
    setStatus('connecting');
    try {
      const targetUrl = currentToken
        ? `${currentUrl}${currentUrl.includes('?') ? '&' : '?'}token=${encodeURIComponent(currentToken)}`
        : currentUrl;
      const socket = new WebSocket(targetUrl);
      ws = socket;

      socket.onopen = () => {
        socket.send(JSON.stringify({ type: 'hello', client: 'kubition-web', token: currentToken || undefined }));
        setStatus('connected');
        options.onLog?.(`已连接本地 MCP/WS 桥：${currentUrl}`);
      };

      socket.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as {
            type?: string;
            requestId?: string;
            toolName?: string;
            args?: Record<string, unknown>;
          };
          if (msg.type === 'invoke_tool' && msg.requestId && msg.toolName) {
            const result = invokeAgentTool(options.ctx, msg.toolName, msg.args ?? {}, {
              isHumanPaused: options.isHumanPaused,
              getRecentLogs: readRecentLogs,
              lastLogIndex,
            });
            lastLogIndex = result.hotObservation.nextLogIndex;
            socket.send(JSON.stringify({ type: 'tool_result', requestId: msg.requestId, result }));
            options.onLog?.(
              `MCP 调用 ${msg.toolName} -> ${result.ok ? '成功' : (result.errorReason ?? result.errorCode)}`
            );
          }
        } catch (err) {
          options.onLog?.(`桥接消息解析异常：${err instanceof Error ? err.message : String(err)}`);
        }
      };

      socket.onerror = () => {
        setStatus('error', '无法连接本地桥接服务（请先运行 npm run agent-bridge）');
      };

      socket.onclose = () => {
        if (ws === socket) {
          ws = null;
          if (status !== 'error') setStatus('disconnected');
        }
      };
    } catch (err) {
      setStatus('error', err instanceof Error ? err.message : String(err));
    }
  };

  return {
    connect,
    disconnect,
    getStatus: () => status,
  };
}
