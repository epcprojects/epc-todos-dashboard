import { z } from 'zod';
import { TEAM_FOR_KIND, mediaKind, parseKey, platformOfPath } from '@/lib/manage-config';
import { requireSession } from '@/lib/server/auth';
import { linkedTaskIds, setLink } from '@/lib/server/filelinks';
import { syncFileToSheet, type SheetResult } from '@/lib/server/gsheets';
import { ApiError, body, clientTz, handle, json } from '@/lib/server/http';
import { historyQuery, reconcileFileTaskStatuses } from '@/lib/server/tasks';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const schema = z.object({ key: z.string().max(1200), taskId: z.string().min(1).max(200).nullable() });

/**
 * Attaches a task to a picture or video (Graphic Designer task for pictures, Video Editor task for videos), or removes it with taskId null.
 * A task is completed only when files are linked in all its listed platform folders.
 */
export const POST = handle(async (req: Request) => {
  const { session } = await requireSession(req);
  const b = await body(req, schema);
  const p = parseKey(b.key);
  if (!p) throw new ApiError(400, 'Invalid request: bad file key');
  const kind = mediaKind(p.name);
  if (!kind) throw new ApiError(400, 'Tasks can only be attached to pictures and videos.');
  const previous = await linkedTaskIds([b.key]);
  await setLink(b.key, b.taskId, TEAM_FOR_KIND[kind], session.name, platformOfPath(p.path));
  let sheet: SheetResult | undefined;
  const actor = { role: session.role, name: session.name };
  if (b.taskId) {
    // best effort: a sheet problem is reported but never undoes the attach
    sheet = await syncFileToSheet({ platform: platformOfPath(p.path), fileName: p.name, kind, taskId: b.taskId });
    await historyQuery([{ id: b.taskId, msg: `File attached in Content Manage: ${p.path ? p.path + '/' : ''}${p.name}` }], actor);
  }
  const progress = await reconcileFileTaskStatuses([...previous, ...(b.taskId ? [b.taskId] : [])], actor, clientTz(req));
  const current = progress.find((item) => item.taskId === b.taskId);
  return json({ ok: true, completed: current?.completed || false, progress: current ? { done: current.done, total: current.total } : undefined, sheet });
});
