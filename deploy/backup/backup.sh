#!/bin/sh
# Backups of the database. Runs in the "backup" container (docker-compose*.yml), which has the Postgres
# tools; the connection comes from PGHOST, PGUSER, PGPASSWORD and PGDATABASE.
#
#   sh backup.sh                  the service: one backup every night at BACKUP_TIME, for ever
#   sh backup.sh now [kind]       one backup now (kind: manual, nightly, before-update, before-restore)
#   sh backup.sh room             is there enough space for one? Waits until no other backup is at work
#   sh backup.sh list             all backups in the folder, newest first
#   sh backup.sh status           what ./writers-room status shows about backups
#   sh backup.sh newest [nightly] the newest good backup with a project in it (nightly: made on an ordinary day)
#   sh backup.sh clear-up         remove what is no longer needed (happens after every nightly and manual backup)
#   sh backup.sh no-copies        there is no second place (any more), so the app must not speak of one
#
# A file counts as a backup only after it has been proven: it is loaded into a database of its own, and every table
# must have exactly the rows it had at the moment of the backup. If a part of the database is damaged, that cannot be
# proven. What can still be read then is kept in a file, too, but it does not count: every command that needs a backup
# goes on as if there were none. The only exception is UNTRIED_TOO=yes, just before a damaged database is given up.
# Restoring is the job of restore.sh. On a server, use ./writers-room backup | practice | restore | status.

# shellcheck source=deploy/backup/lib.sh
. "$(dirname "$0")/lib.sh"

LIMIT=7200 # seconds one step may take before it counts as stuck

# ---- One backup ----

# make_backup <kind>: 0 = made and proven (NAME is the file), 1 = failed (REASON says why), 3 = there is
# nothing to back up yet, 4 = failed as well, but there is a file with what can still be read (DOUBTFUL). Adds one row to
# backup_runs unless there was nothing to do.
make_backup() {
  KIND=$1 NAME='' REASON='' PART='' SCRATCH='' DOUBTFUL='' MISSING=''
  trap _tidy EXIT
  trap _stop TERM INT HUP
  if ! { first_look && take_lock 1800 && wait_for_db "${WAIT:-60}" && write_questions; }; then
    _failed
    return 1
  fi
  first_look # now the database can be asked
  has_tables
  case $? in
    1) return 3 ;;
    2)
      _failed
      return 1
      ;;
  esac
  drop_leftovers
  rm -f "${BACKUP_DIR:?}/${PREFIX:?}"-*.dump.part
  _make
  _result=$?
  _tidy
  if [ "$_result" != 0 ]; then
    _failed
    return 1
  fi
  trap - EXIT TERM INT HUP
  if [ -n "$DOUBTFUL" ]; then
    REASON="$DOUBTFUL What can still be read is in the file backups/$NAME"
    if [ -n "$MISSING" ]; then REASON="$REASON. At least this is missing in it: $MISSING."; else REASON="$REASON, but something may be missing in it."; fi
    _failed
    [ "${UNTRIED_TOO:-}" = yes ] || return 4
    return 0
  fi
  _bytes=$(note "$NAME" bytes)
  _tried='It was loaded into a test database and compared: nothing is missing.'
  rm -f "${NOTES:?}/last-failure"
  say "Backup done: $NAME, $(size "$_bytes"). $_tried"
  is_good "$NAME" || say "$UNUSABLE"
  record true "$KIND" "$NAME" "$_bytes" "$_tried"
  flush_outbox
  # Not in the middle of an update or a restore: nobody would see which files have gone, and that is a moment at which
  # an old one may be needed.
  case $KIND in
    before-*) ;;
    *)
      clear_up
      # For the next backup: an index knows alone only what is in pages that have been tidied up (see _make), and of small
      # tables Postgres hardly ever does that by itself.
      sql -c 'vacuum (skip_locked)' 2>/dev/null
      ;;
  esac
  return 0
}
UNUSABLE='But something is wrong with the database itself: tables are missing that the app cannot work without. Such a backup cannot be put live. The older ones stay.'
_failed() {
  say "No backup was made. $REASON"
  record false "$KIND" '' '' "$REASON" 2>/dev/null
  { now; echo "The last attempt to make a backup failed. $REASON"; } 2>/dev/null >"$NOTES/last-failure"
  flush_outbox
}
# Whatever happens: no test database and no unfinished file stay behind.
_tidy() {
  [ -z "$STEP" ] || kill "$STEP" 2>/dev/null
  [ -z "$SCRATCH" ] || drop_own "$SCRATCH"
  [ -z "$PART" ] || rm -f "${PART:?}"
  [ -z "$WORK" ] || rm -rf "${WORK:?}"
  PART='' SCRATCH='' WORK='' STEP=''
}
_stop() {
  trap '' TERM INT HUP
  exec >&3
  _tidy
  REASON='It was interrupted.'
  _failed
  trap - EXIT
  exit 143
}

