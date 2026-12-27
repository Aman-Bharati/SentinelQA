import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.39.8";
import { checkPersistentRateLimit, normalizeUrl, validateUrlSafe } from "./securityGateway.ts";
import { CrawlDecisionEngine } from "./crawlDecision.ts";
import { RenderingManager } from "./renderingManager.ts";
import { DOMParserWrapper } from "./parser.ts";
import { FeatureExtractionEngine, ExtractionContext, UnifiedFeatureModel } from "./featureExtraction.ts";
import { PerformanceManager } from "./performanceManager.ts";
import { CrawlOrchestrator } from "./crawlOrchestrator.ts";
import { ParsedPage, AnalyzeRequest } from "./types.ts";
import { KeywordAnalyzer } from "./keywordAnalyzer.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

async function authorizeJobRequest(
  req: Request,
  supabaseUrl: string,
  serviceRoleKey: string,
  allowServiceRole: boolean,
): Promise<{ ok: true; userId: string | null; isServiceRole: boolean } | { ok: false; status: number; error: string }> {
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const token = match ? match[1].trim() : "";

  if (!token) {
    return { ok: false, status: 401, error: "Authentication required." };
  }

  if (allowServiceRole && token === serviceRoleKey) {
    return { ok: true, userId: null, isServiceRole: true };
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
  const { data, error } = await supabaseAdmin.auth.getUser(token);
  if (error || !data?.user) {
    return { ok: false, status: 401, error: "Invalid or expired authentication token." };
  }

  return { ok: true, userId: data.user.id, isServiceRole: false };
}

const renderer = new RenderingManager();
const featureExtractor = new FeatureExtractionEngine();
const perfManager = new PerformanceManager();

function mapFeaturesToParsedPage(features: UnifiedFeatureModel, context: ExtractionContext & { isClientRendered: boolean; renderNote: string | null; rawHtmlLength: number }): ParsedPage {
  return {
    url: features.url,
    finalUrl: features.finalUrl,
    title: features.metadata.title,
    metaDescription: features.metadata.metaDescription,
    metaKeywords: features.metadata.metaKeywords,
    canonical: features.metadata.canonical,
    ogTags: features.metadata.ogTags,
    twitterTags: features.metadata.twitterTags,
    robots: features.metadata.robots,
    viewport: features.metadata.viewport,
    charset: features.metadata.charset,
    lang: features.metadata.lang,
    headings: features.headings.list,
    paragraphs: features.paragraphs.list,
    images: features.images.list,
    links: features.links.counts,
    bodyText: features.paragraphs.bodyText,
    visibleText: features.paragraphs.visibleText,
    wordCount: features.paragraphs.wordCount,
    rawHtmlLength: context.rawHtmlLength,
    statusCode: context.statusCode,
    contentType: context.contentType,
    error: null,
    isClientRendered: context.isClientRendered,
    renderNote: context.renderNote,
    responseTimeMs: context.responseTimeMs,
    loadTimeMs: context.loadTimeMs,
    robotsTxtExists: context.robotsTxtExists,
    robotsTxtContent: context.robotsTxtContent,
    sitemapExists: context.sitemapExists,
    sitemapUrl: context.sitemapUrl,
    hasJsonLd: features.schema.hasJsonLd,
    hasMicrodata: features.schema.hasMicrodata,
    hreflangTags: features.metadata.hreflangTags,
    redirectChain: context.redirectChain,
    securityHeaders: {
      hasCsp: features.security.hasCsp,
      hasHsts: features.security.hasHsts,
      hasXFrame: features.security.hasXFrame,
      hasXContentType: features.security.hasXContentType,
      cspHeader: features.security.cspHeader,
      hstsHeader: features.security.hstsHeader,
      xFrameHeader: features.security.xFrameHeader,
      xContentTypeHeader: features.security.xContentTypeHeader,
    },
    accessibilityFlags: {
      hasLang: features.metadata.lang !== null && features.metadata.lang.trim().length > 0,
      langValue: features.metadata.lang,
      hasHeadingSequenceViolation: features.headings.hasHeadingSequenceViolation,
      imagesMissingAltCount: features.images.imagesMissingAltCount,
      totalImagesCount: features.images.totalImagesCount,
      missingFormLabelsCount: features.accessibility.missingFormLabelsCount,
      emptyButtonsCount: features.accessibility.emptyButtonsCount,
      emptyLinksCount: features.accessibility.emptyLinksCount,
      zoomDisabled: features.accessibility.zoomDisabled,
      iframeMissingTitle: features.accessibility.iframeMissingTitle,
      nonSemanticLandmarks: features.navigation.nonSemanticLandmarks,
    },
    securityDetails: {
      referrerPolicy: features.security.referrerPolicy,
      permissionsPolicy: features.security.permissionsPolicy,
      hasSecurityTxt: features.security.hasSecurityTxt,
      hasMixedContent: features.security.hasMixedContent,
      mixedContentUrls: features.security.mixedContentUrls,
      hasDirectoryListing: features.security.hasDirectoryListing,
      sriScore: features.security.sriScore,
      sriMissingUrls: features.security.sriMissingUrls,
      certificateValid: context.certificateValid,
      certificateError: context.certificateError,
      cookies: features.security.cookies,
    },
    performanceDetails: features.performance,
  };
}

// -------------------------------------------------------------
// Deno Edge HTTP serve coordinator
// -------------------------------------------------------------
// @ts-ignore
Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  if (req.method !== "POST") {
    return new Response(
      JSON.stringify({ error: "Method not allowed. Use POST." }),
      { status: 405, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }

  const clientIp = req.headers.get("cf-connecting-ip") ||
    req.headers.get("x-real-ip") ||
    req.headers.get("x-forwarded-for")?.split(",")[0].trim() ||
    "unknown-client";

  // @ts-ignore
  const envSupabaseUrl = typeof Deno !== "undefined" ? Deno.env.get("SUPABASE_URL") : undefined;
  // @ts-ignore
  const envServiceKey = typeof Deno !== "undefined" ? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") : undefined;
  const authHeaderRaw = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const isInternalServiceCall = Boolean(envServiceKey && authHeaderRaw === `Bearer ${envServiceKey}`);

  if (!isInternalServiceCall) {
    const rateCheck = await checkPersistentRateLimit(clientIp, envSupabaseUrl, envServiceKey);
    if (rateCheck.limited) {
      return new Response(
        JSON.stringify({
          error: "Too many crawl requests from this IP. Please wait a minute before trying again.",
          rateLimitMode: rateCheck.persistent ? "persistent" : "in_memory_fallback",
        }),
        {
          status: 429,
          headers: {
            ...corsHeaders,
            "Content-Type": "application/json",
            "X-RateLimit-Mode": rateCheck.persistent ? "persistent" : "in_memory_fallback",
          },
        }
      );
    }
  }

  const urlObj = new URL(req.url);
  if (urlObj.pathname.endsWith("/analyze-keyword")) {
    try {
      // @ts-ignore
      const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
      // @ts-ignore
      const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
      const auth = await authorizeJobRequest(req, supabaseUrl, serviceRoleKey, false);
      if (!auth.ok) {
        return new Response(
          JSON.stringify({ error: auth.error }),
          { status: auth.status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const body = await req.json();
      const { jobId } = body;

      if (!jobId) {
        return new Response(
          JSON.stringify({ error: "jobId is required." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
      const { data: jobRow, error: jobLookupErr } = await supabaseAdmin
        .from("keyword_analysis_jobs")
        .select("id, keyword_targets!inner(user_id)")
        .eq("id", jobId)
        .maybeSingle();

      if (jobLookupErr || !jobRow) {
        return new Response(
          JSON.stringify({ error: "Keyword analysis job not found." }),
          { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const ownerId = (jobRow as { keyword_targets?: { user_id?: string } }).keyword_targets?.user_id;
      if (ownerId !== auth.userId) {
        return new Response(
          JSON.stringify({ error: "Forbidden: you do not own this keyword job." }),
          { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      const analyzer = new KeywordAnalyzer(supabaseUrl, serviceRoleKey);

      // @ts-ignore
      EdgeRuntime.waitUntil(analyzer.runAnalysis(jobId));

      return new Response(
        JSON.stringify({
          success: true,
          message: "Keyword analysis execution enqueued in background.",
          jobId,
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : "Unknown error";
      return new Response(
        JSON.stringify({ error: message }),
        { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }
  }

  try {
    const body = await req.json() as AnalyzeRequest;
    const { url: rawUrl, siteWide, jobId } = body;

    if (!rawUrl || typeof rawUrl !== "string") {
      return new Response(
        JSON.stringify({ error: "URL is required." }),
        { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    const url = normalizeUrl(rawUrl);

    // Initial SSRF protection scan
    const safeCheck = await validateUrlSafe(url);
    if (!safeCheck.safe) {
      return new Response(
        JSON.stringify({ error: safeCheck.error || "Blocked URL (SSRF prevention)" }),
        { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
      );
    }

    if (siteWide) {
      if (!jobId) {
        return new Response(
          JSON.stringify({ error: "jobId is required for site-wide crawls." }),
          { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
        );
      }

      // @ts-ignore
      const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
      // @ts-ignore
      const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
      const auth = await authorizeJobRequest(req, supabaseUrl, serviceRoleKey, true);
      if (!auth.ok) {
        return new Response(
          JSON.stringify({ error: auth.error }),
          { status: auth.status, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
      }

      if (!auth.isServiceRole) {
        const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
        const { data: crawlJob, error: crawlJobErr } = await supabaseAdmin
          .from("crawl_jobs")
          .select("user_id, project_id, status")
          .eq("id", jobId)
          .maybeSingle();

        if (crawlJobErr) {
          console.error("[analyze-seo] crawl_jobs lookup error:", crawlJobErr);
          return new Response(
            JSON.stringify({ error: `Failed to load crawl job: ${crawlJobErr.message}` }),
            { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }

        if (!crawlJob) {
          return new Response(
            JSON.stringify({ error: "Crawl job not found." }),
            { status: 404, headers: { ...corsHeaders, "Content-Type": "application/json" } },
          );
        }

        if (crawlJob.user_id !== auth.userId) {
          return new Response(
            JSON.stringify({ error: "Forbidden: you do not own this crawl job." }),
            { status: 403, headers: { ...corsHeaders, "Content-Type": "application/json" } },
        );
        }

        if (crawlJob.project_id && crawlJob.status === "pending") {
          await supabaseAdmin.rpc("expire_stale_crawl_jobs", {
            p_project_id: crawlJob.project_id,
            p_max_age_minutes: 10,
          });
          const { data: activeSiblings } = await supabaseAdmin
            .from("crawl_jobs")
            .select("id")
            .eq("project_id", crawlJob.project_id)
            .in("status", ["pending", "crawling"])
            .neq("id", jobId)
            .limit(1);

          if (activeSiblings && activeSiblings.length > 0) {
            return new Response(
              JSON.stringify({ error: "Another site-wide crawl is already active for this project." }),
              { status: 409, headers: { ...corsHeaders, "Content-Type": "application/json" } },
            );
          }
        }
      }

      // Instantiate orchestrator and queue background loop
      const orchestrator = new CrawlOrchestrator(supabaseUrl, serviceRoleKey);
      // @ts-ignore
      EdgeRuntime.waitUntil(orchestrator.runSiteWideCrawl(jobId, url));

      return new Response(
        JSON.stringify({ message: "Site-wide crawl started successfully.", jobId }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // 1. Fetch static page first
    const renderRes = await renderer.render(url, { usePlaywright: false });

    // 2. Evaluate rendering confidence score
    const decision = CrawlDecisionEngine.evaluate(renderRes.html);

    // 3. Fallback to JS rendering provider if confidence is low
    let finalRenderRes = renderRes;
    if (decision.isClientRendered && renderRes.certificateValid !== false) {
      console.log(`[Entry] Low render confidence (${decision.confidenceScore}). Triggering browser fallback rendering...`);
      try {
        finalRenderRes = await renderer.render(url, { usePlaywright: true });
      } catch (err) {
        console.error(`[Entry] Browser fallback rendering failed:`, err);
      }
    }

    // 4. Instantiate Crawl Orchestrator client-helper context to run metadata checks
    // @ts-ignore
    const helperOrch = new CrawlOrchestrator(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const [robotsSitemap, redirectChain, hasSecurityTxt, psiMetrics] = await Promise.all([
      helperOrch.checkRobotsAndSitemap(finalRenderRes.finalUrl),
      helperOrch.traceRedirects(url),
      helperOrch.checkSecurityTxt(finalRenderRes.finalUrl),
      // @ts-ignore
      perfManager.providers.find(p => p.id === "google-psi")!.getMetrics(url, { apiKey: Deno.env.get("PAGESPEED_API_KEY") || null }),
    ]);

    const document = DOMParserWrapper.parse(finalRenderRes.html);

    // 5. Build context
    const context: ExtractionContext = {
      url,
      finalUrl: finalRenderRes.finalUrl,
      statusCode: finalRenderRes.statusCode,
      contentType: finalRenderRes.contentType,
      headers: finalRenderRes.headers,
      responseTimeMs: finalRenderRes.responseTimeMs,
      loadTimeMs: finalRenderRes.loadTimeMs,
      certificateValid: finalRenderRes.certificateValid,
      certificateError: finalRenderRes.certificateError,
      setCookieHeader: finalRenderRes.setCookieHeader,
      hasSecurityTxt,
      robotsTxtExists: robotsSitemap.robotsTxtExists,
      robotsTxtContent: robotsSitemap.robotsTxtContent,
      sitemapExists: robotsSitemap.sitemapExists,
      sitemapUrl: robotsSitemap.sitemapUrl,
      redirectChain,
      psiMetrics: psiMetrics as any,
    };

    // 6. Extractor pipeline
    const features = featureExtractor.extract(document, context);

    // 7. Resolve performance providers timings
    const resolvedPerf = await perfManager.resolveMetrics(url, {
      responseTimeMs: finalRenderRes.responseTimeMs,
      loadTimeMs: finalRenderRes.loadTimeMs,
      browserTimings: null,
      // @ts-ignore
      apiKey: Deno.env.get("PAGESPEED_API_KEY") || null,
      psiMetrics,
    });
    features.performance = resolvedPerf;

    // 8. Map to legacy client contract payload format
    const parsedPage = mapFeaturesToParsedPage(features, {
      ...context,
      isClientRendered: decision.isClientRendered,
      renderNote: decision.note,
      rawHtmlLength: finalRenderRes.html.length,
    });

    return new Response(
      JSON.stringify(parsedPage),
      { headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error occurred";
    return new Response(
      JSON.stringify({ error: message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } },
    );
  }
});
