import { api } from '../api';

/** Make the script read like this version again, for everybody. The server keeps what is there now, and tells everybody. */
export const goBackTo = (projectId: string, versionId: string): Promise<unknown> => api(`/projects/${projectId}/snapshots/${versionId}/restore?brief=1`, { method: 'POST' });
