import { JdKeyword, buildTermMatcher, normalizeForMatch } from "./keywords";

/**
 * Trims a role's bullets to the budget while keeping the ones that carry job
 * description keywords.
 *
 * The previous behaviour was a plain `slice(0, limit)`, which silently deleted
 * whatever fell off the end — including required keywords the model had been
 * asked to include. Here a bullet that is the only home for a required keyword
 * survives even if it sits last.
 *
 * Relative order is preserved: selection decides which bullets stay, never how
 * they read.
 */
export function selectBullets(
  bullets: string[],
  limit: number,
  keywords: JdKeyword[]
): string[] {
  if (bullets.length <= limit) return bullets;
  if (limit <= 0) return [];

  const matchers = keywords.map((keyword) => ({
    term: keyword.term,
    weight: keyword.priority === "required" ? 3 : 1,
    matcher: buildTermMatcher(keyword.aliases),
  }));

  const perBullet = bullets.map((bullet) => {
    const haystack = normalizeForMatch(bullet);
    const terms = new Set<string>();
    for (const { term, matcher } of matchers) {
      // Fresh lastIndex per test: these RegExps carry the global flag.
      matcher.lastIndex = 0;
      if (matcher.test(haystack)) terms.add(term);
    }
    return terms;
  });

  const weightOf = new Map(matchers.map((m) => [m.term, m.weight]));
  const selected = new Set<number>();
  const covered = new Set<string>();

  // Greedily take the bullet that adds the most uncovered keyword weight,
  // breaking ties towards the earlier bullet (the model ordered by importance).
  while (selected.size < limit) {
    let bestIndex = -1;
    let bestGain = 0;

    for (let i = 0; i < bullets.length; i++) {
      if (selected.has(i)) continue;
      let gain = 0;
      for (const term of perBullet[i]) {
        if (!covered.has(term)) gain += weightOf.get(term) ?? 1;
      }
      if (gain > bestGain) {
        bestGain = gain;
        bestIndex = i;
      }
    }

    if (bestIndex === -1) break; // nothing left adds new coverage
    selected.add(bestIndex);
    for (const term of perBullet[bestIndex]) covered.add(term);
  }

  // Fill any remaining slots with the earliest bullets not yet chosen.
  for (let i = 0; i < bullets.length && selected.size < limit; i++) {
    selected.add(i);
  }

  return bullets.filter((_, index) => selected.has(index));
}
