import { BlockList, isIP } from "node:net";
import { lookup } from "node:dns/promises";

const blockedIPv4 = new BlockList();
const blockedIPv4Ranges = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10],
  ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24],
  ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const;
for (const [address, prefix] of blockedIPv4Ranges) blockedIPv4.addSubnet(address, prefix, "ipv4");

const blockedIPv6 = new BlockList();
const blockedIPv6Ranges = [
  ["::", 128], ["::1", 128], ["::ffff:0:0", 96], ["64:ff9b::", 96],
  ["100::", 64], ["2001::", 23], ["2001:db8::", 32], ["2002::", 16],
  ["3fff::", 20], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8],
] as const;
for (const [address, prefix] of blockedIPv6Ranges) blockedIPv6.addSubnet(address, prefix, "ipv6");

export class ScanTargetError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScanTargetError";
  }
}

export function isPublicAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) return !blockedIPv4.check(address, "ipv4");
  if (family !== 6) return false;
  const firstHextet = parseInt(address.split(":")[0] || "0", 16);
  return Number.isFinite(firstHextet) && firstHextet >= 0x2000 && firstHextet <= 0x3fff && !blockedIPv6.check(address, "ipv6");
}

const blockedHostSuffixes = [".localhost", ".local", ".internal", ".test", ".invalid", ".example", ".onion", ".home.arpa"];

export function normalizeScanUrl(value: unknown): URL {
  if (typeof value !== "string" || !value.trim()) throw new ScanTargetError("Please enter a website URL.");
  const raw = value.trim();
  if (raw.length > 2048) throw new ScanTargetError("The website URL is too long.");
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(raw);
  const input = hasScheme ? raw : `https://${raw}`;
  let url: URL;
  try { url = new URL(input); } catch { throw new ScanTargetError("Please enter a valid website URL."); }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new ScanTargetError("Only HTTP and HTTPS websites are supported.");
  if (url.username || url.password) throw new ScanTargetError("Website URLs must not contain login credentials.");
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (isIP(hostname) && !isPublicAddress(hostname)) throw new ScanTargetError("Local and private websites cannot be scanned.");
  if (!hostname || hostname === "localhost" || blockedHostSuffixes.some((suffix) => hostname.endsWith(suffix))) {
    throw new ScanTargetError("Local and private websites cannot be scanned.");
  }
  const expectedPort = url.protocol === "https:" ? "443" : "80";
  if (url.port && url.port !== expectedPort) throw new ScanTargetError("Only standard HTTP and HTTPS ports are supported.");
  return url;
}

export type ResolvedAddress = { address: string; family: number };
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;
const systemResolver: Resolver = async (hostname) => lookup(hostname, { all: true, verbatim: true });

export async function resolvePublicAddresses(hostname: string, resolver: Resolver = systemResolver, timeoutMs = 5000): Promise<ResolvedAddress[]> {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const family = isIP(normalized);
  let records: ResolvedAddress[];
  if (family) {
    records = [{ address: normalized, family }];
  } else {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      records = await Promise.race([
        resolver(normalized),
        new Promise<never>((_, reject) => {
          timeout = setTimeout(() => reject(new ScanTargetError("The website domain lookup timed out.")), timeoutMs);
        }),
      ]);
    } catch (error) {
      if (error instanceof ScanTargetError) throw error;
      const code = (error as NodeJS.ErrnoException)?.code;
      if (code === "ENOTFOUND" || code === "EAI_AGAIN" || code === "ENODATA") {
        throw new ScanTargetError("The website domain could not be found.");
      }
      throw new ScanTargetError("The website domain could not be resolved safely.");
    } finally {
      if (timeout) clearTimeout(timeout);
    }
  }
  if (!records.length) throw new ScanTargetError("The website domain could not be found.");
  if (records.some(({ address }) => !isPublicAddress(address))) throw new ScanTargetError("This website resolves to a private or reserved network address.");
  // Prefer IPv4 because some development hosts and networks have no IPv6 route.
  // The proxy still keeps the other validated public addresses as fallbacks.
  return records.sort((left, right) => left.family === right.family ? 0 : left.family === 4 ? -1 : 1);
}


