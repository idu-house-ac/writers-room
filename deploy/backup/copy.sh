#!/bin/sh
# A copy of the newest backup in a second place, outside this server: storage at another company, or another
# product of the same one. Runs in the "copy" container (docker-compose*.yml), which has restic, and only
# if BACKUP_COPY_TO is set in .env. The nightly backups do not depend on it.
#
#   sh copy.sh                the service: copies every new good backup within a minute
#   sh copy.sh now            copy the newest backup now, if it is not there yet
#   sh copy.sh list           what is in the second place, newest first
#   sh copy.sh fetch [file]   bring a copy back into the backup folder: the newest one, or the named one. If there are
#                             copies of several servers and none is named, it shows them and asks for the name
#
# restic encrypts on this server, with BACKUP_COPY_PASSWORD, before anything leaves it. A copy counts only
# after it has been read back completely and compared. On a server, use ./writers-room backup.

# shellcheck source=deploy/backup/lib.sh
. "$(dirname "$0")/lib.sh"

CONTACT=45    # seconds for getting in; restic would go on trying for a quarter of an hour
LIMIT=21600   # seconds a copy may take on a slow line before it counts as stuck
CHECK=604800  # once a week: free the space of old copies, and check that nothing is missing or damaged
STATE=$NOTES/copy
AFRESH='Give BACKUP_COPY_TO a new, empty folder in the file .env; the next copy starts afresh there.'
RIGHT_PLACE='Is BACKUP_COPY_TO exactly the address the copies were made with?'

# ---- restic and the way to the second place ----

# prepare: everything restic needs. restic reads these names from the environment.
prepare() {
  if [ -z "$COPY_TO" ]; then
    REASON='No second place is set. It takes BACKUP_COPY_TO and the lines after it in the file .env.'
    return 1
  elif [ -z "$COPY_USABLE" ]; then
    REASON=$(printf '%s' "$PROBLEMS" | tr '\n' ' ' | sed 's/ $//')
    return 1
  fi
  first_look || return 1
  # Another address: what is remembered belongs to the old one.
  [ ! -s "$STATE/last-good" ] || [ "$(sed -n 3p "$STATE/last-good")" = "$(place_mark)" ] || forget_place
  WORK=$(mktemp -d) || { REASON='Nothing can be written inside the container. Is the disk full?'; return 1; }
  export RESTIC_REPOSITORY="$COPY_TO" RESTIC_PASSWORD="$COPY_PASSWORD" RESTIC_PROGRESS_FPS=0
  SFTP=''
  case $COPY_TO in
    s3:*)
      export AWS_ACCESS_KEY_ID="$COPY_KEY" AWS_SECRET_ACCESS_KEY="$COPY_SECRET"
      _region=$(trimmed "${BACKUP_COPY_REGION:-}")
      [ -z "$_region" ] || export AWS_DEFAULT_REGION="$_region"
      ;;
    sftp:*)
      # ssh asks this little program for the password. The identity of the other server is written down at the
      # first contact; after that, nobody else can pretend to be it.
      printf '#!/bin/sh\nprintf "%%s\\n" "$COPY_SECRET"\n' >"$WORK/password" && chmod 700 "$WORK/password"
      export COPY_SECRET SSH_ASKPASS="$WORK/password" SSH_ASKPASS_REQUIRE=force
      SFTP="-o StrictHostKeyChecking=accept-new -o UserKnownHostsFile=$STATE/known_hosts -o NumberOfPasswordPrompts=1 -o PreferredAuthentications=password,keyboard-interactive -o ConnectTimeout=20 -o ServerAliveInterval=30 -o LogLevel=ERROR"
      ;;
  esac
  # Copies are marked with a name for this server. Only its own are ever cleared up here, so a new server
  # that uses the same place leaves the copies of the old one alone.
  [ -s "$STATE/server" ] || echo "writers-room-$(cut -c1-8 /proc/sys/kernel/random/uuid)" >"$STATE/server"
  SERVER=$(cat "$STATE/server")
}
place_mark() { printf '%s' "$COPY_TO" | sha256sum | cut -c1-16; }
forget_place() {
  [ ! -s "$STATE/check-failure" ] || record true check '' '' 'Another second place is used now.'
  rm -f "${STATE:?}/last-good" "${STATE:?}/last-check" "${STATE:?}/last-failure" "${STATE:?}/check-failure"
}

