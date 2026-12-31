// What the bell says, and where it leads.
import type { Notification } from '@writers-room/shared';
import { aRole, listOf } from './sharing';

/** One line. A page that is older than the server can meet things that it does not know. */
export function newsLine({ type, payload }: Notification): string {
  const who = payload.actor?.name ?? 'Somebody';
  const project = payload.projectTitle ?? 'a project';
  switch (type) {
    case 'mention':
      return `${who} mentioned you in ${project}`;
    case 'reply':
      return `${who} replied to a comment in ${project}`;
    case 'joined': {
      const how = [
        ...(payload.otherAddress ? [`with another address than the one you invited${payload.email ? ` (${payload.email})` : ''}`] : []),
        ...(payload.unconfirmed ? ['through a link that was passed on by hand'] : []),
      ];
      return `${who} joined ${project}${payload.role ? ` as ${aRole(payload.role)}` : ''}${how.length ? `, ${how.join(' and ')}` : ''}`;
    }
    case 'declined':
      return `${who} said no to the invitation to ${project}`;
    case 'role':
      return payload.role ? `${who} made you ${aRole(payload.role)} in ${project}` : `${who} changed your role in ${project}`;
    case 'removed':
      return `${who} removed you from ${project}`;
    case 'archived':
      return `${who} archived ${project}. You find it under \u201cShow archived\u201d`;
    case 'unarchived':
      return `${who} brought ${project} back from the archive`;
    case 'owner':
      return `${who} is now an Owner of ${project}, because it had none`;
    case 'standing':
      if (payload.standing === 'guest') return `${who} made you a guest: you see the projects you are invited to, and can no longer start any`;
      if (payload.standing === 'team') return `${who} put you on the team: you can start projects and invite people`;
      if (payload.standing === 'admin') return `${who} made you an administrator: you look after the accounts`;
      return `${who} changed what you can do here`;
    case 'address':
      return `${who} changed something about your address${payload.email ? `. You sign in with ${payload.email}` : ''}`;
    case 'password_link':
      return `${who} made a link with which you can choose a new password`;
    case 'stuck':
      return `${who} cannot get a new password alone, because ${payload.email ? `${payload.email} is not confirmed` : 'the email could not be sent'}. You can make a link for them`;
    case 'kept':
      return `${who} still had ${project}, which was missing on the server. It is a project again`;
    case 'links_ended': {
      const readers = payload.readers ?? [];
      const ended = readers.length === 1 ? `The reading link for ${readers[0]} has ended` : `The reading links for ${listOf(readers) || 'others'} have ended`;
      return `${ended}, because ${who} is no longer an Owner of ${project}. You can make ${readers.length === 1 ? 'a new one' : 'new ones'}`;
    }
    default:
      return payload.projectTitle ? `There is news about ${payload.projectTitle}` : 'There is news for you';
  }
}

/** Null when there is nothing to open. */
export function newsPlace({ type, payload }: Notification): string | null {
  const project = payload.projectId && `/projects/${payload.projectId}`;
  switch (type) {
    case 'removed':
      return null;
    case 'mention':
    case 'reply':
      return project && payload.threadId ? `${project}?thread=${payload.threadId}` : project || null;
    case 'stuck':
      return '/people';
    case 'standing':
      return payload.standing === 'admin' ? '/people' : '/';
    case 'address':
    case 'password_link':
      return '/account';
    default:
      return project || null;
  }
}
