import { importPKCS8, SignJWT } from 'jose';
import { captionOf } from '@/lib/text';
import { SHEET_IDS, colLetter, insertPosition, mediaColOf, planSheetRemovals, planSheetWrite } from '@/lib/sheetSync';
import { parseKey, platformOfPath } from '@/lib/manage-config';
import { q, type Row } from './db';

/** Result shown to the user after attaching a file; a sheet problem never undoes the attach. */
export interface SheetResult {
  status: 'ok' | 'skipped' | 'failed';
  message: string;
}

const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const API = 'https://sheets.googleapis.com/v4/spreadsheets';
const NAMES: Record<string, string> = { linkedin: 'LinkedIn', facebook: 'Facebook', instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube' };

let token: { value: string; exp: number } | null = null;

function credentials() {
  const email = process.env.GOOGLE_CLIENT_EMAIL;
  const key = process.env.GOOGLE_PRIVATE_KEY;
  if (!email || !key) return null;
  return { email, key: key.replace(/\\n/g, '\n') };
}

async function accessToken(email: string, pem: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (token && token.exp - 60 > now) return token.value;
  const jwt = await new SignJWT({ scope: SCOPE })
    .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
    .setIssuer(email)
    .setSubject(email)
    .setAudience('https://oauth2.googleapis.com/token')
    .setIssuedAt(now)
    .setExpirationTime(now + 3000)
    .sign(await importPKCS8(pem, 'RS256'));
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }),
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`Google sign-in failed (${res.status})`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  token = { value: j.access_token, exp: now + j.expires_in };
  return token.value;
}

async function gfetch(url: string, tok: string, init?: RequestInit) {
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${tok}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) {
    const code = res.status;
    throw new Error(code === 403 || code === 404 ? `Google denied access to the sheet (${code}). Check it is shared with the service account as Editor.` : `Google Sheets error (${code})`);
  }
  return res.json() as Promise<Record<string, unknown>>;
}

/** Reads the first tab of a sheet: its name, header row and the rows below. Read-only. */
export async function readSheet(sheetId: string, tok: string) {
  const meta = (await gfetch(`${API}/${sheetId}?fields=sheets.properties(sheetId,title)`, tok)) as { sheets?: { properties: { sheetId: number; title: string } }[] };
  const title = meta.sheets?.[0]?.properties.title;
  if (!title) throw new Error('The sheet has no tab.');
  const gid = meta.sheets?.[0]?.properties.sheetId ?? 0;
  const data = (await gfetch(`${API}/${sheetId}/values/${encodeURIComponent(`'${title}'`)}?valueRenderOption=FORMATTED_VALUE`, tok)) as { values?: string[][] };
  const all = data.values || [];
  return { title, gid, headers: all[0] || [], rows: all.slice(1) };
}

