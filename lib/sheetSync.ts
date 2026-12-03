/* Pure helpers that decide what to write into a platform's Google "Content Sheet" when a file gets a task attached in Content Manage.
   No network here: the Google calls live in lib/server/gsheets.ts. Nothing in an existing sheet is ever renamed or overwritten. */

/** Google spreadsheet of each platform folder (lowercase platform word as used by platformOfPath). IDs are not secret. */
export const SHEET_IDS: Record<string, string> = {
  linkedin: '1jsV6zWblpbIgloA9ibRbYgKmtSGkN5LYpmFaqOkpV7o',
  facebook: '1adMPnvkKkXzIkLGHz31p1D-v1dyIsIvLM9gX0LuvOHY',
  instagram: '1vQdHGbE3OpFveCj0xflBOcZK8ynEKuDkQi6eXJcSOzw',
  tiktok: '1Ku9p6jqkzgsHbE9G8f04Q3Ps7fM79hjA6D5h-WBSb-c',
  youtube: '1gmcYJAPnYriYHODFw3_Rd2mD3rICH0nQtM8fjp3XGqw',
};

const TAG = '#[\\p{L}\\p{N}_]+';
const TAG_LINE = new RegExp(`^\\s*(?:${TAG}\\s*)+$`, 'u');
const TAG_TAIL = new RegExp(`(?:\\s+${TAG}){2,}\\s*$`, 'u');
const TAG_ALL = new RegExp(TAG, 'gu');

/** Splits a caption into its text and the hashtags written at its end ("Tags" go to their own column). Hashtags inside a sentence stay. */
export function splitCaption(caption: string): { text: string; tags: string } {
  const lines = String(caption || '').replace(/\r/g, '').split('\n');
  const tags: string[] = [];
  while (lines.length && (!lines[lines.length - 1].trim() || TAG_LINE.test(lines[lines.length - 1]))) {
    const l = lines.pop() as string;
    tags.unshift(...(l.match(TAG_ALL) || []));
  }
  let text = lines.join('\n').trim();
  const tail = text.match(TAG_TAIL);
  if (tail) {
    tags.unshift(...(tail[0].match(TAG_ALL) || []));
    text = text.slice(0, tail.index).trim();
  }
  return { text, tags: tags.join(' ') };
}

/** File names must match EXACTLY ("12 Oct.mp4" is not "12_Oct.mp4"); only surrounding spaces are ignored. Nothing is ever renamed. */
export const normName = (s: string) => String(s || '').trim();

const norm = (s: string) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
const empty = (s: string | undefined) => !String(s ?? '').trim();
/** A cell that starts like a formula is stored as plain text. */
const safe = (v: string) => (/^[=+\-@]/.test(v) ? "'" + v : v);

export interface SheetInput {
  fileName: string;
  kind: 'image' | 'video';
  caption: string;
  title: string;
  /** yyyy-mm-dd or null */
  postDate: string | null;
}

export type SheetPlan =
  | { action: 'skip'; reason: string }
  | { action: 'update'; row: number; cells: { col: number; value: string }[] }
  | { action: 'append'; values: string[] };

/** Index of the first header that matches one of the names (-1 when there is none). */
const colOf = (headers: string[], names: string[]) => headers.findIndex((h) => names.includes(norm(h)));

/**
 * What to do for one file. `rows` are the sheet rows below the header (row 2 onwards).
 * - a row with this file name exists: only its EMPTY cells are filled; rows already "Uploaded" are left alone;
 * - no such row: a new one is appended at the end.
 */
export function planSheetWrite(headers: string[], rows: string[][], input: SheetInput): SheetPlan {
  if (/^\d+\.\d+[_ ]/.test(input.fileName)) return { action: 'skip', reason: 'carousel images are not synced to the sheet' };
  const c = {
    media: colOf(headers, ['media file link', 'video url / drive file']),
    text: colOf(headers, ['post text', 'description']),
    tags: colOf(headers, ['tags']),
    type: colOf(headers, ['post type']),
    status: colOf(headers, ['status']),
    date: colOf(headers, ['publish date']),
    title: colOf(headers, ['title']),
  };
  if (c.media < 0) return { action: 'skip', reason: 'the sheet has no media file column' };
  // the YouTube sheet lists videos only
  if (norm(headers[c.media]) === 'video url / drive file' && input.kind === 'image') return { action: 'skip', reason: 'the YouTube sheet only lists videos' };

  const { text, tags } = splitCaption(input.caption);
  const want: Record<number, string> = {};
  const set = (col: number, v: string) => {
    if (col >= 0 && v) want[col] = safe(v);
  };
  set(c.text, text);
  set(c.tags, tags);
  set(c.type, input.kind === 'image' ? 'Image' : 'Video');
  set(c.status, 'Ready');
  set(c.date, input.postDate || '');
  set(c.title, input.title);

  const me = normName(input.fileName);
  const idx = rows.findIndex((r) => String(r[c.media] ?? '').split(',').some((n) => normName(n) === me));
  if (idx < 0) {
    const values = headers.map(() => '');
    values[c.media] = safe(input.fileName);
    for (const [col, v] of Object.entries(want)) values[Number(col)] = v;
    return { action: 'append', values };
  }
  const row = rows[idx];
  if (c.status >= 0 && norm(row[c.status] ?? '') === 'uploaded') return { action: 'skip', reason: 'this post is already marked Uploaded in the sheet' };
  const cells = Object.entries(want)
    .filter(([col]) => empty(row[Number(col)]))
    .map(([col, value]) => ({ col: Number(col), value }));
  return cells.length ? { action: 'update', row: idx + 2, cells } : { action: 'skip', reason: 'the sheet row is already filled' };
}

/** 0 -> A, 25 -> Z, 26 -> AA */
export function colLetter(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}
