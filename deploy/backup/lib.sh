# shellcheck shell=sh
# What the backup scripts share. Read (not run) by backup.sh and restore.sh, which run in the Postgres
# image, and by copy.sh, which runs in the restic image. Plain sh with the tools of BusyBox.
#
# The folder /backups holds the backups, one file each: writers-room-YYYYMMDD-HHMMSS.dump (UTC). Next to
# them, in .writers-room/, the scripts keep what they know about each file (see save_note), rows still to
# be written into the table backup_runs (outbox/), and what copy.sh remembers (copy/).

# Backups contain everybody's scripts and account data: only the owner of the files may read them.
umask 077

BACKUP_DIR=${BACKUP_DIR:-/backups}
NOTES=$BACKUP_DIR/.writers-room
LIVE=${PGDATABASE:-writers_room}
PREFIX=writers-room
REASON=''     # why the last step failed, as one plain sentence
FAULT=server  # what is to blame for it: the file, or something on the server (a full disk, a database that is away)
DAMAGED='A part of the database is damaged on the disk and cannot be read.'

# ---- Talking ----

# A request to stop can arrive while the output of a step is going into a file. What is said then belongs on
# the screen: exec >&3.
exec 3>&1

# With STAMPED=1 (the services) every line starts with the date; by hand it does not.
say() {
  if [ -n "${STAMPED:-}" ]; then printf '%s  %s\n' "$(date -u '+%Y-%m-%d %H:%M:%S')" "$*"; else printf '%s\n' "$*"; fi
}
# Details for the log, not for the screen.
detail() { printf '%s\n' "$*" >&2; }
# One value for the program that called us (deploy/lib/backup.sh). People never see these lines.
tell() { [ -n "${STAMPED:-}" ] || printf '::%s %s\n' "$1" "$2"; }

# ---- Time. Everything is UTC, the file names too, so there is no summer time to trip over. ----

now() { date -u +%s; }
# Seconds since the machine started. Unlike the clock it never jumps: for waiting and for pauses.
ticks() { cut -d. -f1 /proc/uptime; }

# 20261222-030000 -> seconds since 1970; fails for anything that is not a real date.
epoch_of() {
  date -u -d "$(printf '%s' "$1" | sed 's/^\(....\)\(..\)\(..\)-\(..\)\(..\)\(..\)$/\1-\2-\3 \4:\5:\6/')" +%s 2>/dev/null
}
# seconds since 1970 -> 22 Dec 2026, 03:00 UTC
when() { date -u -d "@$1" '+%d %b %Y, %H:%M UTC' | sed 's/^0//'; }
# seconds since 1970 -> "8 hours ago"
ago() {
  _s=$(($(now) - $1))
  if [ "$_s" -lt -90 ]; then echo 'in the future, says the clock of this server'
  elif [ "$_s" -lt 90 ]; then echo 'just now'
  elif [ "$_s" -lt 5400 ]; then echo "$(((_s + 30) / 60)) minutes ago"
  elif [ "$_s" -lt 129600 ]; then echo "$(((_s + 1800) / 3600)) hours ago"
  else echo "$(((_s + 43200) / 86400)) days ago"; fi
}

# ---- Sizes ----

# bytes -> 2.1 MB
size() {
  awk -v b="${1:-0}" 'BEGIN {
    n = split("bytes KB MB GB TB", u, " "); i = 1
    while (b >= 1000 && i < n) { b /= 1000; i++ }
    printf (i == 1 || b >= 100) ? "%.0f %s\n" : "%.1f %s\n", b, u[i]
  }'
}
bytes_of() { stat -c %s "$1" 2>/dev/null || echo 0; }
# 1 project -> "1 project", 2 project -> "2 projects"
many() { if [ "$1" = 1 ]; then echo "1 $2"; else echo "$1 $2s"; fi; }

# free_of <folder>: free bytes on its disk.   total_of <folder>: how large that disk is.
free_of() { df -Pk "$1" | awk 'NR == 2 { printf "%.0f\n", $4 * 1024 }'; }
total_of() { df -Pk "$1" | awk 'NR == 2 { printf "%.0f\n", $2 * 1024 }'; }

