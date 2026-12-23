-- One row per attempt to make a backup, or to copy one to a second place. The scripts in
-- deploy/backup write it, the app reads it to show the last good backup.
create table backup_runs (
  id          bigint generated always as identity primary key,
  finished_at timestamptz not null default now(),
  ok          boolean not null,
  kind        text not null,               -- nightly, manual, before-update, before-restore; copy and check (of the second place)
  file        text,                        -- file name, without the folder
  bytes       bigint,
  message     text                         -- one plain sentence
);
create index backup_runs_finished_idx on backup_runs(finished_at desc);
