import type {
  WebsiteAudit,
  HistoryDiffReport,
  DiffCheckItem,
  CategoryScoreDelta,
  PerformanceSourceMethod,
} from "../../types";

type BreakdownEntry = NonNullable<WebsiteAudit["audit_data"]["breakdown"]>[number];

const LEGACY_CHECK_ID_MAP: Record<string, string> = {
  "title tag presence": "seo_title_presence",
  "title tag length": "seo_title_length",
  "meta description presence": "seo_meta_description_presence",
  "meta description length": "seo_meta_description_length",
  "single h1 tag": "seo_single_h1",
  "h2 subheadings": "seo_subheadings_h2",
  "canonical tag": "seo_canonical",
  "viewport meta tag": "seo_viewport",
  "open graph tags": "seo_open_graph",
  "html lang attribute": "a11y_html_lang",
  "heading hierarchy": "a11y_heading_sequence",
  "image alt attributes": "a11y_image_alt",
  "form input labels": "a11y_form_labels",
  "mobile zoom / viewport scaling": "a11y_zoom_scaling",
  "content-security-policy (csp)": "sec_csp",
  "strict-transport-security (hsts)": "sec_hsts",
  "x-frame-options": "sec_x_frame",
  "x-content-type-options": "sec_x_content_type",
  "content depth": "content_word_depth",
  "readability": "content_readability",
  "largest contentful paint (lcp)": "perf_lcp",
  "cumulative layout shift (cls)": "perf_cls",
  "first contentful paint (fcp)": "perf_fcp",
  "total blocking time (tbt)": "perf_tbt",
  "time to first byte (ttfb)": "perf_ttfb",
  "server response latency": "perf_server_latency",
  "html load time": "perf_html_load",
  "page html weight": "perf_page_weight",
  "core web vitals (psi)": "perf_cwv_unavailable",
  "performance evaluation": "perf_unavailable",
};

export function resolveStableCheckId(item: Pick<BreakdownEntry, "id" | "category" | "check">): string {
  if (item.id && item.id.trim().length > 0) {
    return item.id.trim();
  }
  const normalizedLabel = item.check.trim().toLowerCase();
  if (LEGACY_CHECK_ID_MAP[normalizedLabel]) {
    return LEGACY_CHECK_ID_MAP[normalizedLabel];
  }
  const catSlug = item.category.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_");
  const checkSlug = normalizedLabel.replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `legacy_${catSlug}_${checkSlug}`;
}

export function detectPerformanceMethod(audit: WebsiteAudit): PerformanceSourceMethod {
  const perf = audit.audit_data?.parsed?.performanceDetails;
  const hasPsi = Boolean(
    perf &&
      (perf.lcp !== null ||
        perf.cls !== null ||
        perf.fcp !== null ||
        perf.tbt !== null ||
        perf.speedIndex !== null),
  );
  if (hasPsi) return "psi";
  if (audit.performance_score !== null && audit.performance_score !== undefined) {
    return "http_fallback";
  }
  return "unavailable";
}

function normalizeComparableTarget(rawUrl: string): { host: string; path: string } {
  try {
    const u = new URL(rawUrl.startsWith("http") ? rawUrl : `https://${rawUrl}`);
    return {
      host: u.hostname.toLowerCase().replace(/^www\./, ""),
      path: u.pathname.replace(/\/+$/, "") || "/",
    };
  } catch {
    return { host: rawUrl.toLowerCase(), path: "/" };
  }
}

const SEVERITY_RANK: Record<string, number> = {
  info: 0,
  low: 1,
  medium: 2,
  high: 3,
  critical: 4,
};

function inferSeverity(item: BreakdownEntry): string {
  if (item.severity) return item.severity;
  if (item.status === "failed") return "high";
  if (item.status === "warning") return "medium";
  return "info";
}

function parseNumericMeasure(val?: string): { value: number; unit: string } | null {
  if (!val) return null;
  const match = val.trim().match(/^(-?\d+(?:\.\d+)?)\s*(ms|s|kb|mb|%)?/i);
  if (!match) return null;
  let num = parseFloat(match[1]);
  let unit = (match[2] || "").toLowerCase();
  if (Number.isNaN(num)) return null;
  if (unit === "s") {
    num = num * 1000;
    unit = "ms";
  } else if (unit === "mb") {
    num = num * 1024;
    unit = "kb";
  }
  return { value: num, unit };
}

