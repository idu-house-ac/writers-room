#!/bin/sh
# Loading backups again: the practice run, and the single steps of a live restore. Runs in a container of
# the "backup" service (docker-compose*.yml).
#
#   sh restore.sh practice [file]     load a backup into a database of its own, say what is in it, and remove
#                                     that database again; the live one is only looked at
#   sh restore.sh prepare <file> [keep-sessions]   load a backup next to the live database, check it, say what is in
#                                     it; everybody signs in anew afterwards, except with keep-sessions
#   sh restore.sh prepare-kept <database>   the same with a database that was kept by an earlier restore
#   sh restore.sh check <file>        read a file completely, without a database
#   sh restore.sh go-live <database> [option]   give a prepared database the name of the live one, which is kept
#                                     unless-written: not if people have written something that is not in the prepared one
#                                     only-copy: there is no backup file of the live one, so it is never cleared away
#   sh restore.sh go-back <database>  put the kept database back and remove the one that replaced it
#   sh restore.sh drop <database>     remove a prepared database that is not wanted after all
#   sh restore.sh carry-over <database>   take over from the kept database what does not go back in time: the list of
#                                     backups, and what browsers have handed in
#   sh restore.sh kept | drop-kept    databases kept by earlier restores: which can go, and remove those
#
# The app must be stopped for go-live and go-back. On a server use ./writers-room practice and
# ./writers-room restore <file>, which take care of that, make a backup first, and wait for the app.
# <file> is a name in the backup folder or a path inside the container.

# shellcheck source=deploy/backup/lib.sh
. "$(dirname "$0")/lib.sh"

LIMIT=7200 # seconds loading may take before it counts as stuck

# give_up <sentence>: the reason, for people and for the caller, and the end. "fault" says whether it lies in the file.
give_up() {
  say "$1"
  tell problem "$1"
  tell fault "$FAULT"
  exit 1
}

# ---- Which file, and is there room for it ----

# find_file <name or path>: sets FILE (path in here) and SHOWN (what to call it).
find_file() {
  case $1 in
    */*) FILE=$1 SHOWN=${FILE_SHOWN:-$1} ;;
    *) FILE=$BACKUP_DIR/$1 SHOWN=backups/$1 ;;
  esac
  [ -f "$FILE" ] || give_up "There is no backup $SHOWN."
}
# in_folder: is FILE one of the backups in the folder?
in_folder() { [ "$FILE" = "$BACKUP_DIR/${FILE##*/}" ] && ours "${FILE##*/}"; }

# measure: read the whole file once without a database. Sets TEXT_BYTES, about the space its contents need, and
# MADE, the moment the backup was made. A file whose end is missing or that is damaged is found out here, and
# does not count as a backup any more.
measure() {
  TEXT_BYTES=$({ pg_restore --file=- "$FILE" 2>"$WORK/errors"; echo $? >"$WORK/status"; } | wc -c)
  case $(cat "$WORK/status") in
    0) ;;
    1)
      REASON='The file is damaged or its end is missing; it cannot be read completely.' FAULT=file
      explain "$WORK/errors"
      if [ "$FAULT" = file ] && in_folder; then change_note "${FILE##*/}" good no; fi
      return 1
      ;;
    *) REASON='Reading the file was cut off.' && return 1 ;; # ended by force, which says nothing about the file
  esac
  MADE=$(date -u -d "$(pg_restore --list "$FILE" | sed -n 's/^; *Archive created at \([-0-9]* [:0-9]*\).*/\1/p')" +%s 2>/dev/null) ||
    MADE=$(date -u -r "$FILE" +%s)
  # Somebody may have put a good file in the place of a damaged one, or it was looked at while it was still arriving.
  if in_folder && ! is_whole "${FILE##*/}"; then read_well "${FILE##*/}"; fi
}

# ---- What is in it ----

# facts_of <database> <file>: asks the questions of lib.sh.
facts_of() { sql -d "$1" -f "$WORK/facts.sql" >"$2" 2>"$WORK/errors"; }
fact() { sed -n "s/^$2=//p" "$1" | head -n 1; }

