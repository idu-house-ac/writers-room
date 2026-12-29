import type { Collaborator } from './presence';
import { initials } from '../lib/time';

/** There is not room for more of them in the header. */
const SHOWN = 6;

/** Avatars of everyone else in the project. Click one to follow their cursor. */
export function PresenceBar({ people, following, onFollow }: { people: readonly Collaborator[]; following: number | null; onFollow: (clientId: number | null) => void }) {
  // One avatar per person even if they have several tabs open.
  const byUser = new Map<string, Collaborator>();
  for (const p of people) if (!byUser.has(p.id)) byUser.set(p.id, p);
  const everybody = [...byUser.values()];
  const list = everybody.slice(0, SHOWN);
  // Whoever is followed stays in sight.
  const followed = people.find((p) => p.clientId === following);
  if (followed && !list.some((p) => p.id === followed.id)) list[list.length - 1] = followed;
  const more = everybody.filter((p) => !list.some(({ id }) => id === p.id));
  if (!list.length) return <span className="small faint only-you">Only you here</span>;
  return (
    <div className="presence" aria-label="Collaborators here now">
      {list.map((p) => {
        const active = following !== null && people.some((q) => q.clientId === following && q.id === p.id);
        return (
          <button
            key={p.id}
            className={`presence-chip${active ? ' following' : ''}`}
            aria-label={active ? `Following ${p.name}` : `${p.name} is here`}
            style={{ ['--c' as string]: p.color }}
            onClick={() => onFollow(active ? null : p.clientId)}
            title={active ? `Following ${p.name} (click to stop)` : `${p.name} is here. Click to follow their cursor.`}
          >
            <span className="avatar" style={{ background: p.color }}>
              {initials(p.name)}
            </span>
            <span className="presence-name">{p.name}</span>
          </button>
        );
      })}
      {more.length > 0 && (
        <span className="small muted" title={more.map((p) => p.name).join(', ')}>
          +{more.length}
        </span>
      )}
    </div>
  );
}