function isWithinMeasurementNoise(id: string, prevVal?: string, currVal?: string): boolean {
  if (!id.startsWith("perf_")) return false;
  const a = parseNumericMeasure(prevVal);
  const b = parseNumericMeasure(currVal);
  if (!a || !b || a.unit !== b.unit) return false;

  const diff = Math.abs(b.value - a.value);
  const base = Math.max(Math.abs(a.value), 1);
  const rel = diff / base;

  if (id === "perf_cls") {
    return diff <= 0.05;
  }
  if (id === "perf_page_weight") {
    return diff <= 15 || rel <= 0.10;
  }
  // Timing metrics in ms: within 200ms or 15% is typical network jitter
  return diff <= 200 || rel <= 0.15;
}

function buildCategoryDelta(
  prevScore: number | null,
  currScore: number | null,
  prevAvailable = true,
  currAvailable = true,
  incompatibleReason?: string,
): CategoryScoreDelta {
  const p = prevAvailable ? prevScore : null;
  const c = currAvailable ? currScore : null;
  if (incompatibleReason) {
    return {
      prev: p,
      curr: c,
      delta: null,
      comparable: false,
      note: incompatibleReason,
    };
  }
  if (p === null || c === null) {
    return {
      prev: p,
      curr: c,
      delta: null,
      comparable: false,
      note: p === null && c === null ? "Unavailable in both audits" : "Unavailable in one audit",
    };
  }
  return {
    prev: p,
    curr: c,
    delta: Math.round((c - p) * 10) / 10,
    comparable: true,
  };
}