# compare: the contents of the loaded backup next to those of the live database, as far as those can be counted.
compare() {
  sql -d "$LIVE" -v ON_ERROR_STOP=0 -f "$WORK/facts.sql" >"$WORK/live" 2>"$WORK/errors"
  printf '\n%-16s  %24s  %24s\n' '' 'in this backup' 'on the site now'
  _line Accounts accounts
  _line Projects projects
  _line Scripts scripts
  _line 'Saved versions' versions
  _line Comments comments
  _line 'Newest edit' newest_edit
  printf '\n'
}
_line() {
  _a=$(fact "$WORK/loaded" "$2") _b=$(fact "$WORK/live" "$2")
  if [ "$2" = newest_edit ]; then
    [ -z "$_a" ] || _a=$(when "$(date -u -d "$_a" +%s)")
    [ -z "$_b" ] || _b=$(when "$(date -u -d "$_b" +%s)")
  fi
  printf '  %-14s  %24s  %24s\n' "$1" "${_a:--}" "${_b:--}"
}

# is_usable <database>: is this Writers Room, and not a newer one than the app that is installed here? The app
# brings an older database up to date when it starts, but it cannot go back. KNOWN_MIGRATIONS lists the
# files in apps/server/migrations of the installed app.
is_usable() {
  is_writers_room "$1"
  case $? in
    1)
      REASON='This is a database backup, but not a complete one of Writers Room: tables are missing that the app cannot work without.' FAULT=file
      if in_folder; then change_note "${FILE##*/}" usable no; fi
      return 1
      ;;
    2) return 1 ;;
  esac
  if in_folder && [ "$(note "${FILE##*/}" usable)" = no ]; then change_note "${FILE##*/}" usable yes; fi
  [ -n "${KNOWN_MIGRATIONS:-}" ] || return 0
  for _m in $(sql -d "$1" -c 'select name from public.schema_migrations order by name'); do
    case " $(printf '%s' "$KNOWN_MIGRATIONS" | tr '\n' ' ') " in
      *" $_m "*) ;;
      *)
        detail "not known to the installed app: $_m"
        REASON='This backup was made by a newer version of Writers Room than the one installed here. Install the newer version first with: ./writers-room update'
        FAULT=version
        return 1
        ;;
    esac
  done
}

# new_editions: a restored script is a new starting point. Browsers that still hold an older copy see that
# from the changed edition and set their copy aside instead of mixing it in.
new_editions() {
  sql -d "$1" >/dev/null <<'SQL'
select 'update public.project_docs set edition = gen_random_uuid()' from information_schema.columns
 where table_schema = 'public' and table_name = 'project_docs' and column_name = 'edition'
\gexec
SQL
}

# end_sessions: whoever signed out or had an access ended since the backup was made must not be signed in again by it.
# Links for a new password and for confirming an address that were sent before then stop working as well, and so do
# invitations and reading links: one of them may have been withdrawn or stopped since.
end_sessions() {
  sql -d "$1" >/dev/null <<'SQL'
select format('delete from public.%I', table_name) from information_schema.tables
 where table_schema = 'public' and table_name in ('sessions', 'password_resets', 'email_links')
\gexec
select 'update public.invites set revoked_at = now() where revoked_at is null and accepted_at is null'
 where to_regclass('public.invites') is not null
\gexec
select 'update public.read_links set revoked_at = now(), ended = ''backup'' where revoked_at is null'
 where to_regclass('public.read_links') is not null
\gexec
SQL
}

