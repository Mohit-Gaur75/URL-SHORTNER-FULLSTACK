const dns = require("node:dns").promises;
const net = require("node:net");
const { AppError } = require("./errors");

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.goog",
]);

const BLOCKED_SUFFIXES = [".localhost", ".local", ".internal"];

function normalizeHostname(hostname) {
  return String(hostname || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .replace(/\.+$/, "");
}

function isBlockedHostname(hostname) {
  const host = normalizeHostname(hostname);
  if (!host) return true;
  if (BLOCKED_HOSTNAMES.has(host)) return true;
  return BLOCKED_SUFFIXES.some((suffix) => host.endsWith(suffix));
}

function parseIpv4(ip) {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const nums = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    nums.push(n);
  }
  return nums;
}

function isPrivateIpv4(ip) {
  const o = parseIpv4(ip);
  if (!o) return false;
  const [a, b, c] = o;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local & metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return false;
}

function expandIpv6(ip) {
  const lower = ip.toLowerCase().split("%")[0];
  if (lower.includes(".")) {
    const lastColon = lower.lastIndexOf(":");
    const ipv4Tail = lower.slice(lastColon + 1);
    const tailParts = parseIpv4(ipv4Tail);
    if (!tailParts) return null;
    const h1 = ((tailParts[0] << 8) | tailParts[1]).toString(16);
    const h2 = ((tailParts[2] << 8) | tailParts[3]).toString(16);
    return expandIpv6(`${lower.slice(0, lastColon)}:${h1}:${h2}`);
  }

  const halves = lower.split("::");
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = 8 - (left.length + right.length);
  if (halves.length === 1 && left.length !== 8) return null;
  if (missing < 0) return null;

  const full = halves.length === 2 ? [...left, ...Array(missing).fill("0"), ...right] : left;
  if (full.length !== 8) return null;

  const words = [];
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    words.push(parseInt(part, 16));
  }
  return words;
}

function isPrivateIp(rawIp) {
  const ip = normalizeHostname(rawIp);
  const version = net.isIP(ip.split("%")[0]);
  if (version === 4) return isPrivateIpv4(ip);
  if (version !== 6) return false;

  const words = expandIpv6(ip);
  if (!words) return true; // fail closed on unparseable IPv6

  // :: (unspecified) and ::1 (loopback)
  const leadingZeros = words.slice(0, 7).every((w) => w === 0);
  if (leadingZeros && (words[7] === 0 || words[7] === 1)) return true;

  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (words.slice(0, 5).every((w) => w === 0) && words[5] === 0xffff) {
    const a = (words[6] >> 8) & 0xff;
    const b = words[6] & 0xff;
    const c = (words[7] >> 8) & 0xff;
    const d = words[7] & 0xff;
    return isPrivateIpv4(`${a}.${b}.${c}.${d}`);
  }

  // ::/96 (deprecated IPv4-compatible IPv6)
  if (words.slice(0, 6).every((w) => w === 0)) return true;

  // fc00::/7 (unique local), fe80::/10 (link-local), fec0::/10 (site-local), ff00::/8 (multicast)
  if ((words[0] & 0xfe00) === 0xfc00) return true;
  if ((words[0] & 0xffc0) === 0xfe80) return true;
  if ((words[0] & 0xffc0) === 0xfec0) return true;
  if ((words[0] & 0xff00) === 0xff00) return true;

  // 2001:db8::/32 (documentation)
  if (words[0] === 0x2001 && words[1] === 0x0db8) return true;

  // 64:ff9b::/96 (NAT64 well-known prefix embedding IPv4)
  if (
    words[0] === 0x0064 &&
    words[1] === 0xff9b &&
    words[2] === 0 &&
    words[3] === 0 &&
    words[4] === 0 &&
    words[5] === 0
  ) {
    return true;
  }

  return false;
}

function createSsrfError(message) {
  return new AppError(400, "SSRF_BLOCKED", message);
}

/**
 * Synchronous URL validation for input schemas (rejects non-HTTP(S), credentials,
 * loopback/internal hostnames, and literal private/link-local IPs).
 */
function checkOutboundUrlSync(rawUrl) {
  let parsed;
  try {
    parsed = rawUrl instanceof URL ? rawUrl : new URL(rawUrl);
  } catch {
    return { ok: false, reason: "Invalid URL format" };
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    return { ok: false, reason: "Only http and https URLs are allowed" };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, reason: "URLs containing credentials are not allowed" };
  }

  const host = normalizeHostname(parsed.hostname);
  if (isBlockedHostname(host)) {
    return { ok: false, reason: "Internal or localhost URLs are not allowed" };
  }

  if (net.isIP(host) && isPrivateIp(host)) {
    return { ok: false, reason: "Private, loopback, or link-local IP addresses are not allowed" };
  }

  return { ok: true, parsed, host };
}

/**
 * Asynchronous SSRF guard: validates URL syntax, hostname blocklist, literal IPs,
 * and resolved DNS records. If DNS fails (e.g. ENOTFOUND), lets caller's fetch handle it.
 */
async function assertSafeOutboundUrl(rawUrl, { lookup = dns.lookup } = {}) {
  const sync = checkOutboundUrlSync(rawUrl);
  if (!sync.ok) {
    throw createSsrfError(sync.reason);
  }

  if (net.isIP(sync.host)) {
    return sync.parsed;
  }

  let records;
  try {
    records = await lookup(sync.host, { all: true, verbatim: true });
  } catch {
    // Allow fetch() to produce the canonical network/DNS error message (e.g. ENOTFOUND).
    return sync.parsed;
  }

  const list = Array.isArray(records) ? records : records ? [records] : [];
  for (const record of list) {
    if (record?.address && isPrivateIp(record.address)) {
      throw createSsrfError("Destination resolves to a private or restricted IP address");
    }
  }

  return sync.parsed;
}

module.exports = {
  isBlockedHostname,
  isPrivateIp,
  checkOutboundUrlSync,
  assertSafeOutboundUrl,
};