export function compareAudits(prev: WebsiteAudit, curr: WebsiteAudit): HistoryDiffReport {
  const prevTarget = normalizeComparableTarget(prev.url);
  const currTarget = normalizeComparableTarget(curr.url);
  const scopeWarnings: string[] = [];
  let scopeCompatible = true;

  if (prev.project_id && curr.project_id && prev.project_id !== curr.project_id) {
    scopeCompatible = false;
    scopeWarnings.push("Audits belong to different projects; cross-project comparison may be invalid.");
  }

  if (prevTarget.host !== currTarget.host) {
    scopeCompatible = false;
    scopeWarnings.push(`Different domains compared (${prevTarget.host} vs ${currTarget.host}).`);
  } else if (prevTarget.path !== currTarget.path) {
    scopeCompatible = false;
    scopeWarnings.push(`Different URL paths compared (${prevTarget.path} vs ${currTarget.path}).`);
  }

  if (prev.audit_data?.parsed?.error || curr.audit_data?.parsed?.error) {
    scopeCompatible = false;
    scopeWarnings.push("One or both audits recorded a crawl/fetch error.");
  }

  if (prev.audit_data?.parsed?.isClientRendered || curr.audit_data?.parsed?.isClientRendered) {
    scopeWarnings.push("One or both audits used static HTML on a client-rendered SPA; JS-rendered content was not evaluated.");
  }

  const prevStatus = prev.audit_data?.parsed?.statusCode;
  const currStatus = curr.audit_data?.parsed?.statusCode;
  if ((prevStatus && prevStatus >= 400) || (currStatus && currStatus >= 400)) {
    scopeCompatible = false;
    scopeWarnings.push(`HTTP error status encountered (baseline: ${prevStatus ?? "N/A"}, current: ${currStatus ?? "N/A"}).`);
  }

  const prevMeta = prev.audit_data?.scoringMetadata;
  const currMeta = curr.audit_data?.scoringMetadata;
  if (
    prevMeta &&
    currMeta &&
    (prevMeta.categoriesEvaluated !== currMeta.categoriesEvaluated ||
      prevMeta.totalCategories !== currMeta.totalCategories)
  ) {
    scopeWarnings.push(
      `Audit completeness differs (baseline evaluated ${prevMeta.categoriesEvaluated}/${prevMeta.totalCategories} pillars vs current ${currMeta.categoriesEvaluated}/${currMeta.totalCategories} pillars).`,
    );
  }
  const prevPerfMethod = detectPerformanceMethod(prev);
  const currPerfMethod = detectPerformanceMethod(curr);
  const performanceComparable =
    prevPerfMethod !== "unavailable" &&
    currPerfMethod !== "unavailable" &&
    prevPerfMethod === currPerfMethod;

  if (
    prevPerfMethod !== "unavailable" &&
    currPerfMethod !== "unavailable" &&
    prevPerfMethod !== currPerfMethod
  ) {
    scopeWarnings.push(
      `Performance measurement methods differ (${prevPerfMethod === "psi" ? "PageSpeed Insights" : "HTTP timings"} vs ${currPerfMethod === "psi" ? "PageSpeed Insights" : "HTTP timings"}); performance scores are not directly comparable.`,
    );
  }

  const prevAvail = prevMeta?.categoryAvailability;
  const currAvail = currMeta?.categoryAvailability;

  const scoreComparison = {
    overall: buildCategoryDelta(prev.overall_score, curr.overall_score),
    seo: buildCategoryDelta(prev.seo_score, curr.seo_score, prevAvail?.SEO !== false, currAvail?.SEO !== false),
    accessibility: buildCategoryDelta(
      prev.accessibility_score,
      curr.accessibility_score,
      prevAvail?.Accessibility !== false,
      currAvail?.Accessibility !== false,
    ),
    security: buildCategoryDelta(
      prev.security_score,
      curr.security_score,
      prevAvail?.Security !== false,
      currAvail?.Security !== false,
    ),
    content: buildCategoryDelta(
      prev.content_score,
      curr.content_score,
      prevAvail?.Content !== false,
      currAvail?.Content !== false,
    ),
    performance: buildCategoryDelta(
      prev.performance_score,
      curr.performance_score,
      prevPerfMethod !== "unavailable",
      currPerfMethod !== "unavailable",
      prevPerfMethod !== "unavailable" && currPerfMethod !== "unavailable" && prevPerfMethod !== currPerfMethod
        ? "Measurement method changed (PSI vs HTTP timings)"
        : undefined,
    ),
  };

  const scoreChange = {
    overall: scoreComparison.overall.delta ?? 0,
    seo: scoreComparison.seo.delta ?? 0,
    accessibility: scoreComparison.accessibility.delta ?? 0,
    security: scoreComparison.security.delta ?? 0,
    content: scoreComparison.content.delta ?? 0,
    performance: scoreComparison.performance.delta ?? 0,
  };

  // Index checks by stable ID
  const prevChecks = prev.audit_data?.breakdown || [];
  const currChecks = curr.audit_data?.breakdown || [];
  const legacyCompatibilityUsed =
    prevChecks.some((c) => !c.id) || currChecks.some((c) => !c.id);
  if (legacyCompatibilityUsed) {
    scopeWarnings.push("Legacy audit format detected; checks were matched using canonical label compatibility mapping.");
  }

  const prevMap = new Map<string, BreakdownEntry>();
  for (const c of prevChecks) {
    prevMap.set(resolveStableCheckId(c), c);
  }
  const currMap = new Map<string, BreakdownEntry>();
  for (const c of currChecks) {
    currMap.set(resolveStableCheckId(c), c);
  }

  const allIds = new Set<string>([...prevMap.keys(), ...currMap.keys()]);

  const newIssues: DiffCheckItem[] = [];
  const newlyEvaluatedIssues: DiffCheckItem[] = [];
  const resolvedIssues: DiffCheckItem[] = [];
  const persistentIssues: DiffCheckItem[] = [];
  const worsenedIssues: DiffCheckItem[] = [];
  const improvedIssues: DiffCheckItem[] = [];
  const measurementVariations: DiffCheckItem[] = [];
  const unsupportedChecks: DiffCheckItem[] = [];

  for (const id of allIds) {
    const prevCheck = prevMap.get(id);
    const currCheck = currMap.get(id);

    // 1. Unsupported or missing checks (NEVER falsely claim resolved)
    if (!currCheck || currCheck.status === "unsupported") {
      if (prevCheck && (prevCheck.status === "failed" || prevCheck.status === "warning")) {
        unsupportedChecks.push({
          id,
          category: prevCheck.category,
          check: prevCheck.check,
          classification: "unsupported",
          prevStatus: prevCheck.status,
          currStatus: currCheck ? "unsupported" : "missing",
          prevSeverity: inferSeverity(prevCheck),
          prevMeasuredValue: prevCheck.measuredValue,
          evidence: currCheck?.unsupportedReason || "Check could not be evaluated in the newer audit; cannot confirm resolution.",
          reason: "Not evaluated in newer audit — resolution unverified.",
        });
      } else if (currCheck?.status === "unsupported") {
        unsupportedChecks.push({
          id,
          category: currCheck.category,
          check: currCheck.check,
          classification: "unsupported",
          prevStatus: prevCheck ? prevCheck.status : "missing",
          currStatus: "unsupported",
          evidence: currCheck.unsupportedReason || "Check is unsupported in this audit context.",
          reason: currCheck.unsupportedReason || "Unsupported in current audit.",
        });
      }
      continue;
    }

    if (!prevCheck || prevCheck.status === "unsupported") {
      if (currCheck.status === "failed" || currCheck.status === "warning") {
        newlyEvaluatedIssues.push({
          id,
          category: currCheck.category,
          check: currCheck.check,
          classification: "newly_evaluated",
          prevStatus: prevCheck ? "unsupported" : "missing",
          currStatus: currCheck.status,
          currSeverity: inferSeverity(currCheck),
          currMeasuredValue: currCheck.measuredValue,
          evidence: currCheck.evidence,
          impact: currCheck.impact,
          suggestedFix: currCheck.suggestedFix,
          reason:
            prevCheck?.status === "unsupported"
              ? "Baseline marked this check unsupported; newly evaluated and flagged in current audit."
              : "Baseline did not include this check; newly evaluated in current audit (not a regression from passing).",
        });
      }
      continue;
    }

    const prevStatusVal = prevCheck.status;
    const currStatusVal = currCheck.status;
    const prevSev = inferSeverity(prevCheck);
    const currSev = inferSeverity(currCheck);

    // Both passed -> no issue
    if (prevStatusVal === "passed" && currStatusVal === "passed") {
      continue;
    }

    // Performance measurement noise suppression
    if (
      id.startsWith("perf_") &&
      isWithinMeasurementNoise(id, prevCheck.measuredValue, currCheck.measuredValue) &&
      !(prevStatusVal === "passed" && currStatusVal === "failed") &&
      !(prevStatusVal === "failed" && currStatusVal === "passed")
    ) {
      measurementVariations.push({
        id,
        category: currCheck.category,
        check: currCheck.check,
        classification: "measurement_variation",
        prevStatus: prevStatusVal,
        currStatus: currStatusVal,
        prevSeverity: prevSev,
        currSeverity: currSev,
        prevMeasuredValue: prevCheck.measuredValue,
        currMeasuredValue: currCheck.measuredValue,
        evidence: currCheck.evidence,
        reason: "Change is within normal network/measurement tolerance.",
      });
      continue;
    }

    // 2. Resolved: failed/warning -> passed
    if ((prevStatusVal === "failed" || prevStatusVal === "warning") && currStatusVal === "passed") {
      resolvedIssues.push({
        id,
        category: currCheck.category,
        check: currCheck.check,
        classification: "resolved",
        prevStatus: prevStatusVal,
        currStatus: "passed",
        prevSeverity: prevSev,
        currSeverity: currSev,
        prevMeasuredValue: prevCheck.measuredValue,
        currMeasuredValue: currCheck.measuredValue,
        evidence: currCheck.evidence,
        impact: currCheck.impact,
        reason: `Confirmed passing in current audit (${currCheck.measuredValue || "verified"}).`,
      });
      continue;
    }

    // 3. Worsened: passed -> warning/failed, warning -> failed, or severity escalated
    if (
      (prevStatusVal === "passed" && (currStatusVal === "warning" || currStatusVal === "failed")) ||
      (prevStatusVal === "warning" && currStatusVal === "failed") ||
      (SEVERITY_RANK[currSev] ?? 0) > (SEVERITY_RANK[prevSev] ?? 0)
    ) {
      worsenedIssues.push({
        id,
        category: currCheck.category,
        check: currCheck.check,
        classification: "worsened",
        prevStatus: prevStatusVal,
        currStatus: currStatusVal,
        prevSeverity: prevSev,
        currSeverity: currSev,
        prevMeasuredValue: prevCheck.measuredValue,
        currMeasuredValue: currCheck.measuredValue,
        evidence: currCheck.evidence,
        impact: currCheck.impact,
        suggestedFix: currCheck.suggestedFix,
        reason: `Regressed from ${prevStatusVal} (${prevSev}) to ${currStatusVal} (${currSev}).`,
      });
      continue;
    }

    // 4. Improved (still not passed): failed -> warning or severity decreased
    if (
      (prevStatusVal === "failed" && currStatusVal === "warning") ||
      (SEVERITY_RANK[currSev] ?? 0) < (SEVERITY_RANK[prevSev] ?? 0)
    ) {
      improvedIssues.push({
        id,
        category: currCheck.category,
        check: currCheck.check,
        classification: "improved",
        prevStatus: prevStatusVal,
        currStatus: currStatusVal,
        prevSeverity: prevSev,
        currSeverity: currSev,
        prevMeasuredValue: prevCheck.measuredValue,
        currMeasuredValue: currCheck.measuredValue,
        evidence: currCheck.evidence,
        impact: currCheck.impact,
        suggestedFix: currCheck.suggestedFix,
        reason: `Improved from ${prevStatusVal} (${prevSev}) to ${currStatusVal} (${currSev}), though still requires attention.`,
      });
      continue;
    }

    // 5. Persistent: same non-passing status & severity
    persistentIssues.push({
      id,
      category: currCheck.category,
      check: currCheck.check,
      classification: "persistent",
      prevStatus: prevStatusVal,
      currStatus: currStatusVal,
      prevSeverity: prevSev,
      currSeverity: currSev,
      prevMeasuredValue: prevCheck.measuredValue,
      currMeasuredValue: currCheck.measuredValue,
      evidence: currCheck.evidence,
      impact: currCheck.impact,
      suggestedFix: currCheck.suggestedFix,
      reason: `Still ${currStatusVal} since baseline audit.`,
    });
  }

  // Build scoreDrivers explanations
  const scoreDrivers: string[] = [];
  if (resolvedIssues.length > 0) {
    scoreDrivers.push(`${resolvedIssues.length} issue(s) resolved (${resolvedIssues.slice(0, 3).map((i) => i.check).join(", ")}).`);
  }
  if (worsenedIssues.length > 0) {
    scoreDrivers.push(`${worsenedIssues.length} issue(s) worsened (${worsenedIssues.slice(0, 3).map((i) => i.check).join(", ")}).`);
  }
  if (newIssues.length > 0) {
    scoreDrivers.push(`${newIssues.length} new issue(s) detected (${newIssues.slice(0, 3).map((i) => i.check).join(", ")}).`);
  }
  if (newlyEvaluatedIssues.length > 0) {
    scoreDrivers.push(`${newlyEvaluatedIssues.length} newly evaluated issue(s) not tested in baseline (${newlyEvaluatedIssues.slice(0, 3).map((i) => i.check).join(", ")}).`);
  }
  if (scoreDrivers.length === 0 && scoreComparison.overall.delta === 0) {
    scoreDrivers.push("No significant check-level changes between the selected audits.");
  }

  // Backward-compatible regressions & improvements arrays
  const regressions: HistoryDiffReport["regressions"] = [
    ...worsenedIssues.map((w) => ({
      category: w.category,
      message: `${w.check}: ${w.reason}${w.impact ? ` Impact: ${w.impact}` : ""}`,
      severity: (w.currStatus === "failed" ? "high" : "medium") as "high" | "medium" | "low",
    })),
    ...newIssues.map((n) => ({
      category: n.category,
      message: `New issue — ${n.check}: ${n.reason}`,
      severity: (n.currStatus === "failed" ? "high" : "medium") as "high" | "medium" | "low",
    })),
  ];

  const improvements: HistoryDiffReport["improvements"] = [
    ...resolvedIssues.map((r) => ({
      category: r.category,
      message: `Resolved: ${r.check}. ${r.reason}`,
      severity: "low" as const,
    })),
    ...improvedIssues.map((im) => ({
      category: im.category,
      message: `Improved: ${im.check}. ${im.reason}`,
      severity: "low" as const,
    })),
  ];

  const prevParsed = prev.audit_data?.parsed;
  const currParsed = curr.audit_data?.parsed;

  return {
    prevAuditId: prev.id,
    currAuditId: curr.id,
    prevCreatedAt: prev.created_at,
    currCreatedAt: curr.created_at,
    prevUrl: prev.url,
    currUrl: curr.url,
    scopeCompatible,
    scopeWarnings,
    legacyCompatibilityUsed,
    prevPerformanceMethod: prevPerfMethod,
    currPerformanceMethod: currPerfMethod,
    performanceComparable,
    scoreComparison,
    scoreDrivers,
    scoreChange,
    newIssues,
    newlyEvaluatedIssues,
    resolvedIssues,
    persistentIssues,
    worsenedIssues,
    improvedIssues,
    measurementVariations,
    unsupportedChecks,
    regressions,
    improvements,
    metaChanges: {
      titleChanged: prevParsed?.title !== currParsed?.title,
      prevTitle: prevParsed?.title || null,
      currTitle: currParsed?.title || null,
      descChanged: prevParsed?.metaDescription !== currParsed?.metaDescription,
      prevDesc: prevParsed?.metaDescription || null,
      currDesc: currParsed?.metaDescription || null,
    },
  };
}
