// Canonical deterministic scoring and confidence engine shared by
// the Deno Edge Function (analyze-seo) and the React/Vite frontend.
// Must remain zero-dependency pure TypeScript.

export type CheckStatus = "passed" | "warning" | "failed" | "unsupported";
export type CheckSeverity = "critical" | "high" | "medium" | "low" | "info";

export interface CanonicalCheckResult {
  id: string;
  category: "SEO" | "Accessibility" | "Security" | "Content" | "Performance";
  check: string;
  status: CheckStatus;
  severity: CheckSeverity;
  score: number;
  maxScore: number;
  measuredValue: string;
  expectedValue: string;
  evidence: string;
  impact: string;
  formula: string;
  opportunity: string;
  expectedImpact: string;
  suggestedFix?: string;
  unsupportedReason?: string;
}

export interface ConfidenceFactor {
  label: string;
  status: "good" | "warning" | "bad";
  detail: string;
}

export interface CanonicalConfidence {
  score: number;
  label: "High" | "Medium" | "Low";
  scopeNote: string;
  factors: ConfidenceFactor[];
}

export interface ScoringMetadata {
  performanceIncluded: boolean;
  categoriesEvaluated: number;
  totalCategories: 5;
  supportedChecksCount: number;
  unsupportedChecksCount: number;
  formulaDescription: string;
  categoryAvailability: {
    SEO: boolean;
    Accessibility: boolean;
    Security: boolean;
    Content: boolean;
    Performance: boolean;
  };
}

export interface CanonicalScoreOutput {
  overall_score: number;
  seo_score: number;
  accessibility_score: number;
  security_score: number;
  content_score: number;
  performance_score: number | null;
  readability_score: number;
  readability_label: string;
  breakdown: CanonicalCheckResult[];
  confidence: CanonicalConfidence;
  scoringMetadata: ScoringMetadata;
}

export interface ScorablePageInput {
  url?: string;
  finalUrl?: string;
  title?: string | null;
  metaDescription?: string | null;
  canonical?: string | null;
  viewport?: string | null;
  lang?: string | null;
  robots?: string | null;
  ogTags?: Record<string, string> | null;
  headings?: { level: number; text: string }[] | null;
  images?: { src: string; alt: string; hasAlt: boolean }[] | null;
  paragraphs?: string[] | null;
  bodyText?: string | null;
  visibleText?: string | null;
  wordCount?: number | null;
  rawHtmlLength?: number | null;
  statusCode?: number | null;
  contentType?: string | null;
  isClientRendered?: boolean | null;
  responseTimeMs?: number | null;
  loadTimeMs?: number | null;
  securityHeaders?: {
    hasCsp?: boolean;
    hasHsts?: boolean;
    hasXFrame?: boolean;
    hasXContentType?: boolean;
    cspHeader?: string | null;
    hstsHeader?: string | null;
    xFrameHeader?: string | null;
    xContentTypeHeader?: string | null;
  } | null;
  accessibilityFlags?: {
    hasLang?: boolean;
    langValue?: string | null;
    hasHeadingSequenceViolation?: boolean;
    imagesMissingAltCount?: number;
    totalImagesCount?: number;
    missingFormLabelsCount?: number;
    zoomDisabled?: boolean;
  } | null;
  performanceDetails?: {
    lcp?: number | null;
    cls?: number | null;
    fcp?: number | null;
    tbt?: number | null;
    speedIndex?: number | null;
  } | null;
}

export interface ScoringOptions {
  isPartialAudit?: boolean;
}

function clampScore(value: number): number {
  return Math.max(0, Math.min(100, Math.round(value)));
}

function countSyllables(word: string): number {
  const clean = word.toLowerCase().replace(/[^a-z]/g, "");
  if (clean.length <= 3) return 1;
  const trimmed = clean
    .replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "")
    .replace(/^y/, "");
  const matches = trimmed.match(/[aeiouy]{1,2}/g);
  return matches ? Math.max(1, matches.length) : 1;
}

