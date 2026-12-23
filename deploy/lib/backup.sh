# shellcheck shell=bash
# ./writers-room backup and ./writers-room practice, and what the other commands need from the backups.
# The work itself is done by the scripts in deploy/backup, each time in a new container of the service
# "backup" (or "copy", for the second place); this file talks to the person. Uses common.sh.

# ---- Running the scripts in deploy/backup ----

# backup_tool <function> <script> [arguments]...: runs a script and gives every line it says to a function of
# ours (say or note). Lines "::name value" are answers for us; they end up in TOLD. Everything technical goes
# to the log. TOOL_OPTIONS are extra options for "docker compose run". Returns the script's status.
declare -A TOLD=()
TOOL_OPTIONS=() TOOL_NAME='' TOOL_COUNT=0
backup_tool() {
  local tell=$1 script=$2 line empty='' result=1 service=(backup sh "/scripts/$2")
  docker_is_back # not in the middle of a restart of Docker
  shift 2
  [ "$script" != copy.sh ] || service=(copy)
  TOLD=()
  TOOL_COUNT=$((TOOL_COUNT + 1))
  TOOL_NAME="$(project_name)-tool-$BASHPID-$TOOL_COUNT"
  note "\$ deploy/backup/$script $*"
  while IFS= read -r line; do
    case "$line" in
      '::exit '*) result=${line#::exit } ;;
      '::'*' '*) line=${line#::}; TOLD["${line%% *}"]=${line#* }; note "$line" ;;
      '') empty="$empty+" ;; # shown only if something follows
      *)
        while [ -n "$empty" ]; do "$tell" ''; empty=${empty#+}; done
        "$tell" "$line"
        ;;
    esac
  done < <(
    compose run --rm --no-deps -T --name "$TOOL_NAME" "${TOOL_OPTIONS[@]}" "${service[@]}" "$@" </dev/null \
      2> >(keep_lines)
    printf '\n::exit %s\n' "$?"
  )
  TOOL_NAME=''
  if [ -z "${TOLD[problem]:-}" ]; then
    TOLD[problem]='The backup tools could not be started.'
    [ "$(free_mb)" -ge 50 ] || TOLD[problem]='The disk of this server is full.'
  fi
  return "$result"
}

# backup_interrupt: end the script that is at work. It clears up after itself before it goes.
backup_interrupt() {
  trap '' INT TERM HUP
  [ -z "$TOOL_NAME" ] || docker stop -t 20 "$TOOL_NAME" >/dev/null 2>&1
  TOOL_NAME=''
}

# backup_interruptible <what to say>: from now on Ctrl-C ends the running script properly and says this.
# (A lost connection does not: then the script finishes its work alone.)
backup_interruptible() {
  INTERRUPTED=$1
  trap 'backup_interrupt; say "" "$INTERRUPTED"; exit 130' INT TERM
}

# backup_need_database: stop with an explanation if the database is not running.
backup_need_database() {
  case $(state_of db) in
    healthy) return ;;
    missing | exited | created) fail 'The database is not running, so nothing can be read or written.' \
      'Start the site with: ./writers-room settings' ;;
  esac
  if db_wait 60; then return; fi
  [ "$(state_of db)" = restarting ] || fail "The database does not answer. $DB_PROBLEM" './writers-room status shows how things are.'
  fail "The database of this site does not work, so nothing can be read or written. $DB_PROBLEM" "$DATA_ADVICE"
}

# folders_in_use [look]: a container holds on to the folders it was started with. If one of them was renamed, deleted or
# fetched anew since, it gets the one that is there now. "look" changes nothing: 1 = the backups go into another folder
# than "backups".
folders_in_use() {
  local service id from to there old backups=''
  [ -n "${1:-}" ] || mkdir -p "$ROOT/backups" 2>/dev/null
  for service in backup copy caddy; do
    id=$(container_of "$service") old=''
    [ -n "$id" ] && is_running "$id" || continue
    while IFS=$'\t' read -r from to; do
      [ -n "$to" ] && [ ! -f "$from" ] || continue # a single file is a new one after every "git pull"
      there=$(inside "$id" stat -c %i "$to")
      if [ -z "$there" ] || [ "$there" = "$(stat -c %i "$from" 2>/dev/null)" ]; then continue; fi
      old=1
      [ "$to" != /backups ] || backups=1
    done <<<"$(inspect "$id" '{{range .Mounts}}{{if eq .Type "bind"}}{{.Source}}{{"\t"}}{{.Destination}}{{println}}{{end}}{{end}}')"
    [ -z "$old" ] || [ -n "${1:-}" ] || steady docker restart "$id"
  done
  [ -n "$backups" ] || return 0
  [ -z "${1:-}" ] || return 1
  warn 'The folder "backups" has been renamed or deleted since the site was started.' 'New backups go into the folder with that name again. If the older ones are in another folder, move them back.'
}

