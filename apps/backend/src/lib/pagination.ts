/**
 * Cursor pagination helpers — shared by every list endpoint (§ uniform list contract).
 * Cursor is the last row's id; callers fetch `limit + 1` and pass the slice here.
 */

export interface Page<T> {
  data: T[];
  nextCursor: string | null;
}

/**
 * Build the Prisma cursor args for a keyset page over an `id`-ordered query. Defaults to `asc`
 * (chronological, since ids are uuidv7) — pass `desc` for feeds where the newest row should lead
 * so freshly-created rows aren't stranded past the end of the list.
 */
export function cursorArgs(limit: number, cursor?: string, direction: 'asc' | 'desc' = 'asc') {
  return {
    take: limit + 1,
    ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    orderBy: { id: direction },
  };
}

/** Slice the over-fetched rows into a page + nextCursor. */
export function toPage<T extends { id: string }>(rows: T[], limit: number): Page<T> {
  const hasMore = rows.length > limit;
  const data = hasMore ? rows.slice(0, limit) : rows;
  return { data, nextCursor: hasMore ? (data[data.length - 1]?.id ?? null) : null };
}