# place <seconds> <restic command>...: runs restic; what it complains about ends up in $WORK/errors.
place() {
  _limit=$1
  shift
  [ -z "$SFTP" ] || set -- -o "sftp.args=$SFTP" "$@"
  step timeout -k 30 "$_limit" restic "$@" 2>"$WORK/errors"
}

# why <status of restic> <what did not work>: sets REASON. The messages of restic go to the log.
why() {
  detail "restic ended with status $1: $(head -c 4000 "$WORK/errors")"
  case $1:$(cat "$WORK/errors") in
    12:*) REASON='The copies there were encrypted with another password than BACKUP_COPY_PASSWORD. Put the old password back, or give BACKUP_COPY_TO a new, empty folder.' ;;
    11:*) REASON='The second place is still in use: by another server, or by a copy that was cut off less than half an hour ago.' ;;
    *'no such host'* | *'not resolve'*) REASON='There is no server with the name in BACKUP_COPY_TO, or this server has no connection to the internet.' ;;
    *'InvalidAccessKeyId'* | *'SignatureDoesNotMatch'* | *'Access Denied'* | *'AccessDenied'* | *'Access Key Id'* | *'ignature'*'does not match'*)
      REASON='The second place does not accept BACKUP_COPY_KEY and BACKUP_COPY_SECRET, or they do not allow writing there.' ;;
    *'400 Bad Request'* | *'AuthorizationHeaderMalformed'* | *'ignature validation failed'*)
      REASON='The second place does not accept the request. Most likely BACKUP_COPY_REGION is not the region of the bucket. If it is, copy BACKUP_COPY_SECRET once more.' ;;
    *'bucket does not exist'* | *'NoSuchBucket'*) REASON='The bucket named in BACKUP_COPY_TO does not exist. Create it at the provider first.' ;;
    *'HOST IDENTIFICATION HAS CHANGED'* | *'Host key verification failed'*)
      REASON='The server of the second place shows another identity than before. Ask its provider whether that is right; if it is, remove the file backups/.writers-room/copy/known_hosts.' ;;
    *'Permission denied ('* | *'Authentication failed'* | *'Too many authentication failures'*)
      REASON='The second place does not accept the user name in BACKUP_COPY_TO with the password BACKUP_COPY_SECRET.' ;;
    *'ermission denied'*) REASON='The second place lets us in, but does not allow writing in the folder named in BACKUP_COPY_TO.' ;;
    *'o space left'* | *'uota exceeded'* | *'QuotaExceeded'* | *'cap exceeded'*) REASON='The second place is full, or a limit set there is reached.' ;;
    *'SSH_FX_FAILURE'*) REASON='The second place refuses to store anything. Most likely it is full.' ;; # SFTP has no word for that
    124:* | 143:* | *'onnection refused'* | *'timed out'* | *'i/o timeout'* | *'unreachable'* | *'onnection reset'* | *'onnection closed'*)
      REASON='The second place does not answer.' ;;
    *) REASON="$2" ;;
  esac
}

# open_place [create]: can we get in, and are copies there? With "create" an empty place is set up.
open_place() {
  place "$CONTACT" cat config >/dev/null
  _status=$?
  [ "$_status" != 0 ] || return 0
  if [ "$_status" != 10 ]; then why "$_status" 'The second place cannot be used.'; return 1; fi
  if [ "${1:-}" != create ]; then
    REASON="There are no copies in the place named in BACKUP_COPY_TO. $RIGHT_PLACE"
    return 1
  fi
  say 'The second place is empty. Setting it up.'
  place 120 init >/dev/null || { why $? 'The second place could not be set up.'; return 1; }
  forget_place
  say "(If copies should be there already: $RIGHT_PLACE)"
  tell first yes
}

# ---- Copying ----

# newest_own: NAME is the newest good backup that was made on this server, if it is worth a copy. A database without
# a single project is not: that is a new server, and its copy would be the newest one there just when somebody
# needs the last one of the old server.
newest_own() {
  for NAME in $(files | not_ahead); do
    if [ "$(note "$NAME" made)" != brought ] && is_good "$NAME"; then [ "$(note "$NAME" projects)" != 0 ]; return; fi
  done
  return 1
}

