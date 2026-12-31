-- Stage 4: scripts in and out. How the pages of a project are laid out, the title page in versions, and links for reading.
--
-- `deploy/backup/restore.sh` compares some columns of projects and snapshots with the backup from before an update, to see
-- whether anybody has written something since (`written_since`). So no value in those columns changes here.

-- Blank lines above a scene heading. Until now there was always one; most scripts have two.
alter table projects add column heading_space smallint not null default 2 check (heading_space in (1, 2));

-- What the stored numbers of pages were counted with (`countedAs` in packages/shared/src/format/profiles.ts). Those that were
-- counted differently are counted anew after the start, see src/recount.ts.
alter table project_docs
  add column counted_as text,
  -- Who has written it, as the title page of the script says, for the list of projects. Empty: it says nobody.
  add column written_by jsonb;
alter table snapshots
  add column counted_as text,
  -- Empty in versions from before this update: nobody knows what they had, so going back leaves the title page as it is.
  add column title_page jsonb;

-- Links with which somebody without an account can read a script. The link itself is not stored, only what it belongs to:
-- its key is made from the id and SESSION_SECRET. So nobody can make one from a backup.
alter table snapshots add constraint snapshots_project_id_id_key unique (project_id, id);
create table read_links (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects(id) on delete cascade,
  snapshot_id uuid,                                      -- a named draft; empty: the script as it is when it is opened
  -- With a draft: these three as they were then. So readers go on seeing the same title and the same pages, whatever is
  -- changed in the project.
  project_title  text,
  format_profile format_profile,
  heading_space  smallint,
  reader      text not null,                             -- for whom it is, as the Owners call them
  watermark   text,                                      -- printed across every page
  title_page  boolean not null default true,             -- whether the title page is shown, with the address on it
  buttons     boolean not null default true,             -- whether there are buttons for downloading and printing
  fingerprint text not null,                             -- of the address: tells when SESSION_SECRET has changed since
  created_by  uuid not null references users(id),        -- it ends when they are no Owner any more
  created_at  timestamptz not null default now(),
  expires_at  timestamptz,                               -- empty: until somebody stops it
  revoked_at  timestamptz,
  ended       text check (ended in ('stopped', 'maker', 'backup')), -- why: somebody stopped it, its maker is no Owner any more, or a backup was put back
  revoked_by  uuid references users(id),                 -- who stopped it
  opened_at   timestamptz,                               -- the last time
  opened      integer not null default 0,                -- how often
  -- A link shows a version of its own project and of no other.
  foreign key (project_id, snapshot_id) references snapshots(project_id, id),
  check ((snapshot_id is null) = (project_title is null) and (snapshot_id is null) = (format_profile is null) and (snapshot_id is null) = (heading_space is null)),
  check ((revoked_at is null) = (ended is null))
);
create index read_links_project_id_idx on read_links(project_id);
-- For the other Owners, when links end because their maker is no Owner any more.
alter type notification_type add value 'links_ended';
