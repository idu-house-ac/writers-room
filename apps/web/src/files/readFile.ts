import type { LeftOut, ScriptFromFile } from '@writers-room/shared/files-in';

export interface BroughtScript extends Omit<ScriptFromFile, 'left'> {
  /** What is not in the script, in words. */
  left: LeftOut[];
}
/** `refused`: why not, for whoever has chosen the file. */
export type Answer = { script: BroughtScript } | { refused: string };

/** The page goes on working meanwhile, however long it takes. Nothing leaves this computer. */
export function readFile(file: File, stop: AbortSignal): Promise<BroughtScript> {
  return new Promise((resolve, reject) => {
    const reader = new Worker(new URL('./reader.worker.ts', import.meta.url), { type: 'module' });
    const end = (say: () => void) => {
      reader.terminate();
      say();
    };
    stop.addEventListener('abort', () => end(() => reject(stop.reason as Error)), { once: true });
    reader.onmessage = ({ data }: MessageEvent<Answer>) => end(() => ('script' in data ? resolve(data.script) : reject(new Error(data.refused))));
    // After an update the server does not have it any more under the address that this page knows.
    reader.onerror = () => end(() => reject(new Error('The part of Writers Room that reads files could not be loaded. Load this page again and choose the file once more.')));
    reader.postMessage(file);
  });
}