# enough_room <bytes for the file> <bytes for a test database>: is there space for both, with a reserve left
# over? The database stops when its disk is full, so the reserve is 1 GB or 5 percent of the disk,
# whichever is more (but 5 GB is always enough). While it is being loaded, the test database needs its
# size a second time for the journal of Postgres, up to 1 GB. It lies on Docker's disk, which is the disk
# of "/" in here; on a rented server that is the same disk as the one with the backups. Afterwards NEEDED and
# RESERVE say how much that is, in bytes, on the disk that was looked at last.
enough_room() {
  _journal=$2
  [ "$_journal" -le 1000000000 ] || _journal=1000000000
  if [ "$(total_of "$BACKUP_DIR")" = "$(total_of /)" ]; then
    _room_on "$BACKUP_DIR" $(($1 + $2 + _journal))
  else
    _room_on "$BACKUP_DIR" "$1" && _room_on / $(($2 + _journal))
  fi
}
_room_on() {
  _free=$(free_of "$1") NEEDED=$2 RESERVE=$(($(total_of "$1") / 20))
  [ "$RESERVE" -ge 1000000000 ] || RESERVE=1000000000
  [ "$RESERVE" -le 5000000000 ] || RESERVE=5000000000
  [ $((_free - NEEDED)) -lt "$RESERVE" ] || return 0
  REASON="There is not enough free space on the server's disk: $(size "$_free") are free, this needs about $(size "$NEEDED"), and $(size "$RESERVE") must stay free."
  return 1
}

# ---- Settings ----

is_number() { case $1 in '' | *[!0-9]* | ????*) return 1 ;; *) return 0 ;; esac; }
# 007 -> 7 (sh would take a leading zero for an octal number)
plain_number() { printf '%s' "$1" | sed 's/^0*\(.\)/\1/'; }
# Spaces around a value, or the line ends of another system, do not make a setting wrong.
trimmed() { printf '%s' "$1" | tr -d '\r\n' | sed 's/^[[:space:]]*//; s/[[:space:]]*$//'; }

# PROBLEMS has one line for every setting that was not usable.
PROBLEMS=''
problem() {
  PROBLEMS="$PROBLEMS$1
"
}
# keep_number <NAME> <value> <default>: sets KEEP to the number, or to the default if it is not one.
keep_number() {
  KEEP=$(trimmed "$2")
  if is_number "$KEEP"; then KEEP=$(plain_number "$KEEP"); return; fi
  [ -z "$KEEP" ] || problem "$1 is \"$KEEP\", but it must be a whole number from 0 to 999. Using $3."
  KEEP=$3
}

# read_backup_settings: the settings of backup.sh, or the defaults for what is wrong. This and the next function are
# also used by ./writers-room settings.
read_backup_settings() {
  TIME=$(trimmed "${BACKUP_TIME:-}")
  case $TIME in
    '') TIME=03:00 ;;
    [0-9]:[0-5][0-9]) TIME=0$TIME ;;
    [01][0-9]:[0-5][0-9] | 2[0-3]:[0-5][0-9]) ;;
    *)
      problem "BACKUP_TIME is \"$TIME\", but it must be a time like 03:00. Using 03:00."
      TIME=03:00
      ;;
  esac
  keep_number BACKUP_KEEP_DAILY "${BACKUP_KEEP_DAILY:-}" 7 && KEEP_DAILY=$KEEP
  keep_number BACKUP_KEEP_WEEKLY "${BACKUP_KEEP_WEEKLY:-}" 4 && KEEP_WEEKLY=$KEEP
  keep_number BACKUP_KEEP_MONTHLY "${BACKUP_KEEP_MONTHLY:-}" 6 && KEEP_MONTHLY=$KEEP
}