function computeReadability(text: string): { score: number; label: string; sentenceCount: number; tokenCount: number } {
  const clean = (text || "").trim();
  if (!clean) {
    return { score: 0, label: "N/A", sentenceCount: 0, tokenCount: 0 };
  }
  const tokens = clean
    .toLowerCase()
    .replace(/[^a-z0-9'\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 0);
  if (tokens.length === 0) {
    return { score: 0, label: "N/A", sentenceCount: 0, tokenCount: 0 };
  }
  const sentences = clean.split(/[.!?]+/).filter((s) => s.trim().length > 0);
  const sentenceCount = Math.max(1, sentences.length);
  const totalSyllables = tokens.reduce((sum, w) => sum + countSyllables(w), 0);
  const wordsPerSentence = tokens.length / sentenceCount;
  const syllablesPerWord = totalSyllables / tokens.length;
  const raw = 206.835 - 1.015 * wordsPerSentence - 84.6 * syllablesPerWord;
  const score = Math.max(0, Math.min(100, Math.round(raw * 10) / 10));

  let label = "Very Difficult";
  if (score >= 90) label = "Very Easy";
  else if (score >= 80) label = "Easy";
  else if (score >= 70) label = "Fairly Easy";
  else if (score >= 60) label = "Standard";
  else if (score >= 50) label = "Fairly Difficult";
  else if (score >= 30) label = "Difficult";

  return { score, label, sentenceCount, tokenCount: tokens.length };
}

function normalizeCategoryScore(checks: CanonicalCheckResult[], category: CanonicalCheckResult["category"]): number | null {
  const supported = checks.filter((c) => c.category === category && c.status !== "unsupported" && c.maxScore > 0);
  if (supported.length === 0) return null;
  const earned = supported.reduce((sum, c) => sum + c.score, 0);
  const possible = supported.reduce((sum, c) => sum + c.maxScore, 0);
  return clampScore((earned / possible) * 100);
}

export function calculateCanonicalConfidence(
  parsed: ScorablePageInput,
  breakdown: CanonicalCheckResult[],
  performanceScore: number | null,
  options: ScoringOptions = {},
): CanonicalConfidence {
  const factors: ConfidenceFactor[] = [];
  let score = 100;

  const statusCode = typeof parsed.statusCode === "number" ? parsed.statusCode : 0;
  const contentType = (parsed.contentType || "").toLowerCase();
  const wordCount = typeof parsed.wordCount === "number" ? parsed.wordCount : 0;
  const htmlLength = typeof parsed.rawHtmlLength === "number" ? parsed.rawHtmlLength : 0;
  const isClientRendered = Boolean(parsed.isClientRendered);

  // 1. HTTP status
  if (statusCode >= 200 && statusCode < 300) {
    factors.push({ label: "HTTP response", status: "good", detail: `HTTP ${statusCode}` });
  } else if (statusCode >= 300 && statusCode < 400) {
    factors.push({ label: "HTTP redirect", status: "warning", detail: `HTTP ${statusCode} (redirected)` });
    score -= 5;
  } else {
    factors.push({ label: "HTTP status error or missing", status: "bad", detail: statusCode ? `HTTP ${statusCode}` : "Unavailable" });
    score -= 30;
  }

  // 2. Content type
  if (contentType.includes("text/html") || contentType.includes("application/xhtml+xml")) {
    factors.push({ label: "HTML document", status: "good", detail: contentType });
  } else {
    factors.push({ label: "Non-HTML or missing content type", status: "bad", detail: contentType || "Unavailable" });
    score -= 20;
  }

  // 3. Static HTML vs JS-rendered limitation
  let scopeNote = "Full static HTML document evaluated.";
  if (isClientRendered) {
    scopeNote = "Static HTML analysis only — JavaScript-rendered content was not evaluated.";
    factors.push({
      label: "Client-rendered SPA limitation",
      status: "bad",
      detail: scopeNote,
    });
    score -= 35;
  } else {
    factors.push({
      label: "Server-rendered HTML",
      status: "good",
      detail: "HTML content available without client-side hydration",
    });
  }

  // 4. Extracted content completeness
  if (wordCount >= 100) {
    factors.push({ label: "Extracted text volume", status: "good", detail: `${wordCount} words extracted` });
  } else if (wordCount >= 30) {
    factors.push({ label: "Low extracted text", status: "warning", detail: `Only ${wordCount} words extracted` });
    score -= 10;
  } else {
    factors.push({ label: "Minimal extracted text", status: "bad", detail: `Only ${wordCount} words extracted` });
    score -= 25;
  }

  // 5. Payload size sanity
  if (htmlLength > 0 && htmlLength < 1000) {
    factors.push({ label: "Small HTML payload", status: "warning", detail: `${htmlLength} bytes` });
    score -= 5;
  }

  // 6. Supported check coverage
  const totalChecks = breakdown.length;
  const supportedChecks = breakdown.filter((c) => c.status !== "unsupported").length;
  const coverage = totalChecks > 0 ? supportedChecks / totalChecks : 0;
  if (coverage < 0.7) {
    factors.push({
      label: "Incomplete check coverage",
      status: "bad",
      detail: `${supportedChecks}/${totalChecks} checks supported`,
    });
    score -= 20;
  } else if (coverage < 0.9) {
    factors.push({
      label: "Partial check coverage",
      status: "warning",
      detail: `${supportedChecks}/${totalChecks} checks supported`,
    });
    score -= 10;
  } else {
    factors.push({
      label: "Check coverage",
      status: "good",
      detail: `${supportedChecks}/${totalChecks} checks supported`,
    });
  }

  // 7. Performance metrics availability
  const psi = parsed.performanceDetails;
  const hasPsi = Boolean(psi && (psi.lcp !== null && psi.lcp !== undefined || psi.fcp !== null && psi.fcp !== undefined));
  if (performanceScore === null) {
    factors.push({
      label: "Performance data unavailable",
      status: "warning",
      detail: "No Lighthouse/PSI or response timing data; excluded from overall score",
    });
    score -= 10;
  } else if (!hasPsi) {
    factors.push({
      label: "HTTP timings only",
      status: "warning",
      detail: "Core Web Vitals (PSI) unavailable; scored from crawl HTTP timings",
    });
    score -= 5;
  }

  // 8. Partial crawl flag
  if (options.isPartialAudit) {
    factors.push({
      label: "Partial audit",
      status: "warning",
      detail: "Crawl did not complete all discovered pages",
    });
    score -= 15;
  }

  const finalScore = clampScore(score);
  const label: CanonicalConfidence["label"] = finalScore >= 75 ? "High" : finalScore >= 50 ? "Medium" : "Low";

  return {
    score: finalScore,
    label,
    scopeNote,
    factors,
  };
}

export function computeCanonicalScores(
  parsed: ScorablePageInput,
  options: ScoringOptions = {},
): CanonicalScoreOutput {
  const breakdown: CanonicalCheckResult[] = [];
  const headings = Array.isArray(parsed.headings) ? parsed.headings : [];
  const images = Array.isArray(parsed.images) ? parsed.images : [];
  const ogTags = parsed.ogTags && typeof parsed.ogTags === "object" ? parsed.ogTags : {};

  // =========================================================
  // 1. SEO CHECKS (100 points total)
  // =========================================================
  const title = parsed.title?.trim() || "";
  const titleLen = title.length;
  breakdown.push({
    id: "seo_title_presence",
    category: "SEO",
    check: "Title Tag Presence",
    status: title ? "passed" : "failed",
    severity: title ? "info" : "critical",
    score: title ? 15 : 0,
    maxScore: 15,
    measuredValue: title || "Not found",
    expectedValue: "Non-empty <title> element",
    evidence: title ? `<title>${title.slice(0, 80)}</title>` : "No <title> element found in HTML <head>",
    impact: title ? "Page title is configured." : "Title tag is missing. Search engines will generate a fallback title.",
    formula: "15 points if <title> exists",
    opportunity: title ? "No change required." : "Add a unique, descriptive <title> tag.",
    expectedImpact: "+15 SEO points",
    suggestedFix: title ? undefined : "<title>Your Primary Keyword | Brand Name</title>",
  });

  if (!title) {
    breakdown.push({
      id: "seo_title_length",
      category: "SEO",
      check: "Title Tag Length (30-60 chars)",
      status: "failed",
      severity: "medium",
      score: 0,
      maxScore: 10,
      measuredValue: "0 characters",
      expectedValue: "30-60 characters",
      evidence: "Cannot evaluate length because <title> is missing",
      impact: "Missing title prevents search snippet optimization.",
      formula: "10 points if 30-60 chars; 4 points if non-empty outside range",
      opportunity: "Add a 30-60 character <title> tag.",
      expectedImpact: "+10 SEO points",
    });
  } else {
    const optimalTitle = titleLen >= 30 && titleLen <= 60;
    breakdown.push({
      id: "seo_title_length",
      category: "SEO",
      check: "Title Tag Length (30-60 chars)",
      status: optimalTitle ? "passed" : "warning",
      severity: optimalTitle ? "info" : "low",
      score: optimalTitle ? 10 : 4,
      maxScore: 10,
      measuredValue: `${titleLen} characters`,
      expectedValue: "30-60 characters",
      evidence: `Title length measured at ${titleLen} characters`,
      impact: optimalTitle ? "Optimal search snippet length." : "Title length is outside the 30-60 character range.",
      formula: "10 points if 30-60 chars; 4 points otherwise",
      opportunity: optimalTitle ? "No change required." : "Adjust title length to 30-60 characters.",
      expectedImpact: optimalTitle ? "0" : "+6 SEO points",
    });
  }

  const desc = parsed.metaDescription?.trim() || "";
  const descLen = desc.length;
  breakdown.push({
    id: "seo_meta_description_presence",
    category: "SEO",
    check: "Meta Description Presence",
    status: desc ? "passed" : "failed",
    severity: desc ? "info" : "high",
    score: desc ? 15 : 0,
    maxScore: 15,
    measuredValue: desc || "Not found",
    expectedValue: "Non-empty meta[name=description]",
    evidence: desc ? `meta[name=description] (${descLen} chars)` : "No meta[name=description] found",
    impact: desc ? "Meta description is defined." : "Meta description is missing; search engines may auto-generate snippets.",
    formula: "15 points if meta description exists",
    opportunity: desc ? "No change required." : "Add a concise meta description summarizing the page.",
    expectedImpact: "+15 SEO points",
    suggestedFix: desc ? undefined : '<meta name="description" content="Concise summary of this page (70-160 characters)." />',
  });

  if (!desc) {
    breakdown.push({
      id: "seo_meta_description_length",
      category: "SEO",
      check: "Meta Description Length (70-160 chars)",
      status: "failed",
      severity: "low",
      score: 0,
      maxScore: 10,
      measuredValue: "0 characters",
      expectedValue: "70-160 characters",
      evidence: "Cannot evaluate length because meta description is missing",
      impact: "Missing description reduces search snippet control.",
      formula: "10 points if 70-160 chars; 4 points if non-empty outside range",
      opportunity: "Write a 70-160 character meta description.",
      expectedImpact: "+10 SEO points",
    });
  } else {
    const optimalDesc = descLen >= 70 && descLen <= 160;
    breakdown.push({
      id: "seo_meta_description_length",
      category: "SEO",
      check: "Meta Description Length (70-160 chars)",
      status: optimalDesc ? "passed" : "warning",
      severity: optimalDesc ? "info" : "low",
      score: optimalDesc ? 10 : 4,
      maxScore: 10,
      measuredValue: `${descLen} characters`,
      expectedValue: "70-160 characters",
      evidence: `Description length measured at ${descLen} characters`,
      impact: optimalDesc ? "Optimal description length." : "Meta description length is outside 70-160 characters.",
      formula: "10 points if 70-160 chars; 4 points otherwise",
      opportunity: optimalDesc ? "No change required." : "Adjust meta description to 70-160 characters.",
      expectedImpact: optimalDesc ? "0" : "+6 SEO points",
    });
  }

  const h1Count = headings.filter((h) => h.level === 1).length;
  breakdown.push({
    id: "seo_single_h1",
    category: "SEO",
    check: "Single H1 Header",
    status: h1Count === 1 ? "passed" : h1Count > 1 ? "warning" : "failed",
    severity: h1Count === 1 ? "info" : h1Count > 1 ? "medium" : "high",
    score: h1Count === 1 ? 15 : h1Count > 1 ? 5 : 0,
    maxScore: 15,
    measuredValue: `${h1Count} H1 tag(s)`,
    expectedValue: "Exactly 1 H1 tag",
    evidence: `Detected ${h1Count} <h1> element(s) in HTML`,
    impact: h1Count === 1 ? "Single H1 heading found." : h1Count > 1 ? "Multiple H1 tags dilute primary heading hierarchy." : "No H1 heading found.",
    formula: "15 points for 1 H1; 5 points for >1 H1; 0 for none",
    opportunity: h1Count === 1 ? "No change required." : "Use exactly one <h1> tag for the main page topic.",
    expectedImpact: h1Count === 1 ? "0" : "+10 to +15 SEO points",
  });

  const h2Count = headings.filter((h) => h.level === 2).length;
  breakdown.push({
    id: "seo_subheadings_h2",
    category: "SEO",
    check: "Subheadings Presence (H2+)",
    status: h2Count >= 2 ? "passed" : h2Count === 1 ? "warning" : "failed",
    severity: h2Count >= 2 ? "info" : "low",
    score: h2Count >= 2 ? 10 : h2Count === 1 ? 5 : 0,
    maxScore: 10,
    measuredValue: `${h2Count} H2 tag(s)`,
    expectedValue: "2+ H2 tags",
    evidence: `Detected ${h2Count} <h2> element(s)`,
    impact: h2Count >= 2 ? "Clear subheading structure." : "Few or no H2 subheadings found.",
    formula: "10 points for 2+ H2; 5 points for 1 H2; 0 for none",
    opportunity: h2Count >= 2 ? "No change required." : "Organize page sections using H2 headings.",
    expectedImpact: h2Count >= 2 ? "0" : "+5 to +10 SEO points",
  });

  const hasCanonical = Boolean(parsed.canonical && parsed.canonical.trim().length > 0);
  breakdown.push({
    id: "seo_canonical",
    category: "SEO",
    check: "Canonical URL Tag",
    status: hasCanonical ? "passed" : "failed",
    severity: hasCanonical ? "info" : "medium",
    score: hasCanonical ? 10 : 0,
    maxScore: 10,
    measuredValue: parsed.canonical || "Not found",
    expectedValue: "Valid <link rel=\"canonical\">",
    evidence: hasCanonical ? `Canonical set to ${parsed.canonical}` : "No <link rel=\"canonical\"> found",
    impact: hasCanonical ? "Canonical URL is declared." : "Missing canonical tag increases duplicate URL risk.",
    formula: "10 points if canonical link tag exists",
    opportunity: hasCanonical ? "No change required." : "Add a self-referencing <link rel=\"canonical\"> tag.",
    expectedImpact: "+10 SEO points",
  });

  const hasViewport = Boolean(parsed.viewport && parsed.viewport.trim().length > 0);
  breakdown.push({
    id: "seo_viewport",
    category: "SEO",
    check: "Mobile Viewport Meta",
    status: hasViewport ? "passed" : "failed",
    severity: hasViewport ? "info" : "high",
    score: hasViewport ? 5 : 0,
    maxScore: 5,
    measuredValue: parsed.viewport || "Not found",
    expectedValue: "<meta name=\"viewport\">",
    evidence: hasViewport ? `Viewport: ${parsed.viewport}` : "No viewport meta tag detected",
    impact: hasViewport ? "Mobile viewport configured." : "Missing viewport meta harms mobile rendering and indexing.",
    formula: "5 points if viewport meta tag exists",
    opportunity: hasViewport ? "No change required." : "Add <meta name=\"viewport\" content=\"width=device-width, initial-scale=1.0\" />.",
    expectedImpact: "+5 SEO points",
  });

  const ogCount = Object.keys(ogTags).length;
  const hasOgCore = Boolean(ogTags["og:title"] && (ogTags["og:description"] || ogTags["og:image"]));
  breakdown.push({
    id: "seo_open_graph",
    category: "SEO",
    check: "Open Graph Social Tags",
    status: hasOgCore ? "passed" : ogCount > 0 ? "warning" : "failed",
    severity: hasOgCore ? "info" : "low",
    score: hasOgCore ? 10 : ogCount > 0 ? 5 : 0,
    maxScore: 10,
    measuredValue: `${ogCount} OG tag(s)`,
    expectedValue: "og:title and og:description or og:image",
    evidence: ogCount > 0 ? `Found OG tags: ${Object.keys(ogTags).join(", ")}` : "No Open Graph tags found",
    impact: hasOgCore ? "Social link previews configured." : "Incomplete or missing Open Graph tags.",
    formula: "10 points for core OG tags; 5 points for partial",
    opportunity: hasOgCore ? "No change required." : "Add og:title, og:description, and og:image meta tags.",
    expectedImpact: "+5 to +10 SEO points",
  });

  // =========================================================
  // 2. ACCESSIBILITY CHECKS
  // =========================================================
  const a11y = parsed.accessibilityFlags;
  const hasLang = Boolean(a11y?.hasLang || (parsed.lang && parsed.lang.trim().length > 0));
  const langVal = a11y?.langValue || parsed.lang || null;
  breakdown.push({
    id: "a11y_html_lang",
    category: "Accessibility",
    check: "HTML Lang Declared",
    status: hasLang ? "passed" : "failed",
    severity: hasLang ? "info" : "high",
    score: hasLang ? 25 : 0,
    maxScore: 25,
    measuredValue: langVal || "Not found",
    expectedValue: "<html lang=\"...\">",
    evidence: hasLang ? `html[lang="${langVal}"]` : "<html> element is missing a lang attribute",
    impact: hasLang ? "Document language is declared for screen readers." : "Missing lang attribute impairs screen reader pronunciation.",
    formula: "25 points if html lang attribute is defined",
    opportunity: hasLang ? "No change required." : "Add lang=\"en\" (or appropriate locale) to <html>.",
    expectedImpact: "+25 Accessibility points",
  });

  const hasHeadingViolation = Boolean(a11y?.hasHeadingSequenceViolation);
  breakdown.push({
    id: "a11y_heading_sequence",
    category: "Accessibility",
    check: "Heading Sequence",
    status: !hasHeadingViolation ? "passed" : "warning",
    severity: !hasHeadingViolation ? "info" : "medium",
    score: !hasHeadingViolation ? 15 : 0,
    maxScore: 15,
    measuredValue: hasHeadingViolation ? "Skipped levels" : "Ordered",
    expectedValue: "No skipped heading levels",
    evidence: hasHeadingViolation ? "Heading hierarchy skips levels (e.g., H1 -> H3)" : `${headings.length} heading(s) checked with valid order`,
    impact: !hasHeadingViolation ? "Heading outline sequence is ordered." : "Skipped heading levels confuse assistive navigation.",
    formula: "15 points if heading levels do not skip",
    opportunity: !hasHeadingViolation ? "No change required." : "Keep heading levels sequential (H1 -> H2 -> H3).",
    expectedImpact: "+15 Accessibility points",
  });

  const totalImagesCount = typeof a11y?.totalImagesCount === "number" ? a11y.totalImagesCount : images.length;
  const missingAltCount = typeof a11y?.imagesMissingAltCount === "number"
    ? a11y.imagesMissingAltCount
    : images.filter((img) => !img.hasAlt || !img.alt).length;

  if (totalImagesCount === 0) {
    breakdown.push({
      id: "a11y_image_alt",
      category: "Accessibility",
      check: "Image Alt Tags",
      status: "unsupported",
      severity: "info",
      score: 0,
      maxScore: 0,
      measuredValue: "0 images",
      expectedValue: "All <img> tags have alt attributes",
      evidence: "No <img> elements found on page",
      impact: "Image alt coverage check could not be evaluated because no images exist on the page.",
      formula: "Excluded when totalImagesCount === 0",
      opportunity: "No action needed unless images are rendered via JavaScript.",
      expectedImpact: "N/A",
      unsupportedReason: "No <img> elements found in static HTML.",
    });
  } else {
    const missingRatio = Math.min(1, Math.max(0, missingAltCount / totalImagesCount));
    const earned = Math.max(0, Math.round((1 - missingRatio) * 30));
    breakdown.push({
      id: "a11y_image_alt",
      category: "Accessibility",
      check: "Image Alt Tags",
      status: missingAltCount === 0 ? "passed" : missingRatio > 0.5 ? "failed" : "warning",
      severity: missingAltCount === 0 ? "info" : "high",
      score: earned,
      maxScore: 30,
      measuredValue: `${totalImagesCount - missingAltCount}/${totalImagesCount} with alt`,
      expectedValue: "100% of images have alt text",
      evidence: `${missingAltCount} of ${totalImagesCount} image(s) missing alt text`,
      impact: missingAltCount === 0 ? "All images contain alt text." : `${missingAltCount} image(s) lack alt attributes for screen readers.`,
      formula: "30 points scaled by (images with alt / total images)",
      opportunity: missingAltCount === 0 ? "No change required." : "Add descriptive alt attributes to all content images.",
      expectedImpact: missingAltCount === 0 ? "0" : `+${30 - earned} Accessibility points`,
    });
  }

  const missingFormLabels = typeof a11y?.missingFormLabelsCount === "number" ? a11y.missingFormLabelsCount : 0;
  const formEarned = Math.max(0, 15 - missingFormLabels * 5);
  breakdown.push({
    id: "a11y_form_labels",
    category: "Accessibility",
    check: "Form Input Labels",
    status: missingFormLabels === 0 ? "passed" : "failed",
    severity: missingFormLabels === 0 ? "info" : "high",
    score: formEarned,
    maxScore: 15,
    measuredValue: `${missingFormLabels} missing label(s)`,
    expectedValue: "0 unlabeled form controls",
    evidence: missingFormLabels === 0 ? "No unlabeled form controls detected" : `${missingFormLabels} input control(s) missing <label> or aria-label`,
    impact: missingFormLabels === 0 ? "All detected form inputs have labels." : `${missingFormLabels} form control(s) lack accessible labels.`,
    formula: "15 points minus 5 points per missing label (min 0)",
    opportunity: missingFormLabels === 0 ? "No change required." : "Associate every input with a <label> or aria-label.",
    expectedImpact: missingFormLabels === 0 ? "0" : `+${15 - formEarned} Accessibility points`,
  });

  const zoomDisabled = Boolean(a11y?.zoomDisabled);
  breakdown.push({
    id: "a11y_zoom_scaling",
    category: "Accessibility",
    check: "Responsive Scaling",
    status: !zoomDisabled ? "passed" : "failed",
    severity: !zoomDisabled ? "info" : "medium",
    score: !zoomDisabled ? 15 : 0,
    maxScore: 15,
    measuredValue: zoomDisabled ? "Disabled" : "Allowed",
    expectedValue: "Pinch-to-zoom enabled",
    evidence: zoomDisabled ? "Viewport meta blocks zoom (user-scalable=no or maximum-scale=1)" : "No zoom-blocking viewport directive found",
    impact: !zoomDisabled ? "Zoom scaling is allowed." : "Viewport blocks user zoom, hurting low-vision accessibility.",
    formula: "15 points if zoom scaling is not disabled",
    opportunity: !zoomDisabled ? "No change required." : "Remove user-scalable=no and restrictive maximum-scale from viewport.",
    expectedImpact: "+15 Accessibility points",
  });

  // =========================================================
  // 3. SECURITY CHECKS (100 points total, true 0 possible)
  // =========================================================
  const sec = parsed.securityHeaders;
  const secRules: {
    id: string;
    check: string;
    present: boolean;
    headerVal: string | null | undefined;
    severity: CheckSeverity;
    missingImpact: string;
    okImpact: string;
    fix: string;
  }[] = [
    {
      id: "sec_csp",
      check: "Content Security Policy (CSP)",
      present: Boolean(sec?.hasCsp),
      headerVal: sec?.cspHeader,
      severity: "high",
      missingImpact: "Missing Content-Security-Policy header increases XSS exposure.",
      okImpact: "Content-Security-Policy header is present.",
      fix: "Content-Security-Policy: default-src 'self';",
    },
    {
      id: "sec_hsts",
      check: "Strict-Transport-Security (HSTS)",
      present: Boolean(sec?.hasHsts),
      headerVal: sec?.hstsHeader,
      severity: "high",
      missingImpact: "Missing Strict-Transport-Security header allows HTTPS downgrade risks.",
      okImpact: "Strict-Transport-Security header enforces HTTPS.",
      fix: "Strict-Transport-Security: max-age=31536000; includeSubDomains",
    },
    {
      id: "sec_x_frame",
      check: "X-Frame-Options",
      present: Boolean(sec?.hasXFrame),
      headerVal: sec?.xFrameHeader,
      severity: "medium",
      missingImpact: "Missing X-Frame-Options header leaves page open to clickjacking.",
      okImpact: "X-Frame-Options restricts framing.",
      fix: "X-Frame-Options: SAMEORIGIN",
    },
    {
      id: "sec_x_content_type",
      check: "X-Content-Type-Options",
      present: Boolean(sec?.hasXContentType),
      headerVal: sec?.xContentTypeHeader,
      severity: "medium",
      missingImpact: "Missing X-Content-Type-Options header allows MIME-type sniffing.",
      okImpact: "X-Content-Type-Options: nosniff is configured.",
      fix: "X-Content-Type-Options: nosniff",
    },
  ];

  for (const rule of secRules) {
    breakdown.push({
      id: rule.id,
      category: "Security",
      check: rule.check,
      status: rule.present ? "passed" : "failed",
      severity: rule.present ? "info" : rule.severity,
      score: rule.present ? 25 : 0,
      maxScore: 25,
      measuredValue: rule.present ? (rule.headerVal || "Active") : "Missing",
      expectedValue: "Active HTTP response header",
      evidence: rule.present ? `Header value: ${rule.headerVal || "present"}` : `Response did not include ${rule.check} header`,
      impact: rule.present ? rule.okImpact : rule.missingImpact,
      formula: "25 points if HTTP header is present",
      opportunity: rule.present ? "No change required." : `Configure ${rule.check} on your web server or CDN.`,
      expectedImpact: rule.present ? "0" : "+25 Security points",
      suggestedFix: rule.present ? undefined : rule.fix,
    });
  }

  // =========================================================
  // 4. CONTENT CHECKS (100 points total, true 0 possible)
  // =========================================================
  const textForReadability = parsed.visibleText || (parsed.paragraphs || []).join(" ") || parsed.bodyText || "";
  const readability = computeReadability(textForReadability);
  const wordCount = typeof parsed.wordCount === "number" ? parsed.wordCount : readability.tokenCount;

  let depthScore = 0;
  if (wordCount >= 600) depthScore = 60;
  else if (wordCount >= 300) depthScore = 45;
  else if (wordCount >= 100) depthScore = 30;
  else if (wordCount > 0) depthScore = 15;

  breakdown.push({
    id: "content_word_depth",
    category: "Content",
    check: "Content Depth (Word Count)",
    status: wordCount >= 300 ? "passed" : wordCount > 0 ? "warning" : "failed",
    severity: wordCount >= 300 ? "info" : wordCount > 0 ? "medium" : "high",
    score: depthScore,
    maxScore: 60,
    measuredValue: `${wordCount} words`,
    expectedValue: "600+ words (300+ minimum)",
    evidence: `Extracted ${wordCount} visible words from HTML`,
    impact: wordCount >= 600 ? "Strong content depth." : wordCount >= 300 ? "Adequate baseline word count." : wordCount > 0 ? "Thin content (< 300 words)." : "No visible text extracted.",
    formula: "60 pts (>=600w), 45 pts (>=300w), 30 pts (>=100w), 15 pts (>0w), 0 pts (0w)",
    opportunity: wordCount >= 600 ? "No change required." : "Expand informative copy to at least 300-600+ words.",
    expectedImpact: depthScore < 60 ? `+${60 - depthScore} Content points` : "0",
  });

  if (wordCount === 0 || readability.tokenCount === 0) {
    breakdown.push({
      id: "content_readability",
      category: "Content",
      check: "Readability (Flesch Reading Ease)",
      status: "unsupported",
      severity: "info",
      score: 0,
      maxScore: 0,
      measuredValue: "N/A",
      expectedValue: "Flesch score >= 50",
      evidence: "No visible text available to calculate Flesch Reading Ease",
      impact: "Readability cannot be measured without extracted text.",
      formula: "Excluded when visible text is empty",
      opportunity: "Ensure primary page copy is present in rendered HTML.",
      expectedImpact: "N/A",
      unsupportedReason: "No visible text extracted (word count is 0).",
    });
  } else {
    const rScore = readability.score >= 50 ? 40 : readability.score >= 30 ? 25 : 10;
    breakdown.push({
      id: "content_readability",
      category: "Content",
      check: "Readability (Flesch Reading Ease)",
      status: readability.score >= 50 ? "passed" : "warning",
      severity: readability.score >= 50 ? "info" : "low",
      score: rScore,
      maxScore: 40,
      measuredValue: `${readability.score} (${readability.label})`,
      expectedValue: ">= 50",
      evidence: `Flesch score ${readability.score} across ${readability.tokenCount} words and ${readability.sentenceCount} sentence(s)`,
      impact: readability.score >= 50 ? "Copy is readable for general audiences." : "Sentences or vocabulary are dense (Flesch < 50).",
      formula: "40 pts (>=50), 25 pts (30-49.9), 10 pts (<30)",
      opportunity: readability.score >= 50 ? "No change required." : "Use shorter sentences and clearer phrasing.",
      expectedImpact: rScore < 40 ? `+${40 - rScore} Content points` : "0",
    });
  }

  // =========================================================
  // 5. PERFORMANCE CHECKS (nullable; never fabricated)
  // =========================================================
  const psi = parsed.performanceDetails;
  const hasPsi = Boolean(psi && ((psi.lcp !== null && psi.lcp !== undefined) || (psi.fcp !== null && psi.fcp !== undefined)));
  const responseTime = typeof parsed.responseTimeMs === "number" ? parsed.responseTimeMs : 0;
  const loadTime = typeof parsed.loadTimeMs === "number" ? parsed.loadTimeMs : 0;
  const hasTimings = responseTime > 0 || loadTime > 0;

  let performance_score: number | null = null;

  if (hasPsi && psi) {
    const lcp = psi.lcp ?? 0;
    const lcpDed = lcp > 4000 ? 25 : lcp > 2500 ? 15 : lcp > 1200 ? 5 : 0;
    breakdown.push({
      id: "perf_lcp",
      category: "Performance",
      check: "Largest Contentful Paint (LCP)",
      status: lcpDed === 0 ? "passed" : lcpDed <= 5 ? "warning" : "failed",
      severity: lcpDed >= 15 ? "high" : lcpDed > 0 ? "medium" : "info",
      score: 25 - lcpDed,
      maxScore: 25,
      measuredValue: psi.lcp !== null && psi.lcp !== undefined ? `${(psi.lcp / 1000).toFixed(2)}s` : "N/A",
      expectedValue: "< 2.50s (<= 1.20s optimal)",
      evidence: `PageSpeed Insights LCP: ${Math.round(lcp)}ms`,
      impact: `Largest element loaded in ${Math.round(lcp)}ms.`,
      formula: "25 pts (<=1.2s), 20 pts (<=2.5s), 10 pts (<=4.0s), 0 pts (>4.0s)",
      opportunity: lcpDed === 0 ? "No change required." : "Preload hero media and reduce render-blocking CSS/JS.",
      expectedImpact: lcpDed > 0 ? `+${lcpDed} Performance points` : "0",
    });

    const cls = psi.cls ?? 0;
    const clsDed = cls > 0.25 ? 25 : cls > 0.1 ? 15 : cls > 0.05 ? 5 : 0;
    breakdown.push({
      id: "perf_cls",
      category: "Performance",
      check: "Cumulative Layout Shift (CLS)",
      status: clsDed === 0 ? "passed" : clsDed <= 5 ? "warning" : "failed",
      severity: clsDed >= 15 ? "high" : clsDed > 0 ? "medium" : "info",
      score: 25 - clsDed,
      maxScore: 25,
      measuredValue: cls.toFixed(3),
      expectedValue: "<= 0.100 (<= 0.050 optimal)",
      evidence: `PageSpeed Insights CLS: ${cls.toFixed(3)}`,
      impact: `Layout shift measured at ${cls.toFixed(3)}.`,
      formula: "25 pts (<=0.05), 20 pts (<=0.10), 10 pts (<=0.25), 0 pts (>0.25)",
      opportunity: clsDed === 0 ? "No change required." : "Set explicit width/height on images and reserve space for embeds.",
      expectedImpact: clsDed > 0 ? `+${clsDed} Performance points` : "0",
    });

    const fcp = psi.fcp ?? 0;
    const fcpDed = fcp > 3000 ? 20 : fcp > 1800 ? 12 : fcp > 800 ? 4 : 0;
    breakdown.push({
      id: "perf_fcp",
      category: "Performance",
      check: "First Contentful Paint (FCP)",
      status: fcpDed === 0 ? "passed" : fcpDed <= 4 ? "warning" : "failed",
      severity: fcpDed >= 12 ? "medium" : "info",
      score: 20 - fcpDed,
      maxScore: 20,
      measuredValue: `${(fcp / 1000).toFixed(2)}s`,
      expectedValue: "<= 1.80s",
      evidence: `PageSpeed Insights FCP: ${Math.round(fcp)}ms`,
      impact: `First content painted in ${Math.round(fcp)}ms.`,
      formula: "20 pts (<=0.8s), 16 pts (<=1.8s), 8 pts (<=3.0s), 0 pts (>3.0s)",
      opportunity: fcpDed === 0 ? "No change required." : "Minimize critical CSS and font-blocking delays.",
      expectedImpact: fcpDed > 0 ? `+${fcpDed} Performance points` : "0",
    });

    const tbt = psi.tbt ?? 0;
    const tbtDed = tbt > 600 ? 20 : tbt > 200 ? 12 : tbt > 100 ? 4 : 0;
    breakdown.push({
      id: "perf_tbt",
      category: "Performance",
      check: "Total Blocking Time (TBT)",
      status: tbtDed === 0 ? "passed" : tbtDed <= 4 ? "warning" : "failed",
      severity: tbtDed >= 12 ? "medium" : "info",
      score: 20 - tbtDed,
      maxScore: 20,
      measuredValue: `${Math.round(tbt)}ms`,
      expectedValue: "<= 200ms",
      evidence: `PageSpeed Insights TBT: ${Math.round(tbt)}ms`,
      impact: `Main thread blocked for ${Math.round(tbt)}ms.`,
      formula: "20 pts (<=100ms), 16 pts (<=200ms), 8 pts (<=600ms), 0 pts (>600ms)",
      opportunity: tbtDed === 0 ? "No change required." : "Code-split heavy JavaScript bundles.",
      expectedImpact: tbtDed > 0 ? `+${tbtDed} Performance points` : "0",
    });

    const ttfbDed = responseTime > 1500 ? 10 : responseTime > 800 ? 6 : responseTime > 400 ? 2 : 0;
    breakdown.push({
      id: "perf_ttfb",
      category: "Performance",
      check: "Server Response Latency (TTFB)",
      status: ttfbDed === 0 ? "passed" : ttfbDed <= 2 ? "warning" : "failed",
      severity: ttfbDed >= 6 ? "medium" : "info",
      score: 10 - ttfbDed,
      maxScore: 10,
      measuredValue: `${responseTime}ms`,
      expectedValue: "<= 400ms",
      evidence: `Crawl TTFB measured at ${responseTime}ms`,
      impact: `Server responded in ${responseTime}ms.`,
      formula: "10 pts (<=400ms), 8 pts (<=800ms), 4 pts (<=1500ms), 0 pts (>1500ms)",
      opportunity: ttfbDed === 0 ? "No change required." : "Enable edge caching or optimize origin response time.",
      expectedImpact: ttfbDed > 0 ? `+${ttfbDed} Performance points` : "0",
    });

    performance_score = normalizeCategoryScore(breakdown, "Performance");
  } else if (hasTimings) {
    const respDed = responseTime > 2000 ? 40 : responseTime > 1000 ? 25 : responseTime > 500 ? 12 : 0;
    breakdown.push({
      id: "perf_server_latency",
      category: "Performance",
      check: "Server Response Latency",
      status: respDed === 0 ? "passed" : respDed <= 12 ? "warning" : "failed",
      severity: respDed >= 25 ? "medium" : "info",
      score: 40 - respDed,
      maxScore: 40,
      measuredValue: `${responseTime}ms`,
      expectedValue: "<= 500ms",
      evidence: `Edge crawl HTTP TTFB: ${responseTime}ms`,
      impact: `Initial server response took ${responseTime}ms.`,
      formula: "40 pts (<=500ms), 28 pts (<=1000ms), 15 pts (<=2000ms), 0 pts (>2000ms)",
      opportunity: respDed === 0 ? "No change required." : "Add CDN caching and optimize server response time.",
      expectedImpact: respDed > 0 ? `+${respDed} Performance points` : "0",
    });

    const loadDed = loadTime > 4000 ? 40 : loadTime > 2000 ? 25 : loadTime > 1000 ? 12 : 0;
    breakdown.push({
      id: "perf_html_load",
      category: "Performance",
      check: "HTML Document Transfer Time",
      status: loadDed === 0 ? "passed" : loadDed <= 12 ? "warning" : "failed",
      severity: loadDed >= 25 ? "medium" : "info",
      score: 40 - loadDed,
      maxScore: 40,
      measuredValue: `${loadTime}ms`,
      expectedValue: "<= 1000ms",
      evidence: `HTML fetch completed in ${loadTime}ms`,
      impact: `HTML payload downloaded in ${loadTime}ms.`,
      formula: "40 pts (<=1000ms), 28 pts (<=2000ms), 15 pts (<=4000ms), 0 pts (>4000ms)",
      opportunity: loadDed === 0 ? "No change required." : "Enable gzip/brotli compression and trim HTML size.",
      expectedImpact: loadDed > 0 ? `+${loadDed} Performance points` : "0",
    });

    const htmlKb = (parsed.rawHtmlLength || 0) / 1024;
    const weightDed = (htmlKb > 250 ? 10 : 0) + (images.length > 20 ? 10 : 0);
    breakdown.push({
      id: "perf_page_weight",
      category: "Performance",
      check: "HTML Weight & Image Count",
      status: weightDed === 0 ? "passed" : "warning",
      severity: "low",
      score: 20 - weightDed,
      maxScore: 20,
      measuredValue: `${htmlKb.toFixed(1)} KB, ${images.length} images`,
      expectedValue: "<= 250 KB HTML, <= 20 images",
      evidence: `HTML document is ${htmlKb.toFixed(1)} KB with ${images.length} <img> tags`,
      impact: weightDed === 0 ? "Lean HTML weight." : "Large HTML payload or high image count detected.",
      formula: "20 pts minus 10 pts if HTML > 250 KB, minus 10 pts if > 20 images",
      opportunity: weightDed === 0 ? "No change required." : "Lazy-load offscreen images and trim inline HTML bloat.",
      expectedImpact: weightDed > 0 ? `+${weightDed} Performance points` : "0",
    });

    breakdown.push({
      id: "perf_cwv_unavailable",
      category: "Performance",
      check: "Core Web Vitals (LCP / CLS / FCP)",
      status: "unsupported",
      severity: "info",
      score: 0,
      maxScore: 0,
      measuredValue: "Unavailable",
      expectedValue: "Google PSI Lab Metrics",
      evidence: "Google PageSpeed Insights metrics were not returned for this crawl",
      impact: "Performance score reflects server HTTP timings only, not browser-rendered Core Web Vitals.",
      formula: "Excluded from Performance denominator when PSI is unavailable",
      opportunity: "Configure PAGESPEED_API_KEY in Edge Function secrets for reliable CWV.",
      expectedImpact: "N/A",
      unsupportedReason: "Google PageSpeed Insights data was unavailable during this crawl.",
    });

    performance_score = normalizeCategoryScore(breakdown, "Performance");
  } else {
    breakdown.push({
      id: "perf_unavailable",
      category: "Performance",
      check: "Performance & Core Web Vitals",
      status: "unsupported",
      severity: "info",
      score: 0,
      maxScore: 0,
      measuredValue: "Unavailable",
      expectedValue: "PSI CWV or HTTP timings",
      evidence: "Neither Google PSI metrics nor crawl response timings were captured",
      impact: "Performance was excluded from the overall score instead of assigning a placeholder.",
      formula: "Excluded from overall score when performance_score is null",
      opportunity: "Re-run audit to capture server response timings or configure PSI.",
      expectedImpact: "N/A",
      unsupportedReason: "No Google PageSpeed Insights or crawl response timing measurements available.",
    });
    performance_score = null;
  }

  // =========================================================
  // 6. NORMALIZED CATEGORY & OVERALL SCORES
  // =========================================================
  const seoScoreOrNull = normalizeCategoryScore(breakdown, "SEO");
  const accessibilityScoreOrNull = normalizeCategoryScore(breakdown, "Accessibility");
  const securityScoreOrNull = normalizeCategoryScore(breakdown, "Security");
  const contentScoreOrNull = normalizeCategoryScore(breakdown, "Content");

  const seo_score = seoScoreOrNull ?? 0;
  const accessibility_score = accessibilityScoreOrNull ?? 0;
  const security_score = securityScoreOrNull ?? 0;
  const content_score = contentScoreOrNull ?? 0;

  const categoryAvailability = {
    SEO: seoScoreOrNull !== null,
    Accessibility: accessibilityScoreOrNull !== null,
    Security: securityScoreOrNull !== null,
    Content: contentScoreOrNull !== null,
    Performance: performance_score !== null,
  };

  const pillars: Array<{ name: string; weight: number; score: number | null }> = [
    { name: "SEO", weight: 30, score: seoScoreOrNull },
    { name: "Accessibility", weight: 20, score: accessibilityScoreOrNull },
    { name: "Security", weight: 20, score: securityScoreOrNull },
    { name: "Content", weight: 15, score: contentScoreOrNull },
    { name: "Performance", weight: 15, score: performance_score },
  ];

  const activePillars = pillars.filter((p): p is { name: string; weight: number; score: number } => p.score !== null);
  const totalActiveWeight = activePillars.reduce((sum, p) => sum + p.weight, 0);
  const categoriesEvaluated = activePillars.length;
  const performanceIncluded = performance_score !== null;

  let overall_score = 0;
  if (totalActiveWeight > 0) {
    const weightedSum = activePillars.reduce((sum, p) => sum + p.score * p.weight, 0);
    overall_score = clampScore(weightedSum / totalActiveWeight);
  }

  let formulaDescription: string;
  if (categoriesEvaluated === 5) {
    formulaDescription = "5-pillar weighted average: SEO 30%, Accessibility 20%, Security 20%, Content 15%, Performance 15%";
  } else if (categoriesEvaluated === 4 && !performanceIncluded) {
    formulaDescription = "Performance excluded (unavailable). 4-pillar renormalized weights: SEO 35.3%, Accessibility 23.5%, Security 23.5%, Content 17.6%";
  } else if (categoriesEvaluated === 0) {
    formulaDescription = "No categories had supported checks to evaluate.";
  } else {
    const excluded = pillars.filter((p) => p.score === null).map((p) => p.name).join(", ");
    const included = activePillars
      .map((p) => `${p.name} ${((p.weight / totalActiveWeight) * 100).toFixed(1)}%`)
      .join(", ");
    formulaDescription = `Excluded unavailable categories (${excluded}). ${categoriesEvaluated}-pillar renormalized weights: ${included}`;
  }

  const supportedChecksCount = breakdown.filter((c) => c.status !== "unsupported").length;
  const unsupportedChecksCount = breakdown.length - supportedChecksCount;
  const confidence = calculateCanonicalConfidence(parsed, breakdown, performance_score, options);

  return {
    overall_score,
    seo_score,
    accessibility_score,
    security_score,
    content_score,
    performance_score,
    readability_score: readability.score,
    readability_label: readability.label,
    breakdown,
    confidence,
    scoringMetadata: {
      performanceIncluded,
      categoriesEvaluated,
      totalCategories: 5,
      supportedChecksCount,
      unsupportedChecksCount,
      formulaDescription,
      categoryAvailability,
    },
  };
}

// Backward-compatible wrapper used by crawlOrchestrator.ts
export interface ComputedQualityScores {
  overall_score: number;
  seo_score: number;
  accessibility_score: number;
  security_score: number;
  content_score: number;
  performance_score: number | null;
  breakdown: CanonicalCheckResult[];
  confidence: CanonicalConfidence;
  scoringMetadata: ScoringMetadata;
}

export function computeQualityScores(parsed: ScorablePageInput, options: ScoringOptions = {}): ComputedQualityScores {
  const result = computeCanonicalScores(parsed, options);
  return {
    overall_score: result.overall_score,
    seo_score: result.seo_score,
    accessibility_score: result.accessibility_score,
    security_score: result.security_score,
    content_score: result.content_score,
    performance_score: result.performance_score,
    breakdown: result.breakdown,
    confidence: result.confidence,
    scoringMetadata: result.scoringMetadata,
  };
}