/** Writes the file's caption, tags, type, status (and date/title for YouTube) into its platform's sheet. Never throws. */
export async function syncFileToSheet(opts: { platform: string | null; fileName: string; kind: 'image' | 'video'; taskId: string }): Promise<SheetResult> {
  const sheetId = opts.platform ? SHEET_IDS[opts.platform] : undefined;
  if (!sheetId) return { status: 'skipped', message: 'This folder has no Google Sheet.' };
  const cred = credentials();
  if (!cred) return { status: 'skipped', message: 'Google Sheets is not set up on the server (GOOGLE_CLIENT_EMAIL / GOOGLE_PRIVATE_KEY).' };
  const label = NAMES[opts.platform as string] || 'platform';
  try {
    const t = (await q(`SELECT title, post_date::text AS post_date, headers, vals FROM tasks WHERE id = $1`, [opts.taskId])) as Row[];
    if (!t.length) return { status: 'skipped', message: 'Task not found.' };
    const tok = await accessToken(cred.email, cred.key);
    const sheet = await readSheet(sheetId, tok);
    const plan = planSheetWrite(sheet.headers, sheet.rows, {
      fileName: opts.fileName,
      kind: opts.kind,
      caption: captionOf((t[0].headers as string[]) || [], (t[0].vals as string[]) || []),
      title: String(t[0].title || ''),
      postDate: t[0].post_date ? String(t[0].post_date) : null,
    });
    if (plan.action === 'skip') return { status: 'skipped', message: `${label} sheet unchanged: ${plan.reason}.` };
    const quoted = `'${sheet.title}'`;
    if (plan.action === 'append') {
      // keep the sheet in date order: a new file goes before the first row with a later date; with none it goes at the end
      const mc = mediaColOf(sheet.headers);
      const pos = mc >= 0 ? insertPosition(sheet.rows.map((r) => String(r[mc] ?? '')), opts.fileName) : sheet.rows.length;
      if (pos < sheet.rows.length) {
        const at = pos + 1; // 0-based sheet row index (row 0 is the header)
        await gfetch(`${API}/${sheetId}:batchUpdate`, tok, {
          method: 'POST',
          body: JSON.stringify({ requests: [{ insertDimension: { range: { sheetId: sheet.gid, dimension: 'ROWS', startIndex: at, endIndex: at + 1 }, inheritFromBefore: true } }] }),
        });
        await gfetch(`${API}/${sheetId}/values/${encodeURIComponent(`${quoted}!A${at + 1}`)}?valueInputOption=USER_ENTERED`, tok, {
          method: 'PUT',
          body: JSON.stringify({ values: [plan.values] }),
        });
        return { status: 'ok', message: `Added to the ${label} sheet in date order.` };
      }
      await gfetch(`${API}/${sheetId}/values/${encodeURIComponent(quoted + '!A1')}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`, tok, {
        method: 'POST',
        body: JSON.stringify({ values: [plan.values] }),
      });
      return { status: 'ok', message: `Added to the ${label} sheet.` };
    }
    await gfetch(`${API}/${sheetId}/values:batchUpdate`, tok, {
      method: 'POST',
      body: JSON.stringify({
        valueInputOption: 'USER_ENTERED',
        data: plan.cells.map((c) => ({ range: `${quoted}!${colLetter(c.col)}${plan.row}`, values: [[c.value]] })),
      }),
    });
    return { status: 'ok', message: `Filled the empty cells of its ${label} sheet row.` };
  } catch (e) {
    console.error('sheet sync failed', e);
    return { status: 'failed', message: `Saved here, but the ${label} sheet was not updated: ${e instanceof Error ? e.message : 'unknown error'}` };
  }
}

/** Best-effort sheet cleanup after storage deletion. Each matching row is identified by its exact media filename. */
export async function removeFilesFromSheets(keys: string[]): Promise<{ removed: number; failed: string[] }> {
  const groups = new Map<string, { key: string; name: string }[]>();
  const failed: string[] = [];
  for (const key of keys) {
    const file = parseKey(key);
    const platform = file && platformOfPath(file.path);
    if (!file || !platform || !SHEET_IDS[platform]) continue;
    groups.set(platform, [...(groups.get(platform) || []), { key, name: file.name }]);
  }
  if (!groups.size) return { removed: 0, failed };
  const cred = credentials();
  if (!cred) return { removed: 0, failed: [...failed, ...[...groups.values()].flat().map((file) => file.key)] };
  let removed = 0;
  for (const [platform, files] of groups) {
    try {
      const sheetId = SHEET_IDS[platform];
      const tok = await accessToken(cred.email, cred.key);
      const sheet = await readSheet(sheetId, tok);
      const plan = planSheetRemovals(sheet.headers, sheet.rows, files.map((file) => file.name));
      failed.push(...files.filter((file) => plan.ambiguous.includes(file.name.trim())).map((file) => file.key));
      if (!plan.changes.length) continue;
      // Descending row order keeps the original indices valid as rows are removed.
      const col = mediaColOf(sheet.headers);
      const requests = [...plan.changes].sort((a, b) => b.rowIndex - a.rowIndex).map((change) =>
        change.action === 'delete'
          ? { deleteDimension: { range: { sheetId: sheet.gid, dimension: 'ROWS', startIndex: change.rowIndex, endIndex: change.rowIndex + 1 } } }
          : { updateCells: { start: { sheetId: sheet.gid, rowIndex: change.rowIndex, columnIndex: col }, rows: [{ values: [{ userEnteredValue: { stringValue: change.media } }] }], fields: 'userEnteredValue' } },
      );
      await gfetch(`${API}/${sheetId}:batchUpdate`, tok, { method: 'POST', body: JSON.stringify({ requests }) });
      removed += plan.changes.length;
    } catch (e) {
      console.error(`sheet removal failed for ${platform}`, e);
      failed.push(...files.map((file) => file.key));
    }
  }
  return { removed, failed: [...new Set(failed)] };
}