# read_copy_settings: the settings for the second place (copy.sh). Without BACKUP_COPY_TO there is none, and
# nothing else matters.
read_copy_settings() {
  COPY_TO=$(trimmed "${BACKUP_COPY_TO:-}")
  COPY_KEY=$(trimmed "${BACKUP_COPY_KEY:-}")
  COPY_SECRET=$(trimmed "${BACKUP_COPY_SECRET:-}")
  COPY_PASSWORD=$(trimmed "${BACKUP_COPY_PASSWORD:-}")
  COPY_USABLE=yes
  [ -n "$COPY_TO" ] || return 0
  case $COPY_TO in
    s3:http://*/?* | s3:https://*/?*)
      if [ -z "$COPY_KEY" ] || [ -z "$COPY_SECRET" ]; then
        _unusable 'BACKUP_COPY_KEY or BACKUP_COPY_SECRET is missing: the access key and the secret key that the provider of the second place shows you.'
      fi
      ;;
    sftp://?*@?*/?*)
      [ -n "$COPY_SECRET" ] || _unusable 'BACKUP_COPY_SECRET is missing: the password of the user named in BACKUP_COPY_TO.'
      ;;
    /?*) ;; # a folder: a second disk that somebody has added to the service
    *) _unusable 'BACKUP_COPY_TO must look like s3:https://SERVER/BUCKET or sftp://USER@SERVER:23/FOLDER.' ;;
  esac
  [ "${#COPY_PASSWORD}" -ge 12 ] ||
    _unusable 'BACKUP_COPY_PASSWORD is missing or shorter than 12 characters. The copies are encrypted with it before they leave this server.'
  keep_number BACKUP_COPY_KEEP_DAILY "${BACKUP_COPY_KEEP_DAILY:-}" 7 && COPY_DAILY=$KEEP
  keep_number BACKUP_COPY_KEEP_WEEKLY "${BACKUP_COPY_KEEP_WEEKLY:-}" 4 && COPY_WEEKLY=$KEEP
  keep_number BACKUP_COPY_KEEP_MONTHLY "${BACKUP_COPY_KEEP_MONTHLY:-}" 12 && COPY_MONTHLY=$KEEP
}
_unusable() { COPY_USABLE='' && problem "$1"; }

# ---- Files and what is known about them ----

# ours <name>: does a file name have the pattern of these scripts? Sets STAMP to its date part.
ours() {
  case $1 in
    "$PREFIX"-[12][0-9][0-9][0-9][01][0-9][0-3][0-9]-[0-2][0-9][0-5][0-9][0-6][0-9].dump) ;;
    *) return 1 ;;
  esac
  STAMP=${1#"$PREFIX"-}
  STAMP=${STAMP%.dump}
}

# files: the names of all backups in the folder, newest first.
files() {
  for _f in "$BACKUP_DIR/$PREFIX"-*.dump; do
    [ -f "$_f" ] && ours "${_f##*/}" && printf '%s\n' "${_f##*/}"
  done | sort -r
}

# not_ahead: a filter for lines that begin with a file name. Names dated more than a day ahead stay out: the clock
# was wrong once, and until that day such a file must not pass for the newest one.
not_ahead() { awk -v limit="$PREFIX-$(date -u -d "@$(($(now) + 86400))" +%Y%m%d-%H%M%S).dump" '$1 <= limit'; }

# The note about a file is a small text file with lines "name=value":
#   made      here (by these scripts), found (it lay there when they first ran), brought (it came later)
#   kind      nightly, manual, before-update, before-restore; unknown for files made elsewhere
#   good      yes or no; missing until the file has been read completely once
#   usable    no, if the database was not in a state to work with when the file was made
#   compared  no, if a part of the database was damaged then, so that nobody knows whether everything is in the file
#   missing   what is not in it then, as far as that is known
#   used      when somebody last put it live with ./writers-room restore
#   bytes sha256 tables rows accounts projects scripts versions comments newest_edit version
note() { [ ! -f "$NOTES/files/$1" ] || sed -n "s/^$2=//p" "$NOTES/files/$1" | head -n 1; }
save_note() {
  mkdir -p "$NOTES/files" && cat >"$NOTES/files/.$1.new" && mv "$NOTES/files/.$1.new" "$NOTES/files/$1"
}
# change_note <file name> <name> <value>
change_note() {
  { [ ! -f "$NOTES/files/$1" ] || grep -v "^$2=" "$NOTES/files/$1"; echo "$2=$3"; } | save_note "$1"
}

# read_well <name>: this file has just been read to its end, and there was no mistake in it.
read_well() {
  [ -f "$NOTES/files/$1" ] || printf 'made=brought\nkind=unknown\n' | save_note "$1"
  change_note "$1" sha256 "$(sha256sum "$BACKUP_DIR/$1" | cut -c1-64)"
  change_note "$1" bytes "$(bytes_of "$BACKUP_DIR/$1")"
  change_note "$1" good yes
}
# is_whole <name>: has this file been read completely once, and does it still have the size it had then?
is_whole() { [ "$(note "$1" good)" = yes ] && [ "$(note "$1" bytes)" = "$(bytes_of "$BACKUP_DIR/$1")" ]; }
# is_good <name>: and would a restore accept what is in it, and is that everything there was?
is_good() { is_whole "$1" && [ "$(note "$1" usable)" != no ] && [ "$(note "$1" compared)" != no ]; }

