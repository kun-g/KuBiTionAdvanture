import crypto from 'node:crypto';
import net from 'node:net';

const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

export function computeWsAcceptKey(secWebSocketKey: string): string {
  return crypto.createHash('sha1').update(secWebSocketKey + WS_GUID).digest('base64');
}

export function encodeWsFrame(payload: string | Buffer, opcode = 0x1, mask = false): Buffer {
  const data = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : payload;
  const len = data.length;
  const headerParts: number[] = [0x80 | (opcode & 0x0f)];
  const maskBit = mask ? 0x80 : 0x00;

  if (len < 126) {
    headerParts.push(maskBit | len);
  } else if (len < 65536) {
    headerParts.push(maskBit | 126, (len >> 8) & 0xff, len & 0xff);
  } else {
    headerParts.push(maskBit | 127, 0, 0, 0, 0, (len >>> 24) & 0xff, (len >>> 16) & 0xff, (len >>> 8) & 0xff, len & 0xff);
  }

  const header = Buffer.from(headerParts);
  if (!mask) {
    return Buffer.concat([header, data]);
  }
  const maskKey = crypto.randomBytes(4);
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) {
    masked[i] = data[i]! ^ maskKey[i & 3]!;
  }
  return Buffer.concat([header, maskKey, masked]);
}

export interface DecodedWsFrame {
  readonly opcode: number;
  readonly payload: Buffer;
  readonly bytesConsumed: number;
}

export function tryDecodeWsFrame(buf: Buffer): DecodedWsFrame | null {
  if (buf.length < 2) return null;
  const b0 = buf[0]!;
  const b1 = buf[1]!;
  const opcode = b0 & 0x0f;
  const masked = (b1 & 0x80) !== 0;
  let payloadLen = b1 & 0x7f;
  let offset = 2;

  if (payloadLen === 126) {
    if (buf.length < 4) return null;
    payloadLen = buf.readUInt16BE(2);
    offset = 4;
  } else if (payloadLen === 127) {
    if (buf.length < 10) return null;
    payloadLen = Number(buf.readBigUInt64BE(2));
    offset = 10;
  }

  const maskLen = masked ? 4 : 0;
  if (buf.length < offset + maskLen + payloadLen) return null;

  let payload: Buffer;
  if (masked) {
    const maskKey = buf.subarray(offset, offset + 4);
    const raw = buf.subarray(offset + 4, offset + 4 + payloadLen);
    payload = Buffer.allocUnsafe(payloadLen);
    for (let i = 0; i < payloadLen; i++) {
      payload[i] = raw[i]! ^ maskKey[i & 3]!;
    }
  } else {
    payload = Buffer.from(buf.subarray(offset, offset + payloadLen));
  }

  return {
    opcode,
    payload,
    bytesConsumed: offset + maskLen + payloadLen,
  };
}

/** Lightweight RFC 6455 Node.js WebSocket client (zero external dependencies, used by tests & CLI tools). */
export interface NodeWsClient {
  send(text: string): void;
  close(): void;
  onMessage(cb: (text: string) => void): void;
  onClose(cb: () => void): void;
}

export function connectNodeWsClient(urlStr: string): Promise<NodeWsClient> {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const host = parsed.hostname || '127.0.0.1';
    const port = Number(parsed.port || (parsed.protocol === 'wss:' ? 443 : 80));
    const pathAndQuery = `${parsed.pathname || '/'}${parsed.search || ''}`;
    const secKey = crypto.randomBytes(16).toString('base64');

    const socket = net.createConnection({ host, port }, () => {
      const reqLines = [
        `GET ${pathAndQuery} HTTP/1.1`,
        `Host: ${host}:${port}`,
        'Upgrade: websocket',
        'Connection: Upgrade',
        `Sec-WebSocket-Key: ${secKey}`,
        'Sec-WebSocket-Version: 13',
        '',
        '',
      ];
      socket.write(reqLines.join('\r\n'));
    });

    let upgraded = false;
    let recvBuf = Buffer.alloc(0);
    const msgListeners: Array<(text: string) => void> = [];
    const closeListeners: Array<() => void> = [];

    socket.on('error', (err) => {
      if (!upgraded) reject(err);
    });

    socket.on('close', () => {
      for (const cb of closeListeners) cb();
    });

    socket.on('data', (chunk: Buffer) => {
      recvBuf = Buffer.concat([recvBuf, chunk]);
      if (!upgraded) {
        const headerEnd = recvBuf.indexOf('\r\n\r\n');
        if (headerEnd === -1) return;
        const headerText = recvBuf.subarray(0, headerEnd).toString('utf8');
        recvBuf = recvBuf.subarray(headerEnd + 4);
        if (!headerText.startsWith('HTTP/1.1 101')) {
          socket.destroy();
          reject(new Error(`WS_HANDSHAKE_FAILED: ${headerText.split('\r\n')[0]}`));
          return;
        }
        upgraded = true;
        resolve({
          send(text: string) {
            if (!socket.destroyed) socket.write(encodeWsFrame(text, 0x1, true));
          },
          close() {
            if (!socket.destroyed) {
              socket.write(encodeWsFrame(Buffer.alloc(0), 0x8, true));
              socket.end();
            }
          },
          onMessage(cb) {
            msgListeners.push(cb);
          },
          onClose(cb) {
            closeListeners.push(cb);
          },
        });
      }

      while (true) {
        const frame = tryDecodeWsFrame(recvBuf);
        if (!frame) break;
        recvBuf = recvBuf.subarray(frame.bytesConsumed);
        if (frame.opcode === 0x1) {
          const text = frame.payload.toString('utf8');
          for (const cb of msgListeners) cb(text);
        } else if (frame.opcode === 0x9) {
          socket.write(encodeWsFrame(frame.payload, 0xa, true));
        } else if (frame.opcode === 0x8) {
          socket.end();
        }
      }
    });
  });
}
