export interface ExtractedJobInfo {
  jobRole: string;
  companyName: string;
  requiresClearance: boolean;
  clearanceMatches: string[];
  extractionSource: {
    company: string;
    role: string;
  };
}

const CLEARANCE_PATTERNS: RegExp[] = [
  /\bsecurity clearance\b/i,
  /\bclearance required\b/i,
  /\bmust (?:have|hold|possess|maintain|obtain).{0,50}\bclearance\b/i,
  /\bability to obtain (?:a |an )?(?:security |secret |top secret |ts\/sci )?clearance\b/i,
  /\b(?:active|current|existing)\s+(?:secret|top secret|ts\/sci|public trust)\b/i,
  /\b(?:secret|top secret|ts\/sci|public trust)\s+clearance\b/i,
  /\b(?:dod|department of defense)\s+clearance\b/i,
  /\bpolygraph required\b/i,
];

const TITLE_WORDS =
  /\b(engineer|developer|manager|analyst|architect|lead|director|designer|consultant|specialist|administrator|scientist|officer|product|security|backend|back-end|frontend|front-end|full[\s-]?stack|data|cloud|platform|software|devops|sre|qa|quality assurance)\b/i;

const EXACT_METADATA_LINES = new Set(
  [
    "overview",
    "company",
    "job-post-link",
    "original job post",
    "company-logo",
    "company logo",
    "logo",
    "position",
    "time",
    "full-time",
    "part-time",
    "contract",
    "temporary",
    "remote",
    "hybrid",
    "onsite",
    "on-site",
    "seniority",
    "money",
    "date",
    "responsibilities",
    "qualification",
    "qualifications",
    "required",
    "preferred",
    "benefits",
    "ai tools",
    "find any email",
    "linkedin",
    "twitter",
    "crunchbase",
    "glassdoor",
    "check",
  ].map((value) => value.toLowerCase())
);

