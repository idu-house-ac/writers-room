import type { ScriptDoc } from '@writers-room/shared/script';
import { api } from '../api';

/** Make the script read like this version again, for everybody. The server keeps what is there now, and tells everybody. */
export const goBackTo = (projectId: string, versionId: string): Promise<unknown> => api(`/projects/${projectId}/snapshots/${versionId}/restore?brief=1`, { method: 'POST' });

/** Tells the reader once, as soon as the script reads differently from now. */
export function onceChanged(script: ScriptDoc, reader: () => void): () => void {
  const { doc } = script;
  const words = () => JSON.stringify([script.read(), script.titlePage()]);
  const now = words();
  const look = () => {
    if (words() === now) return;
    stop();
    reader();
  };
  const stop = () => doc.off('update', look);
  doc.on('update', look);
  return stop;
}
