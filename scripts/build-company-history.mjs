import { promises as fs } from "node:fs";
import path from "node:path";

const previousRoot = process.argv[2];
const outputPath =
  process.argv[3] ||
  path.join(process.cwd(), "data", "company-history.json");

if (!previousRoot) {
  console.error(
    'Usage: node scripts/build-company-history.mjs "D:\\People\\Using\\Michael Arimas\\Resume\\PREVIOUS"'
  );
  process.exit(1);
}

const ROLE_PATTERN =
  /\b(engineer|developer|manager|analyst|architect|lead|director|designer|consultant|specialist|administrator|scientist)\b/i;

function clean(value) {
  return value
    .replace(/_/g, " ")
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–—]+|[\s\-–—]+$/g, "")
    .trim();
}

function extractCompany(folderName) {
  const underscoreParts = folderName
    .split("_")
    .map(clean)
    .filter(Boolean);

  if (underscoreParts.length >= 2) {
    return underscoreParts.at(-1);
  }

  const dashParts = folderName
    .split(/\s+(?:-|–|—)\s+/)
    .map(clean)
    .filter(Boolean);

  if (dashParts.length >= 2) {
    const candidate = dashParts.at(-1);
    if (candidate && !ROLE_PATTERN.test(candidate)) {
      return candidate;
    }
  }

  return "";
}

async function walk(directory) {
  const entries = await fs.readdir(directory, {
    withFileTypes: true,
  });
  const results = [];

  for (const entry of entries) {
    if (!entry.isDirectory()) continue;

    const fullPath = path.join(directory, entry.name);
    const files = await fs.readdir(fullPath, {
      withFileTypes: true,
    });

    const containsResume = files.some(
      (file) =>
        file.isFile() &&
        /\.(pdf|doc|docx)$/i.test(file.name)
    );

    const company = extractCompany(entry.name);

    if (containsResume && company) {
      const stats = await fs.stat(fullPath);

      results.push({
        company,
        appliedAt: stats.mtime.toISOString(),
        source: path
          .relative(previousRoot, fullPath)
          .replaceAll("\\", "/"),
      });
    }

    results.push(...(await walk(fullPath)));
  }

  return results;
}

const records = await walk(path.resolve(previousRoot));

const uniqueRecords = Array.from(
  new Map(
    records.map((record) => [
      `${record.company.toLowerCase()}::${record.source.toLowerCase()}`,
      record,
    ])
  ).values()
).sort(
  (left, right) =>
    Date.parse(right.appliedAt) - Date.parse(left.appliedAt)
);

await fs.mkdir(path.dirname(outputPath), {
  recursive: true,
});

await fs.writeFile(
  outputPath,
  `${JSON.stringify(uniqueRecords, null, 2)}\n`,
  "utf8"
);

console.log(
  `Wrote ${uniqueRecords.length} records to ${outputPath}`
);
