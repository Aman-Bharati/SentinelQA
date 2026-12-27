import type { ParsedPage, UnifiedPageModel } from "../types.ts";
import { analyzePage } from "./analyzer.ts";
import {
  computeCanonicalScores,
  type ScoringOptions,
} from "../../supabase/functions/analyze-seo/scoreCalculator.ts";

export function computeQualityScores(parsed: ParsedPage, options: ScoringOptions = {}) {
  const analysis = analyzePage(parsed);
  const canonical = computeCanonicalScores(parsed, options);

  return {
    overall_score: canonical.overall_score,
    seo_score: canonical.seo_score,
    accessibility_score: canonical.accessibility_score,
    security_score: canonical.security_score,
    content_score: canonical.content_score,
    performance_score: canonical.performance_score,
    analysis,
    breakdown: canonical.breakdown,
    confidence: canonical.confidence,
    scoringMetadata: canonical.scoringMetadata,
  };
}

export function normalizeCrawlPayload(parsed: ParsedPage): UnifiedPageModel {
  const scores = computeQualityScores(parsed);

  return {
    url: parsed.url,
    finalUrl: parsed.finalUrl,
    metadata: {
      title: parsed.title,
      description: parsed.metaDescription,
      keywords: parsed.metaKeywords,
      canonical: parsed.canonical,
      lang: parsed.lang,
      charset: parsed.charset,
      viewport: parsed.viewport,
    },
    metrics: {
      wordCount: parsed.wordCount,
      paragraphsCount: parsed.paragraphs.length,
      imagesCount: parsed.images.length,
      imagesMissingAltCount: parsed.accessibilityFlags?.imagesMissingAltCount || 0,
      linksInternalCount: parsed.links?.internal || 0,
      linksExternalCount: parsed.links?.external || 0,
      responseTimeMs: parsed.responseTimeMs,
      loadTimeMs: parsed.loadTimeMs,
    },
    scores: {
      overall: scores.overall_score,
      seo: scores.seo_score,
      performance: scores.performance_score,
      accessibility: scores.accessibility_score,
      security: scores.security_score,
      content: scores.content_score,
    },
    breakdown: scores.breakdown,
    parsed,
  };
}
