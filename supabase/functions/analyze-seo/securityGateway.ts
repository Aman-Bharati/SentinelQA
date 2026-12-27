export const CRAWLER_USER_AGENT = "Mozilla/5.0 (compatible; SentinelQABot/1.0; +https://sentinelqa.com)";

export const USER_AGENTS = [
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/121.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.2 Safari/605.1.15",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:122.0) Gecko/20100101 Firefox/122.0",
  "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
];

const rateLimitMap = new Map<string, { count: number; resetTime: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 30;

export function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const limitInfo = rateLimitMap.get(ip);

  if (!limitInfo) {
    rateLimitMap.set(ip, { count: 1, resetTime: now + RATE_LIMIT_WINDOW_MS });
    return false;
  }

  if (now > limitInfo.resetTime) {
    rateLimitMap.set(ip, { count: 1, resetTime: now + RATE_LIMIT_WINDOW_MS });
    return false;
  }

  limitInfo.count++;
  return limitInfo.count > MAX_REQUESTS_PER_WINDOW;
}

export interface RateLimitResult {
  limited: boolean;
  persistent: boolean;
  fallbackUsed: boolean;
}

export async function checkPersistentRateLimit(
  ip: string,
  supabaseUrl?: string,
  serviceRoleKey?: string,
): Promise<RateLimitResult> {
  if (!supabaseUrl || !serviceRoleKey) {
    return { limited: isRateLimited(ip), persistent: false, fallbackUsed: true };
  }

  try {
    const res = await fetch(`${supabaseUrl.replace(/\/+$/, "")}/rest/v1/rpc/check_rate_limit`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "apikey": serviceRoleKey,
        "Authorization": `Bearer ${serviceRoleKey}`,
      },
      body: JSON.stringify({
        p_key: `ip:${ip}`,
        p_limit: MAX_REQUESTS_PER_WINDOW,
        p_window_seconds: Math.round(RATE_LIMIT_WINDOW_MS / 1000),
      }),
      signal: AbortSignal.timeout(2000),
    });

    if (res.ok) {
      const limited = await res.json();
      if (typeof limited === "boolean") {
        return { limited, persistent: true, fallbackUsed: false };
      }
    }
    console.warn(`[RateLimit] Persistent RPC returned HTTP ${res.status}; using per-isolate fallback.`);
  } catch (err) {
    console.warn("[RateLimit] Persistent RPC failed; using per-isolate fallback:", err);
  }

  // Best-effort per-isolate fallback to preserve availability during DB/RPC outage
  return { limited: isRateLimited(ip), persistent: false, fallbackUsed: true };
}

export function normalizeUrl(input: string): string {
  let url = input.trim();
  if (!/^https?:\/\//i.test(url)) {
    url = "https://" + url;
  }
  return url;
}

export function getDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

export function getRandomUserAgent(): string {
  const randomIndex = Math.floor(Math.random() * USER_AGENTS.length);
  return USER_AGENTS[randomIndex];
}

export function isPrivateIp(ip: string): boolean {
  let trimmed = ip.trim().toLowerCase();

  // Strip IPv6 brackets and unwrap IPv4-mapped IPv6 (e.g. ::ffff:127.0.0.1)
  trimmed = trimmed.replace(/^\[|\]$/g, "");
  if (trimmed.startsWith("::ffff:")) {
    trimmed = trimmed.slice(7);
  }

  // IPv4 Checks
  if (/^[0-9.]+$/.test(trimmed)) {
    const parts = trimmed.split(".").map((p) => parseInt(p, 10));
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0) return true; // Current network (0.0.0.0/8)
    if (a === 10) return true; // Class A Private
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT (100.64.0.0/10)
    if (a === 127) return true; // Loopback
    if (a === 169 && b === 254) return true; // Link-local / Cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true; // Class B Private
    if (a === 192 && b === 168) return true; // Class C Private
    if (trimmed === "255.255.255.255") return true;
  }

  // IPv6 Checks
  if (trimmed.includes(":")) {
    if (trimmed === "::1" || trimmed === "0:0:0:0:0:0:0:1") return true; // Loopback
    if (trimmed === "::" || trimmed === "0:0:0:0:0:0:0:0") return true; // Unspecified
    if (trimmed.startsWith("fc") || trimmed.startsWith("fd")) return true; // Unique local
    if (trimmed.startsWith("fe8") || trimmed.startsWith("fe9") || trimmed.startsWith("fea") || trimmed.startsWith("feb")) return true; // Link-local
    if (trimmed.startsWith("ff")) return true; // Multicast
  }

  return false;
}

