import { z } from 'zod';
import { parseKey } from '@/lib/manage-config';
import { requireSession } from '@/lib/server/auth';
import { ApiError, body, clientTz, handle, json } from '@/lib/server/http';
import { dropLinks, linkedTaskIds } from '@/lib/server/filelinks';
import { removeFilesFromSheets } from '@/lib/server/gsheets';
import { deleteKeys } from '@/lib/server/s3';
import { reconcileFileTaskStatuses } from '@/lib/server/tasks';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const schema = z.object({ keys: z.array(z.string().max(1200)).min(1).max(1000) });

/** Every signed-in role may delete. Deletes files, never folders: only "Automation-Folder/<known folder>/<file>" keys are accepted. */
export const POST = handle(async (req: Request) => {
  const { session } = await requireSession(req);
  const { keys } = await body(req, schema);
  if (keys.some((k) => !parseKey(k))) throw new ApiError(400, 'Invalid request: only files inside the platform folders can be deleted');
  const r = await deleteKeys([...new Set(keys)]);
  const deletedKeys = [...new Set(keys.filter((k) => !r.failed.includes(k)))];
  const affectedTasks = await linkedTaskIds(deletedKeys);
  await dropLinks(deletedKeys);
  await reconcileFileTaskStatuses(affectedTasks, { role: session.role, name: session.name }, clientTz(req));
  const sheet = await removeFilesFromSheets(deletedKeys);
  return json({ ok: r.failed.length === 0 && sheet.failed.length === 0, deleted: r.deleted, failed: r.failed, sheet });
});