# newest_good: the name of the newest good file.
newest_good() {
  for _name in $(files | not_ahead); do
    if is_good "$_name"; then printf '%s\n' "$_name"; return 0; fi
  done
  return 1
}

# first_look: the first time these scripts run in a folder. If the database holds projects by then, the site is
# older than these scripts, and the backups already in the folder are its own: they are taken over, and take part in
# the clearing up like all others. On a new server somebody has brought them, as with every file that turns up later
# without a note; those stay until that person removes them. As long as the database cannot be asked, this waits.
first_look() {
  if ! { mkdir -p "$NOTES/files" "$NOTES/outbox" "$NOTES/copy" && touch "$NOTES/lock"; } 2>/dev/null; then
    REASON="Nothing can be written into the folder for the backups ($BACKUP_DIR)."
    return 1
  fi
  [ ! -f "$NOTES/since" ] || return 0
  _projects=0
  if [ -n "$(files)" ]; then
    command -v psql >/dev/null || return 0 # this is copy.sh
    _projects=$(sql -c "select to_regclass('public.projects') is not null" 2>/dev/null) || return 0
    if [ "$_projects" = t ]; then _projects=$(sql -c 'select count(*) from public.projects' 2>/dev/null) || return 0; else _projects=0; fi
  fi
  if [ "$_projects" -gt 0 ]; then _origin=found; else _origin=brought; fi
  for _name in $(files); do
    [ -f "$NOTES/files/$_name" ] || printf 'made=%s\nkind=unknown\n' "$_origin" | save_note "$_name"
  done
  date -u '+%Y-%m-%d %H:%M:%S' >"$NOTES/since"
}

# ---- Which backups are no longer needed ----

KEEP_NEWEST=3        # good ones that always stay, whatever their date
KEEP_ALL_DAYS=7      # as many days back nothing goes: when something is wrong, people try things out, and make backups
KEEP_SPECIAL_DAYS=30 # for everything that is not a nightly one

# describe <moment> <name> <kind> <good, useless or unreadable> <when it was put live, or 0>: a line for no_longer_needed.
describe() { echo "$1 $2 ${3:-unknown} $4 $(date -u -d "@$1" '+%Y-%m-%d %G-%V %Y-%m') $(date -u -d "@${5:-0}" +%Y-%m-%d)"; }

