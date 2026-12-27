import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import type { WebsiteAudit, ParsedPage } from "../src/types";
import { AuditDetailsReport } from "../src/components/AuditDetailsReport";
import { AiFixEnginePanel } from "../src/components/AiFixEnginePanel";
import { LoadingState } from "../src/components/LoadingState";
import { ProjectDetailsView } from "../src/components/ProjectDetailsView";
import { generateAiFixes } from "../src/lib/aiFixEngine";
import { analyzePage } from "../src/lib/analyzer";

const mockSupabaseState = vi.hoisted(() => ({
  projects: [
    {
      id: "proj-1",
      user_id: "user-1",
      name: "Client Alpha",
      domain: "example.com",
      created_at: "2026-12-01T10:00:00.000Z",
    },
  ],
  audits: [] as WebsiteAudit[],
}));

vi.mock("../src/lib/supabase", () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getUser: vi.fn(async () => ({ data: { user: { id: "user-1", email: "qa@agency.test" } } })),
    },
    from: vi.fn((table: string) => {
      if (table === "projects") {
        return {
          select: vi.fn(() => ({
            order: vi.fn(async () => ({ data: mockSupabaseState.projects, error: null })),
          })),
        };
      }
      if (table === "website_audits") {
        return {
          select: vi.fn(() => ({
            eq: vi.fn(() => ({
              order: vi.fn(async () => ({ data: mockSupabaseState.audits, error: null })),
            })),
          })),
        };
      }
      return {
        select: vi.fn(() => ({
          eq: vi.fn(() => ({
            maybeSingle: vi.fn(async () => ({ data: null, error: null })),
          })),
        })),
      };
    }),
  },
}));