# backup_locate <file as typed>: finds a backup file. FILE_ARGUMENT is its name for the script; FILE_OPTIONS
# makes a file from another folder visible in the container.
backup_locate() {
  local typed=$1 path=''
  for path in "$typed" "${OLDPWD:-}/$typed" "$ROOT/backups/$typed" ''; do [ ! -f "$path" ] || break; done
  if [ -z "$path" ]; then
    say "There is no file $typed. These are the backups on this server:" ''
    backup_list
    fail 'Nothing was changed. Name one of them, for example the newest, or copy a file into the folder backups first.'
  fi
  path=$(readlink -f "$path")
  if [ "${path%/*}" = "$ROOT/backups" ]; then
    FILE_ARGUMENT=${path##*/} FILE_OPTIONS=()
    return 0
  fi
  case "$path" in
    *:*) fail "The name $path contains a colon, which Docker cannot handle here." "Move the file into $ROOT/backups and try again." ;;
  esac
  FILE_ARGUMENT=/restore/${path##*/}
  FILE_OPTIONS=(-v "${path%/*}:/restore:ro" -e "FILE_SHOWN=$typed")
}

# backup_known_migrations: the database changes the installed app knows, as docker options. A backup with others
# comes from a newer version. The list comes out of the image of the app that will be started. (After an update that was cut
# off, the container can be one of another version.)
backup_known_migrations() {
  local image names=''
  if [ -n "${JOURNAL[phase]:-}" ]; then image=$(image_id "$PROJECT-app:latest"); else image=$(app_image); fi
  [ -z "$image" ] || names=$(docker run --rm --network none --entrypoint ls "$image" /app/apps/server/migrations 2>/dev/null | grep '\.sql$')
  [ -n "$names" ] || names=$(cd "$ROOT/apps/server/migrations" && ls -- *.sql)
  MIGRATION_OPTIONS=(-e "KNOWN_MIGRATIONS=$(printf '%s' "$names" | tr '\n' ' ')")
}

backup_list() {
  local lines=0
  _backup_line() { [ -z "$1" ] || { say "$1"; lines=$((lines + 1)); }; }
  if ! backup_tool _backup_line backup.sh list; then
    say "  They could not be looked at. ${TOLD[problem]}" "  The files themselves: ls -l $ROOT/backups"
  elif [ "$lines" = 0 ]; then
    say '  (none yet)'
  fi
  say ''
}

# lost_data_hint: an empty site next to a good backup with something in it: somebody may be looking for that.
lost_data_hint() {
  [ "$(ask_database writers_room 'select count(*) from projects')" = 0 ] || return 0
  backup_tool note backup.sh newest || return 0
  say '' "There is nothing in the site, but there is a good backup on this server, made on ${TOLD[made]}${TOLD[contents]:+, with ${TOLD[contents]}}." \
    'This puts it into the site:' "  ./writers-room restore backups/${TOLD[file]}"
}

# ---- For the other commands ----

# backup_take <kind>: one backup now, without questions and without a word on the screen.
#   0  written, and proven by loading it again; BACKUP_FILE is its full path
#   1  failed; BACKUP_PROBLEM says why in one sentence
#   3  there is nothing to back up yet: the app has never set up its database here
BACKUP_FILE='' BACKUP_PROBLEM=''
backup_take() {
  local result
  BACKUP_FILE='' BACKUP_PROBLEM=''
  backup_tool note backup.sh now "$1"
  result=$?
  case $result in
    0) BACKUP_FILE="$ROOT/backups/${TOLD[file]}" ;;
    *) BACKUP_PROBLEM=${TOLD[problem]} ;;
  esac
  case $result in 0 | 3) return "$result" ;; *) return 1 ;; esac
}

# backup_of_stopped_app <kind>: the same, once more if the app has come back in the meantime, because Docker or the server
# was restarted: then somebody may have written something that is not in the backup.
backup_of_stopped_app() {
  local result
  for _ in 1 2 3; do
    backup_take "$1"
    result=$?
    docker_is_back
    if app_is_stopped && { [ "$result" != 1 ] || [ "$(state_of db)" = healthy ]; }; then return "$result"; fi
    note 'Docker was restarted in the meantime. Once more.'
    app_stop && db_wait 180 || break
  done
  BACKUP_PROBLEM=${DB_PROBLEM:-The app or the database was restarted in the meantime.}
  return 1
}