# no_longer_needed <days> <weeks> <months>: reads such lines, newest first, and prints the names of those that can go.
# The same rule is used for the files here and for the copies in the second place (copy.sh). What stays:
#   everything from the last KEEP_ALL_DAYS days,
#   the newest nightly one of each of the last days, weeks and months (another one if there was no nightly one),
#   for KEEP_SPECIAL_DAYS days everything that is not a nightly one, or was put live once, and in any case until there
#   are good ones of KEEP_ALL_DAYS newer days,
#   and always the KEEP_NEWEST newest ones.
# All other days are counted by the backups that exist, not by the calendar: a server that was off for a month, or whose
# clock was wrong for a while, does not lose its old backups. What is no use, or cannot be read, replaces no good one.
no_longer_needed() {
  awk -v daily="$1" -v weekly="$2" -v monthly="$3" -v now="$(now)" -v newest="$KEEP_NEWEST" -v all="$KEEP_ALL_DAYS" \
    -v enough="$KEEP_ALL_DAYS" -v special="$(special_day +%Y-%m-%d)" '
    function pick(bucket, wanted) { # one for each of these days, weeks and months
      if (!wanted || (bucket in taken) || ((bucket in has_nightly) && !nightly)) return 0
      taken[bucket] = 1
      return 1
    }
    BEGIN { limit = ""; if (daily < all) all = daily > 2 ? daily : 2 }
    $1 > now + 86400 { next }
    {
      n++; name[n] = $2; kind[n] = $3; state[n] = $4; day[n] = $5; week[n] = $6; month[n] = $7; live[n] = $8
      if ($4 != "good") next
      goods++
      if (!($5 in d)) { d[$5] = ++days; if (days == enough) limit = $5 < special ? $5 : special }
      if (!($6 in w)) w[$6] = ++weeks
      if (!($7 in m)) m[$7] = ++months
      if ($3 == "nightly" || $3 == "unknown") has_nightly["d" $5] = has_nightly["w" $6] = has_nightly["m" $7] = 1
    }
    END {
      for (i = 1; i <= n; i++) {
        nightly = (kind[i] == "nightly" || kind[i] == "unknown")
        recent = ((kind[i] != "nightly" || state[i] != "good") && day[i] >= limit) || (live[i] > "1970-01-01" && live[i] >= limit)
        if (state[i] != "good") { if (goods >= newest && !recent) print name[i]; continue }
        keep = (++good <= newest) + (d[day[i]] <= all) + recent
        keep += pick("d" day[i], d[day[i]] <= daily)
        keep += pick("w" week[i], w[week[i]] <= weekly)
        keep += pick("m" month[i], m[month[i]] <= monthly)
        if (!keep) print name[i]
      }
    }'
}
# rule_in_words <days> <weeks> <months>: the same rule for people.
rule_in_words() {
  _all=$KEEP_ALL_DAYS _days=''
  [ "$1" -ge "$_all" ] || _all=$(($1 > 2 ? $1 : 2))
  [ "$1" -le "$_all" ] || _days="$1 days, "
  echo "all from the last $_all days, and the newest one of each of the last $_days$(many "$2" week) and $(many "$3" month)"
}
# special_day <format>: the day KEEP_SPECIAL_DAYS days ago.
special_day() { date -u -d "@$(($(now) - KEEP_SPECIAL_DAYS * 86400))" "$1"; }
# limit_day: what is from before this day, and not a nightly backup, can go. The same rule as above; empty if nothing can.
limit_day() {
  _enough=$(for _l in $(files | not_ahead); do is_good "$_l" && ours "$_l" && printf '%s\n' "$STAMP"; done |
    cut -c1-8 | uniq | sed -n "${KEEP_ALL_DAYS}p")
  [ -z "$_enough" ] || { echo "$_enough"; special_day +%Y%m%d; } | sort | head -n 1
}

# ---- Only one at a time ----

# take_lock <seconds to wait> [file]: only one of these scripts at a time makes, checks or loads a backup.
# Copies have a lock of their own, so that a slow line never holds up a backup. The lock ends with the
# program that holds it, whatever happens to that program.
take_lock() {
  exec 9>>"${2:-$NOTES/lock}"
  flock -n 9 && return 0
  [ "$1" -gt 0 ] || return 1
  say 'Another backup is being made, checked or copied right now. Waiting for it to finish.'
  _until=$(($(ticks) + $1))
  until flock -n 9; do
    if [ "$(ticks)" -ge "$_until" ]; then
      REASON="Another backup has been at work for more than $(($1 / 60)) minutes."
      return 1
    fi
    sleep 1
  done
}

# step <command>...: run it so that a request to stop is heard at once (sh would otherwise wait for the
# command to end first).
STEP=''
step() {
  "$@" &
  STEP=$!
  wait "$STEP"
  _code=$?
  STEP=''
  return "$_code"
}

# ---- For the two services (backup.sh and copy.sh without arguments) ----

