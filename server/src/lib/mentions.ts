/**
 * Which of these members `body` @-mentions. Longest names are matched first and consumed, so
 * "@Ali Khan" doesn't also count as a mention of someone called "Ali".
 */
export function mentionedIds(body: string, members: { id: string; name: string }[]): string[] {
  let rest = body.toLowerCase();
  const ids: string[] = [];
  for (const name of [...new Set(members.map((m) => m.name.toLowerCase()))].sort((a, b) => b.length - a.length)) {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const pattern = new RegExp(`(?<![\\p{L}\\p{N}])@${escaped}(?![\\p{L}\\p{N}])`, "gu");
    if (!pattern.test(rest)) continue;
    rest = rest.replace(pattern, " ");
    ids.push(...members.filter((m) => m.name.toLowerCase() === name).map((m) => m.id));
  }
  return ids;
}