# _is_room: is there space for the next backup, and for the test database?
_is_room() {
  _live_bytes=$(sql -c 'select pg_database_size(current_database())' 2>"$WORK/errors") || { cannot_say; return 1; }
  # A backup is compressed and usually much smaller than the database. The last one says how much.
  if _last=$(newest_good); then _guess=$(($(bytes_of "$BACKUP_DIR/$_last") * 3 / 2 + 1000000)); else _guess=$_live_bytes; fi
  enough_room "$_guess" "$_live_bytes"
}

# room: the same question, before an update or a restore takes the site away. The answer is still right a moment later,
# because it waits until no other backup is at work. "needs" is what must be free, with the reserve, in MB.
room() {
  trap _tidy EXIT
  if ! { first_look && take_lock 1800 && wait_for_db 60 && write_questions; }; then return 1; fi
  _is_room
  _result=$?
  tell needs $(((${NEEDED:-0} + ${RESERVE:-0}) / 1000000))
  return "$_result"
}

_make() {
  _is_room || return 1

  while STAMP=$(date -u +%Y%m%d-%H%M%S) && [ -e "$BACKUP_DIR/$PREFIX-$STAMP.dump" ]; do sleep 1; done
  NAME=$PREFIX-$STAMP.dump
  PART=$BACKUP_DIR/$NAME.part
  export PART

  # Everything inside one read-only transaction: pg_dump gets the transaction's view of the database, and
  # the rows are counted in the same view. So the numbers fit the file exactly, whoever is writing.
  # They are counted twice: first as pg_dump reads them, one page of the table after the other, and then by the indexes
  # alone. pg_dump says nothing about a page that the disk has lost, but the index still knows what was on it. (Unless
  # something in that page was changed after the last backup.)
  cat >"$WORK/dump.sql" <<SQL
begin transaction isolation level repeatable read, read only;
select pg_export_snapshot() as snapshot \\gset
\\setenv SNAPSHOT :snapshot
\\! timeout -k 60 $LIMIT pg_dump --format=custom --compress=6 --lock-wait-timeout=120000 --snapshot="\$SNAPSHOT" --file="\$PART"; echo "pg_dump=\$?"
set local enable_bitmapscan = off;
set local enable_indexscan = off;
set local enable_indexonlyscan = off;
\\o $WORK/counts
\\i $WORK/counts.sql
\\o $WORK/lists
\\i $WORK/lists.sql
\\o $WORK/facts
\\i $WORK/facts.sql
set local enable_indexscan = on;
set local enable_indexonlyscan = on;
set local enable_seqscan = off;
\\o $WORK/indexed
\\i $WORK/counts.sql
\\i $WORK/lists.sql
\\o
commit;
SQL
  if ! step timeout -k 60 $((LIMIT + 600)) psql -qXAt -v ON_ERROR_STOP=1 -f "$WORK/dump.sql" >"$WORK/said" 2>"$WORK/errors" ||
    ! grep -qx 'pg_dump=0' "$WORK/said"; then
    REASON='The database could not be read completely.'
    explain "$WORK/errors"
    # pg_dump has read the tables, but they could not be counted. If only an index is damaged, the file has everything, and
    # loading it makes a new index. But it can also be that a piece of a table is gone.
    if [ "$REASON" = "$DAMAGED" ] && grep -qx 'pg_dump=0' "$WORK/said"; then DOUBTFUL=$REASON; else return 1; fi
  elif cat "$WORK/counts" "$WORK/lists" >"$WORK/found"; ! cmp -s "$WORK/found" "$WORK/indexed"; then
    detail "in the tables (<) and by their indexes (>): $(diff "$WORK/found" "$WORK/indexed")"
    DOUBTFUL=$DAMAGED MISSING=$(missing)
  fi

  SCRATCH=$(own_name check)
  if ! load "$PART" "$SCRATCH"; then
    if [ "${UNTRIED_TOO:-}$FAULT" = yesserver ]; then
      printf '%s\n' made=here "kind=$KIND" compared=no "bytes=$(bytes_of "$PART")" | save_note "$NAME"
      mv "$PART" "$BACKUP_DIR/$NAME" && PART='' DOUBTFUL=$REASON && return 0
    fi
    REASON="The new backup was thrown away, because loading it again failed. ${DOUBTFUL:-$REASON}"
    return 1
  fi
  if ! sql -d "$SCRATCH" -f "$WORK/counts.sql" >"$WORK/loaded" 2>"$WORK/errors"; then
    REASON='The new backup was thrown away, because it could not be checked.'
    explain "$WORK/errors"
    return 1
  fi
  if [ ! -s "$WORK/counts" ]; then # not even the first count was possible
    cp "$WORK/loaded" "$WORK/counts"
    sql -d "$SCRATCH" -f "$WORK/facts.sql" >"$WORK/facts" 2>/dev/null
  elif ! cmp -s "$WORK/counts" "$WORK/loaded"; then
    REASON='The new backup was thrown away, because it does not contain everything that is in the database.'
    detail "$(diff "$WORK/counts" "$WORK/loaded")"
    return 1
  fi
  is_writers_room "$SCRATCH"
  case $? in
    0) _usable=yes ;;
    1) _usable=no ;;
    *) REASON="The new backup was thrown away, because it could not be checked. $REASON" && return 1 ;;
  esac
  drop_own "$SCRATCH" && SCRATCH=''

  # The note comes first: a file without one would later look as if somebody had brought it here.
  {
    printf '%s\n' made=here "kind=$KIND" good=yes "usable=$_usable" "bytes=$(bytes_of "$PART")" "sha256=$(sha256sum "$PART" | cut -c1-64)"
    [ -z "$DOUBTFUL" ] || printf '%s\n' compared=no "missing=$MISSING"
    awk -F= '{ t++; r += $NF } END { printf "tables=%d\nrows=%.0f\n", t, r }' "$WORK/counts"
    cat "$WORK/facts"
  } | save_note "$NAME"
  if ! mv "$PART" "$BACKUP_DIR/$NAME"; then
    REASON='The finished backup could not be put in its place.'
    return 1
  fi
  PART=''
}