# job <command>...: the work of a service runs in a process of its own, so that whatever goes wrong in
# there cannot end the service, and a request to stop reaches it at once.
JOB=''
job() {
  ("$@") &
  JOB=$!
  wait "$JOB"
  _done=$?
  JOB=''
  return "$_done"
}
_quit() {
  trap '' TERM INT
  exec 2>/dev/null # sh would report the end of the job
  [ -z "$JOB" ] || { kill -TERM "$JOB" && wait "$JOB"; }
  exit 0
}
start_service() {
  STAMPED=1
  trap _quit TERM INT
  SCRIPTS=$(_fingerprint) SEEN=$SCRIPTS
}
# renew: after a git pull, start the new scripts once they have stopped changing.
renew() {
  _print=$(_fingerprint)
  if [ "$_print" != "$SCRIPTS" ] && [ "$_print" = "$SEEN" ]; then
    say 'The backup scripts have changed. Starting the new ones.'
    exec sh "$0"
  fi
  SEEN=$_print
}
_fingerprint() { cat "$(dirname "$0")"/*.sh | sha256sum; }

# pause_after <failures in a row>: every 5 minutes for an hour, then every half hour, until it works. Sets
# PAUSE (seconds) and NOT_BEFORE (compare with ticks).
pause_after() {
  PAUSE=300
  [ "$1" -le 12 ] || PAUSE=1800
  NOT_BEFORE=$(($(ticks) + PAUSE))
}

# ---- The table backup_runs ----

# record <true or false> <kind> <file name> <bytes> <message>: one row for backup_runs. It is written to the outbox
# and goes into the table with the next flush_outbox. So nothing is lost while the database is away or
# does not have the table yet, and copy.sh needs no access to the database.
record() {
  RECORDS=$((${RECORDS:-0} + 1))
  _row=$(date -u +%Y%m%d-%H%M%S)-$(cut -c1-8 /proc/sys/kernel/random/uuid)-$RECORDS
  printf '%s\n' "$(date -u '+%Y-%m-%d %H:%M:%S+00')" "$1" "$2" "$3" "$4" \
    "$(printf '%s' "$5" | tr '\n' ' ')" >"$NOTES/outbox/.$_row" &&
    mv "$NOTES/outbox/.$_row" "$NOTES/outbox/$_row"
}

# flush_outbox: write the waiting rows into the live database. No table or no database: they wait on.
flush_outbox() {
  set -- "$NOTES"/outbox/2*
  [ -f "$1" ] || return 0
  [ "$(sql -c "select to_regclass('public.backup_runs') is not null" 2>/dev/null)" = t ] || return 0
  (
    flock -n 8 || exit 0
    for _row; do
      { read -r _at; read -r _ok; read -r _kind; read -r _name; read -r _bytes; read -r _message; } <"$_row" || :
      sql -v at="$_at" -v ok="$_ok" -v kind="$_kind" -v file="$_name" -v bytes="$_bytes" -v message="$_message" \
        >/dev/null 2>&1 <<'SQL' && rm -f "${NOTES:?}/outbox/${_row##*/}"
insert into backup_runs (finished_at, ok, kind, file, bytes, message)
values (:'at', :'ok', :'kind', nullif(:'file', ''), nullif(:'bytes', '')::bigint, nullif(:'message', ''));
SQL
    done
  ) 8>>"$NOTES/outbox/.lock"
}

# ---- The database (needs the Postgres image) ----

# sql <psql options>: plain output, stops at the first error.
sql() { PGCONNECT_TIMEOUT=10 psql -qXAt -v ON_ERROR_STOP=1 "$@"; }

# ADMIN: the database from which others are looked for, made, renamed and dropped. "postgres" is there for that. If just that
# one is damaged, "template1" does as well; the site needs neither of them.
ADMIN=postgres
# find_admin: does it answer? If not, the next question goes to the other one. (Not at once: a damaged one can stop the whole
# database for a moment.)
find_admin() {
  _answer=$(sql -d "$ADMIN" -c 'select 1' 2>&1) && return 0
  if [ "$ADMIN" = postgres ]; then ADMIN=template1; else ADMIN=postgres; fi
  return 1
}

# wait_for_db <seconds> [any]: after a restart of the server the database needs a moment. With "any" it does not
# matter whether the data of the site can be opened: a backup can be loaded next to them if they are damaged.
wait_for_db() {
  _until=$(($(ticks) + $1)) _said=''
  while :; do
    if [ -n "${2:-}" ]; then find_admin && return 0
    elif _answer=$(sql -c 'select 1' 2>&1); then
      find_admin || { sleep 3 && find_admin; } || : # if neither does, that comes out when a database is made
      return 0
    fi
    case $_answer in
      *'password authentication failed'*)
        REASON='The database does not accept the password POSTGRES_PASSWORD from the file .env. It must be the one that was there when the database was first started.'
        detail "$_answer"
        return 1
        ;;
    esac
    if [ "$(ticks)" -ge "$_until" ]; then
      REASON='The database does not answer.' _shut=''
      case $_answer in
        *'closed the connection'* | *'in recovery mode'* | *'critical system index'*) _shut=1 ;; # it stops as soon as somebody comes
        *)
          if sql -c 'select 1' >/dev/null 2>&1; then REASON=$DAMAGED # only to these data does it let people in
          elif find_admin || find_admin; then _shut=1; fi ;; # it does let people in, but not to these data
      esac
      [ -z "$_shut" ] || REASON='The data of the site cannot be opened. Most likely a part of the database is damaged on the disk.'
      detail "$_answer"
      return 1
    fi
    [ -n "$_said" ] || say 'Waiting for the database.'
    _said=1
    sleep 2
  done
}

