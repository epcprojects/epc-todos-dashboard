import { platformOfPath, parseKey } from './manage-config';
import { platKey, splitPlat } from './text';
import type { Status } from './constants';

/** Distinct platform folders required by the task, and those with an attached file. */
export function platformProgress(platforms: string, fileKeys: string[]) {
  const required = [...new Set(splitPlat(platforms).map(platKey).filter((key): key is string => !!key))];
  const linked = new Set(fileKeys.map((key) => parseKey(key)).map((file) => file && platformOfPath(file.path)).filter((key): key is string => !!key));
  return { done: required.filter((key) => linked.has(key)).length, total: required.length, hasFile: fileKeys.length > 0 };
}

export function statusForFileProgress(status: Status, progress: ReturnType<typeof platformProgress>): Status {
  const allDone = progress.total ? progress.done === progress.total : progress.hasFile;
  if (allDone) return 'completed';
  if (status === 'blocked') return 'blocked';
  if (progress.hasFile) return 'in_progress';
  return 'not_started';
}
