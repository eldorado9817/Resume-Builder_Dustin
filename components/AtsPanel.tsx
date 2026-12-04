"use client";

import React from "react";
import type { GenerationReport } from "@/app/page";

/**
 * Generation findings for one resume.
 *
 * The number is deliberately secondary. What matters is what to do next:
 * readiness, the requirements the resume does not demonstrate, bullets that
 * describe suggested (unconfirmed) work, eligibility gaps, and what the
 * independent review changed.
 */

const STATUS_STYLE: Record<string, string> = {
  full: "bg-emerald-50 text-emerald-700 border-emerald-200",
  partial: "bg-amber-50 text-amber-700 border-amber-200",
  missing: "bg-red-50 text-red-700 border-red-200",
  unsupported: "bg-slate-100 text-slate-600 border-slate-300",
};

const STATUS_LABEL: Record<string, string> = {
  full: "Demonstrated",
  partial: "Partial",
  missing: "Missing",
  unsupported: "Not supported by your experience",
};

const DIMENSION_LABEL: Record<string, string> = {
  requiredCoverage: "Required qualifications",
  responsibilityAlignment: "Core responsibilities",
  evidenceConsistency: "Evidence & consistency",
  depthAndAchievement: "Technical depth & achievements",
  seniority: "Seniority fit",
  preferredCoverage: "Preferred qualifications",
  writing: "Natural writing",
  atsStructure: "ATS structure & PDF",
};

