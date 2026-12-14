import assert from "node:assert/strict";
import { test } from "node:test";
import { isPublicAddress, normalizeScanUrl, resolvePublicAddresses, ScanTargetError } from "./scan-security.ts";

test("accepts public IPv4 and global IPv6 addresses", () => {
  assert.equal(isPublicAddress("8.8.8.8"), true);
  assert.equal(isPublicAddress("2606:4700:4700::1111"), true);
});

test("rejects loopback, private, link-local, mapped, and reserved addresses", () => {
  for (const ip of ["127.0.0.1", "10.0.0.1", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "224.0.0.1", "::1", "fc00::1", "fe80::1", "::ffff:127.0.0.1"]) {
    assert.equal(isPublicAddress(ip), false, ip);
  }
});

test("normalizes public HTTP URLs and blocks unsafe targets", () => {
  assert.equal(normalizeScanUrl("example.com/path").href, "https://example.com/path");
  assert.equal(normalizeScanUrl("http://example.com").protocol, "http:");
  for (const value of ["localhost", "http://127.0.0.1", "http://169.254.169.254", "ftp://example.com", "https://user:pass@example.com", "http://example.com:443", `https://${"a".repeat(2050)}.com`]) {
    assert.throws(() => normalizeScanUrl(value), ScanTargetError);
  }
});

test("rejects DNS answers containing any non-public address", async () => {
  await assert.rejects(() => resolvePublicAddresses("rebind.example", async () => [
    { address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 },
  ]), /private or reserved/);
});

test("fails closed when DNS lookup fails or times out", async () => {
  await assert.rejects(() => resolvePublicAddresses("missing.example", async () => { throw new Error("NXDOMAIN"); }), /could not be resolved/);
  await assert.rejects(() => resolvePublicAddresses("slow.example", () => new Promise(() => {}), 5), /timed out/);
});

