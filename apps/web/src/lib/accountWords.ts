// What the pages about accounts say, where that depends on more than one thing.
import { NO_NAME, type CurrentUser, type MailResult, type Person, type Standing } from '@writers-room/shared';

export const plural = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;

/** The first account is called "Owner" until somebody gives it a name. Nobody would know who that is. */
export const inviterName = (name: string) => (name === NO_NAME ? 'the person who invited you' : name);

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** What somebody reads about their own account. */
export const OWN_STANDING: Record<Standing, string> = {
  guest: 'You see the projects that you are invited to.',
  team: 'You can start projects, be an Owner and invite people.',
  admin: 'You are on the team, and look after the accounts of everybody.',
};

export interface Answer {
  ok: boolean;
  text: string;
}

/** What became of the email with which somebody confirms an address. */
export function confirmAnswer(mail: MailResult, email: string): Answer {
  switch (mail) {
    case 'sent':
      return { ok: true, text: `An email is on its way to ${email}. Open the link in it, and the address is confirmed. If it does not arrive, look into the folder for spam.` };
    case 'off':
      return { ok: false, text: 'This server does not send emails yet, so an address cannot be confirmed that way.' };
    case 'failed':
      return { ok: false, text: 'The email could not be sent, because emails do not work right now. Try again later. An administrator can see what is wrong.' };
    case 'refused':
      return { ok: false, text: `There does not seem to be a mailbox with the address ${email}. Is it spelled correctly?` };
    case 'limit':
      return { ok: false, text: `Too many of these emails have gone out today, from you or to ${email}. Look for them first, also in the folder for spam, or try again tomorrow.` };
  }
}

const theirProjects = (n: number) => (n === 1 ? 'One project then has no Owner' : `${n} projects then have no Owner`);

/** Said before an administrator changes what somebody is. */
export function standingChange({ name, standing, onlyOwnerOf }: Pick<Person, 'name' | 'standing' | 'onlyOwnerOf'>, to: Standing, self: boolean): string {
  const who = self ? 'You' : name;
  const noLonger = standing === 'admin' ? ` ${self ? 'You' : 'They'} can no longer open this page.` : '';
  switch (to) {
    case 'admin':
      return `${name} can then do everything that you can do on this page: see everybody, make links for new passwords, and close accounts.`;
    case 'team':
      return standing === 'admin' ? `${who} ${self ? 'stay' : 'stays'} on the team.${noLonger}` : `${name} can then start projects, be an Owner and invite people.`;
    case 'guest':
      return (
        `${who} then only ${self ? 'see' : 'sees'} the projects ${self ? 'you' : 'they'} are invited to.${noLonger} Where ${self ? 'you' : 'they'} are an Owner, ${self ? 'you' : 'they'} become a Writer, and the open invitations and reading links from ${self ? 'you' : 'them'} end.` +
        (onlyOwnerOf ? ` ${theirProjects(onlyOwnerOf)}${self ? '' : ', and you can take that over on this page'}.` : '')
      );
  }
}

/** What happens when an account is closed, one sentence each. */
export function closing({ name, onlyOwnerOf }: Pick<Person, 'name' | 'onlyOwnerOf'>): string[] {
  return [
    `${name} is signed out everywhere at once, also from scripts that are open, and cannot sign in any more.`,
    'Everything they wrote stays where it is, and so do their projects.',
    'Open invitations from them and to them end, and so do their reading links.',
    ...(onlyOwnerOf ? [`${theirProjects(onlyOwnerOf)}. You can take that over on this page.`] : []),
    'You can open the account again at any time. It then is as it was, apart from the invitations and reading links.',
  ];
}

const ORDER: Standing[] = ['admin', 'team', 'guest'];

/** First whoever looks after things, then the team, then the guests, each by name. */
export const inOrder = (people: readonly Person[]): Person[] =>
  [...people].sort((a, b) => ORDER.indexOf(a.standing) - ORDER.indexOf(b.standing) || a.name.localeCompare(b.name) || a.email.localeCompare(b.email));

/** Where somebody goes after signing in: back to where they were, unless that was somebody else's page. */
export const whereTo = ({ from = '/', of = null }: { from?: string; of?: string | null }, person: Pick<CurrentUser, 'id'>): string => (of && of !== person.id ? '/' : from);