# has_tables: has the app set up its tables yet? On a brand new server it has not (1). 2 = that cannot be found out, and REASON
# says why; it must never be taken for a "no". (-P reads the list of tables without its indexes, so a damaged index cannot
# hide a table. And a page of zeros on the disk reads like a list with nothing in it, without an error. So if that table is
# missing, nothing else may be there either: what Postgres brings along itself has a number below 16384.)
has_tables() {
  _found=$(export PGOPTIONS=-P && sql -c "select case when to_regclass('public.schema_migrations') is not null then 'yes'
    when exists (select from pg_class where oid >= 16384) then 'damaged' else 'no' end" 2>"$WORK/errors") || {
    cannot_say
    return 2
  }
  if [ "$_found" = damaged ]; then
    REASON=$DAMAGED FAULT=server
    return 2
  fi
  [ "$_found" = yes ]
}
cannot_say() {
  REASON='The database cannot be read.' FAULT=server
  explain "$WORK/errors"
}

# Two questions that are asked in the same way of the live database and of a loaded backup.
# COUNTS: "table=rows" for every table.   FACTS: what a person wants to know about the contents. Tables
# that do not exist (backups of older versions) are left out.
# And one that is only for the live database, see _make. LISTS: the same as COUNTS, for the tables in which Postgres itself
# notes what tables there are, with their columns, keys and so on.
WORK=''
_count() {
  cat <<SQL
select string_agg(format('select %L || count(*) from %I.%I', schemaname || '.' || tablename || '=', schemaname, tablename), ' union all ') || ' order by 1'
  from pg_tables where $1
\\gexec
SQL
}
write_questions() {
  WORK=$(mktemp -d) || { REASON='Nothing can be written inside the backup container. Is the disk full?'; return 1; }
  _count "schemaname not in ('pg_catalog', 'information_schema')" >"$WORK/counts.sql"
  _count "schemaname = 'pg_catalog' and tablename in ('pg_attrdef', 'pg_attribute', 'pg_class', 'pg_constraint', 'pg_depend',
    'pg_index', 'pg_namespace', 'pg_sequence', 'pg_trigger', 'pg_type')" >"$WORK/lists.sql"
  cat >"$WORK/facts.sql" <<'SQL'
select format('select %L || count(*) from %s', fact || '=', tab)
  from (values ('accounts', 'public.users'), ('projects', 'public.projects'), ('scripts', 'public.project_docs'),
               ('versions', 'public.snapshots'), ('comments', 'public.comments')) as v(fact, tab)
 where to_regclass(tab) is not null
\gexec
select 'select ''newest_edit='' || coalesce(to_char(max(t) at time zone ''UTC'', ''YYYY-MM-DD HH24:MI:SS''), '''') from ('
       || string_agg(format('select max(updated_at) as t from public.%I', table_name), ' union all ') || ') as x'
  from information_schema.columns
 where table_schema = 'public' and table_name in ('project_docs', 'projects') and column_name = 'updated_at'
\gexec
select 'select ''version='' || coalesce(max(name), '''') from public.schema_migrations' where to_regclass('public.schema_migrations') is not null
\gexec
SQL
}

# Databases of our own, for a check, a practice run or a restore that is not live yet. Nothing else can
# be dropped with drop_own, whatever it is asked to drop.
own_name() { printf '%s_%s_%s_%s' "$LIVE" "$1" "$(date -u +%Y%m%d_%H%M%S)" "$$"; }
drop_own() {
  case $1 in
    "$LIVE"_check_[0-9]* | "$LIVE"_practice_[0-9]* | "$LIVE"_restore_[0-9]*) ;;
    *) detail "drop_own: $1 is not one of ours"; return 1 ;;
  esac
  sql -d "$ADMIN" -c "drop database if exists \"$1\" with (force)" 2>/dev/null
}
databases() { sql -d "$ADMIN" -c "select datname from pg_database where datname ~ '^${LIVE}_($1)_[0-9]{8}_[0-9]{6}' order by 1"; }
# kept_ones: the databases that were live before a restore and are not needed for ever, newest first. The newest of all always
# stays, and so does one of which there is no backup file: it has a remark that says so, see swap in restore.sh.
kept_ones() {
  sql -d "$ADMIN" -c "select datname from (select datname, shobj_description(oid, 'pg_database') as remark from pg_database
    where datname ~ '^${LIVE}_before_[0-9]{8}_[0-9]{6}' order by 1 desc offset 1) as older where remark is null"
}

