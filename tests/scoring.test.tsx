import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect } from "vitest";
import type { ParsedPage, WebsiteAudit } from "../src/types";
import { computeQualityScores as frontendComputeScores } from "../src/lib/normalization";
import { analyzePage } from "../src/lib/analyzer";
import { computeQualityScores as backendComputeScores } from "../supabase/functions/analyze-seo/scoreCalculator";
import { AuditDetailsReport } from "../src/components/AuditDetailsReport";

function makeBasePage(overrides: Partial<ParsedPage> = {}): ParsedPage {
  const prose = Array.from({ length: 100 }, () => "Fast web pages work well for all users today.").join(" ");
  return {
    url: "https://example.com",
    finalUrl: "https://example.com/",
    title: "SentinelQA Website Quality & Launch Platform",
    metaDescription: "Run unified audits for SEO tags, security headers, accessibility compliance, and performance before launching client websites.",
    metaKeywords: null,
    canonical: "https://example.com/",
    ogTags: { "og:title": "SentinelQA", "og:description": "Launch QA", "og:image": "https://example.com/og.png" },
    twitterTags: { "twitter:card": "summary_large_image" },
    robots: "index, follow",
    viewport: "width=device-width, initial-scale=1.0",
    charset: "UTF-8",
    lang: "en",
    headings: [
      { level: 1, text: "Main Heading" },
      { level: 2, text: "Subheading One" },
      { level: 2, text: "Subheading Two" },
    ],
    paragraphs: [prose],
    images: [{ src: "https://example.com/a.png", alt: "Product preview", hasAlt: true }],
    links: { internal: 5, external: 2, total: 7 },
    bodyText: prose,
    visibleText: prose,
    wordCount: 720,
    rawHtmlLength: 24000,
    statusCode: 200,
    contentType: "text/html; charset=utf-8",
    error: null,
    isClientRendered: false,
    renderNote: null,
    responseTimeMs: 180,
    loadTimeMs: 420,
    robotsTxtExists: true,
    robotsTxtContent: "User-agent: *\nAllow: /",
    sitemapExists: true,
    sitemapUrl: "https://example.com/sitemap.xml",
    hasJsonLd: true,
    hasMicrodata: false,
    hreflangTags: [],
    redirectChain: ["https://example.com/"],
    securityHeaders: {
      hasCsp: true,
      hasHsts: true,
      hasXFrame: true,
      hasXContentType: true,
      cspHeader: "default-src 'self'",
      hstsHeader: "max-age=31536000",
      xFrameHeader: "SAMEORIGIN",
      xContentTypeHeader: "nosniff",
    },
    accessibilityFlags: {
      hasLang: true,
      langValue: "en",
      hasHeadingSequenceViolation: false,
      imagesMissingAltCount: 0,
      totalImagesCount: 1,
      missingFormLabelsCount: 0,
      emptyButtonsCount: 0,
      emptyLinksCount: 0,
      zoomDisabled: false,
      iframeMissingTitle: false,
      nonSemanticLandmarks: false,
    },
    performanceDetails: {
      lcp: 950,
      cls: 0.02,
      fcp: 650,
      tbt: 40,
      speedIndex: 1100,
    },
    ...overrides,
  };
}

