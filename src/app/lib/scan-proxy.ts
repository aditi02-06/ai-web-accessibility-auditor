import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect as tcpConnect, type Socket } from "node:net";
import type { Duplex } from "node:stream";
import { resolvePublicAddresses, ScanTargetError, type ResolvedAddress, type Resolver } from "./scan-security.ts";

type ProxyOptions = {
  resolver?: Resolver;
  maxConnections?: number;
  maxTunnelBytes?: number;
  maxTotalBytes?: number;
  requestTimeoutMs?: number;
};

export type ScanEgressProxy = {
  url: string;
  close: () => Promise<void>;
};

function writeSocketError(socket: Duplex, status: number, message: string) {
  if (!socket.destroyed) {
    socket.end(`HTTP/1.1 ${status} ${message}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  }
}

function writeResponseError(response: ServerResponse, status: number, message: string) {
  if (!response.headersSent) response.writeHead(status, { "content-length": "0", connection: "close" });
  response.end();
  void message;
}

function connectWithFallback(addresses: ResolvedAddress[], port: number): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const candidates = addresses.slice(0, 4);
    let next = 0;
    let lastError: Error | undefined;

    const attempt = () => {
      const address = candidates[next++];
      if (!address) {
        reject(lastError || new Error("Could not connect to the public website."));
        return;
      }

      const socket = tcpConnect({
        host: address.address,
        family: address.family as 4 | 6,
        port,
      });
      const timer = setTimeout(() => socket.destroy(new Error("Website connection timed out.")), 2_500);
      const onError = (error: Error) => {
        clearTimeout(timer);
        lastError = error;
        attempt();
      };
      socket.once("error", onError);
      socket.once("connect", () => {
        clearTimeout(timer);
        socket.off("error", onError);
        resolve(socket);
      });
    };

    attempt();
  });
}

export async function createScanEgressProxy(options: ProxyOptions = {}): Promise<ScanEgressProxy> {
  const resolver = options.resolver;
  const maxConnections = options.maxConnections ?? 160;
  const maxTunnelBytes = options.maxTunnelBytes ?? 32 * 1024 * 1024;
  const maxTotalBytes = options.maxTotalBytes ?? 80 * 1024 * 1024;
  const requestTimeoutMs = options.requestTimeoutMs ?? 15_000;
  let connections = 0;
  let totalBytes = 0;

  const accountBytes = (amount: number) => {
    totalBytes += amount;
    return totalBytes <= maxTotalBytes;
  };
  const resolveTarget = (hostname: string) => resolvePublicAddresses(hostname, resolver);
  const consumeConnection = () => {
    connections += 1;
    return connections <= maxConnections;
  };

  const server: Server = createServer((request, response) => {
    void handleHttp(request, response);
  });
  server.on("connect", (request, clientSocket, head) => {
    void handleConnect(request, clientSocket, head);
  });
  server.on("upgrade", (_request, socket) => writeSocketError(socket, 403, "Forbidden"));
  server.on("clientError", (_error, socket) => writeSocketError(socket, 400, "Bad Request"));

  async function handleHttp(request: IncomingMessage, response: ServerResponse) {
    if (!consumeConnection()) return writeResponseError(response, 429, "Too Many Requests");
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method || "")) {
      return writeResponseError(response, 405, "Method Not Allowed");
    }
    if (request.headers.upgrade) return writeResponseError(response, 403, "Forbidden");

    let target: URL;
    try {
      target = new URL(request.url || "");
      if (target.protocol !== "http:" || target.username || target.password || (target.port && target.port !== "80")) {
        return writeResponseError(response, 403, "Forbidden");
      }
    } catch {
      return writeResponseError(response, 400, "Bad Request");
    }

    try {
      const addresses = await resolveTarget(target.hostname);
      const selected = addresses[0];
      const headers = { ...request.headers, host: target.host } as Record<string, string | number | string[] | undefined>;
      delete headers["proxy-authorization"];
      delete headers["proxy-connection"];
      delete headers.connection;
      const upstream = httpRequest({
        hostname: selected.address,
        family: selected.family as 4 | 6,
        port: 80,
        method: request.method,
        path: `${target.pathname}${target.search}`,
        headers,
        timeout: requestTimeoutMs,
      }, (upstreamResponse) => {
        const responseHeaders = { ...upstreamResponse.headers };
        delete responseHeaders.connection;
        response.writeHead(upstreamResponse.statusCode || 502, responseHeaders);
        let responseBytes = 0;
        upstreamResponse.on("error", () => response.destroy());
        upstreamResponse.on("data", (chunk: Buffer) => {
          responseBytes += chunk.length;
          if (responseBytes > maxTunnelBytes || !accountBytes(chunk.length)) {
            upstreamResponse.destroy();
            response.destroy();
          }
        });
        upstreamResponse.pipe(response);
      });
      upstream.setTimeout(requestTimeoutMs, () => upstream.destroy(new Error("Target response timed out")));
      upstream.on("error", () => writeResponseError(response, 502, "Bad Gateway"));
      request.on("aborted", () => upstream.destroy());
      request.on("data", (chunk: Buffer) => {
        if (!accountBytes(chunk.length)) upstream.destroy(new Error("Scan request resource limit reached"));
      });
      request.pipe(upstream);
    } catch (error) {
      const status = error instanceof ScanTargetError ? 403 : 502;
      writeResponseError(response, status, status === 403 ? "Forbidden" : "Bad Gateway");
    }
  }

  async function handleConnect(request: IncomingMessage, clientSocket: Duplex, head: Buffer) {
    if (!consumeConnection()) return writeSocketError(clientSocket, 429, "Too Many Requests");
    let target: URL;
    try {
      target = new URL(`https://${request.url || ""}`);
      if (target.username || target.password || (target.port && target.port !== "443")) {
        return writeSocketError(clientSocket, 403, "Forbidden");
      }
    } catch {
      return writeSocketError(clientSocket, 400, "Bad Request");
    }

    let addresses: ResolvedAddress[];
    try {
      addresses = await resolveTarget(target.hostname);
    } catch {
      return writeSocketError(clientSocket, 403, "Forbidden");
    }

    let upstream: Socket;
    try {
      upstream = await connectWithFallback(addresses, 443);
    } catch {
      return writeSocketError(clientSocket, 502, "Bad Gateway");
    }
    if (clientSocket.destroyed) return upstream.destroy();

    clientSocket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length) upstream.write(head);
    let tunnelBytes = 0;
    const onData = (chunk: Buffer, destination: Duplex) => {
      tunnelBytes += chunk.length;
      if (tunnelBytes > maxTunnelBytes || !accountBytes(chunk.length)) {
        clientSocket.destroy();
        upstream.destroy();
        return;
      }
      destination.write(chunk);
    };
    clientSocket.on("data", (chunk: Buffer) => onData(chunk, upstream));
    upstream.on("data", (chunk: Buffer) => onData(chunk, clientSocket));
    clientSocket.on("error", () => upstream.destroy());
    upstream.on("error", () => clientSocket.destroy());
    clientSocket.on("close", () => upstream.destroy());
    upstream.on("close", () => clientSocket.destroy());
  }

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Could not start the scan egress proxy.");

  return {
    url: `http://127.0.0.1:${address.port}`,
    close: async () => {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}
