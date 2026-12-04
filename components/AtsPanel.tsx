"use client";

import React from "react";
import { AtsReport } from "@/app/page";

/**
 * Shows how the generated resume scored against the job description.
 *
 * The point is not the number but the two lists underneath it: keywords the
 * resume never mentions, and keywords it only lists in the Skills section
 * without backing them up in a bullet. Both are fixable by hand before sending.
 */
export default function AtsPanel({ report }: { report: AtsReport }) {
  const [open, setOpen] = React.useState(false);

  const tone =
    report.score >= 85
      ? { bar: "bg-emerald-500", text: "text-emerald-700", label: "Strong match" }
      : report.score >= 70
      ? { bar: "bg-amber-500", text: "text-amber-700", label: "Decent match" }
      : { bar: "bg-red-500", text: "text-red-700", label: "Weak match" };

  return (
    <div className="mb-4 p-4 bg-white border-2 border-gray-200 rounded-lg">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-sm font-semibold text-gray-800">ATS match score</p>
          {report.jobTitle && (
            <p className="text-xs text-gray-500">Target: {report.jobTitle}</p>
          )}
        </div>
        <div className="text-right">
          <span className={`text-2xl font-bold ${tone.text}`}>{report.score}</span>
          <span className="text-sm text-gray-400">/100</span>
          <p className={`text-xs font-medium ${tone.text}`}>{tone.label}</p>
        </div>
      </div>

      <div className="mt-3 h-2 w-full bg-gray-100 rounded-full overflow-hidden">
        <div
          className={`h-full ${tone.bar} transition-all duration-500`}
          style={{ width: `${Math.min(100, Math.max(0, report.score))}%` }}
        />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-3 text-xs text-gray-600">
        <div>
          <span className="font-semibold text-gray-800">
            {report.requiredCovered}/{report.requiredTotal}
          </span>{" "}
          required keywords
        </div>
        <div>
          <span className="font-semibold text-gray-800">
            {report.preferredCovered}/{report.preferredTotal}
          </span>{" "}
          preferred keywords
        </div>
      </div>

      {report.missingRequired.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold text-red-700 mb-1">
            Missing required keywords
          </p>
          <div className="flex flex-wrap gap-1">
            {report.missingRequired.map((term) => (
              <span
                key={term}
                className="px-2 py-0.5 text-xs bg-red-50 text-red-700 border border-red-200 rounded"
              >
                {term}
              </span>
            ))}
          </div>
        </div>
      )}

      {report.skillsOnly.length > 0 && (
        <div className="mt-3">
          <p className="text-xs font-semibold text-amber-700 mb-1">
            Listed in Skills but not evidenced in any bullet
          </p>
          <div className="flex flex-wrap gap-1">
            {report.skillsOnly.map((term) => (
              <span
                key={term}
                className="px-2 py-0.5 text-xs bg-amber-50 text-amber-700 border border-amber-200 rounded"
              >
                {term}
              </span>
            ))}
          </div>
        </div>
      )}

      {report.warnings.length > 0 && (
        <ul className="mt-3 space-y-1">
          {report.warnings.map((warning) => (
            <li key={warning} className="text-xs text-gray-600">
              • {warning}
            </li>
          ))}
        </ul>
      )}

      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        className="mt-3 text-xs font-medium text-indigo-600 hover:text-indigo-800"
      >
        {open ? "Hide" : "Show"} full keyword breakdown
      </button>

      {open && (
        <div className="mt-2 max-h-64 overflow-y-auto border-t border-gray-100 pt-2">
          <table className="w-full text-xs">
            <thead className="text-gray-500">
              <tr>
                <th className="text-left font-medium py-1">Keyword</th>
                <th className="text-left font-medium py-1">Priority</th>
                <th className="text-center font-medium py-1">Summary</th>
                <th className="text-center font-medium py-1">Skills</th>
                <th className="text-center font-medium py-1">Experience</th>
              </tr>
            </thead>
            <tbody>
              {report.coverage.map((item) => (
                <tr key={item.term} className="border-t border-gray-50">
                  <td className="py-1 text-gray-800">{item.term}</td>
                  <td className="py-1 text-gray-500">{item.priority}</td>
                  <td className="py-1 text-center">{item.inSummary ? "✓" : "—"}</td>
                  <td className="py-1 text-center">{item.inSkills ? "✓" : "—"}</td>
                  <td className="py-1 text-center">{item.inExperience ? "✓" : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
