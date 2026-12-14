import assert from "node:assert/strict";
import { request } from "node:http";
import { connect } from "node:net";
import { test } from "node:test";
import { createScanEgressProxy } from "./scan-proxy.ts";

function proxyRequest(url, target, method = "GET") {
  return new Promise((resolve, reject) => {
    const proxy = new URL(url);
    const destination = new URL(target);
    const outgoing = request({ hostname: proxy.hostname, port: Number(proxy.port), method, path: destination.href, headers: { Host: destination.host } }, (response) => {
      response.resume();
      response.on("end", () => resolve(response.statusCode));
    });
    outgoing.on("error", reject);
    outgoing.end();
  });
}

test("proxy blocks loopback targets and non-read-only methods", async () => {
  const proxy = await createScanEgressProxy();
  try {
    assert.equal(await proxyRequest(proxy.url, "http://127.0.0.1/"), 403);
    assert.equal(await proxyRequest(proxy.url, "http://example.com/", "POST"), 405);
  } finally {
    await proxy.close();
  }
});

test("proxy blocks DNS names resolving to private addresses", async () => {
  const proxy = await createScanEgressProxy({ resolver: async () => [{ address: "10.1.2.3", family: 4 }] });
  try {
    assert.equal(await proxyRequest(proxy.url, "http://rebind.example/"), 403);
  } finally {
    await proxy.close();
  }
});

test("proxy rejects CONNECT to the cloud metadata address", async () => {
  const proxy = await createScanEgressProxy();
  try {
    const proxyAddress = new URL(proxy.url);
    const result = await new Promise((resolve, reject) => {
      const socket = connect(Number(proxyAddress.port), proxyAddress.hostname);
      let data = "";
      socket.once("connect", () => socket.write("CONNECT 169.254.169.254:443 HTTP/1.1\r\nHost: 169.254.169.254:443\r\n\r\n"));
      socket.on("data", (chunk) => {
        data += chunk.toString();
        if (data.includes("\r\n\r\n")) { socket.destroy(); resolve(data); }
      });
      socket.on("error", reject);
    });
    assert.match(result, /403 Forbidden/);
  } finally {
    await proxy.close();
  }
});