# wanted: is that one newer than the last copy that worked, as far as is known here? last-good has three lines: file
# name, moment, and which place it went to.
wanted() {
  newest_own || return 1
  [ -s "$STATE/last-good" ] && [ "$(sed -n 3p "$STATE/last-good")" = "$(place_mark)" ] || return 0
  _done=$(head -n 1 "$STATE/last-good" | not_ahead)
  [ -z "$_done" ] || [ "$NAME" != "$(printf '%s\n%s\n' "$NAME" "$_done" | sort | head -n 1)" ]
}
# listed: is NAME in the second place? Somebody may have emptied it. Call copies first.
listed() { awk -v name="$NAME" -v server="$SERVER" '$1 == name && $5 == server { found = 1 } END { exit !found }' "$WORK/copies"; }

_read_back() { place "$LIMIT" dump "$ID" "/$NAME" | sha256sum | cut -c1-64 >"$WORK/sum"; }

# make_copy: copies the newest backup, if it is not there yet. 0 = it is there and could be read back, 1 = not (REASON
# says why). One row for backup_runs for every copy that was tried.
make_copy() {
  trap _tidy EXIT
  trap _stop TERM INT HUP
  if ! { prepare && take_lock 1800 "$STATE/lock" && open_place create && copies; }; then
    _copy_failed
    return 1
  fi
  if ! newest_own; then
    say 'The second place is ready. The first copy goes there as soon as there is a backup with a project in it.'
    return 0
  elif listed; then
    say "The newest backup, $NAME, is already in the second place."
    if [ "$(head -n 1 "$STATE/last-good" 2>/dev/null)" = "$NAME" ]; then rm -f "${STATE:?}/last-failure"; else _remember; fi
    return 0
  fi
  if _copy; then
    COPIED=1
    _remember
    say "Copied to the second place: $NAME, $(size "$_bytes"). It was read back completely: the same."
    record true copy "$NAME" "$_bytes" 'Encrypted, copied to the second place, read back completely and compared.'
    _clear_up_there
    return 0
  fi
  _copy_failed
  return 1
}
_remember() {
  { echo "$NAME"; now; place_mark; } >"$STATE/last-good"
  rm -f "${STATE:?}/last-failure"
}
_copy_failed() {
  say "There is no new copy in the second place. $REASON"
  record false copy '' '' "$REASON" 2>/dev/null
  { now; echo "The last attempt to copy a backup to the second place failed. $REASON"; } 2>/dev/null >"$STATE/last-failure"
}
_tidy() {
  [ -z "$STEP" ] || kill "$STEP" 2>/dev/null
  [ -z "$WORK" ] || rm -rf "${WORK:?}"
  WORK='' STEP=''
}
_stop() {
  trap '' TERM INT HUP
  exec >&3
  _tidy
  REASON='It was interrupted.'
  [ -n "${COPIED:-}" ] || _copy_failed
  trap - EXIT
  exit 143
}

_copy() {
  ours "$NAME" && _made=$(epoch_of "$STAMP") || { REASON="The file $NAME has no date in its name."; return 1; }
  _bytes=$(bytes_of "$BACKUP_DIR/$NAME") _sum=$(note "$NAME" sha256)
  # Locks of copies that were interrupted more than half an hour ago.
  place "$CONTACT" unlock >/dev/null || detail "$(cat "$WORK/errors")"
  # The copy gets the date of the backup, and the tags say what is in it without opening it.
  set -- --tag "bytes=$_bytes" --tag "sha256=$_sum"
  for _fact in kind accounts projects scripts version; do set -- "$@" --tag "$_fact=$(note "$NAME" "$_fact")"; done
  cd "$BACKUP_DIR" || return 1
  place "$LIMIT" backup --json --quiet --host "$SERVER" --time "$(date -u -d "@$_made" '+%Y-%m-%d %H:%M:%S')" "$@" "$NAME" >"$WORK/said" ||
    { why $? 'The backup could not be copied.'; return 1; }
  ID=$(jq -r 'select(.message_type == "summary") | .snapshot_id' <"$WORK/said")
  step _read_back
  if [ "$(cat "$WORK/sum")" != "$_sum" ]; then
    detail "read back: $(cat "$WORK/sum"), expected: $_sum; $(head -c 4000 "$WORK/errors")"
    [ -z "$ID" ] || place 300 forget "$ID" >/dev/null
    REASON="The copy could not be read back as it was sent, so it does not count. If this stays so: $AFRESH"
    return 1
  fi
}