# written_since <loaded database>: is there anything in the live database that people have made, changed or removed since that
# backup? Sets WRITTEN to written, no, or unknown. What an update does to a database by itself is not looked at: it converts the
# scripts, and adds tables and columns. (Every change of a script changes updated_at of its project.) That an account was closed,
# an address confirmed or an invitation declined stands in columns that older backups do not have: the update leaves them empty.
# What somebody is (administrator, team, guest) is given to everybody by the update itself, so it can only be compared if both
# have it; that it has been changed since then also shows in the message to that person.
written_since() {
  WRITTEN=unknown
  cat >"$WORK/signs.sql" <<'SQL'
select format('select %L, to_jsonb(t) from (select %s from public.%I) t', tab, cols, tab)
  from (values ('users', 'id, email, name, avatar_url, colour, password_hash'),
               ('projects', 'id, title, format_profile, updated_by, archived_at, updated_at'),
               ('project_members', 'project_id, user_id, role'),
               ('invites', 'id, email, project_id, role, expires_at, accepted_at, revoked_at'),
               ('read_links', 'id, expires_at, revoked_at'),
               ('comment_threads', 'id, quoted_text, resolved_at'),
               ('comments', 'id, thread_id, body, edited_at'),
               ('snapshots', 'id, project_id, name, created_at')) as v(tab, cols)
 where to_regclass('public.' || tab) is not null
\gexec
select format('select %L, id from public.%I where %s', sign, tab, cond)
  from (values ('closed', 'users', 'closed_at', 'closed_at is not null'),
               ('confirmed', 'users', 'email_confirmed_at', 'email_confirmed_at is not null'),
               ('declined', 'invites', 'declined_at', 'declined_at is not null'),
               ('changed', 'notifications', 'type', 'type::text = ''standing''')) as v(sign, tab, col, cond)
  join information_schema.columns on table_schema = 'public' and table_name = tab and column_name = col
\gexec
SQL
  _standing="select count(*) from information_schema.columns where table_schema = 'public' and table_name = 'users' and column_name = 'standing'"
  if [ "$(sql -d "$LIVE" -c "$_standing") $(sql -d "$1" -c "$_standing")" = '1 1' ]; then
    echo "select 'standing', id, standing from public.users;" >>"$WORK/signs.sql"
  fi
  for _db in "$LIVE" "$1"; do
    if ! { sql -d "$_db" -f "$WORK/signs.sql" >"$WORK/found" 2>"$WORK/errors" && sort "$WORK/found" >"$WORK/signs-$_db"; }; then
      detail "$(head -c 2000 "$WORK/errors")"
      return
    fi
  done
  if cmp -s "$WORK/signs-$LIVE" "$WORK/signs-$1"; then WRITTEN=no; return; fi
  WRITTEN=written
  detail "written since that backup: $(sort "$WORK/signs-$LIVE" "$WORK/signs-$1" | uniq -u | cut -d '|' -f 1 | uniq -c | tr -s '\n ' ' ')"
}

# ---- The commands ----

LOADED='' FILE=''
_tidy() {
  [ -z "$STEP" ] || kill "$STEP" 2>/dev/null
  [ -z "$LOADED" ] || drop_own "$LOADED"
  [ -z "$WORK" ] || rm -rf "${WORK:?}"
  LOADED='' WORK=''
}
_stop() {
  trap '' TERM INT HUP
  exit 143 # _tidy follows
}

