-- Stage 2: accounts and sharing. Who is on the team, closed accounts, confirmed addresses, several links for one
-- invitation, and a list of the emails that were sent.
--
-- `deploy/backup/restore.sh` compares some columns of users and invites with the backup from before an update, to see whether
-- anybody has written something since (`written_since`). So no value in those columns changes here. And two invitations for
-- one address can be open in one project: until December 2026 a double click made two.

create type standing as enum ('guest', 'team', 'admin');

alter table users
  add column standing           standing not null default 'guest',
  add column email_confirmed_at timestamptz,          -- since when it is known that the address is theirs
  add column closed_at          timestamptz,          -- since when nobody can sign in with it
  add column last_seen_at       timestamptz;

-- Until now everybody could start a project, and whoever did is its Owner. Who else is on the team, an administrator says.
-- Who becomes administrator is decided at the next start of the app, see bootstrap.ts.
update users u set
  standing = case when exists (select from project_members m where m.user_id = u.id and m.role = 'owner') then 'team' else 'guest' end::standing,
  last_seen_at = (select max(s.last_seen_at) from sessions s where s.user_id = u.id);

-- What an administrator should look at after an update.
create table to_check (
  what  text primary key,
  since timestamptz not null default now()
);
insert into to_check (what) select 'people' where (select count(*) from users) > 1;

-- An invitation can have several links: a new one does not end those that were sent before. They stay after the
-- invitation was used, so that they can say so.
create table invite_links (
  token_hash text primary key,                         -- sha256 of the key in the link
  invite_id  uuid not null references invites(id) on delete cascade,
  by_email   boolean not null,                         -- only ever sent by email: whoever has it can read what comes to that address
  created_by uuid not null references users(id),       -- it goes when they have to go
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index invite_links_invite_id_idx on invite_links(invite_id);
insert into invite_links (token_hash, invite_id, by_email, created_by, created_at, expires_at)
  select token_hash, id, false, invited_by, created_at, expires_at from invites;

alter table invites
  alter column token_hash drop not null,               -- not used any more
  add column accepted_by uuid references users(id),
  add column declined_at timestamptz;
-- So far somebody could only join with the address that was invited.
update invites i set accepted_by = u.id from users u where i.accepted_at is not null and u.email = i.email;

-- Links that show that an address belongs to an account. The address can be a new one.
create table email_links (
  token_hash text primary key,
  user_id    uuid not null references users(id) on delete cascade,
  email      text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index email_links_user_id_idx on email_links(user_id);

-- A link for a new password that an administrator made. Empty: it was asked for and sent by email.
alter table password_resets add column made_by uuid references users(id);

-- Every email that was handed to the mail server, for 30 days.
create table sent_mail (
  id        uuid primary key default gen_random_uuid(),
  kind      text not null,
  recipient text not null,
  caused_by uuid references users(id),
  sent_at   timestamptz not null default now(),
  result    text,                                      -- empty: not known (yet)
  problem   text
);
create index sent_mail_sent_at_idx on sent_mail(sent_at);

-- These led to an error. What is open is now found under the bell by itself.
delete from notifications where type = 'invite';
alter type notification_type add value 'joined';
alter type notification_type add value 'declined';
alter type notification_type add value 'role';
alter type notification_type add value 'removed';
alter type notification_type add value 'archived';
alter type notification_type add value 'unarchived';
alter type notification_type add value 'owner';
alter type notification_type add value 'standing';
alter type notification_type add value 'address';
alter type notification_type add value 'password_link';
alter type notification_type add value 'stuck';
alter type notification_type add value 'kept';