# missing: what the indexes still know and the tables have lost, in words.
missing() {
  awk -F= '
    BEGIN { word["users"] = "accounts"; word["project_docs"] = "scripts"; word["snapshots"] = "saved versions" }
    NR == FNR { found[$1] = $2; next }
    $2 <= found[$1] { next }
    /^pg_catalog/ { notes = "notes of the database about its own tables"; next }
    {
      name = $1; sub(/^public\./, "", name)
      if (name in word) name = word[name]; else gsub(/_/, " ", name)
      printf "%s%d of %d %s", comma, $2 - found[$1], $2, name; comma = ", "
    }
    END { if (notes) printf "%s%s", comma, notes }' "$WORK/found" "$WORK/indexed"
}

# ---- Clearing up ----

# read_through <name>: read a file completely, without a database. Notices a missing end and damaged contents.
read_through() {
  [ -f "$NOTES/files/$1" ] || printf 'made=brought\nkind=unknown\n' | save_note "$1"
  _b=$(bytes_of "$BACKUP_DIR/$1")
  if step pg_restore --file=/dev/null "$BACKUP_DIR/$1" 2>/dev/null; then read_well "$1"; return; fi
  change_note "$1" bytes "$_b"
  change_note "$1" good no
  return 1
}

# read_unknown: read every file once that nobody has read yet, or whose size has changed since.
read_unknown() {
  [ -f "$NOTES/since" ] || return 0 # see first_look
  for _u in $(files); do
    [ -f "$BACKUP_DIR/$_u" ] || continue
    if [ -z "$(note "$_u" good)" ] || [ "$(note "$_u" bytes)" != "$(bytes_of "$BACKUP_DIR/$_u")" ]; then
      read_through "$_u" || say "The file $_u cannot be read completely. It does not count as a backup."
    fi
  done
}