# drop_leftovers: what an interrupted check or practice run left behind. Only while holding the lock, for
# then nobody else is using them. A loaded backup may still be waiting for somebody's answer: one day.
drop_leftovers() {
  for _db in $(databases 'check|practice'); do drop_own "$_db"; done
  _day_ago=$(date -u -d "@$(($(now) - 86400))" +%Y%m%d%H%M%S)
  for _db in $(databases restore); do
    [ "$(printf '%s' "${_db#"$LIVE"_restore_}" | cut -c1-15 | tr -d _)" -ge "$_day_ago" ] || drop_own "$_db"
  done
}

# load <file> <database>: create the database and load the whole backup into it, all or nothing. This is what
# proves a file: a listing of its contents does not notice that the end is missing.
load() {
  _errors=$WORK/load.errors
  # The empty one that Postgres keeps for this may be damaged. Nobody would notice, and there is a second one.
  if ! sql -d "$ADMIN" -c "create database \"$2\" template template0" 2>"$_errors" &&
    ! sql -d "$ADMIN" -c "create database \"$2\" template template1" 2>>"$_errors"; then
    REASON='No test database could be created.'
  elif PGOPTIONS='-c synchronous_commit=off' step timeout -k 60 "${LIMIT:-7200}" \
    pg_restore --single-transaction --no-owner --no-privileges -d "$2" "$1" 2>"$_errors"; then
    return 0
  elif [ "$_code" -ge 124 ]; then # ended by force
    REASON='Loading the file was cut off, or took too long.'
  else
    REASON='The file cannot be read completely.' FAULT=file
  fi
  explain "$_errors"
  return 1
}

# is_writers_room <database>: are the tables there without which the app cannot start? 1 = no, 2 = that cannot be found out,
# and REASON says why.
is_writers_room() {
  _found=$(sql -d "$1" -c "select count(*) from pg_tables where schemaname = 'public' and tablename in ('users', 'projects', 'schema_migrations')" 2>"$WORK/errors") || {
    cannot_say
    return 2
  }
  [ "$_found" = 3 ]
}

# explain <file with error messages>: for the usual causes a better REASON; everything goes to the log. ("I/O error" is what
# Alpine, on which the image of Postgres is built, calls an input/output error.)
explain() {
  detail "$(head -c 4000 "$1")"
  case $(cat "$1") in
    *'No space left on device'*) REASON='The disk of the server is full.' FAULT=server ;;
    *'I/O error'* | *'Input/output error'* | *'Read-only file system'*)
      REASON='The server cannot use its disk properly any more. The disk may be failing.' FAULT=server ;;
    *'oo many open files'* | *'out of '*memory* | *'annot allocate memory'*)
      REASON='The database could not do it at the moment.' FAULT=server ;;
    *'invalid page'* | *'could not read block'* | *'missing chunk number'* | *'invalid memory alloc request'* | *'data is corrupt'* | \
      *'corrupted page'* | *'unexpected zero page'* | *'could not access status of transaction'* | *'could not open file "base/'* | \
      *'could not open critical system index'* | *'record(s) missing for relation'* | *'system catalogs might be corrupted'*)
      REASON=$DAMAGED FAULT=server ;;
    *'server closed the connection'* | *'could not connect'* | *'onnection refused'* | *'terminating connection'* | \
      *'shutting down'* | *'starting up'* | *'in recovery mode'* | *'not yet accepting connections'* | \
      *'could not receive data from server'* | *'could not send data to server'*)
      REASON='The database was stopped or restarted in the middle of it.' FAULT=server ;;
    *'connection to server'*' failed'* | *'could not translate host name'* | *'timed out'* | \
      *'cache lookup failed'* | *'schema "pg_catalog" does not exist'*)
      REASON='The database could not do it at the moment.' FAULT=server ;;
    *'lock timeout'*) REASON='The database was busy with something else for too long.' FAULT=server ;;
    *'unsupported version'*) REASON='The file was made by a newer version of Postgres than the one on this server.' FAULT=file ;;
    *'does not appear to be a valid archive'* | *'input file is too short'*) REASON='This is not a backup file, or only a small piece of one.' FAULT=file ;;
  esac
}
