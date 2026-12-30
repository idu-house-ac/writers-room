import { useState } from 'react';
import { useNavigate } from 'react-router';
import { getProfile, onTeam, shownText, type CurrentUser, type ProjectDetail } from '@writers-room/shared';
import { runsText, type ScriptLine } from '@writers-room/shared/script';
import { api, errorMessage } from '../api';
import { useAuth } from '../auth';
import { hasRead, isOnServer, strayCopies, type KeptProject } from '../editor/browserCopy';
import { contentsOf, type Contents } from '../editor/collab';

export interface Lost extends Contents {
  project: KeptProject;
  remove: () => unknown;
}

const hasWords = (lines: readonly ScriptLine[]) => lines.some(({ runs }) => runsText(runs));

/** What this person last saw of a project in this browser, when a backup was put back since then. */
export async function lostScripts(projectId: string, user: Pick<CurrentUser, 'id' | 'email'>): Promise<Lost[]> {
  const out: Lost[] = [];
  for (const copy of await strayCopies(projectId, '')) {
    if (copy.old || !hasRead(copy, user) || (await isOnServer(projectId, copy.edition))) continue;
    const contents = contentsOf(copy);
    if (hasWords(contents.lines)) out.push({ project: copy.project, ...contents, remove: copy.remove });
  }
  return out;
}

/** The backup does not have the project, or not this person in it. Then what is in this browser can be all there is of the script. */
export function LostScript({ project, lines, titlePage, remove }: Lost) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function keep() {
    setBusy(true);
    setError(null);
    try {
      const made = await api<{ project: ProjectDetail }>('/projects', { method: 'POST', body: { ...project, lines, titlePage } });
      await remove();
      navigate(`/projects/${made.project.id}`);
    } catch (err) {
      setError(errorMessage(err));
      setBusy(false);
    }
  }

  async function forget() {
    if (!confirm(`Remove the script of ${project.title} from this browser? The server may not have it any more.`)) return;
    await remove();
    navigate('/');
  }

  return (
    <section className="stack" aria-label={project.title}>
      <h1>{project.title}</h1>
      <p className="notice" role="alert">
        A backup was put back that is older than this project, or older than your place in it.{hasWords(lines) && ' Below is the script as this browser last had it.'}
      </p>
      {hasWords(lines) && (
        <>
          <p>
            If others still have the project, ask an Owner to invite you again. Otherwise make a new project with this script. Its comments and its History are not in it.
            {!onTeam(user?.standing) && ' It will belong to an administrator of Writers Room, who is told about it, and you will be a Writer in it.'}
          </p>
          <textarea
            className="input words"
            readOnly
            rows={16}
            value={lines.map(({ element, runs }) => shownText(getProfile(project), element, runsText(runs))).join('\n')}
            aria-label="The script in this browser"
          />
          <div className="row wrap">
            <button className="btn btn-primary" onClick={keep} disabled={busy}>
              Make a new project with it
            </button>
            <button className="btn" onClick={forget} disabled={busy}>
              Remove it from this browser
            </button>
          </div>
          {error && <p className="error" role="alert">{error}</p>}
        </>
      )}
    </section>
  );
}