export async function resolveDnsIps(hostname: string): Promise<string[]> {
  const ips: string[] = [];
  
  // 1. Try Deno resolveDns
  try {
    // @ts-ignore
    if (typeof Deno !== "undefined" && typeof Deno.resolveDns === "function") {
      // @ts-ignore
      const resolved = await Deno.resolveDns(hostname, "A");
      for (const ip of resolved) {
        if (ip) ips.push(ip);
      }
    }
  } catch {
    // ignore
  }

  // 2. Cloudflare DNS-over-HTTPS (DoH) Fallback (A records)
  if (ips.length === 0) {
    try {
      const cfUrl = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=A`;
      const res = await fetch(cfUrl, {
        headers: { "accept": "application/dns-json" },
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.Answer && Array.isArray(data.Answer)) {
          for (const ans of data.Answer) {
            if (ans.type === 1 && ans.data) {
              ips.push(ans.data);
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  // 3. DoH Fallback (AAAA IPv6 records)
  if (ips.length === 0) {
    try {
      const cfUrl = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=AAAA`;
      const res = await fetch(cfUrl, {
        headers: { "accept": "application/dns-json" },
        signal: AbortSignal.timeout(3000),
      });
      if (res.ok) {
        const data = await res.json();
        if (data.Answer && Array.isArray(data.Answer)) {
          for (const ans of data.Answer) {
            if (ans.type === 28 && ans.data) {
              ips.push(ans.data);
            }
          }
        }
      }
    } catch {
      // ignore
    }
  }

  return ips;
}

export async function validateUrlSafe(urlString: string): Promise<{ safe: boolean; error: string | null }> {
  // @ts-ignore
  const allowLocal = typeof Deno !== "undefined" && Deno.env.get("ALLOW_LOCAL_CRAWLS") === "true";

  try {
    const url = new URL(urlString);
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return { safe: false, error: "Access Denied: Only HTTP and HTTPS protocols are allowed." };
    }

    const hostname = url.hostname.toLowerCase();
    if (!hostname) {
      return { safe: false, error: "Access Denied: Invalid hostname." };
    }

    if (allowLocal) {
      return { safe: true, error: null };
    }

    if (
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal")
    ) {
      return { safe: false, error: `Access Denied: Restricted hostname (${hostname}).` };
    }

    // Direct IP evaluation
    const strippedIp = hostname.replace(/^\[|\]$/g, "");
    if (/^[0-9.]+$/.test(strippedIp) || strippedIp.includes(":")) {
      if (isPrivateIp(strippedIp)) {
        return { safe: false, error: `Access Denied: Restricted IP space target (${hostname}).` };
      }
      return { safe: true, error: null };
    }

    // Resolve domain IPs to prevent DNS Rebinding / SSRF
    const ips = await resolveDnsIps(hostname);
    if (ips.length === 0) {
      return { safe: false, error: `Access Denied: Unable to resolve public DNS for ${hostname}.` };
    }

    for (const ip of ips) {
      if (isPrivateIp(ip)) {
        return { safe: false, error: `Access Denied: Hostname resolves to private IP (${ip}).` };
      }
    }

    return { safe: true, error: null };
  } catch (err) {
    return { safe: false, error: `Access Denied: Malformed URL (${err instanceof Error ? err.message : String(err)}).` };
  }
}
