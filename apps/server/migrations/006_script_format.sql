-- Scripts are stored in a new way (packages/shared/src/script/model.ts). What is still stored in the
-- old way (format 1) is converted when the server starts, see src/convert.ts.

alter table project_docs
  add column format  integer not null default 1,
  -- Changes when a backup is put back: browsers must not mix copies of another edition into the script.
  add column edition uuid not null default gen_random_uuid(),
  -- Goes up whenever the script is stored, so that two servers notice when they both have it open.
  add column revision integer not null default 0;
alter table project_docs alter column format set default 2;

-- A server of the version before may still be running. Without this it would write what it knows into converted scripts.
alter table project_docs rename column crdt_state to state;

-- Every project has a script from the beginning. This is an empty one.
alter table project_docs alter column state set default '\x0000';
insert into project_docs (project_id) select id from projects on conflict do nothing;

-- What scripts were converted from. Copies in browsers may have words that never reached the server;
-- they can only be read together with this.
create table project_docs_v1 (
  project_id   uuid primary key references projects(id) on delete cascade,
  state        bytea not null,
  converted_at timestamptz not null default now()
);

-- One compressed copy per version instead of two plain ones.
alter type snapshot_kind add value 'offline';   -- what one person had written, kept for them
alter table snapshots
  add column lines bytea,                       -- gzip of the JSON of its lines (ScriptLine[])
  alter column crdt_snapshot drop not null,     -- only in versions that are not converted yet
  alter column content drop not null;           -- the same

-- Whether the words of a comment are in the script is looked up, not stored: they can come back.
update comment_threads set status = 'open' where status = 'detached';
alter type thread_status rename to thread_status_v1;
create type thread_status as enum ('open', 'resolved');
alter table comment_threads alter column status drop default;
alter table comment_threads alter column status type thread_status using status::text::thread_status;
alter table comment_threads alter column status set default 'open';
drop type thread_status_v1;
