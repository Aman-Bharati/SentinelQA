import fs from "node:fs";
import path from "node:path";
import { describe, it, expect, vi, afterEach } from "vitest";
import { parseRobotsTxt, isUrlAllowedByRobots } from "../supabase/functions/analyze-seo/robotsParser";
import {
  isPrivateIp,
  validateUrlSafe,
  isRateLimited,
  checkPersistentRateLimit,
  CRAWLER_USER_AGENT,
} from "../supabase/functions/analyze-seo/securityGateway";
import { HTTPRenderer } from "../supabase/functions/analyze-seo/renderingManager";

vi.mock("https://esm.sh/@supabase/supabase-js@2.39.8", () => ({
  createClient: vi.fn(() => ({
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      insert: vi.fn().mockReturnThis(),
      update: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      in: vi.fn().mockReturnThis(),
      limit: vi.fn().mockReturnThis(),
      single: vi.fn().mockResolvedValue({ data: null, error: null }),
    })),
    rpc: vi.fn().mockResolvedValue({ data: 0, error: null }),
  })),
}));

vi.mock("https://esm.sh/linkedom@0.16.8?external=canvas", () => ({
  DOMParser: class {
    parseFromString() {
      return {
        querySelector: vi.fn(() => null),
        querySelectorAll: vi.fn(() => []),
        documentElement: { getAttribute: vi.fn(() => null) },
        body: { innerHTML: "", textContent: "" },
      };
    }
  },
}));