function Bar({ value }: { value: number }) {
  const color = value >= 80 ? "bg-emerald-500" : value >= 60 ? "bg-amber-500" : "bg-red-500";
  return (
    <div className="h-1.5 w-full rounded-full bg-gray-100 overflow-hidden">
      <div className={`h-full ${color}`} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

function Section({ title, count, children, defaultOpen = false }: { title: string; count?: number; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = React.useState(defaultOpen);
  return (
    <div className="mt-3 border-t border-gray-100 pt-2">
      <button type="button" onClick={() => setOpen((v) => !v)} className="flex w-full items-center justify-between text-left">
        <span className="text-xs font-semibold text-gray-800">
          {title}
          {typeof count === "number" && <span className="ml-1 text-gray-400">({count})</span>}
        </span>
        <span className="text-xs text-indigo-600">{open ? "Hide" : "Show"}</span>
      </button>
      {open && <div className="mt-2">{children}</div>}
    </div>
  );
}

export default function AtsPanel({ report }: { report: GenerationReport }) {
  const final = report.scores.final;
  const readiness = report.readiness;
  const badge =
    readiness.status === "ready"
      ? "bg-emerald-100 text-emerald-800 border-emerald-300"
      : readiness.status === "blocked"
      ? "bg-red-100 text-red-800 border-red-300"
      : "bg-amber-100 text-amber-800 border-amber-300";

  const importanceOrder = { critical: 0, high: 1, medium: 2, low: 3 } as Record<string, number>;
  const coverage = [...report.coverage].sort(
    (a, b) => (importanceOrder[a.importance] ?? 9) - (importanceOrder[b.importance] ?? 9)
  );
  const notDemonstrated = coverage.filter((c) => c.status !== "full" && !c.gate && (c.importance === "critical" || c.importance === "high"));
  const unmetGates = report.gates.filter((g) => g.status === "unmet");
  const pending = report.reviewState.pendingConfirmation;
  const issues = report.issues.final.filter((i) => i.severity !== "minor");
  const minor = report.issues.final.filter((i) => i.severity === "minor");
  const accepted = report.repairs.filter((r) => r.action === "patched" || r.action === "removed");
  const rejected = report.repairs.filter((r) => r.action === "rejected-patch");

  return (
    <div className="mb-4 p-4 bg-white border-2 border-gray-200 rounded-lg text-left">
      <div className="flex items-start justify-between gap-4">
        <div>
          <span className={`inline-block rounded-full border px-2.5 py-0.5 text-xs font-semibold ${badge}`}>
            {readiness.status === "ready" ? "Ready to send" : readiness.status === "blocked" ? "Blocked" : "Review required"}
          </span>
          <p className="mt-1 text-xs text-gray-500">
            {report.jd.role} · {report.jd.seniority} · {report.jd.discipline}
            {report.jd.domain ? ` · ${report.jd.domain}` : ""}
          </p>
          {report.jd.seniorityNote && <p className="mt-1 text-xs text-amber-700">{report.jd.seniorityNote}</p>}
        </div>
        <div className="text-right">
          <span className="text-2xl font-bold text-gray-800">{final.overall}</span>
          <span className="text-sm text-gray-400">/100</span>
          <p className="text-[11px] text-gray-500 max-w-[180px]">
            Internal estimate, not an ATS score (first pass {report.scores.firstPass.overall})
          </p>
        </div>
      </div>

      {readiness.reasons.length > 0 && (
        <ul className="mt-2 space-y-0.5">
          {readiness.reasons.map((r) => (
            <li key={r} className="text-xs text-gray-700">• {r}</li>
          ))}
        </ul>
      )}

      <div className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2">
        {Object.entries(final.dimensions).map(([key, value]) => (
          <div key={key}>
            <div className="flex justify-between text-[11px] text-gray-600">
              <span>{DIMENSION_LABEL[key] || key}</span>
              <span className="font-semibold">{value}</span>
            </div>
            <Bar value={value} />
          </div>
        ))}
      </div>
      <p className="mt-2 text-[11px] text-gray-500">
        Keywords {report.keywords.requiredDemonstrated}/{report.keywords.requiredTotal} required shown in experience
        {report.keywords.requiredListedOnly ? `, ${report.keywords.requiredListedOnly} only listed` : ""} · keyword alignment {final.separate.keywordAlignment} ·
        qualification fit {final.separate.candidateQualificationFit}
      </p>

      {(unmetGates.length > 0 || report.qualificationGaps.length > 0) && (
        <div className="mt-3 rounded-md border border-red-200 bg-red-50 p-2">
          <p className="text-xs font-semibold text-red-800">Genuine qualification gaps</p>
          <ul className="mt-1 space-y-0.5">
            {unmetGates.map((g) => (
              <li key={g.id} className="text-xs text-red-800">• Eligibility: {g.text}</li>
            ))}
            {report.qualificationGaps
              .filter((g) => !unmetGates.some((u) => u.id === g.requirementId))
              .map((g) => (
                <li key={g.requirementId} className="text-xs text-red-800">
                  • {g.text} <span className="text-red-600">({g.reason})</span>
                </li>
              ))}
          </ul>
        </div>
      )}

      {pending.length > 0 && (
        <Section title="Confirm before sending: suggested work not in your profile" count={pending.length} defaultOpen>
          <p className="mb-2 text-[11px] text-gray-500">
            These bullets describe realistic work for that employer that your profile does not state. Keep the ones that
            are true, edit or drop the rest. Adding confirmed highlights and technologies on the Profile page makes future
            resumes evidence-backed.
          </p>
          <ul className="space-y-1.5">
            {pending.map((p) => (
              <li key={p.bulletId} className="text-xs text-gray-700">
                <span className="font-mono text-gray-400">{p.bulletId}</span> <span className="text-gray-500">({p.employer}, {p.evidence})</span> {p.text}
              </li>
            ))}
          </ul>
        </Section>
      )}

      {report.reviewState.measurementOpportunities.length > 0 && (
        <Section title="Measurements you could add (only if you know the real figure)" count={report.reviewState.measurementOpportunities.length}>
          <ul className="space-y-1">
            {report.reviewState.measurementOpportunities.map((m, i) => (
              <li key={`${m.recordId}-${i}`} className="text-xs text-gray-700">
                <span className="font-mono text-gray-400">{m.bulletId}</span> {m.opportunity}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Responsibility coverage" count={coverage.length} defaultOpen={notDemonstrated.length > 0}>
        <table className="w-full text-xs">
          <tbody>
            {coverage.map((c) => (
              <tr key={c.requirementId} className="border-t border-gray-50 align-top">
                <td className="py-1 pr-2 text-gray-400 font-mono">{c.requirementId}</td>
                <td className="py-1 pr-2 text-gray-800">
                  {c.text}
                  <span className="ml-1 text-gray-400">({c.importance}{c.priority === "preferred" ? ", preferred" : ""})</span>
                  {c.pendingConfirmation && c.status === "full" && <span className="ml-1 text-amber-600">· needs confirmation</span>}
                  {c.skillsOnly && <span className="ml-1 text-amber-600">· only in Skills</span>}
                </td>
                <td className="py-1 text-right whitespace-nowrap">
                  <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] ${STATUS_STYLE[c.status]}`}>{STATUS_LABEL[c.status]}</span>
                  {c.bulletIds.length > 0 && <div className="text-[10px] text-gray-400">{c.bulletIds.join(", ")}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Section>

      {issues.length + minor.length > 0 && (
        <Section title="Remaining findings" count={issues.length + minor.length} defaultOpen={issues.length > 0}>
          <ul className="space-y-0.5">
            {[...issues, ...minor].map((i, idx) => (
              <li key={`${i.code}-${idx}`} className={`text-xs ${i.severity === "major" ? "text-amber-800" : "text-gray-600"}`}>
                • {i.id ? <span className="font-mono text-gray-400">{i.id} </span> : null}
                {i.message}
              </li>
            ))}
          </ul>
        </Section>
      )}

      <Section title="Independent review" count={accepted.length}>
        <p className="text-xs text-gray-600">
          {report.review.performed ? `Performed (${report.review.reason}).` : `Not performed (${report.review.reason}).`}{" "}
          {accepted.length} repair(s) accepted, {rejected.length} rejected by the factual checks.
        </p>
        {report.review.narrative && report.review.narrative.problems.length > 0 && (
          <ul className="mt-1 space-y-0.5">
            {report.review.narrative.problems.map((p) => (
              <li key={p} className="text-xs text-gray-600">• {p}</li>
            ))}
          </ul>
        )}
        <ul className="mt-2 space-y-1.5">
          {report.repairs
            .filter((r) => r.target !== "skills")
            .map((r, i) => (
              <li key={i} className="text-xs text-gray-700">
                <span className="font-semibold">{r.action}</span> {r.id ? <span className="font-mono text-gray-400">{r.id}</span> : r.target}: {r.reason}
                {r.after && r.action === "patched" && <div className="text-gray-500">→ {r.after}</div>}
              </li>
            ))}
        </ul>
      </Section>

      <Section title="Bullet evaluations" count={report.bullets.length}>
        <ul className="space-y-1.5">
          {report.bullets.map((b) => {
            const avg = b.scores ? Object.values(b.scores).reduce((s, v) => s + v, 0) / Object.values(b.scores).length : null;
            return (
              <li key={b.bulletId} className="text-xs text-gray-700">
                <span className="font-mono text-gray-400">{b.bulletId}</span>{" "}
                {avg !== null && <span className="font-semibold">{avg.toFixed(1)}/4 </span>}
                <span className="text-gray-400">[{b.evidence}{b.origin === "review-patch" ? ", repaired" : ""}]</span> {b.text}
                {b.problems.length > 0 && <div className="text-amber-700">{b.problems.join("; ")}</div>}
              </li>
            );
          })}
        </ul>
      </Section>

      <Section title="Generation details">
        <ul className="space-y-0.5 text-xs text-gray-600">
          <li>
            Generator v{report.generatorVersion} · {report.mode} mode · {report.provider} {report.model}
          </li>
          <li>
            {report.ai.callCount} AI call(s), {report.ai.inputTokens.toLocaleString()} in / {report.ai.outputTokens.toLocaleString()} out tokens
            {report.ai.cacheReadTokens ? ` (${report.ai.cacheReadTokens.toLocaleString()} cached)` : ""}
            {report.ai.costUsd !== null ? `, $${report.ai.costUsd.toFixed(4)}` : ""} · {(report.timings.total / 1000).toFixed(1)}s total
          </li>
          <li>
            Experience pool: {report.pool.proposed} proposed, {report.pool.rejected} rejected, {report.pool.duplicates} duplicate,{" "}
            {report.pool.selected} selected ({report.pool.byEvidence.confirmed} confirmed, {report.pool.byEvidence.inferred} inferred,{" "}
            {report.pool.byEvidence.hypothetical} suggested)
          </li>
          {report.pdf && (
            <li>
              PDF: {report.pdf.pageCount} page(s), {report.pdf.density} spacing, last page {Math.round(report.pdf.lastPageFill * 100)}% used,{" "}
              {report.pdf.ok ? "text extraction verified" : `problems: ${report.pdf.problems.join("; ")}`}
            </li>
          )}
          <li>Years of experience counted: {report.candidate.yearsPhrase} (overlapping roles counted once)</li>
        </ul>
      </Section>
    </div>
  );
}