# too_many: the names of the files that are no longer needed, see no_longer_needed in lib.sh. Left alone: files that
# were brought here, files nobody has read yet, and files with a date in the future.
too_many() {
  for _t in $(files); do
    case $(note "$_t" made) in here | found) ;; *) continue ;; esac
    ours "$_t"
    _e=$(epoch_of "$STAMP") || continue
    if is_good "$_t"; then _g=good
    elif is_whole "$_t"; then _g=useless
    elif [ "$(note "$_t" good)" = no ]; then _g=unreadable
    else continue; fi
    describe "$_e" "$_t" "$(note "$_t" kind)" "$_g" "$(note "$_t" used)"
  done | no_longer_needed "$KEEP_DAILY" "$KEEP_WEEKLY" "$KEEP_MONTHLY"
}

# clear_up: remove them, and the notes of files that are gone.
clear_up() {
  for _old in $(too_many); do
    # A file that could not be read once gets a second chance before it goes.
    if [ "$(note "$_old" good)" = no ] && read_through "$_old"; then continue; fi
    rm -f "${BACKUP_DIR:?}/${_old:?}" && rm -f "${NOTES:?}/files/${_old:?}"
    say "Removed an old backup: $_old"
  done
  for _n in "$NOTES"/files/"$PREFIX"-*.dump; do
    _n=${_n##*/}
    [ -f "$BACKUP_DIR/$_n" ] || rm -f "${NOTES:?}/files/${_n:?}"
  done
  return 0
}

# drop_old_databases: ./writers-room restore keeps the database that was live before. The newest one stays;
# older ones go after KEEP_SPECIAL_DAYS days, like the backup file made at the same moment.
drop_old_databases() {
  _limit=$(limit_day)
  [ -n "$_limit" ] || return 0
  kept_ones | while read -r _db; do
    [ "$(printf '%s' "${_db#"$LIVE"_before_}" | cut -c1-8)" -lt "$_limit" ] || continue
    sql -d "$ADMIN" -c "drop database if exists \"$_db\"" && say "Removed the database $_db, kept since an earlier restore."
  done
}

# no_copies: what was noted about copies in a second place, in the table and on its way there.
no_copies() {
  (
    flock 8
    for _row in "$NOTES"/outbox/2*; do
      [ -f "$_row" ] || continue
      case $(sed -n 3p "$_row") in copy | check) rm -f "${NOTES:?}/outbox/${_row##*/}" ;; esac
    done
    sql -c "delete from public.backup_runs where kind in ('copy', 'check')"
  ) 8>>"$NOTES/outbox/.lock"
}

# ---- The service ----

# last_slot <time>: the last moment, then or earlier, at which a nightly backup was due.
last_slot() {
  _h=$(plain_number "${TIME%:*}") _m=$(plain_number "${TIME#*:}")
  _slot=$(($1 - $1 % 86400 + _h * 3600 + _m * 60))
  [ "$_slot" -le "$1" ] || _slot=$((_slot - 86400))
  echo "$_slot"
}

# due: true if no good backup has been made here since then. That is all there is to remember, and it is
# read off the files, so a restart, a clock that jumps or a backup that takes hours cannot make the
# service skip a night or do one again and again. A file dated more than five minutes in the future (the
# clock was wrong and has been put right) does not count: rather one backup too many than none for a night.
# One of a database that is not in order does count: another one would be the same. The clock is read once:
# it may be put right between two looks at it.
due() {
  _now=$(now)
  _slot=$(last_slot "$_now") _latest=$((_now + 300))
  for _d in $(files); do
    ours "$_d"
    _e=$(epoch_of "$STAMP") || continue
    [ "$_e" -le "$_latest" ] || continue
    [ "$_e" -ge "$_slot" ] || return 0
    [ "$(note "$_d" made)" = here ] && is_whole "$_d" && return 1
  done
  return 0
}

_look_after() { take_lock 0 && read_unknown && clear_up && drop_old_databases; }

serve() {
  start_service
  WAIT=600
  say "Backup service started: every night at $TIME UTC, and at once if the last night is missing."
  say "Kept: $(rule_in_words "$KEEP_DAILY" "$KEEP_WEEKLY" "$KEEP_MONTHLY")."
  printf '%s' "$PROBLEMS" | while IFS= read -r _line; do say "Please check the file .env: $_line"; done
  [ -z "$(trimmed "${BACKUP_KEEP_DAYS:-}")" ] ||
    say 'BACKUP_KEEP_DAYS in .env is no longer used; the line can stay or go. The numbers above replace it.'
  until first_look; do say "$REASON"; job sleep 60; done

  _failures=0 NOT_BEFORE=0 _told='' _looked=''
  while :; do
    renew
    flush_outbox
    if ! due; then
      _failures=0 NOT_BEFORE=0
      if [ "$_told" != "$_slot" ]; then
        _told=$_slot
        say "Next backup: $(when $((_slot + 86400)))."
      fi
      # Once a day, and not in front of a backup: read files nobody has read yet, then clear up.
      if [ "$_looked" != "$_slot" ] && job _look_after; then _looked=$_slot; fi
    elif [ "$(ticks)" -ge "$NOT_BEFORE" ]; then
      job make_backup nightly
      case $? in
        0 | 4) ;; # once a night, also if the database is damaged, see due
        3)
          [ "$_told" = empty ] || say 'The app has not set up its database yet. The first backup follows as soon as it has.'
          _told=empty
          ;;
        *)
          _failures=$((_failures + 1))
          pause_after "$_failures"
          if _name=$(newest_good) && ours "$_name" && _e=$(epoch_of "$STAMP"); then
            say "The last good backup is from $(when "$_e") ($(ago "$_e"))."
          fi
          say "Trying again in $((PAUSE / 60)) minutes."
          ;;
      esac
    fi
    job sleep 30
  done
}