function makeParsed(overrides: Partial<ParsedPage> = {}): ParsedPage {
  return {
    url: "https://example.com/",
    finalUrl: "https://example.com/",
    title: "Example Site",
    metaDescription: "Clean meta description for Phase 5E tests.",
    metaKeywords: null,
    canonical: "https://example.com/",
    ogTags: {},
    twitterTags: {},
    robots: "index, follow",
    viewport: "width=device-width, initial-scale=1",
    charset: "utf-8",
    lang: "en",
    headings: [{ level: 1, text: "Example Heading" }],
    paragraphs: ["Sample text for content evaluation."],
    images: [],
    links: { internal: 3, external: 1, broken: 0, internalUrls: [] },
    bodyText: "Sample text for content evaluation.",
    visibleText: "Sample text for content evaluation.",
    wordCount: 200,
    rawHtmlLength: 5000,
    statusCode: 200,
    contentType: "text/html",
    error: null,
    isClientRendered: false,
    renderNote: null,
    responseTimeMs: 200,
    loadTimeMs: 400,
    robotsTxtExists: true,
    robotsTxtContent: null,
    sitemapExists: true,
    sitemapUrl: null,
    hasJsonLd: false,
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

function makeAudit(overrides: Partial<WebsiteAudit> = {}): WebsiteAudit {
  const parsed = makeParsed();
  return {
    id: "audit-1",
    project_id: "proj-1",
    user_id: "user-1",
    url: "https://example.com/",
    overall_score: 82,
    seo_score: 85,
    accessibility_score: 90,
    security_score: 75,
    content_score: 80,
    performance_score: 80,
    audit_data: {
      parsed,
      wordFrequency: {},
      topKeywords: [],
      bigrams: [],
      trigrams: [],
      breakdown: [
        {
          id: "sec_csp",
          category: "Security",
          check: "Content-Security-Policy (CSP)",
          status: "failed",
          severity: "critical",
          score: 0,
          maxScore: 25,
          impact: "Missing CSP header.",
        },
        {
          id: "seo_canonical",
          category: "SEO",
          check: "Canonical Tag",
          status: "warning",
          severity: "medium",
          score: 5,
          maxScore: 10,
          impact: "Relative canonical URL.",
        },
        {
          id: "a11y_html_lang",
          category: "Accessibility",
          check: "HTML Lang Attribute",
          status: "passed",
          severity: "info",
          score: 25,
          maxScore: 25,
          impact: "Language attribute set.",
        },
        {
          id: "a11y_image_alt",
          category: "Accessibility",
          check: "Image Alt Attributes",
          status: "unsupported",
          severity: "info",
          score: 0,
          maxScore: 0,
          unsupportedReason: "No images found on page.",
          impact: "Unsupported.",
        },
      ],
      confidence: {
        score: 85,
        label: "High",
        scopeNote: "Static HTML evaluated cleanly.",
        factors: [{ label: "HTML Fetch", status: "good", detail: "HTTP 200 OK" }],
      },
      scoringMetadata: {
        performanceIncluded: true,
        categoriesEvaluated: 5,
        totalCategories: 5,
        supportedChecksCount: 3,
        unsupportedChecksCount: 1,
        formulaDescription: "5-pillar weighted average",
      },
      securityHeaders: parsed.securityHeaders,
      accessibilityFlags: parsed.accessibilityFlags,
    },
    insights: { strengths: [], weaknesses: [], recommendations: [] },
    created_at: "2026-12-26T12:00:00.000Z",
    ...overrides,
  };
}

describe("Phase 5E UX & Usability Improvements", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    mockSupabaseState.audits = [];
  });

  it("renders Latest Audit Summary, View Latest Report action, and eligible Comparison shortcut in ProjectDetailsView", async () => {
    const latest = makeAudit({ id: "audit-new", overall_score: 88, created_at: "2026-12-26T12:00:00.000Z" });
    const prev = makeAudit({ id: "audit-old", overall_score: 76, created_at: "2026-12-20T12:00:00.000Z" });
    mockSupabaseState.audits = [latest, prev];

    const onSelectAudit = vi.fn();
    render(<ProjectDetailsView onSelectAudit={onSelectAudit} onRunAudit={vi.fn()} loading={false} />);

    await waitFor(() => {
      expect(screen.getByText("Latest Audit")).toBeInTheDocument();
    });

    expect(screen.getByText("Failed: 1")).toBeInTheDocument();
    expect(screen.getByText("Warnings: 1")).toBeInTheDocument();
    expect(screen.getByText("Unsupported: 1")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Compare Latest vs\. Baseline/i })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /View Latest Report/i }));
    expect(onSelectAudit).toHaveBeenCalledWith(latest);
  });

  it("disables Comparison shortcut and warns when latest and baseline audits are incompatible", async () => {
    const latest = makeAudit({ id: "audit-new", url: "https://example.com/pricing" });
    const prev = makeAudit({ id: "audit-old", url: "https://example.com/home" });
    mockSupabaseState.audits = [latest, prev];

    render(<ProjectDetailsView onSelectAudit={vi.fn()} onRunAudit={vi.fn()} loading={false} />);

    await waitFor(() => {
      expect(screen.getByText("Comparison Incompatible")).toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /Compare Latest vs\. Baseline/i })).not.toBeInTheDocument();
  });

  it("renders honest empty state in ProjectDetailsView when no audits exist", async () => {
    mockSupabaseState.audits = [];
    render(<ProjectDetailsView onSelectAudit={vi.fn()} onRunAudit={vi.fn()} loading={false} />);

    await waitFor(() => {
      expect(screen.getByText(/No audits have been run for this project yet/i)).toBeInTheDocument();
    });
  });

  it("renders status filters with counts, independent severity badges, and expandable scoring/confidence explanations in AuditDetailsReport", () => {
    const audit = makeAudit();
    render(<AuditDetailsReport audit={audit} onBack={() => {}} />);

    // Filter pills with exact counts
    expect(screen.getByRole("button", { name: "All (4)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Failed (1)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Warnings (1)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Passed (1)" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unsupported (1)" })).toBeInTheDocument();

    // Independent severity badge visible alongside status
    expect(screen.getByText("critical")).toBeInTheDocument();

    // Filter to Unsupported only (interactive table shows only Image Alt Attributes; print table still has all 4)
    expect(screen.getAllByText("Content-Security-Policy (CSP)")).toHaveLength(2);
    fireEvent.click(screen.getByRole("button", { name: "Unsupported (1)" }));
    expect(screen.getAllByText("Image Alt Attributes").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("Content-Security-Policy (CSP)")).toHaveLength(1);

    // Expandable Scoring Formula & Confidence Factors
    fireEvent.click(screen.getByRole("button", { name: /Scoring Formula/i }));
    expect(screen.getByText(/Technical SEO is diagnostic-only and excluded from the Overall Score/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Confidence Factors/i }));
    expect(screen.getByText("HTML Fetch")).toBeInTheDocument();
    expect(screen.getByText("HTTP 200 OK")).toBeInTheDocument();
  });

  it("uses honest manual copy-paste wording in AiFixEnginePanel and LoadingState", () => {
    const parsed = makeParsed();
    const aiFixes = generateAiFixes(parsed, analyzePage(parsed));

    render(<AiFixEnginePanel aiFixes={aiFixes} />);
    expect(screen.getByText("Manual Copy-Paste Snippets")).toBeInTheDocument();
    expect(screen.getByText(/SentinelQA does not modify your website automatically/i)).toBeInTheDocument();
    expect(screen.queryByText(/Ready-to-Deploy/i)).not.toBeInTheDocument();

    render(<LoadingState />);
    expect(screen.getByText(/Fetching static HTML, inspecting security & accessibility headers/i)).toBeInTheDocument();
  });

  it("gates Export Report behind authentication when isAuthenticated is false", () => {
    const audit = makeAudit();
    const onRequireAuth = vi.fn();

    render(
      <AuditDetailsReport
        audit={audit}
        onBack={() => {}}
        isAuthenticated={false}
        onRequireAuth={onRequireAuth}
      />,
    );

    const exportBtn = screen.getByRole("button", { name: /Sign in to Export/i });
    fireEvent.click(exportBtn);
    expect(onRequireAuth).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/Export & Share Audit Report/i)).not.toBeInTheDocument();
  });
});