# backup_status: the lines about backups in ./writers-room status, in the form of its other lines (row).
backup_status() {
  local remarks=() remark
  _backup_status_line() {
    case "$1" in
      '') ;;
      '!'*) remarks+=("${1#!}") ;;
      *': '*) row "${1%%: *}" "${1#*: }" ;;
      *) say "$1" ;;
    esac
  }
  TOOL_OPTIONS=()
  [ -z "$(setting BACKUP_COPY_TO)" ] || TOOL_OPTIONS=(-e COPIES=1)
  backup_tool _backup_status_line backup.sh status || remarks+=('The backups could not be looked at.')
  TOOL_OPTIONS=()
  if [ -z "$(setting BACKUP_COPY_TO)" ]; then
    row 'Copies' 'none outside this server; docs/runbooks/backups.md says how to add some'
  elif [ "$(state_of copy)" != running ]; then
    remarks+=('The service that copies the backups to the second place is not running. Start it with: ./writers-room settings')
  fi
  [ "$(state_of backup)" = running ] ||
    remarks+=('The service that makes the nightly backups is not running. Start it with: ./writers-room settings')
  folders_in_use look ||
    remarks+=('The nightly backups go into another folder than "backups", because that one was renamed or deleted. Put this right with: ./writers-room settings')
  for remark in "${remarks[@]}"; do
    if data_damaged "$remark"; then warn "$remark" "$DATA_ADVICE"; else warn "$remark"; fi
  done
}

# backup_check_settings: one line for every backup setting in .env that is wrong. The rules are in
# deploy/backup/lib.sh, for the scripts and for this.
backup_check_settings() (
  for name in BACKUP_TIME BACKUP_KEEP_DAILY BACKUP_KEEP_WEEKLY BACKUP_KEEP_MONTHLY BACKUP_COPY_TO BACKUP_COPY_KEY \
    BACKUP_COPY_SECRET BACKUP_COPY_PASSWORD BACKUP_COPY_KEEP_DAILY BACKUP_COPY_KEEP_WEEKLY BACKUP_COPY_KEEP_MONTHLY; do
    printf -v "$name" '%s' "$(setting "$name")"
  done
  # shellcheck source=deploy/backup/lib.sh
  . "$ROOT/deploy/backup/lib.sh"
  read_backup_settings
  read_copy_settings
  printf '%s' "$PROBLEMS"
)

# backup_apply_settings: starts, renews or removes the service that keeps copies in a second place, as .env says.
# The site and the backups on this server do not depend on it, so whatever goes wrong here is only said.
backup_apply_settings() {
  if [ -z "$(setting BACKUP_COPY_TO)" ]; then
    if [ "$(state_of copy)" != missing ]; then
      quiet compose --profile copy rm --stop --force copy && say 'Copies to a second place are switched off now.'
      backup_tool note backup.sh no-copies
    fi
    backup_no_copies
    return 0
  fi
  say 'Checking the second place for copies of the backups.'
  [ "$(state_of copy)" = missing ] || steady compose --profile copy stop copy # it may still have the settings from before
  backup_tool say copy.sh now || warn 'The backups on this server are not affected. The copy is tried again by itself.' \
    'If a setting is wrong: nano .env, then ./writers-room settings'
  backup_remind
  quiet compose --profile copy up -d --no-deps copy || warn 'The service that copies the backups to the second place could not be started.' \
    'Try again with: ./writers-room settings'
}

# backup_no_copies: without a second place the app must not speak of one, as it would after a restore of a backup from a time or
# a server that had one.
backup_no_copies() {
  [ -z "$(setting BACKUP_COPY_TO)" ] || return 0
  [ "$(ask_database writers_room "select count(*) from public.backup_runs where kind in ('copy', 'check')")" = 0 ] ||
    backup_tool note backup.sh no-copies
}

# backup_only_here: after every update, as long as there is no second place. Nobody looks for a setting they have not heard of.
backup_only_here() {
  [ -z "$(setting BACKUP_COPY_TO)" ] || return 0
  say '' 'All backups are on this server only. If the server is ever lost, they are lost with it.' \
    'How to keep a copy in a second place: docs/runbooks/backups.md, under "A copy in a second place".'
}

# backup_remind: after the first contact with a second place.
backup_remind() {
  [ "${TOLD[first]:-}" = yes ] || return 0
  say '' 'IMPORTANT: keep the lines BACKUP_COPY_... of the file .env in a safe place outside this server as well,' \
    'for example in a password manager. If this server is lost, they are the only way to the copies.' \
    'Without BACKUP_COPY_PASSWORD nobody can read them, not even the provider.' ''
}

# ---- The commands ----

