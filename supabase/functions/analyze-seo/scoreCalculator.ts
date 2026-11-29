import { ParsedPage } from "./types.ts";

export interface ComputedQualityScores {
  seo_score: number;
  accessibility_score: number;
  security_score: number;
  content_score: number;
  performance_score: number | null;
}

export function computeQualityScores(parsed: ParsedPage): ComputedQualityScores {
  // 1. SEO Score
  let seo_score = 100;
  const titleLen = parsed.title?.length ?? 0;
  if (!parsed.title) seo_score -= 20;
  else if (titleLen < 30 || titleLen > 60) seo_score -= 8;

  const descLen = parsed.metaDescription?.length ?? 0;
  if (!parsed.metaDescription) seo_score -= 20;
  else if (descLen < 70 || descLen > 160) seo_score -= 8;

  const h1Count = parsed.headings?.filter((h) => h.level === 1).length ?? 0;
  if (h1Count === 0) seo_score -= 15;
  else if (h1Count > 1) seo_score -= 8;

  const h2Count = parsed.headings?.filter((h) => h.level === 2).length ?? 0;
  if (h2Count === 0) seo_score -= 10;
  else if (h2Count === 1) seo_score -= 5;

  if (!parsed.canonical) seo_score -= 10;
  if (!parsed.viewport) seo_score -= 10;
  if (!parsed.ogTags || Object.keys(parsed.ogTags).length === 0) seo_score -= 7;

  seo_score = Math.max(10, Math.min(100, seo_score));

  // 2. Accessibility Score
  let accessibility_score = 100;
  const accessibility = parsed.accessibilityFlags || {
    hasLang: false,
    hasHeadingSequenceViolation: false,
    imagesMissingAltCount: 0,
    totalImagesCount: 0,
    missingFormLabelsCount: 0,
    zoomDisabled: false,
  };

  if (!accessibility.hasLang) accessibility_score -= 25;
  if (accessibility.hasHeadingSequenceViolation) accessibility_score -= 15;

  if (accessibility.totalImagesCount > 0) {
    const missingRatio = accessibility.imagesMissingAltCount / accessibility.totalImagesCount;
    accessibility_score -= Math.round(missingRatio * 30);
  }

  const missingLabels = accessibility.missingFormLabelsCount || 0;
  accessibility_score -= Math.min(15, missingLabels * 5);

  if (accessibility.zoomDisabled) accessibility_score -= 15;
  accessibility_score = Math.max(10, Math.min(100, accessibility_score));

  // 3. Security Score
  let security_score = 100;
  const security = parsed.securityHeaders || {
    hasCsp: false,
    hasHsts: false,
    hasXFrame: false,
    hasXContentType: false,
  };

  if (!security.hasCsp) security_score -= 25;
  if (!security.hasHsts) security_score -= 25;
  if (!security.hasXFrame) security_score -= 25;
  if (!security.hasXContentType) security_score -= 25;
  security_score = Math.max(10, Math.min(100, security_score));

  // 4. Content Score
  const wordCount = parsed.wordCount ?? 0;
  let content_score = 70;
  if (wordCount < 100) content_score = 25;
  else if (wordCount < 300) content_score = 45;
  else if (wordCount < 600) content_score = 75;
  else if (wordCount < 1000) content_score = 85;
  else content_score = 95;

  // 5. Performance Score
  let performance_score: number | null = null;
  const responseTime = parsed.responseTimeMs ?? 0;
  if (responseTime > 0) {
    let score = 100;
    if (responseTime > 3000) score -= 50;
    else if (responseTime > 1500) score -= 30;
    else if (responseTime > 800) score -= 15;
    else if (responseTime > 400) score -= 5;

    const loadTime = parsed.loadTimeMs ?? 0;
    if (loadTime > 5000) score -= 30;
    else if (loadTime > 3000) score -= 15;
    performance_score = Math.max(10, Math.min(100, score));
  }

  return {
    seo_score,
    accessibility_score,
    security_score,
    content_score,
    performance_score,
  };
}