function cleanWhitespace(value: string): string {
  return value
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Cleans an extracted display value.
 *
 * A final period is removed so:
 *   "Epic for Kids" and "Epic for Kids." become the same display value.
 *
 * Internal punctuation is retained, so:
 *   "American Unit, Inc" remains readable.
 */
export function cleanEntityDisplayName(value: string): string {
  return cleanWhitespace(value)
    .replace(/^[\s|•·:–—-]+/, "")
    .replace(/[\s|•·]+$/, "")
    .replace(/[.;:]+$/, "")
    .trim();
}

function isMetadataLine(value: string): boolean {
  const line = cleanWhitespace(value);
  const lower = line.toLowerCase();

  if (!line) return true;
  if (EXACT_METADATA_LINES.has(lower)) return true;
  if (/^(?:company[-_\s]*)?logo$/i.test(line)) return true;
  if (/\blogo\b/i.test(line) && line.length < 30) return true;
  if (/upgrade to turbo/i.test(line)) return true;
  if (/be an early applicant/i.test(line)) return true;
  if (/less than \d+ applicants/i.test(line)) return true;
  if (/^\d+\s+applicants?$/i.test(line)) return true;
  if (/^posted by agency$/i.test(line)) return true;
  if (/^\d+\s*(?:minutes?|hours?|days?|weeks?)\s+ago$/i.test(line)) return true;
  if (/^\d+(?:\.\d+)?%$/i.test(line)) return true;
  if (/^\$[\d,.]+(?:\/(?:hr|yr))?(?:\s*-\s*\$[\d,.]+(?:\/(?:hr|yr))?)?$/i.test(line)) {
    return true;
  }

  return false;
}

function findExactLine(lines: string[], expected: string): number {
  const normalized = expected.toLowerCase();
  return lines.findIndex(
    (line) => cleanWhitespace(line).toLowerCase() === normalized
  );
}

function findAllExactLines(lines: string[], expected: string): number[] {
  const normalized = expected.toLowerCase();
  const indexes: number[] = [];

  lines.forEach((line, index) => {
    if (cleanWhitespace(line).toLowerCase() === normalized) {
      indexes.push(index);
    }
  });

  return indexes;
}

function nextNonMetadataLine(
  lines: string[],
  startIndex: number,
  maxLookahead: number
): string {
  const end = Math.min(lines.length, startIndex + maxLookahead + 1);

  for (let index = startIndex + 1; index < end; index += 1) {
    const candidate = cleanEntityDisplayName(lines[index]);

    if (!isMetadataLine(candidate) && candidate !== "·") {
      return candidate;
    }
  }

  return "";
}

function previousNonMetadataLine(
  lines: string[],
  startIndex: number,
  maxLookback: number
): string {
  const end = Math.max(-1, startIndex - maxLookback - 1);

  for (let index = startIndex - 1; index > end; index -= 1) {
    const candidate = cleanEntityDisplayName(lines[index]);

    if (!isMetadataLine(candidate) && candidate !== "·") {
      return candidate;
    }
  }

  return "";
}

function extractLabeledValue(
  lines: string[],
  labels: string[]
): string {
  for (const line of lines) {
    for (const label of labels) {
      const match = line.match(
        new RegExp(`^${label}\\s*[:\\-–—]\\s*(.+)$`, "i")
      );

      if (match?.[1]) {
        const candidate = cleanEntityDisplayName(match[1]);

        if (!isMetadataLine(candidate)) {
          return candidate;
        }
      }
    }
  }

  return "";
}

/**
 * Extracts the Jobright header block:
 *
 * company-logo
 * Karoo Health
 * ·
 * 5 minutes ago
 * Senior Software Engineer
 * position
 */
function extractJobrightHeader(lines: string[]): {
  companyName: string;
  jobRole: string;
} | null {
  const logoIndexes = lines
    .map((line, index) => ({ line: cleanWhitespace(line), index }))
    .filter(({ line }) => /^(?:company[-_\s]*)?logo$/i.test(line))
    .map(({ index }) => index);

  for (const logoIndex of logoIndexes) {
    const companyCandidate = cleanEntityDisplayName(
      lines[logoIndex + 1] || ""
    );

    if (
      !companyCandidate ||
      isMetadataLine(companyCandidate) ||
      companyCandidate === "·"
    ) {
      continue;
    }

    // The first "position" marker after this logo belongs to the posting header.
    const positionIndex = lines.findIndex(
      (line, index) =>
        index > logoIndex &&
        index <= logoIndex + 12 &&
        cleanWhitespace(line).toLowerCase() === "position"
    );

    if (positionIndex < 0) {
      continue;
    }

    const roleCandidate = previousNonMetadataLine(
      lines,
      positionIndex,
      4
    );

    if (!roleCandidate || !TITLE_WORDS.test(roleCandidate)) {
      continue;
    }

    return {
      companyName: companyCandidate,
      jobRole: roleCandidate,
    };
  }

  return null;
}

function extractFromCompanySection(lines: string[]): string {
  // Jobright repeats a detailed Company section lower in the JD.
  // Prefer the final "Company" marker because the first one belongs to navigation.
  const companyIndexes = findAllExactLines(lines, "company");

  for (let i = companyIndexes.length - 1; i >= 0; i -= 1) {
    const candidate = nextNonMetadataLine(lines, companyIndexes[i], 5);

    if (
      candidate &&
      !TITLE_WORDS.test(candidate) &&
      !/^(?:company[-_\s]*)?logo$/i.test(candidate)
    ) {
      return candidate;
    }
  }

  return "";
}

function extractRoleNearPosition(lines: string[]): string {
  const positionIndexes = findAllExactLines(lines, "position");

  for (const positionIndex of positionIndexes) {
    const candidate = previousNonMetadataLine(lines, positionIndex, 4);

    if (candidate && TITLE_WORDS.test(candidate)) {
      return candidate;
    }
  }

  return "";
}

export function extractJobInfo(jd: string): ExtractedJobInfo {
  const lines = jd
    .split(/\r?\n/)
    .map(cleanWhitespace)
    .filter(Boolean);

  let companyName = "";
  let jobRole = "";
  let companySource = "";
  let roleSource = "";

  // Rule 1: explicit labeled fields.
  companyName = extractLabeledValue(lines, [
    "company name",
    "employer",
    "organization",
  ]);

  if (companyName) {
    companySource = "explicit-label";
  }

  jobRole = extractLabeledValue(lines, [
    "job title",
    "position title",
    "role title",
  ]);

  if (jobRole) {
    roleSource = "explicit-label";
  }

  // Rule 2: exact Jobright header structure. This is the strongest rule
  // for the five uploaded examples and avoids returning "logo".
  const jobrightHeader = extractJobrightHeader(lines);

  if (!companyName && jobrightHeader?.companyName) {
    companyName = jobrightHeader.companyName;
    companySource = "jobright-header";
  }

  if (!jobRole && jobrightHeader?.jobRole) {
    jobRole = jobrightHeader.jobRole;
    roleSource = "jobright-header";
  }

  // Rule 3: repeated detailed Company section.
  if (!companyName) {
    companyName = extractFromCompanySection(lines);

    if (companyName) {
      companySource = "company-section";
    }
  }

  // Rule 4: title immediately before a "position" marker.
  if (!jobRole) {
    jobRole = extractRoleNearPosition(lines);

    if (jobRole) {
      roleSource = "position-marker";
    }
  }

  // Conservative fallback for role only.
  if (!jobRole) {
    jobRole =
      lines
        .slice(0, 40)
        .map(cleanEntityDisplayName)
        .find(
          (line) =>
            !isMetadataLine(line) &&
            TITLE_WORDS.test(line) &&
            line.length <= 120
        ) || "";

    if (jobRole) {
      roleSource = "title-keyword-fallback";
    }
  }

  // Never allow UI placeholders or logo labels to become a company name.
  if (
    /^(?:company[-_\s]*)?logo$/i.test(companyName) ||
    companyName.toLowerCase() === "logo"
  ) {
    companyName = "";
    companySource = "";
  }

  companyName = cleanEntityDisplayName(companyName);
  jobRole = cleanEntityDisplayName(jobRole);

  const clearanceMatches = CLEARANCE_PATTERNS.flatMap((pattern) => {
    const match = jd.match(pattern);
    return match?.[0] ? [match[0]] : [];
  });

  return {
    companyName,
    jobRole,
    requiresClearance: clearanceMatches.length > 0,
    clearanceMatches: Array.from(new Set(clearanceMatches)),
    extractionSource: {
      company: companySource || "not-found",
      role: roleSource || "not-found",
    },
  };
}

/**
 * Canonical form used for duplicate comparisons.
 *
 * These values compare as equal:
 *   Epic for Kids
 *   Epic for Kids.
 *
 * These also compare as equal:
 *   American Unit, Inc
 *   American Unit, Inc.
 */
export function normalizeCompanyName(value: string): string {
  return cleanEntityDisplayName(value)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    // Insert a boundary when punctuation joins words, e.g.
    // "Technologies,Inc" -> "Technologies Inc".
    .replace(/([a-z0-9])[,.;:/\\|]+(?=[a-z0-9])/g, "$1 ")
    .replace(/&/g, " and ")
    .replace(/\+/g, " and ")
    .replace(
      /\b(incorporated|inc|llc|l\.l\.c|ltd|limited|corp|corporation|company|co|plc|holdings)\b/g,
      " "
    )
    .replace(/\band\b/g, " ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