describe("Phase 5B Canonical Scoring & Confidence Engine", () => {
  it("scores 100 across all categories when all checks pass", () => {
    const page = makeBasePage();
    const res = backendComputeScores(page);

    expect(res.seo_score).toBe(100);
    expect(res.accessibility_score).toBe(100);
    expect(res.security_score).toBe(100);
    expect(res.content_score).toBe(100);
    expect(res.performance_score).toBe(100);
    expect(res.overall_score).toBe(100);
    expect(res.confidence.score).toBe(100);
    expect(res.confidence.label).toBe("High");
    expect(res.scoringMetadata.performanceIncluded).toBe(true);
    expect(res.scoringMetadata.categoriesEvaluated).toBe(5);
  });

  it("allows a true 0 score with no artificial minimum floor when all checks fail", () => {
    const failingPage = makeBasePage({
      title: null,
      metaDescription: null,
      canonical: null,
      viewport: null,
      lang: null,
      ogTags: {},
      headings: [],
      images: [{ src: "a.png", alt: "", hasAlt: false }],
      paragraphs: [],
      bodyText: "",
      visibleText: "",
      wordCount: 0,
      responseTimeMs: 0,
      loadTimeMs: 0,
      performanceDetails: null,
      securityHeaders: {
        hasCsp: false,
        hasHsts: false,
        hasXFrame: false,
        hasXContentType: false,
        cspHeader: null,
        hstsHeader: null,
        xFrameHeader: null,
        xContentTypeHeader: null,
      },
      accessibilityFlags: {
        hasLang: false,
        langValue: null,
        hasHeadingSequenceViolation: true,
        imagesMissingAltCount: 1,
        totalImagesCount: 1,
        missingFormLabelsCount: 3,
        emptyButtonsCount: 0,
        emptyLinksCount: 0,
        zoomDisabled: true,
        iframeMissingTitle: false,
        nonSemanticLandmarks: false,
      },
    });

    const res = backendComputeScores(failingPage);
    expect(res.seo_score).toBe(0);
    expect(res.accessibility_score).toBe(0);
    expect(res.security_score).toBe(0);
    expect(res.content_score).toBe(0);
    expect(res.performance_score).toBeNull();
    expect(res.overall_score).toBe(0);
  });

  it("excludes missing performance data from overall score using documented 4-pillar weights", () => {
    const page = makeBasePage({
      responseTimeMs: 0,
      loadTimeMs: 0,
      performanceDetails: null,
    });
    const res = backendComputeScores(page);

    expect(res.performance_score).toBeNull();
    expect(res.scoringMetadata.performanceIncluded).toBe(false);
    expect(res.scoringMetadata.categoriesEvaluated).toBe(4);
    expect(res.overall_score).toBe(100);
    const perfCheck = res.breakdown.find((c) => c.id === "perf_unavailable");
    expect(perfCheck?.status).toBe("unsupported");
    expect(perfCheck?.maxScore).toBe(0);
  });

  it("marks zero-image and zero-text checks as unsupported instead of passed", () => {
    const page = makeBasePage({
      images: [],
      paragraphs: [],
      bodyText: "",
      visibleText: "",
      wordCount: 0,
      accessibilityFlags: {
        hasLang: true,
        langValue: "en",
        hasHeadingSequenceViolation: false,
        imagesMissingAltCount: 0,
        totalImagesCount: 0,
        missingFormLabelsCount: 0,
        emptyButtonsCount: 0,
        emptyLinksCount: 0,
        zoomDisabled: false,
        iframeMissingTitle: false,
        nonSemanticLandmarks: false,
      },
    });
    const res = backendComputeScores(page);

    const imgCheck = res.breakdown.find((c) => c.id === "a11y_image_alt");
    const readCheck = res.breakdown.find((c) => c.id === "content_readability");
    expect(imgCheck?.status).toBe("unsupported");
    expect(imgCheck?.maxScore).toBe(0);
    expect(imgCheck?.unsupportedReason).toBeTruthy();
    expect(readCheck?.status).toBe("unsupported");
    expect(readCheck?.maxScore).toBe(0);
    expect(res.scoringMetadata.unsupportedChecksCount).toBeGreaterThanOrEqual(2);
  });

  it("lowers confidence and adds explicit scope limitation for client-rendered SPA pages", () => {
    const spaPage = makeBasePage({
      isClientRendered: true,
      wordCount: 12,
      visibleText: "Loading app",
      bodyText: "Loading app",
      paragraphs: ["Loading app"],
      rawHtmlLength: 800,
    });

    const res = backendComputeScores(spaPage);
    expect(res.confidence.score).toBeLessThan(50);
    expect(res.confidence.label).toBe("Low");
    expect(res.confidence.scopeNote).toContain("Static HTML analysis only");
  });

  it("lowers confidence for partial audits and low-content / incomplete evidence", () => {
    const full = backendComputeScores(makeBasePage());
    const lowContent = backendComputeScores(makeBasePage({ wordCount: 40, visibleText: "Short text only.", bodyText: "Short text only." }));
    const partial = backendComputeScores(makeBasePage(), { isPartialAudit: true });
    const badHttp = backendComputeScores(makeBasePage({ statusCode: 500, contentType: "application/json" }));

    expect(lowContent.confidence.score).toBeLessThan(full.confidence.score);
    expect(partial.confidence.score).toBeLessThan(full.confidence.score);
    expect(badHttp.confidence.score).toBeLessThan(lowContent.confidence.score);
  });

  it("produces identical scores across frontend normalization, analyzer, and backend scoreCalculator", () => {
    const page = makeBasePage({
      title: "Short",
      metaDescription: null,
      securityHeaders: {
        hasCsp: true,
        hasHsts: false,
        hasXFrame: true,
        hasXContentType: false,
        cspHeader: "default-src 'self'",
        hstsHeader: null,
        xFrameHeader: "DENY",
        xContentTypeHeader: null,
      },
      performanceDetails: null,
      responseTimeMs: 900,
      loadTimeMs: 1800,
    });

    const fe = frontendComputeScores(page);
    const be = backendComputeScores(page);
    const analyzed = analyzePage(page);

    expect(fe.overall_score).toBe(be.overall_score);
    expect(fe.seo_score).toBe(be.seo_score);
    expect(analyzed.seoScore).toBe(be.seo_score);
    expect(fe.accessibility_score).toBe(be.accessibility_score);
    expect(fe.security_score).toBe(be.security_score);
    expect(fe.content_score).toBe(be.content_score);
    expect(fe.performance_score).toBe(be.performance_score);
    expect(fe.confidence.score).toBe(be.confidence.score);
  });

  it("renders calculated confidence, SPA warning, excluded performance, and N/A unsupported checks in AuditDetailsReport", () => {
    const spaPage = makeBasePage({
      isClientRendered: true,
      wordCount: 15,
      visibleText: "Loading",
      bodyText: "Loading",
      paragraphs: ["Loading"],
      images: [],
      responseTimeMs: 0,
      loadTimeMs: 0,
      performanceDetails: null,
      accessibilityFlags: {
        hasLang: true,
        langValue: "en",
        hasHeadingSequenceViolation: false,
        imagesMissingAltCount: 0,
        totalImagesCount: 0,
        missingFormLabelsCount: 0,
        emptyButtonsCount: 0,
        emptyLinksCount: 0,
        zoomDisabled: false,
        iframeMissingTitle: false,
        nonSemanticLandmarks: false,
      },
    });
    const scores = frontendComputeScores(spaPage);
    const audit: WebsiteAudit = {
      id: "demo-audit-id",
      project_id: null,
      user_id: null,
      url: spaPage.finalUrl,
      overall_score: scores.overall_score,
      seo_score: scores.seo_score,
      accessibility_score: scores.accessibility_score,
      security_score: scores.security_score,
      content_score: scores.content_score,
      performance_score: scores.performance_score,
      audit_data: {
        parsed: spaPage,
        wordFrequency: {},
        topKeywords: [],
        bigrams: [],
        trigrams: [],
        breakdown: scores.breakdown,
        confidence: scores.confidence,
        scoringMetadata: scores.scoringMetadata,
        securityHeaders: spaPage.securityHeaders,
        accessibilityFlags: spaPage.accessibilityFlags,
      },
      insights: { strengths: [], weaknesses: [], recommendations: [] },
      created_at: new Date().toISOString(),
    };

    render(<AuditDetailsReport audit={audit} onBack={() => {}} />);

    expect(screen.getByText(new RegExp(`Confidence: ${scores.confidence.score}%`))).toBeInTheDocument();
    expect(screen.getByText(/Static HTML analysis only — JavaScript-rendered content was not evaluated/i)).toBeInTheDocument();
    expect(screen.getByText(/Performance excluded \(4\/5 pillars\)/i)).toBeInTheDocument();
    expect(screen.getByText("Diagnostic Only")).toBeInTheDocument();
    expect(screen.getAllByText("N/A").length).toBeGreaterThan(0);
  });

  it("displays N/A for categories with zero supported checks and distinguishes HTTP-timing fallback from PSI", () => {
    const page = makeBasePage({
      performanceDetails: null,
      responseTimeMs: 320,
      loadTimeMs: 640,
    });
    const scores = backendComputeScores(page);
    const audit: WebsiteAudit = {
      id: "http-fallback-audit",
      project_id: null,
      user_id: null,
      url: page.finalUrl,
      overall_score: scores.overall_score,
      seo_score: scores.seo_score,
      accessibility_score: scores.accessibility_score,
      security_score: 0,
      content_score: scores.content_score,
      performance_score: scores.performance_score,
      audit_data: {
        parsed: page,
        wordFrequency: {},
        topKeywords: [],
        bigrams: [],
        trigrams: [],
        breakdown: scores.breakdown,
        confidence: scores.confidence,
        scoringMetadata: {
          ...scores.scoringMetadata,
          categoryAvailability: {
            ...scores.scoringMetadata.categoryAvailability,
            Security: false,
          },
        },
        securityHeaders: page.securityHeaders,
        accessibilityFlags: page.accessibilityFlags,
      },
      insights: { strengths: [], weaknesses: [], recommendations: [] },
      created_at: new Date().toISOString(),
    };

    render(<AuditDetailsReport audit={audit} onBack={() => {}} />);

    // Security had categoryAvailability.Security === false, so its card shows N/A
    const securityButton = screen.getByRole("button", { name: /Security Headers/i });
    expect(securityButton.textContent).toContain("N/A");

    // Click Performance tab and verify HTTP Crawl Timings Only banner is shown (not PSI)
    fireEvent.click(screen.getByRole("button", { name: /Performance/i }));
    expect(screen.getByText(/Source: HTTP Crawl Timings Only \(PSI Unavailable\)/i)).toBeInTheDocument();
  });
});