# load_next_to_live <practice or restore>: FILE into a database of its own, LOADED. Ends with an explanation if
# that is not possible.
load_next_to_live() {
  trap _tidy EXIT
  trap _stop TERM INT HUP
  first_look && take_lock 1800 && wait_for_db 60 any && write_questions || give_up "$REASON"
  drop_leftovers
  measure || give_up "$REASON"
  enough_room 0 "$TEXT_BYTES" || give_up "$REASON"
  LOADED=$(own_name "$1")
  if ! load "$FILE" "$LOADED"; then
    # It has just been read completely, and when it was made here it was loaded and compared.
    if [ "$FAULT" = file ] && in_folder && [ "$(note "${FILE##*/}" made)" = here ]; then
      REASON='The file is in order, but the database could not load it.' FAULT=server
    fi
    give_up "$REASON"
  fi
  facts_of "$LOADED" "$WORK/loaded" || give_up 'The backup was loaded, but its contents cannot be read.'
}

practice() {
  if [ -n "${1:-}" ]; then
    find_file "$1"
  else
    _name=$(newest_good) || _name=$(files | head -n 1)
    [ -n "$_name" ] || give_up 'There is no backup to practise with yet. Make one with: ./writers-room backup'
    find_file "$_name"
  fi
  say "Practice run with $SHOWN. The site and its database are not changed."
  load_next_to_live practice
  is_usable "$LOADED" || give_up "$REASON"
  say "It was made $(when "$MADE") ($(ago "$MADE")) and can be loaded completely. This is in it:"
  compare
  drop_own "$LOADED" && LOADED=''
  if _doubt; then
    say 'Compare the numbers with those of the last good backup, which this shows: ./writers-room practice'
  else
    say 'This backup works. The practice database has been removed again.'
  fi
}
# _doubt: is this what could still be read from a damaged database?
_doubt() {
  in_folder && [ "$(note "${FILE##*/}" compared)" = no ] || return 1
  _gone=$(note "${FILE##*/}" missing)
  if [ -n "$_gone" ]; then _gone="At least this is missing in it: $_gone."; else _gone='So something may be missing in it.'; fi
  say "When it was made, a part of the database was damaged. $_gone"
}

prepare() {
  find_file "${1:?prepare needs a file}"
  load_next_to_live restore
  is_usable "$LOADED" || give_up "$REASON"
  _make_ready "${2:-}"
  say "This backup was made $(when "$MADE") ($(ago "$MADE")) and can be loaded completely."
  _doubt || :
  _is_ready
  # Whoever restores a backup may want to do it once more: clearing up leaves it alone for a while.
  if in_folder; then change_note "${FILE##*/}" used "$(now)"; fi
}
_make_ready() {
  new_editions "$LOADED" || give_up 'The scripts in the loaded backup could not be marked as restored.'
  [ "$1" = keep-sessions ] || end_sessions "$LOADED" || give_up 'The old sign-ins in the loaded backup could not be ended.'
}
_is_ready() {
  compare
  tell database "$LOADED"
  tell number "$(sql -d "$ADMIN" -c "select oid from pg_database where datname = '$LOADED'")" # a name can change, this cannot
  tell made "$(when "$MADE")"
  LOADED='' # it stays until go-live or drop
}

# prepare_kept <database>: a copy of it, so that the kept one stays as it is. The files are copied as they are, without
# looking into them: a damaged spot in one table does not matter to the others.
prepare_kept() {
  case ${1:-} in "$LIVE"_before_[0-9]*) ;; *) give_up "There is no kept database ${1:-}." ;; esac
  trap _tidy EXIT
  trap _stop TERM INT HUP
  first_look && take_lock 1800 && wait_for_db 60 any && write_questions || give_up "$REASON"
  exists "$1" || give_up "The database $1 is not on this server any more. Kept ones: $(databases before | tr '\n' ' ')"
  drop_leftovers
  enough_room 0 "$(sql -d "$ADMIN" -c "select pg_database_size('$1')")" || give_up "$REASON"
  LOADED=$(own_name restore)
  sql -d "$ADMIN" -c "create database \"$LOADED\" template \"$1\" strategy file_copy" 2>"$WORK/errors" ||
    { REASON='The kept database could not be copied.'; explain "$WORK/errors"; give_up "$REASON"; }
  is_usable "$LOADED" || give_up "$REASON"
  facts_of "$LOADED" "$WORK/loaded" || detail 'not everything in it can be counted'
  _make_ready ''
  MADE=$(epoch_of "$(printf '%s' "${1#"$LIVE"_before_}" | cut -c1-15 | tr _ -)")
  say "These are the data that were live until $(when "$MADE") ($(ago "$MADE"))."
  _is_ready
}

# check <file>: for a restore while the database does not run.
check() {
  find_file "${1:?check needs a file}"
  trap _tidy EXIT
  trap _stop TERM INT HUP
  WORK=$(mktemp -d) || give_up 'Nothing can be written inside the backup container. Is the disk full?'
  measure || give_up "$REASON"
  say "The backup was made $(when "$MADE") ($(ago "$MADE")) and can be read completely."
  tell made "$(when "$MADE")"
}

# swap <new name for the live database> <database that becomes live> [only-copy]: both names change in one transaction, so
# there is always exactly one live database, also after a power failure. Postgres renames only databases
# nobody is connected to. With only-copy the one that goes gets a remark, see kept_ones in lib.sh.
swap() {
  if [ "${3:-}" = only-copy ]; then _mark="'$ONLY_COPY'"; else _mark=null; fi
  _try=0
  while :; do
    sql -d "$ADMIN" -c "select count(pg_terminate_backend(pid)) from pg_stat_activity where datname in ('$LIVE', '$2') and pid <> pg_backend_pid()" >/dev/null 2>&1
    if sql -d "$ADMIN" >"$WORK/said" 2>&1 <<SQL; then return 0; fi
begin;
alter database "$LIVE" rename to "$1";
alter database "$2" rename to "$LIVE";
comment on database "$1" is $_mark;
comment on database "$LIVE" is null;
commit;
SQL
    detail "$(cat "$WORK/said")"
    _try=$((_try + 1))
    [ "$_try" -lt 6 ] || return 1
    sleep 1
  done
}
ONLY_COPY='There is no backup file of this one.'
exists() { [ "$(sql -d "$ADMIN" -c "select 1 from pg_database where datname = '$1'")" = 1 ]; }

# still_signed_out <prepared database>: whoever has been signed out since that backup stays so. If this cannot be found out,
# everybody signs in anew.
still_signed_out() {
  sql -d "$LIVE" -c 'copy (select id from public.sessions) to stdout' |
    sql -1 -d "$1" -c 'create temp table still (id text)' -c 'copy still from stdin' \
      -c 'delete from public.sessions s where not exists (select from still where still.id = s.id)' ||
    detail 'The sessions that have ended since that backup could not be removed from it.'
}

go_live() {
  case ${1:-} in "$LIVE"_restore_[0-9]*) ;; *) give_up 'go-live needs the name of a prepared database.' ;; esac
  wait_for_db 60 any && write_questions || give_up "$REASON"
  trap _tidy EXIT
  exists "$1" || give_up 'The prepared database is not there any more. Please start the restore again.'
  # A nightly backup that has just begun may finish first; one that begins now waits for the new database.
  first_look && take_lock 60 || detail "$REASON"
  if [ "${2:-}" = unless-written ]; then
    written_since "$1"
    if [ "$WRITTEN" != no ]; then tell refused "$WRITTEN" && give_up 'Something may have been written since that backup was made.'; fi
    still_signed_out "$1"
  fi
  is_writers_room "$LIVE"
  case $? in 1) tell usable no ;; 2) tell usable damaged ;; esac # what goes now could not be put live again
  flush_outbox # what has been noted up to now belongs to the list that carry_over takes along
  _kept=${LIVE}_before_$(date -u +%Y%m%d_%H%M%S)
  swap "$_kept" "$1" "${2:-}" || give_up 'The databases could not be exchanged. Everything is as it was before.'
  tell kept "$_kept"
  rm -f "${NOTES:?}/last-failure" # that was about the one that is not live any more
}

