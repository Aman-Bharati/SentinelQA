import { useState } from "react";
import {
  GitCompare,
  TrendingUp,
  TrendingDown,
  CheckCircle2,
  ArrowRight,
  Download,
  ShieldAlert,
  Info,
} from "lucide-react";
import type { WebsiteAudit, DiffCheckItem, CategoryScoreDelta } from "../types";
import { compareAudits } from "../lib/analysis/historyDiff";
import { downloadComparisonReport } from "../lib/reportGenerator";

interface HistoryRegressionPanelProps {
  audits: WebsiteAudit[];
  projectName?: string;
}

function formatPointsDelta(delta: number | null): string {
  if (delta === null) return "N/A";
  if (delta === 0) return "0 pts";
  return delta > 0 ? `+${delta} pts` : `${delta} pts`;
}

function IssueGroupCard({
  title,
  description,
  items,
  tone,
  emptyText,
}: {
  title: string;
  description: string;
  items: DiffCheckItem[];
  tone: "rose" | "amber" | "emerald" | "cyan" | "slate";
  emptyText: string;
}) {
  const toneStyles = {
    rose: "bg-rose-500/5 border-rose-500/25 text-rose-400",
    amber: "bg-amber-500/5 border-amber-500/25 text-amber-300",
    emerald: "bg-emerald-500/5 border-emerald-500/25 text-emerald-400",
    cyan: "bg-cyan-500/5 border-cyan-500/25 text-cyan-400",
    slate: "bg-ink-900/40 border-ink-800 text-slate-400",
  }[tone];

  return (
    <div className="bg-ink-850/60 glass border border-ink-700 rounded-2xl p-5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h4 className="font-display font-semibold text-slate-100 text-sm">
          {title} ({items.length})
        </h4>
      </div>
      <p className="text-xs text-slate-400">{description}</p>
      {items.length === 0 ? (
        <div className="text-center py-5 text-slate-500 text-xs bg-ink-900/20 rounded-xl border border-ink-800">
          {emptyText}
        </div>
      ) : (
        <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
          {items.map((item) => (
            <div key={item.id} className={`p-3.5 border rounded-xl space-y-1 ${toneStyles}`}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-mono uppercase tracking-wider font-semibold">
                  {item.category} · {item.check}
                </span>
                {item.currSeverity && (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-ink-950/60 text-slate-300 uppercase">
                    {item.currSeverity}
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-200 leading-relaxed">{item.reason}</p>
              {(item.prevMeasuredValue || item.currMeasuredValue) && (
                <p className="text-[11px] font-mono text-slate-400">
                  {item.prevMeasuredValue ? `Before: ${item.prevMeasuredValue}` : ""}
                  {item.prevMeasuredValue && item.currMeasuredValue ? " → " : ""}
                  {item.currMeasuredValue ? `After: ${item.currMeasuredValue}` : ""}
                </p>
              )}
              {item.suggestedFix && (
                <p className="text-[11px] text-slate-400 pt-0.5">Fix: {item.suggestedFix}</p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function HistoryRegressionPanel({ audits, projectName }: HistoryRegressionPanelProps) {
  const [newerIdx, setNewerIdx] = useState<number>(0);
  const [olderIdx, setOlderIdx] = useState<number>(1);
  const [showNoise, setShowNoise] = useState<boolean>(false);

  if (audits.length < 2) {
    return (
      <div className="bg-ink-850/60 glass border border-ink-700 rounded-2xl p-6 text-center">
        <p className="text-sm text-slate-500 font-medium">Add more audits to compare changes and track quality regressions over time.</p>
      </div>
    );
  }

  const latestAudit = audits[newerIdx] || audits[0];
  const oldAudit = audits[olderIdx] || audits[1];
  const diff = compareAudits(oldAudit, latestAudit);

  const scoreCards: Array<{ label: string; metric: CategoryScoreDelta; badge?: string }> = [
    { label: "Overall Score", metric: diff.scoreComparison.overall },
    { label: "SEO", metric: diff.scoreComparison.seo },
    { label: "Accessibility", metric: diff.scoreComparison.accessibility },
    { label: "Security", metric: diff.scoreComparison.security },
    { label: "Content", metric: diff.scoreComparison.content },
    {
      label: "Performance",
      metric: diff.scoreComparison.performance,
      badge:
        diff.currPerformanceMethod === "psi"
          ? "PSI"
          : diff.currPerformanceMethod === "http_fallback"
            ? "HTTP Timings"
            : "Unavailable",
    },
  ];

  const handleExportComparison = () => {
    const agencyName = localStorage.getItem("white_label_agency_name") || undefined;
    const agencyLogoUrl = localStorage.getItem("white_label_agency_logo") || undefined;
    downloadComparisonReport(oldAudit, latestAudit, diff, {
      projectName,
      agencyName,
      agencyLogoUrl,
    });
  };

  return (
    <div className="space-y-6">
      {/* Selector and Title Banner */}
      <div className="bg-ink-850/60 glass border border-ink-700 rounded-2xl p-6 space-y-4">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/10 border border-cyan-500/20 flex items-center justify-center shrink-0">
              <GitCompare className="w-5 h-5 text-cyan-400" />
            </div>
            <div>
              <h3 className="text-sm font-display font-bold text-slate-100">Re-Audit Comparison & Regression Detector</h3>
              <p className="text-[11px] text-slate-400 mt-0.5 font-mono truncate max-w-md">
                {latestAudit.url}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs text-slate-400">
              Baseline:
              <select
                aria-label="Baseline Audit"
                value={olderIdx}
                onChange={(e) => setOlderIdx(Number(e.target.value))}
                className="ml-1.5 bg-ink-900 border border-ink-700 text-slate-300 text-xs rounded-xl px-2.5 py-1.5 focus:outline-none focus:border-cyan-500"
              >
                {audits.map((audit, idx) => (
                  <option key={`old-${audit.id}`} value={idx}>
                    {new Date(audit.created_at).toLocaleDateString()} ({audit.overall_score} pts)
                  </option>
                ))}
              </select>
            </label>

            <label className="text-xs text-slate-400">
              Current:
              <select
                aria-label="Current Audit"
                value={newerIdx}
                onChange={(e) => setNewerIdx(Number(e.target.value))}
                className="ml-1.5 bg-ink-900 border border-ink-700 text-slate-300 text-xs rounded-xl px-2.5 py-1.5 focus:outline-none focus:border-cyan-500"
              >
                {audits.map((audit, idx) => (
                  <option key={`new-${audit.id}`} value={idx}>
                    {new Date(audit.created_at).toLocaleDateString()} ({audit.overall_score} pts)
                  </option>
                ))}
              </select>
            </label>

            <button
              type="button"
              onClick={handleExportComparison}
              className="inline-flex items-center gap-1.5 bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/30 text-cyan-300 text-xs font-semibold px-3 py-1.5 rounded-xl transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              Export Client Comparison
            </button>
          </div>
        </div>

        {/* Scope Warnings & Score Drivers */}
        {(!diff.scopeCompatible || diff.scopeWarnings.length > 0) && (
          <div
            className={`p-3.5 rounded-xl border space-y-1 ${
              !diff.scopeCompatible
                ? "bg-rose-500/10 border-rose-500/30"
                : "bg-amber-500/10 border-amber-500/25"
            }`}
          >
            <div
              className={`flex items-center gap-1.5 text-xs font-semibold ${
                !diff.scopeCompatible ? "text-rose-300" : "text-amber-300"
              }`}
            >
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>
                {!diff.scopeCompatible
                  ? "Incompatible Snapshots — Direct Comparison Not Recommended"
                  : "Scope & Comparability Notice"}
              </span>
            </div>
            {diff.scopeWarnings.map((w, i) => (
              <p
                key={i}
                className={`text-xs pl-5 ${
                  !diff.scopeCompatible ? "text-rose-200/90" : "text-amber-200/90"
                }`}
              >
                {w}
              </p>
            ))}
          </div>
        )}

        {diff.scoreDrivers.length > 0 && (
          <div className="p-3 rounded-xl bg-ink-900/50 border border-ink-800 space-y-1">
            <div className="flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-wider text-slate-400">
              <Info className="w-3.5 h-3.5 text-cyan-400" />
              <span>What Changed</span>
            </div>
            {diff.scoreDrivers.map((d, i) => (
              <p key={i} className="text-xs text-slate-300 pl-5">{d}</p>
            ))}
          </div>
        )}
      </div>

      {/* Delta Score Changes Grid */}
      <div className="space-y-2">
        <div className="grid grid-cols-2 md:grid-cols-6 gap-4">
          {scoreCards.map((item) => {
            const { prev, curr, delta, comparable, note } = item.metric;
            return (
              <div key={item.label} className="bg-ink-900/40 border border-ink-800 rounded-xl p-4 flex flex-col justify-between">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wider">{item.label}</span>
                  {item.badge && (
                    <span className="text-[9px] font-mono px-1.5 py-0.5 rounded bg-ink-850 text-slate-400">
                      {item.badge}
                    </span>
                  )}
                </div>
                <div className="flex items-baseline gap-2 mt-2">
                  <span className="text-xl font-bold font-display text-slate-100">
                    {curr !== null ? curr : "N/A"}
                  </span>
                  {comparable && delta !== null ? (
                    <span
                      className={`text-[10px] font-bold flex items-center ${
                        delta > 0 ? "text-emerald-400" : delta < 0 ? "text-rose-400" : "text-slate-500"
                      }`}
                    >
                      {delta > 0 && <TrendingUp className="w-3.5 h-3.5 mr-0.5 inline" />}
                      {delta < 0 && <TrendingDown className="w-3.5 h-3.5 mr-0.5 inline" />}
                      {formatPointsDelta(delta)}
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono text-slate-500">N/A</span>
                  )}
                </div>
                <p className="text-[10px] text-slate-500 mt-1 font-mono">
                  {note ? note : `Prev: ${prev !== null ? prev : "N/A"}`}
                </p>
              </div>
            );
          })}
        </div>
        <p className="text-[11px] text-slate-500 font-mono">
          Note: Technical SEO checks are diagnostic-only and excluded from the 5-pillar Overall Score.
        </p>
      </div>

      {/* Primary Issue Diff Cards */}
      <div className="grid md:grid-cols-2 gap-6">
        <IssueGroupCard
          title="Worsened Issues"
          description="Checks that passed or had lower severity in the baseline audit but regressed."
          items={diff.worsenedIssues}
          tone="rose"
          emptyText="No worsened issues detected."
        />
        <IssueGroupCard
          title="Newly Evaluated (Not Tested in Baseline)"
          description="Checks that were unsupported or absent in the baseline audit and flagged when evaluated now (not regressions from passing)."
          items={diff.newlyEvaluatedIssues}
          tone="amber"
          emptyText="No newly evaluated issues."
        />
        <IssueGroupCard
          title="Resolved Issues"
          description="Issues from the baseline audit that are now confirmed passing."
          items={diff.resolvedIssues}
          tone="emerald"
          emptyText="No previously failing issues were confirmed resolved."
        />
        <IssueGroupCard
          title="Improved Issues"
          description="Issues that improved in severity or status but still require follow-up."
          items={diff.improvedIssues}
          tone="cyan"
          emptyText="No partial improvements detected."
        />
      </div>

      {/* Persistent & Unsupported */}
      <div className="grid md:grid-cols-2 gap-6">
        <IssueGroupCard
          title="Persistent Issues"
          description="Existing issues that remain unresolved since the baseline audit."
          items={diff.persistentIssues}
          tone="slate"
          emptyText="No persistent issues remaining."
        />
        <IssueGroupCard
          title="Unsupported / Unavailable Checks"
          description="Checks that could not be verified in the current audit (never marked resolved)."
          items={diff.unsupportedChecks}
          tone="slate"
          emptyText="All compared checks were supported in both audits."
        />
      </div>

      {/* Measurement Variations (Suppressed Noise) */}
      {diff.measurementVariations.length > 0 && (
        <div className="bg-ink-850/40 border border-ink-800 rounded-2xl p-4">
          <button
            type="button"
            onClick={() => setShowNoise(!showNoise)}
            className="w-full flex items-center justify-between text-xs text-slate-400 hover:text-slate-200"
          >
            <span className="font-semibold flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-slate-500" />
              Measurement Variations Suppressed ({diff.measurementVariations.length})
            </span>
            <span className="font-mono text-[11px]">{showNoise ? "Hide" : "Show"}</span>
          </button>
          {showNoise && (
            <div className="mt-3 space-y-2">
              {diff.measurementVariations.map((item) => (
                <div key={item.id} className="p-2.5 bg-ink-900/40 border border-ink-800 rounded-xl text-xs text-slate-400 flex justify-between gap-2">
                  <span>{item.check}: {item.prevMeasuredValue || "N/A"} → {item.currMeasuredValue || "N/A"}</span>
                  <span className="font-mono text-[10px] text-slate-500">Within tolerance</span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Meta side-by-side comparison boxes */}
      {(diff.metaChanges.titleChanged || diff.metaChanges.descChanged) && (
        <div className="bg-ink-850/60 glass border border-ink-700 rounded-2xl p-6 space-y-4">
          <h4 className="font-display font-semibold text-slate-100 text-sm">Metadata Changes</h4>
          <div className="space-y-4">
            {diff.metaChanges.titleChanged && (
              <div className="space-y-2">
                <p className="text-[10px] uppercase font-mono font-bold tracking-wider text-slate-500">Title Tag Shift</p>
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="p-3.5 bg-ink-900/40 border border-ink-800 rounded-xl">
                    <p className="text-[10px] text-slate-500">Previous</p>
                    <p className="text-xs font-semibold text-slate-300 mt-1">{diff.metaChanges.prevTitle || "(Empty)"}</p>
                  </div>
                  <div className="p-3.5 bg-ink-900/40 border border-ink-800 rounded-xl flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[10px] text-cyan-400">Current</p>
                      <p className="text-xs font-semibold text-slate-100 mt-1">{diff.metaChanges.currTitle || "(Empty)"}</p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-cyan-500 shrink-0" />
                  </div>
                </div>
              </div>
            )}

            {diff.metaChanges.descChanged && (
              <div className="space-y-2 pt-2">
                <p className="text-[10px] uppercase font-mono font-bold tracking-wider text-slate-500">Meta Description Shift</p>
                <div className="grid md:grid-cols-2 gap-4">
                  <div className="p-3.5 bg-ink-900/40 border border-ink-800 rounded-xl">
                    <p className="text-[10px] text-slate-500">Previous</p>
                    <p className="text-xs text-slate-400 mt-1 leading-relaxed font-mono">{diff.metaChanges.prevDesc || "(Empty)"}</p>
                  </div>
                  <div className="p-3.5 bg-ink-900/40 border border-ink-800 rounded-xl flex items-center justify-between gap-4">
                    <div>
                      <p className="text-[10px] text-cyan-400">Current</p>
                      <p className="text-xs text-slate-200 mt-1 leading-relaxed font-mono">{diff.metaChanges.currDesc || "(Empty)"}</p>
                    </div>
                    <ArrowRight className="w-4 h-4 text-cyan-500 shrink-0" />
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
