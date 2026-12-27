import fs from "node:fs";
import path from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import type { WebsiteAudit, ParsedPage } from "../src/types";
import { compareAudits, resolveStableCheckId } from "../src/lib/analysis/historyDiff";
import { generateComparisonReportHtml } from "../src/lib/reportGenerator";
import { HistoryRegressionPanel } from "../src/components/HistoryRegressionPanel";
import { ExportModal } from "../src/components/ExportModal";

function makeParsed(overrides: Partial<ParsedPage> = {}): ParsedPage {
  return {
    url: "https://example.com/",
    finalUrl: "https://example.com/",
    title: "Example Site",
    metaDescription: "A clean example site description for testing.",
    metaKeywords: null,
    canonical: "https://example.com/",
    ogTags: { title: "Example Site", description: "Desc", image: "https://example.com/og.png" },
    twitterTags: {},
    robots: "index, follow",
    viewport: "width=device-width, initial-scale=1",
    charset: "utf-8",
    lang: "en",
    headings: [{ level: 1, text: "Main Heading" }],
    paragraphs: ["Sample paragraph content."],
    images: [],
    links: { internal: 5, external: 1, broken: 0, internalUrls: [] },
    bodyText: "Sample paragraph content.",
    visibleText: "Sample paragraph content.",
    wordCount: 250,
    rawHtmlLength: 12000,
    statusCode: 200,
    contentType: "text/html",
    error: null,
    isClientRendered: false,
    renderNote: null,
    responseTimeMs: 250,
    loadTimeMs: 500,
    robotsTxtExists: true,
    robotsTxtContent: "User-agent: *\nAllow: /",
    sitemapExists: true,
    sitemapUrl: "https://example.com/sitemap.xml",
    hasJsonLd: true,
    hasMicrodata: false,
    hreflangTags: [],
    redirectChain: [],
    securityHeaders: {
      hasCsp: true,
      hasHsts: true,
      hasXFrame: true,
      hasXContentType: true,
      cspHeader: "default-src 'self'",
      hstsHeader: "max-age=31536000",
      xFrameHeader: "DENY",
      xContentTypeHeader: "nosniff",
    },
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
    performanceDetails: null,
    ...overrides,
  };
}

function makeAudit(overrides: Partial<WebsiteAudit> = {}, parsedOverrides: Partial<ParsedPage> = {}): WebsiteAudit {
  const parsed = makeParsed(parsedOverrides);
  const { audit_data: overrideAuditData, ...restOverrides } = overrides;
  return {
    id: "11111111-1111-1111-1111-111111111111",
    project_id: "22222222-2222-2222-2222-222222222222",
    user_id: "33333333-3333-3333-3333-333333333333",
    url: "https://example.com/",
    overall_score: 80,
    seo_score: 85,
    accessibility_score: 80,
    security_score: 75,
    content_score: 80,
    performance_score: 80,
    audit_data: {
      wordFrequency: {},
      topKeywords: [],
      bigrams: [],
      trigrams: [],
      breakdown: [],
      securityHeaders: parsed.securityHeaders,
      accessibilityFlags: parsed.accessibilityFlags,
      ...overrideAuditData,
      parsed,
    },
    insights: { strengths: [], weaknesses: [], recommendations: [] },
    created_at: "2026-12-20T10:00:00.000Z",
    ...restOverrides,
  };
}