# ---- Telling people ----

# list: one line per backup.
list() {
  for _l in $(files); do
    ours "$_l"
    _e=$(epoch_of "$STAMP") || continue
    _what=$(note "$_l" kind)
    case $_what in '' | unknown) _what='-' ;; esac
    if is_good "$_l"; then
      _in=''
      [ -z "$(note "$_l" accounts)" ] || _in="$(many "$(note "$_l" accounts)" account), $(many "$(note "$_l" projects)" project)"
    elif [ "$(note "$_l" compared)" = no ]; then _in='something may be missing: made from a damaged database'
    elif is_whole "$_l"; then _in='cannot be put live: tables are missing in it'
    elif [ "$(note "$_l" good)" = no ]; then _in='cannot be read completely'
    else _in='not checked yet'; fi
    printf '  backups/%s  %-22s  %8s  %-14s  %s\n' "$_l" "$(when "$_e")" "$(size "$(bytes_of "$BACKUP_DIR/$_l")")" "$_what" "$_in"
  done
}

# status: "name: value" for people; a line that needs their attention starts with "!". COPIES is set by
# ./writers-room status if there is a second place (copy.sh).
status() {
  _count=0 _bytes=0 _unread=0 _bad='' _any='' _useless=''
  for _l in $(files); do
    if [ "$(note "$_l" good)" = no ]; then _bad="$_bad $_l"; continue; fi
    [ "$(note "$_l" compared)" != no ] || continue # what there is to say about it is in last-failure
    if is_whole "$_l" && ! is_good "$_l"; then _useless=${_useless:-$_l}; continue; fi
    _any=${_any:-$_l} _count=$((_count + 1)) _bytes=$((_bytes + $(bytes_of "$BACKUP_DIR/$_l")))
    is_good "$_l" || _unread=$((_unread + 1))
  done
  _newest=$(newest_good) || _newest=$_any
  if [ -n "$_newest" ] && ours "$_newest" && _e=$(epoch_of "$STAMP"); then
    if is_good "$_newest"; then _remark=''; else _remark=', not checked yet'; fi
    say "Last backup: $(when "$_e") ($(ago "$_e")), $(size "$(bytes_of "$BACKUP_DIR/$_newest")")$_remark"
    if [ "$_unread" = 0 ]; then _remark=''; else _remark=" ($_unread of them not checked yet)"; fi
    say "Backups: $_count on this server, together $(size "$_bytes")$_remark"
    [ $(($(now) - _e)) -lt 93600 ] || say '!The last good backup is more than a day old. Make one now with: ./writers-room backup'
  else
    say 'Last backup: none'
    say '!There is no good backup on this server yet. Make one now with: ./writers-room backup'
  fi
  for _l in $_bad; do say "!The file backups/$_l cannot be read completely and does not count as a backup."; done
  if [ -n "$_useless" ] && [ "$(printf '%s\n%s\n' "$_useless" "$_newest" | sort | tail -n 1)" = "$_useless" ]; then
    say "!The newest file, backups/$_useless, cannot be put live: when it was made, tables were missing in the database that the app cannot work without."
  fi
  _last_failure "$NOTES/last-failure"
  [ -z "${COPIES:-}" ] || _status_copies
}
# newest [nightly]: for the other commands, when the site has lost its data. Of files that came from elsewhere nothing is
# known but that they can be read.
newest() {
  for _n in $(files | not_ahead); do
    is_good "$_n" && [ "$(note "$_n" projects)" != 0 ] || continue
    case ${1:-}:$(note "$_n" kind) in nightly:before-*) continue ;; esac
    ours "$_n" && _e=$(epoch_of "$STAMP") || continue
    tell file "$_n"
    tell made "$(when "$_e")"
    [ -z "$(note "$_n" projects)" ] || tell contents "$(many "$(note "$_n" accounts)" account), $(many "$(note "$_n" projects)" project)"
    return 0
  done
  return 1
}
_last_failure() {
  [ ! -s "$1" ] || say "!$(when "$(head -n 1 "$1")"): $(sed 1d "$1")"
}
_status_copies() {
  if [ -s "$NOTES/copy/last-good" ]; then
    _copied=$(sed -n 1p "$NOTES/copy/last-good") _e=$(sed -n 2p "$NOTES/copy/last-good")
    say "Last copy: $(when "$_e") ($(ago "$_e")), in the second place"
    # A copy follows its backup within minutes.
    if ours "$_copied" && [ -n "$_newest" ] && [ "$_newest" != "$_copied" ]; then
      ours "$_newest" && _e=$(epoch_of "$STAMP")
      [ $(($(now) - _e)) -lt 7200 ] || say '!The newest backup is not in the second place yet.'
    fi
  else
    say 'Last copy: none'
    say '!There is no copy in the second place yet.'
  fi
  _last_failure "$NOTES/copy/last-failure"
  _last_failure "$NOTES/copy/check-failure"
}

main() {
  read_backup_settings
  case ${1:-} in
    '') serve ;;
    now)
      case ${2:-manual} in
        manual | nightly | before-update | before-restore) ;;
        *) say "There is no kind of backup called \"$2\"."; exit 2 ;;
      esac
      make_backup "${2:-manual}"
      _result=$?
      case $_result in
        0) tell file "$NAME" ;;
        3) tell problem 'There is nothing to back up yet: the app has not set up its database.' ;;
        *) tell problem "$REASON" ;;
      esac
      exit "$_result"
      ;;
    room) room || { tell problem "$REASON"; exit 1; } ;;
    list) first_look && list ;;
    status) first_look && status ;;
    newest) first_look && newest "${2:-}" ;;
    clear-up) first_look && take_lock 1800 && read_unknown && clear_up ;;
    no-copies) first_look && no_copies ;;
    *) sed -n '2,/^$/s/^# \{0,1\}//p' "$0"; exit 2 ;;
  esac
}
main "$@"
exit $?
