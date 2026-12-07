/** A US phone number written any common way — 8126211846, (812) 621-1846, +1 812.621.1846 —
 * with no digit directly before or after it, so a longer account number never matches. */
const PHONE = /(?<!\d)(?:\+?1[\s.-]?)?\(?(\d{3})\)?[\s.-]?(\d{3})[\s.-]?(\d{4})(?!\d)/g;

/** Every 10-digit phone in a column of free-form cells. A cell may hold several numbers
 * ("4067454515/4067454513 // 5093251693"); headers, month names, dates and notes simply
 * contribute nothing. */
export function extractPhones(cells: string[]): Set<string> {
  const phones = new Set<string>();
  for (const cell of cells) {
    for (const m of cell.matchAll(PHONE)) phones.add(m[1] + m[2] + m[3]);
  }
  return phones;
}
