-- Stage 4: scripts in and out. How the pages of a project are laid out, the title page in versions, and links for reading.
--
-- `deploy/backup/restore.sh` compares some columns of projects and snapshots with the backup from before an update, to see
-- whether anybody has written something since (`written_since`). So no value in those columns changes here.

-- Blank lines above a scene heading. Until now there was always one; most scripts have two.
alter table projects add column heading_space smallint not null default 2 check (heading_space in (1, 2));

-- What the stored numbers of pages were counted with (`countedAs` in packages/shared/src/format/profiles.ts). Those that were
-- counted differently are counted anew after the start, see src/recount.ts.
alter table project_docs add column counted_as text;
alter table snapshots
  add column counted_as text,
  -- Empty in versions from before this update: nobody knows what they had, so going back leaves the title page as it is.
  add column title_page jsonb;

-- Links with which somebody without an account can read a script. The link itself is not stored, only what it belongs to:
-- its key is made from the id and SESSION_SECRET. So nobody can make one from a backup.
create table read_links (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references projects(id) on delete cascade,
  snapshot_id uuid references snapshots(id),             -- a named draft; empty: the script as it is when it is opened
  reader      text not null,                             -- for whom it is, as the Owners call them
  watermark   text,                                      -- printed across every page
  download    boolean not null default true,             -- whether there is a PDF
  created_by  uuid not null references users(id),        -- it ends when they are no Owner any more
  created_at  timestamptz not null default now(),
  expires_at  timestamptz,
  revoked_at  timestamptz,
  opened_at   timestamptz,                               -- the last time
  opened      integer not null default 0                 -- how often
);
create index read_links_project_id_idx on read_links(project_id);
