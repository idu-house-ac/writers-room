import { Link } from 'react-router';
import { can, FORMAT_LABELS, onTeam, ROLE_LABELS, type ProjectSummary, type UserSummary } from '@writers-room/shared';
import { useAuth } from '../auth';
import { pagesText } from '../lib/pages';
import { timeAgo } from '../lib/time';
import { Avatar } from './Avatar';
import { Menu } from './Menu';
import { hereText } from './sharing';

export function ProjectCard({
  project,
  here = [],
  waiting = false,
  onShare,
  onRename,
  onDownload,
  onDuplicate,
  onLeave,
  onArchive,
  onUnarchive,
}: {
  project: ProjectSummary;
  /** People connected to this project's script right now. */
  here?: UserSummary[];
  /** This browser may have words that never reached the server. */
  waiting?: boolean;
  onShare: () => void;
  onRename: () => void;
  onDownload: () => void;
  onDuplicate: () => void;
  onLeave: () => void;
  onArchive: () => void;
  onUnarchive: () => void;
}) {
  const { user } = useAuth();
  const archived = Boolean(project.archivedAt);
  const writers = project.members.filter((m) => m.role === 'owner' || m.role === 'writer').map((m) => m.name);
  return (
    <article className={`card project-card`} aria-label={project.title}>
      <Link to={`/projects/${project.id}`} className="open-link" aria-label={`Open ${project.title}`} />
      <div className={`thumb ${archived ? 'archived' : ''}`} aria-hidden="true">
        <div className="t truncate">{project.title}</div>
        {writers.length > 0 && (
          <div className="by">
            written by
            <br />
            {writers.slice(0, 2).join(' & ')}
            {writers.length > 2 ? ' & others' : ''}
          </div>
        )}
      </div>
      <div className="body">
        <div className="row between title-row">
          <div className="title truncate grow">{project.title}</div>
          <Menu label={`Actions for ${project.title}`}>
            {(close) => {
              const item = (text: string, onClick: () => void, className?: string) => (
                <button type="button" role="menuitem" className={className} onClick={() => { close(); onClick(); }}>
                  {text}
                </button>
              );
              return (
                <>
                  <Link role="menuitem" to={`/projects/${project.id}`}>
                    Open
                  </Link>
                  {item('Share…', onShare)}
                  {can(project.myRole, 'edit') && item('Rename…', onRename)}
                  {item('Download…', onDownload)}
                  {can(project.myRole, 'duplicate') && onTeam(user?.standing) && item('Duplicate', onDuplicate)}
                  {item('Leave…', onLeave)}
                  {can(project.myRole, 'archive') && (archived ? item('Bring back', onUnarchive) : item('Archive…', onArchive, 'danger'))}
                </>
              );
            }}
          </Menu>
        </div>
        <div className="row wrap" style={{ gap: 6 }}>
          <span className="badge badge-accent">{FORMAT_LABELS[project.formatProfile]}</span>
          <span className="badge">{ROLE_LABELS[project.myRole]}</span>
          {archived && <span className="badge">Archived</span>}
          {here.length > 0 && (
            <span className="badge badge-live is-here" title={`${here.map((u) => u.name).join(', ')} ${here.length === 1 ? 'has' : 'have'} the script open now`}>
              <span className="dot" aria-hidden="true" />
              {hereText(here)}
            </span>
          )}
        </div>
        {waiting && <p className="notice small">This browser may have words that are not in this script yet. Open it to send them.</p>}
        <div className="row between" style={{ alignItems: 'flex-end' }}>
          <span className="small muted">
            {pagesText(project.pageCount ?? 0, 'No script yet')}
            <br />
            Edited {timeAgo(project.updatedAt)}
            {project.lastEditedBy ? ` by ${project.lastEditedBy.name}` : ''}
          </span>
          <div className="avatar-stack" aria-label={`${project.members.length} ${project.members.length === 1 ? 'member' : 'members'}`}>
            {project.members.slice(0, 4).map((m) => (
              <Avatar key={m.id} user={m} title={`${m.name} · ${ROLE_LABELS[m.role]}`} />
            ))}
            {project.members.length > 4 && (
              <span className="avatar" style={{ background: 'var(--surface-3)', color: 'var(--muted)' }}>
                +{project.members.length - 4}
              </span>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}