# backup_how_to_download <file name>: the command that copies a backup to the person's own computer. The address
# is the one they used to connect.
backup_how_to_download() {
  local address folder=$ROOT
  address=$(printf '%s' "${SSH_CONNECTION:-}" | cut -d' ' -f3)
  case "$address" in '') address=YOUR.SERVER.IP ;; *:*) address="[$address]" ;; esac
  case "$ROOT" in "$HOME"/*) folder=${ROOT#"$HOME"/} ;; esac
  say 'To copy it to your own computer, open a second Terminal window there and paste:' \
    "  scp '$(id -un)@$address:$folder/backups/$1' ~/Downloads/"
}

cmd_backup() {
  local what=${1:-}
  need_docker
  case "$what" in '' | list | copy | copies | fetch) settings_or_stop ;; esac
  case "$what" in
    '')
      start_log backup
      take_lock_or_stop backup
      backup_need_database
      folders_in_use
      backup_interruptible 'Stopped. There is no new backup.'
      if site_is_up; then say 'Making a backup. The site keeps running.'; else say 'Making a backup.'; fi
      backup_tool say backup.sh now manual
      case $? in
        0) ;;
        3) say 'There is nothing to back up yet: the app has not set up its database.'; return 0 ;;
        *)
          ! data_damaged "${TOLD[problem]}" || fail 'There is no new backup. The older ones are still there.' "$DATA_ADVICE"
          fail 'There is no new backup. The older ones are still there; see them with: ./writers-room backup list' ;;
      esac
      say 'It is in the folder backups on this server.' ''
      backup_how_to_download "${TOLD[file]}"
      ! data_damaged "${TOLD[problem]}" || say '' "$DATA_ADVICE"
      ;;
    list)
      say 'Backups on this server, the newest first:' ''
      backup_list
      ;;
    copy | copies | fetch)
      [ -n "$(setting BACKUP_COPY_TO)" ] || fail 'No second place for copies is set up on this server.' \
        'How to do that: docs/runbooks/backups.md'
      backup_second_place "$@"
      ;;
    *)
      say "There is no \"backup $what\". Possible are:" '' \
        '  ./writers-room backup                make a backup now' \
        '  ./writers-room backup list           show all backups on this server' \
        '  ./writers-room backup copy           copy the newest one to the second place now' \
        '  ./writers-room backup copies         show what is in the second place' \
        '  ./writers-room backup fetch [file]   bring a copy back from there, the newest or the named one'
      return 1
      ;;
  esac
}

# backup_second_place <copy|copies|fetch> [file]
backup_second_place() {
  start_log "backup-$1"
  backup_interruptible 'Stopped.'
  case "$1" in
    copy)
      say 'Copying the newest backup to the second place. This can take a few minutes.'
      backup_tool say copy.sh now || fail 'The newest backup is not in the second place. The backups on this server are not affected.'
      backup_remind
      ;;
    copies)
      say 'Copies in the second place, the newest first:' ''
      backup_tool say copy.sh list || fail 'The copies could not be listed.'
      ;;
    fetch)
      say 'Looking for the copy in the second place.'
      if ! backup_tool say copy.sh fetch "${@:2}"; then
        [ "${TOLD[choose]:-}" != yes ] || return 1
        fail 'No copy was fetched. Nothing was changed.' 'What is there: ./writers-room backup copies'
      fi
      say "It is on this server now. To look into it without changing anything:" \
        "  ./writers-room practice backups/${TOLD[file]}" 'To replace the data of the site with it:' \
        "  ./writers-room restore backups/${TOLD[file]}"
      ;;
  esac
}

cmd_practice() {
  need_docker
  [ $# -le 1 ] || fail 'The practice run takes at most one file. Nothing was done.'
  start_log practice
  take_lock_or_stop practice
  settings_or_stop
  backup_need_database
  local arguments=()
  FILE_OPTIONS=()
  if [ $# -eq 1 ]; then backup_locate "$1"; arguments=("$FILE_ARGUMENT"); fi
  backup_known_migrations
  backup_interruptible 'Stopped. The site was not touched.'
  TOOL_OPTIONS=("${FILE_OPTIONS[@]}" "${MIGRATION_OPTIONS[@]}")
  backup_tool say restore.sh practice "${arguments[@]}" && return 0
  backup_unusable 'The site is not affected.'
}

# backup_unusable <sentence about the site>: why a backup could not be loaded: is it the file, or something else?
backup_unusable() {
  case "${TOLD[fault]:-}" in
    file)
      set -- "This backup cannot be used. $1" 'Try an older one: ./writers-room backup list shows them, ./writers-room practice <file> tries one.'
      [ -z "$(setting BACKUP_COPY_TO)" ] || set -- "$@" 'There may be a good copy of it in the second place: ./writers-room backup copies'
      fail "$@" ;;
    version) fail "This backup cannot be used with the version that is installed. $1" ;;
    *) fail "That could not be tried out. This says nothing about the backup. $1" 'Try again when the reason above is out of the way.' ;;
  esac
}