describe("Phase 5C Crawler, Robots.txt, HTTP Guards & Rate Limiting", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("enforces robots.txt Disallow, Allow precedence, wildcards, and SentinelQABot overrides", () => {
    const robots = `
      User-agent: *
      Disallow: /admin/
      Disallow: /private/*.pdf$
      Allow: /admin/public

      User-agent: Googlebot
      Disallow: /
    `;

    const rules = parseRobotsTxt(robots);
    expect(isUrlAllowedByRobots("https://example.com/", rules)).toBe(true);
    expect(isUrlAllowedByRobots("https://example.com/blog/post", rules)).toBe(true);
    expect(isUrlAllowedByRobots("https://example.com/admin/users", rules)).toBe(false);
    expect(isUrlAllowedByRobots("https://example.com/admin/public/help", rules)).toBe(true);
    expect(isUrlAllowedByRobots("https://example.com/private/doc.pdf", rules)).toBe(false);
    expect(isUrlAllowedByRobots("https://example.com/private/doc.html", rules)).toBe(true);

    const botSpecific = `
      User-agent: *
      Allow: /

      User-agent: SentinelQABot
      Disallow: /staging
    `;
    const botRules = parseRobotsTxt(botSpecific);
    expect(isUrlAllowedByRobots("https://example.com/staging/test", botRules)).toBe(false);
    expect(isUrlAllowedByRobots("https://example.com/about", botRules)).toBe(true);

    // Invalid syntax does not crash parser
    const malformed = `
      NotAValidDirective: /foo
      User-agent:
      Disallow:   
      :::garbage:::
      Disallow: /secret
    `;
    const malformedRules = parseRobotsTxt(malformed);
    expect(isUrlAllowedByRobots("https://example.com/open", malformedRules)).toBe(true);
  });

  it("handles robots.txt 404, 403, 5xx, and timeout responses safely in CrawlOrchestrator", async () => {
    const { CrawlOrchestrator } = await import("../supabase/functions/analyze-seo/crawlOrchestrator");
    const orchestrator = new CrawlOrchestrator("https://example.supabase.co", "service-key");

    const fetchMock = vi.fn()
      // 404 -> missing (allow crawl)
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      // 403 -> forbidden (fail-safe abort)
      .mockResolvedValueOnce(new Response("Forbidden", { status: 403 }))
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      // 500 -> unreachable (fail-safe abort)
      .mockResolvedValueOnce(new Response("Server Error", { status: 500 }))
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }))
      // Network timeout/error -> unreachable (fail-safe abort)
      .mockRejectedValueOnce(new DOMException("The operation timed out", "TimeoutError"))
      .mockResolvedValueOnce(new Response("Not Found", { status: 404 }));

    vi.stubGlobal("fetch", fetchMock);

    const res404 = await orchestrator.checkRobotsAndSitemap("https://93.184.216.34/");
    expect(res404.robotsStatus).toBe("missing");
    expect(res404.robotsTxtExists).toBe(false);

    const res403 = await orchestrator.checkRobotsAndSitemap("https://93.184.216.34/");
    expect(res403.robotsStatus).toBe("forbidden");

    const res500 = await orchestrator.checkRobotsAndSitemap("https://93.184.216.34/");
    expect(res500.robotsStatus).toBe("unreachable");

    const resTimeout = await orchestrator.checkRobotsAndSitemap("https://93.184.216.34/");
    expect(resTimeout.robotsStatus).toBe("unreachable");
  });

  it("aborts runSiteWideCrawl when initial seed URL is disallowed by robots.txt", async () => {
    const { CrawlOrchestrator } = await import("../supabase/functions/analyze-seo/crawlOrchestrator");
    const orchestrator = new CrawlOrchestrator("https://example.supabase.co", "service-key") as any;

    const jobUpdates: any[] = [];
    orchestrator.supabase = {
      from: vi.fn((table: string) => ({
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            single: vi.fn().mockResolvedValue({
              data: { crawled_pages: 0, total_word_count: 0, status: "pending" },
              error: null,
            }),
          })),
        })),
        upsert: vi.fn().mockResolvedValue({ error: null }),
        update: vi.fn((payload: any) => {
          if (table === "crawl_jobs") jobUpdates.push(payload);
          return { eq: vi.fn().mockResolvedValue({ error: null }) };
        }),
      })),
    };

    vi.spyOn(orchestrator, "checkRobotsAndSitemap").mockResolvedValue({
      robotsTxtExists: true,
      robotsTxtContent: "User-agent: SentinelQABot\nDisallow: /private",
      robotsStatus: "ok",
      sitemapExists: false,
      sitemapUrl: null,
    });

    const nextPendingSpy = vi.spyOn(orchestrator.queueScheduler, "nextPending");
    await orchestrator.runSiteWideCrawl("job-1", "https://93.184.216.34/private/page", 10);
    expect(jobUpdates.some((u) => u.status === "failed")).toBe(true);
    expect(nextPendingSpy).not.toHaveBeenCalled();
  });

  it("blocks private IPs, IPv4-mapped IPv6, CGNAT, and restricted local hostnames", async () => {
    expect(isPrivateIp("127.0.0.1")).toBe(true);
    expect(isPrivateIp("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateIp("100.64.0.1")).toBe(true);
    expect(isPrivateIp("169.254.169.254")).toBe(true);
    expect(isPrivateIp("0.0.0.0")).toBe(true);
    expect(isPrivateIp("93.184.216.34")).toBe(false);

    expect((await validateUrlSafe("http://localhost:3000")).safe).toBe(false);
    expect((await validateUrlSafe("http://metadata.internal/latest")).safe).toBe(false);
    expect((await validateUrlSafe("file:///etc/passwd")).safe).toBe(false);
  });

  it("sends CRAWLER_USER_AGENT and rejects non-HTML, declared >5MB, missing Content-Length >5MB, and incorrect Content-Length >5MB while cancelling the stream", async () => {
    const renderer = new HTTPRenderer();

    // 1. Non-HTML content type rejected
    const nonHtmlFetch = vi.fn(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    vi.stubGlobal("fetch", nonHtmlFetch);

    await expect(renderer.render("https://93.184.216.34/data.json")).rejects.toThrow(
      /Unsupported content type/i,
    );
    expect(nonHtmlFetch.mock.calls[0]?.[1]?.headers).toMatchObject({
      "User-Agent": CRAWLER_USER_AGENT,
    });

    // 2. Declared Content-Length > 5MB rejected before streaming
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        new Response("<html><body>small</body></html>", {
          status: 200,
          headers: {
            "content-type": "text/html",
            "content-length": String(6 * 1024 * 1024),
          },
        }),
      ),
    );

    await expect(renderer.render("https://93.184.216.34/huge.html")).rejects.toThrow(
      /5 MB HTML size limit/i,
    );

    // 3. Missing Content-Length with streamed > 5MB cancels stream
    let cancelCalledMissing = false;
    const chunk = new Uint8Array(2 * 1024 * 1024); // 2 MB
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        let pulls = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls++;
            if (pulls <= 4) {
              controller.enqueue(chunk);
            } else {
              controller.close();
            }
          },
          cancel() {
            cancelCalledMissing = true;
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { "content-type": "text/html" },
        });
      }),
    );

    await expect(renderer.render("https://93.184.216.34/stream-huge.html")).rejects.toThrow(
      /5 MB HTML size limit/i,
    );
    expect(cancelCalledMissing).toBe(true);

    // 4. Incorrect small Content-Length ("100") with streamed > 5MB still aborts & cancels stream
    let cancelCalledIncorrect = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        let pulls = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            pulls++;
            if (pulls <= 4) {
              controller.enqueue(chunk);
            } else {
              controller.close();
            }
          },
          cancel() {
            cancelCalledIncorrect = true;
          },
        });
        return new Response(stream, {
          status: 200,
          headers: {
            "content-type": "text/html",
            "content-length": "100",
          },
        });
      }),
    );

    await expect(renderer.render("https://93.184.216.34/spoofed-cl.html")).rejects.toThrow(
      /5 MB HTML size limit/i,
    );
    expect(cancelCalledIncorrect).toBe(true);
  });

  it("handles concurrent rate-limit checks and RPC failure fallback cleanly", async () => {
    const testIp = `test-ip-${Date.now()}`;
    for (let i = 0; i < 30; i++) {
      expect(isRateLimited(testIp)).toBe(false);
    }
    expect(isRateLimited(testIp)).toBe(true);

    // Concurrent RPC checks: first returns false (allowed), second returns true (limited)
    let callIdx = 0;
    const fetchMock = vi.fn(async () => {
      callIdx += 1;
      return new Response(JSON.stringify(callIdx > 1), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    });
    vi.stubGlobal("fetch", fetchMock);

    const [r1, r2] = await Promise.all([
      checkPersistentRateLimit("1.2.3.4", "https://example.supabase.co", "service-key"),
      checkPersistentRateLimit("1.2.3.4", "https://example.supabase.co", "service-key"),
    ]);
    expect(r1.limited).toBe(false);
    expect(r1.persistent).toBe(true);
    expect(r2.limited).toBe(true);
    expect(r2.persistent).toBe(true);

    // RPC failure triggers in-memory fallback with fallbackUsed: true
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal("fetch", vi.fn(async () => new Response("Internal Error", { status: 500 })));
    const fallbackRes = await checkPersistentRateLimit(
      `fallback-${Date.now()}`,
      "https://example.supabase.co",
      "service-key",
    );
    expect(fallbackRes.limited).toBe(false);
    expect(fallbackRes.persistent).toBe(false);
    expect(fallbackRes.fallbackUsed).toBe(true);
    expect(warnSpy).toHaveBeenCalled();
  });

  it("verifies SQL migrations for rate_limits hardening, partial unique crawl_jobs index, and stale job expiration", () => {
    const baseMigration = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20261226000000_create_rate_limits_table.sql"),
      "utf8",
    );
    expect(baseMigration).toContain("ALTER TABLE rate_limits ENABLE ROW LEVEL SECURITY;");
    expect(baseMigration).toContain("REVOKE ALL ON TABLE rate_limits FROM anon, authenticated;");
    expect(baseMigration).toContain("GRANT EXECUTE ON FUNCTION check_rate_limit(text, integer, integer) TO service_role;");

    const hardeningMigration = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20261226010000_harden_rate_limits_and_crawl_jobs.sql"),
      "utf8",
    );
    expect(hardeningMigration).toContain("SET search_path = public, pg_temp");
    expect(hardeningMigration).toContain("p_limit < 1");
    expect(hardeningMigration).toContain("p_max_age_minutes < 5");
    expect(hardeningMigration).toContain("auth.role() = 'service_role' OR user_id = auth.uid()");
    expect(hardeningMigration).toContain("ROW_NUMBER() OVER (PARTITION BY project_id");
    expect(hardeningMigration).toContain("idx_crawl_jobs_one_active_per_project");
    expect(hardeningMigration).toContain("CREATE OR REPLACE FUNCTION public.expire_stale_crawl_jobs");
    expect(hardeningMigration).toContain("GRANT EXECUTE ON FUNCTION public.check_rate_limit(text, integer, integer) TO service_role;");
  });
});