# _clear_up_there: old copies of this server go, by the same rule as the files here. Only a list is
# changed at first; the space is freed once a week, together with a check of everything in the second
# place. If any of this fails, the copy that was just made is still good.
_clear_up_there() {
  REASON=''
  if copies; then
    while read -r _name _id _b _s _host _a _p _kind; do
      [ "$_host" = "$SERVER" ] && ours "$_name" && _e=$(epoch_of "$STAMP") || continue
      [ "$_kind" != - ] || _kind=unknown
      describe "$_e" "$_id" "$_kind" good 0
    done <"$WORK/copies" | no_longer_needed "$COPY_DAILY" "$COPY_WEEKLY" "$COPY_MONTHLY" >"$WORK/old"
    # shellcheck disable=SC2046 # one word for each copy
    [ ! -s "$WORK/old" ] || place 1800 forget $(cat "$WORK/old") >/dev/null || why $? 'They could not be removed.'
  fi
  [ -z "$REASON" ] || say "Old copies stay a little longer. $REASON"
  _checked=$(cat "$STATE/last-check" 2>/dev/null)
  if [ -z "$_checked" ]; then now >"$STATE/last-check"; return; fi
  [ $(($(now) - _checked)) -ge "$CHECK" ] || return 0
  if place "$LIMIT" prune >/dev/null && place "$LIMIT" check >/dev/null; then
    now >"$STATE/last-check"
    rm -f "${STATE:?}/check-failure"
    say 'Weekly check of the second place: nothing is missing there.'
    record true check '' '' 'Nothing is missing in the second place.'
  else
    why $? "Something in the second place is damaged or missing. $AFRESH"
    REASON="The weekly check of the second place did not succeed. $REASON"
    say "$REASON"
    { now; echo "$REASON"; } >"$STATE/check-failure"
    record false check '' '' "$REASON"
  fi
}

# ---- Looking and fetching ----

# copies: everything that is there, newest first: file, id, bytes, sha256, server, accounts, projects, kind
copies() {
  place 600 snapshots --json >"$WORK/snapshots" || { why $? 'The list of copies cannot be read.'; return 1; }
  jq -r 'def tag($n): ([(.tags // [])[] | select(startswith($n + "=")) | ltrimstr($n + "=")] | first // "-") | if . == "" then "-" else . end;
    .[] | [(.paths[0] | split("/") | last), .id, tag("bytes"), tag("sha256"), .hostname, tag("accounts"), tag("projects"), tag("kind")] | join(" ")' \
    <"$WORK/snapshots" | sort -r >"$WORK/copies"
}

list() {
  prepare && open_place && copies || return 1
  [ -s "$WORK/copies" ] || { REASON="There is no copy in the second place. $RIGHT_PLACE"; return 1; }
  _show <"$WORK/copies"
}
_show() {
  while read -r _name _id _bytes _sum _host _accounts _projects _kind; do
    ours "$_name" && _e=$(epoch_of "$STAMP") || continue
    if [ "$_host" = "$SERVER" ]; then _host=''; else _host='  (from another server)'; fi
    printf '  %s  %-22s  %8s  %-14s  %s\n' "$_name" "$(when "$_e")" "$(size "$_bytes")" "$_kind" "$(many "$_accounts" account), $(many "$_projects" project)$_host"
  done
}