describe("Phase 5D Regression Comparison, Client Reporting & Public Sharing", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("classifies new, resolved, persistent, worsened, improved, measurement_variation, and unsupported checks accurately", () => {
    const prev = makeAudit({
      id: "prev-audit",
      audit_data: {
        ...makeAudit().audit_data,
        breakdown: [
          { id: "sec_csp", category: "Security", check: "Content-Security-Policy (CSP)", status: "failed", severity: "high", score: 0, maxScore: 25, impact: "No CSP" },
          { id: "seo_canonical", category: "SEO", check: "Canonical Tag", status: "passed", severity: "info", score: 10, maxScore: 10, impact: "Valid" },
          { id: "a11y_form_labels", category: "Accessibility", check: "Form Input Labels", status: "warning", severity: "medium", score: 10, maxScore: 20, impact: "Missing labels" },
          { id: "seo_meta_description_length", category: "SEO", check: "Meta Description Length", status: "failed", severity: "high", score: 0, maxScore: 10, impact: "Too short" },
          { id: "perf_ttfb", category: "Performance", check: "Time to First Byte (TTFB)", status: "warning", severity: "medium", score: 10, maxScore: 20, measuredValue: "420ms", impact: "Moderate TTFB" },
          { id: "a11y_image_alt", category: "Accessibility", check: "Image Alt Attributes", status: "failed", severity: "high", score: 0, maxScore: 25, impact: "Images missing alt" },
        ],
      },
    });

    const curr = makeAudit({
      id: "curr-audit",
      overall_score: 86,
      created_at: "2026-12-26T10:00:00.000Z",
      audit_data: {
        ...makeAudit().audit_data,
        breakdown: [
          // Resolved
          { id: "sec_csp", category: "Security", check: "Content-Security-Policy (CSP)", status: "passed", severity: "info", score: 25, maxScore: 25, measuredValue: "Present", impact: "Configured" },
          // Worsened (passed -> failed)
          { id: "seo_canonical", category: "SEO", check: "Canonical Tag", status: "failed", severity: "high", score: 0, maxScore: 10, impact: "Canonical missing" },
          // Persistent
          { id: "a11y_form_labels", category: "Accessibility", check: "Form Input Labels", status: "warning", severity: "medium", score: 10, maxScore: 20, impact: "Missing labels" },
          // Improved (failed -> warning)
          { id: "seo_meta_description_length", category: "SEO", check: "Meta Description Length", status: "warning", severity: "low", score: 6, maxScore: 10, impact: "Slightly short" },
          // Measurement variation (420ms -> 480ms, within 200ms tolerance)
          { id: "perf_ttfb", category: "Performance", check: "Time to First Byte (TTFB)", status: "warning", severity: "medium", score: 10, maxScore: 20, measuredValue: "480ms", impact: "Moderate TTFB" },
          // Unsupported in newer audit -> MUST NOT be marked resolved!
          { id: "a11y_image_alt", category: "Accessibility", check: "Image Alt Attributes", status: "unsupported", severity: "info", score: 0, maxScore: 0, unsupportedReason: "No images found on page", impact: "N/A" },
          // New issue
          { id: "sec_hsts", category: "Security", check: "Strict-Transport-Security (HSTS)", status: "failed", severity: "high", score: 0, maxScore: 25, impact: "Missing HSTS" },
        ],
      },
    });

    const diff = compareAudits(prev, curr);

    expect(diff.resolvedIssues.map((i) => i.id)).toEqual(["sec_csp"]);
    expect(diff.worsenedIssues.map((i) => i.id)).toEqual(["seo_canonical"]);
    expect(diff.persistentIssues.map((i) => i.id)).toEqual(["a11y_form_labels"]);
    expect(diff.improvedIssues.map((i) => i.id)).toEqual(["seo_meta_description_length"]);
    expect(diff.measurementVariations.map((i) => i.id)).toEqual(["perf_ttfb"]);
    expect(diff.unsupportedChecks.map((i) => i.id)).toEqual(["a11y_image_alt"]);
    expect(diff.newlyEvaluatedIssues.map((i) => i.id)).toEqual(["sec_hsts"]);
    expect(diff.regressions.some((r) => r.message.includes("Strict-Transport-Security"))).toBe(false);
    expect(diff.resolvedIssues.some((i) => i.id === "a11y_image_alt")).toBe(false);
  });

  it("does not allow measurement variation tolerance to conceal actual passed-to-failed or failed-to-passed transitions", () => {
    const prev = makeAudit({
      audit_data: {
        ...makeAudit().audit_data,
        breakdown: [
          { id: "perf_ttfb", category: "Performance", check: "Time to First Byte (TTFB)", status: "passed", severity: "info", score: 20, maxScore: 20, measuredValue: "190ms", impact: "Fast" },
        ],
      },
    });
    const curr = makeAudit({
      audit_data: {
        ...makeAudit().audit_data,
        breakdown: [
          { id: "perf_ttfb", category: "Performance", check: "Time to First Byte (TTFB)", status: "failed", severity: "high", score: 0, maxScore: 20, measuredValue: "250ms", impact: "Failed threshold" },
        ],
      },
    });

    const diff = compareAudits(prev, curr);
    expect(diff.measurementVariations).toHaveLength(0);
    expect(diff.worsenedIssues.map((i) => i.id)).toEqual(["perf_ttfb"]);
  });

  it("never marks missing evidence in the newer audit as resolved", () => {
    const prev = makeAudit({
      audit_data: {
        ...makeAudit().audit_data,
        breakdown: [
          { id: "sec_hsts", category: "Security", check: "Strict-Transport-Security (HSTS)", status: "failed", severity: "high", score: 0, maxScore: 25, impact: "Missing HSTS" },
        ],
      },
    });
    const curr = makeAudit({
      audit_data: {
        ...makeAudit().audit_data,
        breakdown: [],
      },
    });

    const diff = compareAudits(prev, curr);
    expect(diff.resolvedIssues).toHaveLength(0);
    expect(diff.unsupportedChecks).toHaveLength(1);
    expect(diff.unsupportedChecks[0].id).toBe("sec_hsts");
    expect(diff.unsupportedChecks[0].currStatus).toBe("missing");
  });

  it("maps legacy checks without id via resolveStableCheckId even if display labels differ slightly or match legacy names", () => {
    expect(resolveStableCheckId({ category: "Security", check: "Content-Security-Policy (CSP)" })).toBe("sec_csp");
    expect(resolveStableCheckId({ category: "SEO", check: "Title Tag Presence" })).toBe("seo_title_presence");
    expect(resolveStableCheckId({ id: "sec_csp", category: "Security", check: "Renamed CSP Check" })).toBe("sec_csp");
  });

  it("flags incompatible audit scopes, different project IDs, partial/SPA audits, legacy audits, null categories, and PSI vs HTTP-timing mismatches", () => {
    const prev = makeAudit(
      {
        project_id: "proj-alpha",
        url: "https://example.com/old-page",
        performance_score: 75,
        audit_data: {
          ...makeAudit().audit_data,
          breakdown: [
            { category: "Security", check: "Content-Security-Policy (CSP)", status: "failed", score: 0, maxScore: 25, impact: "No CSP" },
          ],
          scoringMetadata: {
            performanceIncluded: true,
            categoriesEvaluated: 4,
            totalCategories: 5,
            supportedChecksCount: 15,
            unsupportedChecksCount: 2,
            formulaDescription: "test",
            categoryAvailability: { SEO: true, Accessibility: false, Security: true, Content: true, Performance: true },
          },
        },
      },
      {
        isClientRendered: true,
        performanceDetails: { lcp: 2100, cls: 0.04, fcp: 1200, tbt: 100, speedIndex: 1900 },
      },
    );

    const curr = makeAudit(
      {
        project_id: "proj-beta",
        url: "https://other-domain.com/new-page",
        performance_score: 90,
        audit_data: {
          ...makeAudit().audit_data,
          scoringMetadata: {
            performanceIncluded: true,
            categoriesEvaluated: 5,
            totalCategories: 5,
            supportedChecksCount: 20,
            unsupportedChecksCount: 0,
            formulaDescription: "test",
          },
        },
      },
      {
        statusCode: 500,
        performanceDetails: null,
      },
    );

    const diff = compareAudits(prev, curr);
    expect(diff.scopeCompatible).toBe(false);
    expect(diff.legacyCompatibilityUsed).toBe(true);
    expect(diff.scopeWarnings.some((w) => /different projects/i.test(w))).toBe(true);
    expect(diff.scopeWarnings.some((w) => /completeness differs/i.test(w))).toBe(true);
    expect(diff.scopeWarnings.some((w) => /Legacy audit format/i.test(w))).toBe(true);
    expect(diff.performanceComparable).toBe(false);
    expect(diff.scoreComparison.performance.delta).toBeNull();
    expect(diff.scoreComparison.accessibility.prev).toBeNull();
    expect(diff.scoreComparison.accessibility.delta).toBeNull();
  });

  it("escapes user-controlled values and blocks javascript: logo URLs in generateComparisonReportHtml", () => {
    const prev = makeAudit({ url: "https://example.com/?q=<script>alert(1)</script>" });
    const curr = makeAudit({ url: "https://example.com/?q=<script>alert(1)</script>" }, { title: '<img src=x onerror="alert(1)">' });
    const diff = compareAudits(prev, curr);
    const html = generateComparisonReportHtml(prev, curr, diff, {
      projectName: '<script>steal()</script>',
      agencyName: '<b>EvilAgency</b>',
      agencyLogoUrl: 'javascript:alert(1)',
    });

    expect(html).not.toContain("<script>steal()</script>");
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).not.toContain('onerror="alert(1)"');
    expect(html).not.toContain("javascript:alert(1)");
    expect(html).toContain("&lt;script&gt;steal()&lt;/script&gt;");
  });

  it("generates a client-ready comparison HTML report with noindex, no internal UUIDs, and all required sections", () => {
    const prev = makeAudit({ id: "secret-uuid-prev-1234", overall_score: 70 });
    const curr = makeAudit({ id: "secret-uuid-curr-5678", overall_score: 85, created_at: "2026-12-26T10:00:00.000Z" });
    const diff = compareAudits(prev, curr);

    const html = generateComparisonReportHtml(prev, curr, diff, {
      projectName: "Client Redesign",
      agencyName: "Acme Web QA",
    });

    expect(html).toContain('<meta name="robots" content="noindex, nofollow" />');
    expect(html).toContain("Acme Web QA");
    expect(html).toContain("Client Redesign");
    expect(html).toContain("+15 pts");
    expect(html).toContain("Technical SEO checks are diagnostic-only");
    expect(html).not.toContain("secret-uuid-prev-1234");
    expect(html).not.toContain("secret-uuid-curr-5678");
    expect(html).not.toContain("33333333-3333-3333-3333-333333333333");
  });

  it("renders HistoryRegressionPanel with client-friendly diff sections and Technical SEO note", () => {
    const prev = makeAudit({ id: "a1", overall_score: 72 });
    const curr = makeAudit({ id: "a2", overall_score: 84, created_at: "2026-12-26T10:00:00.000Z" });

    render(<HistoryRegressionPanel audits={[curr, prev]} projectName="Acme Site" />);

    expect(screen.getByText(/Re-Audit Comparison & Regression Detector/i)).toBeInTheDocument();
    expect(screen.getByText(/Technical SEO checks are diagnostic-only/i)).toBeInTheDocument();
    expect(screen.getByText(/Export Client Comparison/i)).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Resolved Issues/i })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: /Worsened Issues/i })).toBeInTheDocument();
  });

  it("enforces public-share read-only restrictions in ExportModal and preserves RLS public-share policy", () => {
    const audit = makeAudit({ is_public: true });

    // Read-only public viewer cannot see Share Link / Revoke controls
    const { unmount } = render(<ExportModal audit={audit} isPublicShare={true} onClose={() => {}} />);
    expect(screen.queryByText(/Revoke Public Access/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Share Link/i)).not.toBeInTheDocument();
    unmount();

    // Signed-in owner sees active public link + Revoke Public Access button
    render(<ExportModal audit={audit} isPublicShare={false} onClose={() => {}} />);
    const revokeBtn = screen.getByRole("button", { name: /Revoke Public Access/i });
    expect(revokeBtn).toBeInTheDocument();
    fireEvent.click(revokeBtn);

    // Verify public-share RLS policy remains intact
    const shareMigration = fs.readFileSync(
      path.resolve(process.cwd(), "supabase/migrations/20261129000000_harden_public_shares_and_profiles.sql"),
      "utf8",
    );
    expect(shareMigration).toContain("is_public = true");
  });
});