go_back() {
  case ${1:-} in "$LIVE"_before_[0-9]*) ;; *) give_up 'go-back needs the name of a kept database.' ;; esac
  wait_for_db 60 any && write_questions || give_up "$REASON"
  trap _tidy EXIT
  exists "$1" || give_up 'The kept database is not there.'
  _failed=$(own_name restore)
  swap "$_failed" "$1" || give_up 'The databases could not be exchanged back.'
  drop_own "$_failed"
}

# carry_over: the list of backups describes this server, not the scripts, so it does not go back in time with
# them, and it is not replaced by the one of another server that the backup may come from. The app shows what is in it. What
# has been noted since the exchange stays as well: the services do not wait for the app.
# And when a browser still has words that a restored script does not have, it hands them in as a version of the history, "Own
# copy of ...". If that restore is taken back, those versions have to come along: the browser does not have the words any more.
# Accounts that were closed since the backup are open in it. They stay so, but it is said how many there are.
carry_over() {
  case ${1:-} in "$LIVE"_before_[0-9]*) ;; *) give_up 'carry-over needs the name of a kept database.' ;; esac
  for _db in "$1" "$LIVE"; do
    [ "$(sql -d "$_db" -c "select to_regclass('public.backup_runs') is not null")" = t ] || return 0
  done
  _exchanged=$(epoch_of "$(printf '%s' "${1#"$LIVE"_before_}" | cut -c1-15 | tr _ -)")
  _columns='finished_at, ok, kind, file, bytes, message'
  sql -d "$1" -c "copy (select $_columns from public.backup_runs order by id) to stdout" |
    sql -1 -c "create temp table kept as select $_columns from public.backup_runs limit 0" -c 'copy kept from stdin' \
      -c "delete from public.backup_runs where exists (select from kept) and finished_at < to_timestamp('${_exchanged:-infinity}')" \
      -c "insert into public.backup_runs ($_columns) select $_columns from kept order by finished_at"
  reopened "$1"
  # The same columns on both sides: only between databases that have the same changes behind them.
  _known='select string_agg(name, chr(32) order by name) from public.schema_migrations'
  [ "$(sql -d "$1" -c "$_known")" = "$(sql -c "$_known")" ] || return 0
  _columns=$(sql -c "select string_agg(quote_ident(column_name), ', ' order by ordinal_position) from information_schema.columns
                      where table_schema = 'public' and table_name = 'snapshots'")
  _taken=$(sql -d "$1" -c "copy (select $_columns from public.snapshots where kind::text = 'offline' order by created_at) to stdout" |
    sql -1 -c "create temp table kept as select $_columns from public.snapshots limit 0" -c 'copy kept from stdin' \
      -c 'update kept k set created_by = null where not exists (select from public.users u where u.id = k.created_by)' \
      -c "with taken as (insert into public.snapshots ($_columns) select $_columns from kept k
            where exists (select from public.projects p where p.id = k.project_id)
              and not exists (select from public.snapshots s where s.id = k.id) returning 1) select count(*) from taken")
  tell versions "${_taken:-0}"
}
reopened() {
  _closed="select id from public.users where closed_at is not null"
  _reopened=$(sql -d "$1" -c "copy ($_closed) to stdout" 2>/dev/null |
    sql -1 -c 'create temp table kept (id uuid)' -c 'copy kept from stdin' -c "select count(*) from kept join public.users u using (id) where u.closed_at is null")
  tell reopened "${_reopened:-0}"
}

# removable: kept databases that may go, but none from today.
removable() { kept_ones | grep -v "^${LIVE}_before_$(date -u +%Y%m%d)_"; }
kept() {
  _text='' _sum=0
  for _db in $(removable); do
    _day=$(printf '%s' "${_db#"$LIVE"_before_}" | cut -c1-15 | tr _ -)
    _text="$_text${_text:+; }$(when "$(epoch_of "$_day")")"
    _sum=$((_sum + $(sql -d "$ADMIN" -c "select pg_database_size('$_db')")))
  done
  [ -z "$_text" ] || tell removable "$_text (together $(size "$_sum"))"
}
drop_kept() {
  for _db in $(removable); do sql -d "$ADMIN" -c "drop database \"$_db\"" && say "Removed: $_db"; done
}

case ${1:-} in
  practice)
    [ $# -le 2 ] || give_up 'The practice run takes at most one file.'
    practice "${2:-}"
    ;;
  prepare) prepare "${2:-}" "${3:-}" ;;
  prepare-kept) prepare_kept "${2:-}" ;;
  check) check "${2:-}" ;;
  go-live) go_live "${2:-}" "${3:-}" ;;
  go-back) go_back "${2:-}" ;;
  drop) find_admin || find_admin; drop_own "${2:-}" ;;
  carry-over) carry_over "${2:-}" ;;
  kept) kept ;;
  drop-kept) drop_kept ;;
  *.dump | */*)
    say 'Nothing was done. To try a backup out, use: ./writers-room practice <file>'
    say 'To put a backup live, use: ./writers-room restore <file>'
    exit 2
    ;;
  *) sed -n '2,/^$/s/^# \{0,1\}//p' "$0"; exit 2 ;;
esac