# fetch [file]: back into the backup folder, complete or not at all.
fetch() {
  prepare && take_lock 1800 "$STATE/lock" && open_place && copies || return 1
  _wanted=${1##*/}
  if [ -n "$_wanted" ]; then
    _line=$(grep -F "$_wanted " "$WORK/copies" | head -n 1)
  else
    # The newest one of each server. After a server was lost, the new one may have made copies of its own already.
    not_ahead <"$WORK/copies" | awk '!($5 in seen) { seen[$5]; print }' >"$WORK/newest"
    if [ "$(wc -l <"$WORK/newest")" -gt 1 ]; then
      say 'There are copies of more than one server in the second place. The newest of each:'
      say ''
      _show <"$WORK/newest"
      say ''
      say 'Name the one you want, for example: ./writers-room backup fetch FILE'
      tell choose yes
      return 1
    fi
    _line=$(cat "$WORK/newest")
  fi
  # shellcheck disable=SC2086 # the line is taken apart into its words
  set -- $_line
  if [ $# -lt 8 ] || ! ours "$1"; then
    REASON="There is no copy${_wanted:+ of $_wanted} in the second place. $RIGHT_PLACE"
    return 1
  fi
  NAME=$1 ID=$2 _bytes=$3 _sum=$4 _accounts=$6 _projects=$7 _kind=$8
  if [ -f "$BACKUP_DIR/$NAME" ] && [ "$(sha256sum "$BACKUP_DIR/$NAME" | cut -c1-64)" = "$_sum" ]; then
    say "The backup $NAME is already on this server."
    return 0
  elif [ -e "$BACKUP_DIR/$NAME" ] && [ "$(note "$NAME" sha256)" != "$_sum" ] && [ "$(note "$NAME" good)" != no ]; then
    REASON="There is already another file called $NAME in the folder backups. Give that one another name, then try again: mv backups/$NAME backups/$NAME.other"
    return 1
  fi
  enough_room "$_bytes" 0 || return 1
  say "Fetching $NAME, $(size "$_bytes"), $(many "$_accounts" account), $(many "$_projects" project) ..."
  if ! place "$LIMIT" dump "$ID" "/$NAME" >"$STATE/fetched"; then
    why $? 'The copy could not be fetched.'
  elif [ "$(sha256sum "$STATE/fetched" | cut -c1-64)" != "$_sum" ]; then
    REASON='The copy is damaged; it is not the file that was sent.'
  elif [ -e "$BACKUP_DIR/$NAME" ] && ! mv "$BACKUP_DIR/$NAME" "$BACKUP_DIR/$NAME.damaged"; then # it had these contents once
    REASON="The damaged file $NAME in the folder backups could not be set aside."
  else
    [ ! -e "$BACKUP_DIR/$NAME.damaged" ] || say "The file $NAME on this server was damaged. It is called $NAME.damaged now."
    printf '%s\n' made=brought "kind=$_kind" good=yes "bytes=$_bytes" "sha256=$_sum" "accounts=$_accounts" "projects=$_projects" | save_note "$NAME"
    mv "$STATE/fetched" "$BACKUP_DIR/$NAME" && return 0
    REASON='The fetched file could not be put into the folder backups.'
  fi
  return 1
}

# ---- The service ----

serve() {
  start_service
  [ -n "$COPY_TO" ] || say 'No second place is set (BACKUP_COPY_TO in .env).'
  printf '%s' "$PROBLEMS" | while IFS= read -r _line; do say "Please check the file .env: $_line"; done
  if [ -z "$COPY_TO" ] || [ -z "$COPY_USABLE" ]; then
    say 'Nothing is copied until that is done.'
    while :; do renew; job sleep 60; done
  fi
  say 'Copy service started: every new backup goes to the second place, encrypted, within a minute.'
  say "Kept there: $(rule_in_words "$COPY_DAILY" "$COPY_WEEKLY" "$COPY_MONTHLY")."
  until first_look; do say "$REASON"; job sleep 60; done
  _failures=0 NOT_BEFORE=0
  while :; do
    renew
    if [ "$(ticks)" -ge "$NOT_BEFORE" ] && wanted; then
      if job make_copy; then
        _failures=0
      else
        _failures=$((_failures + 1))
        pause_after "$_failures"
        say "Trying again in $((PAUSE / 60)) minutes."
      fi
    fi
    job sleep 30
  done
}

main() {
  read_copy_settings
  case ${1:-} in
    '') serve ;;
    now) make_copy || { tell problem "$REASON"; exit 1; } ;;
    list | fetch)
      trap '_tidy; rm -f "${STATE:?}/fetched"' EXIT
      trap 'exit 143' TERM INT HUP
      if "$@"; then
        [ "$1" != fetch ] || tell file "$NAME"
      else
        [ -z "$REASON" ] || say "$REASON"
        tell problem "$REASON"
        exit 1
      fi
      ;;
    *) sed -n '2,/^$/s/^# \{0,1\}//p' "$0"; exit 2 ;;
  esac
}
main "$@"
exit $?
