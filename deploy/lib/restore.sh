# shellcheck shell=bash
# ./writers-room restore <file>: replace the site's data with a backup. Also the way back after an update
# that failed (restore_swap_in, called by update.sh). Uses common.sh and backup.sh.
#
# The backup is loaded into a new database next to the live one and checked there while the site is
# running. Only then the site goes away for a moment: a backup of the present state, the two databases
# change names, the app starts. The database from before is kept. Nothing is ever emptied or overwritten.
# Only if the database is damaged so badly that it cannot take in anything any more, a new one is made, and the damaged
# files are kept as a copy.

LAST_RESTORE="$STATE/last-restore" # how the last restore went, for "status" and for whoever had to close the window

# restore_note <name> <value>...: writes this down.
declare -A RESTORE=()
restore_note() {
  local name
  while [ $# -ge 2 ]; do
    RESTORE[$1]=$2
    shift 2
  done
  _restore_note() { for name in "${!RESTORE[@]}"; do printf '%s=%s\n' "$name" "${RESTORE[$name]}" || return 1; done 2>/dev/null >"$LAST_RESTORE.new"; }
  { _restore_note || { use_spare && _restore_note; }; } && sync "$LAST_RESTORE.new" && mv "$LAST_RESTORE.new" "$LAST_RESTORE"
}
last_restore() { sed -n "s/^$1=//p" "$LAST_RESTORE" 2>/dev/null; }

# restore_is_live <number of the loaded database>: is that one live by now? The database itself is asked: when Docker is
# restarted, the answer to the exchange can get lost.
restore_is_live() {
  docker_is_back
  db_wait 120
  [ -n "$1" ] && [ "$(ask_server "select oid from pg_database where datname = 'writers_room'")" = "$1" ]
}

# restore_go_live <database> <its number> [unless-written | only-copy]: exchanges the databases. 0 = it is live, and
# RESTORE_KEPT is the name of the one that was live before; RESTORE_USABLE is "yes" if that one could be put live again, "no"
# if tables are missing in it, or "damaged". 1 = everything is as it was, and RESTORE_PROBLEM says why. RESTORE_REFUSED is set
# if it is no use to try again: "written" or "unknown" because of unless-written (see restore.sh in deploy/backup), or "file"
# if the file is gone or damaged.
RESTORE_KEPT='' RESTORE_USABLE='' RESTORE_PROBLEM='' RESTORE_REFUSED=''
restore_go_live() {
  RESTORE_KEPT='' RESTORE_USABLE=yes RESTORE_REFUSED=''
  if backup_tool note restore.sh go-live "$1" ${3:+"$3"}; then
    RESTORE_KEPT=${TOLD[kept]} RESTORE_USABLE=${TOLD[usable]:-yes}
  else
    RESTORE_PROBLEM=${TOLD[problem]} RESTORE_REFUSED=${TOLD[refused]:-}
    restore_is_live "$2" || return 1
    RESTORE_KEPT=$(ask_server "select max(datname) from pg_database where datname like 'writers\\_room\\_before\\_%'")
  fi
}
# restore_carry_over: what does not go back in time goes along: the list of backups that the app shows, and versions that
# browsers have handed in; RESTORE_VERSIONS is how many. RESTORE_REOPENED is how many accounts were closed before and are open
# now. Only once the app has started: it may have to make the tables first.
RESTORE_VERSIONS=0 RESTORE_REOPENED=0
restore_carry_over() {
  backup_tool note restore.sh carry-over "$RESTORE_KEPT" || note 'Not everything could be taken along.'
  RESTORE_VERSIONS=${TOLD[versions]:-0} RESTORE_REOPENED=${TOLD[reopened]:-0}
  backup_no_copies
}

# restore_swap_in <full path> [unless-written]: puts a backup live while the app is stopped, without questions. 0 = done, and
# RESTORE_KEPT is the name of the database that was live before; 1 = not done, everything is as it was, and
# RESTORE_PROBLEM and RESTORE_REFUSED say why.
restore_swap_in() {
  local database
  RESTORE_KEPT='' RESTORE_PROBLEM='' RESTORE_REFUSED=''
  if [ ! -f "$1" ]; then RESTORE_PROBLEM="The file $1 is not there." RESTORE_REFUSED=file; return 1; fi
  backup_locate "$1"
  TOOL_OPTIONS=("${FILE_OPTIONS[@]}")
  if ! backup_tool note restore.sh prepare "$FILE_ARGUMENT" keep-sessions; then
    TOOL_OPTIONS=()
    RESTORE_PROBLEM=${TOLD[problem]}
    [ "${TOLD[fault]:-}" != file ] || RESTORE_REFUSED=file
    return 1
  fi
  TOOL_OPTIONS=()
  database=${TOLD[database]}
  if restore_go_live "$database" "${TOLD[number]}" "${2:-}"; then restore_carry_over; return 0; fi
  backup_tool note restore.sh drop "$database"
  return 1
}

# restore_start_app: starts the app again in the container it had. So a restore changes the data and nothing else, even if
# this folder has a newer version or other settings that are not in use yet. 1 = the app does not work; APP_PROBLEM
# says why. Visitors are let in again in any case: as long as the app does not answer they see the waiting page.
restore_start_app() {
  local result
  case "${JOURNAL[phase]:-}" in
    '') app_again 1800 && app_stays_up 5 ;;
    *) # An update was cut off, so the container may be the wrong one. And the data that were there before the restore may belong
      # to the newer version, which the one that starts now cannot work with.
      if [[ ${JOURNAL[phase]} == @(switched|going-back) ]] && ! restore_is_live "$RESTORE_NUMBER"; then
        APP_PROBLEM="$HALF_WAY"
        return 1
      fi
      bring_up db app && app_wait 1800 && app_stays_up 5 ;;
  esac
  result=$?
  web_back || warn "$NO_WEB"
  return "$result"
}

HALF_WAY='That is because of the update that was cut off.'

# restore_after_update: an update was cut off, and nothing has gone on with it. May a restore go first, and which version is
# it that starts with the backup?
restore_after_update() {
  case "${JOURNAL[phase]}" in
    open) return ;; # the new one is in its place
    stopping | gone-back) version_from_before; return ;; # the data are its own
  esac
  # The update has the right backup and puts it back by itself, if it can.
  if [ -z "${JOURNAL[stuck]:-}" ] && database_usable; then
    fail 'The last update was cut off before it was finished. Nothing was changed.' 'Finish it first with: ./writers-room update'
  fi
  # The new one can read every backup, also one that it has made itself. Unless it is known not to work.
  if [ "${JOURNAL[result]:-}" = went-back ]; then
    version_from_before
  else
    quiet docker tag "${JOURNAL[new_app]}" "$PROJECT-app:latest"
    rm -f "$KEPT_ENV"
  fi
}
# restore_ends_update: with that version running, the update has come to its end, too.
restore_ends_update() {
  case "${JOURNAL[phase]:-} ${JOURNAL[result]:-}" in
    'going-back went-back') update_result went-back "${JOURNAL[commit]:-}" ;;
    going-back* | switched* | open*) update_result updated "${JOURNAL[commit]:-}" ;;
  esac
  journal_close
  rm -f "$OLD_ENV"
}

# restore_skip: called when the app complains after a restore (WHEN_ILL, see app_wait). A script in the backup that cannot be
# converted must not keep all the others away, so the app is told that this is known. Then it calls itself well again, also in
# later updates. (After an update such a script does take the new version back: the one from before can still open it.)
RESTORE_SKIPPED=() # their titles
restore_skip() {
  local titles
  titles=$(docker_exec 300 "$(container_of app)" node --import tsx src/cli.ts skip-unconverted 2> >(keep_lines)) && [ -n "$titles" ] || return 0
  mapfile -t -O ${#RESTORE_SKIPPED[@]} RESTORE_SKIPPED <<<"$titles"
}

# restore_words: what somebody has to know after a restore, whichever way it was done.
restore_words() {
  say 'Everybody signs in again, with the address and the password from then. Invitations that were still open then do not work' \
    'any more; send them again. Reading links do not work any more either: the Owners make new ones, under Share.' '' \
    'Accounts that were closed since then are open again, and whoever was an administrator or on the team then is that again.' \
    'An administrator should look at the page People now, in the menu under their name.' '' \
    'Whoever was removed from a project since then is in it again. Ask the Owners of all projects to click Share and look.'
  case "$RESTORE_REOPENED" in
    0) ;;
    1) say '' 'One account that was closed before this restore is open now.' ;;
    *) say '' "$RESTORE_REOPENED accounts that were closed before this restore are open now." ;;
  esac
  [ "$RESTORE_VERSIONS" = 0 ] || say '' "Taken along: words that browsers had handed in since then ($RESTORE_VERSIONS). They are in the History of their" \
    'scripts, as "Own copy of ...".'
  [ ${#RESTORE_SKIPPED[@]} -gt 0 ] || return 0
  say '' 'These scripts in the backup could not be converted to the version that is installed, so they cannot be opened.' \
    'Everything else works, and nothing in them is lost:'
  printf '  %s\n' "${RESTORE_SKIPPED[@]}" # not into the log, which goes to somebody else
  say "$SEND_LOG" "  $LOG"
}

# restore_unchanged <what happened>...: the end of a restore that was not carried out. What it says about the data and
# the site is looked up first.
restore_unchanged() {
  local problem=''
  restore_start_app || problem=$APP_PROBLEM
  if restore_is_live "$RESTORE_NUMBER"; then # cannot be, but then nobody may believe the opposite
    say '' "$@" 'The site has the data of the backup now.'
  else
    backup_tool note restore.sh drop "$RESTORE_DATABASE"
    restore_note result not-done
    say '' "$@" 'The backup is not live. The site has the data it had before.'
  fi
  if [ "$problem" = "$HALF_WAY" ]; then
    say "The site is not running, as before. $problem" 'Go on with: ./writers-room update'
    [ "${JOURNAL[result]:-}" != went-back ] ||
      say 'If that does not help, do the same restore once more: it uses the version from before the update.'
  elif site_comes_up 20; then
    say 'The site is running.'
  else
    say "The site is not running at the moment. $problem" 'Start it with: ./writers-room settings'
  fi
  return 1
}

# restore_now [without-backup]: the part during which the site is away. Runs protected (see run_protected in common.sh), so
# it asks nothing. 0 = the backup is live; 1 = it is not, everything is as before; 3 = the same, because the present
# state could not be saved first.
RESTORE_DATABASE='' RESTORE_NUMBER='' RESTORE_MADE=''
restore_now() {
  local problem way_back='' only_copy=only-copy
  say '' 'The site goes away for a moment. Visitors see a page that says so.'
  restore_note result running
  if ! app_stop; then restore_unchanged 'The app could not be stopped.'; return 1; fi
  if [ "${1:-}" != without-backup ]; then
    only_copy=''
    say 'Making a backup of everything as it is now.'
    backup_of_stopped_app before-restore
    case $? in
      0) ;;
      3) only_copy=only-copy ;; # nothing in it, it says. Whatever it is: there is no file of it
      *)
        problem=$BACKUP_PROBLEM
        restore_start_app
        restore_note result not-done
        say '' "The present state could not be saved in a backup first, so the restore was not done. $problem"
        return 3
        ;;
    esac
  fi
  say 'Exchanging the databases.'
  if ! restore_go_live "$RESTORE_DATABASE" "$RESTORE_NUMBER" "$only_copy"; then restore_unchanged "$RESTORE_PROBLEM"; return 1; fi
  if [ -n "$BACKUP_FILE" ] && [ "$RESTORE_USABLE" != no ]; then
    way_back="./writers-room restore backups/${BACKUP_FILE##*/}"
  elif [ "$RESTORE_USABLE" = yes ]; then
    way_back="./writers-room restore $RESTORE_KEPT"
  fi
  restore_note back "$way_back"
  say 'Starting the site. If the backup comes from an older version, the app now brings it up to date.'
  WHEN_ILL=restore_skip
  if restore_start_app; then
    restore_carry_over
    restore_ends_update
    restore_note result done
    say '' "Done. The site is running with the backup from $RESTORE_MADE."
    restore_words
    if [ -z "$way_back" ]; then
      problem='tables were missing in it that the app cannot work without'
      [ "$RESTORE_USABLE" = no ] || problem='a part of it is damaged on the disk'
      say '' 'What was there before cannot be put back with these commands:' \
        "$problem. It is still on this server, in the database $RESTORE_KEPT${BACKUP_FILE:+ and in backups/${BACKUP_FILE##*/}}."
      [ -z "$only_copy" ] || say 'There is no complete file of it, so it stays there until somebody removes it. Somebody who knows Postgres may be' \
        'able to read more out of it.'
    elif [ -n "$only_copy" ]; then
      say '' 'There is no complete file of what was there before. It stays on this server, in a database of its own, until somebody' \
        'removes that (docs/runbooks/backups.md says how). If this was a mistake, this puts it back:' '' "  $way_back"
    else
      say '' 'If this was a mistake, this puts back exactly what was there before. It works for 30 days:' '' "  $way_back"
    fi
    address_remark
    return 0
  fi
  WHEN_ILL=''

  problem=$APP_PROBLEM
  note '---- the app says:'
  docker logs --tail 200 "$(container_of app)" 2>&1 | keep_lines
  # The next restore takes the version from before that update, see restore_after_update.
  case "${JOURNAL[phase]:-}" in switched | going-back) journal result went-back ;; esac
  say "The app does not work with this backup. $problem" 'Going back to the data from before.'
  app_stop
  if ! backup_tool note restore.sh go-back "$RESTORE_KEPT" && restore_is_live "$RESTORE_NUMBER"; then
    web_back
    say 'That did not work either. The site is down, but nothing is lost:' \
      "the data from before is in the database $RESTORE_KEPT${BACKUP_FILE:+ and in backups/${BACKUP_FILE##*/}}." \
      'Please ask somebody who knows Docker and Postgres for help, and show them the log file named below.'
    return 1
  fi
  restore_unchanged
}

# ---- When the database cannot be used any more ----

# database_usable: can it take in a backup, next to the data that are live now? What was found out once counts for good.
DATABASE_USABLE=''
database_usable() {
  if [ -z "$DATABASE_USABLE" ]; then
    if _database_usable; then DATABASE_USABLE=yes; else DATABASE_USABLE=no; fi
  fi
  [ "$DATABASE_USABLE" = yes ]
}
_database_usable() {
  if [ "$(state_of db)" != healthy ]; then
    say 'The database is not running. Starting it...'
    if ! { bring_up db && db_wait 180; }; then return 1; fi
  fi
  case "$(data_state)" in open | shut) return 0 ;; esac
  say 'The database does not let anybody in. Starting it anew...'
  steady docker restart "$(container_of db)"
  if ! db_wait 180; then return 1; fi
  case "$(data_state)" in open | shut) ;; *) return 1 ;; esac
}

# restore_into_new <file as typed>: sets the damaged files aside and puts the backup into a new, empty database.
restore_into_new() {
  local size volume="${PROJECT}_db-data" open=''
  case "$DB_PROBLEM" in *disk*full*) fail "The database does not start. $DB_PROBLEM Nothing was changed." "${ROOM_ADVICE[@]}" \
    'Then restart the server (reboot). Everything starts by itself.' ;; esac
  # Without a setting that it needs, a database does not start either.
  check_settings existing quick || { REMARKS=() && show_settings; fail 'Nothing was changed. Correct the lines above, then do the restore again.'; }
  case "$(data_state) $(state_of db)" in
    open*)
      open=1
      say 'The site can still get to its data, but a part of this database is damaged, so no backup can be put in next to them.' ;;
    ' healthy') # being slow is not being damaged
      say 'The database of this site does not answer in time, not even after it was started anew. If this server is only very' \
        'busy right now, stop here and try again in a few minutes.' '' ;;
    *) say 'The database of this site cannot be used any more; its files seem to be damaged.' ;;
  esac
  say 'The backup can be put into a new database. First a look at the backup.'
  case "$1" in writers_room_before_*) fail 'The database with that name is in the same damaged files.' 'Nothing was changed. Name a file: ./writers-room backup list shows them.' ;; esac
  backup_locate "$1"
  TOOL_OPTIONS=("${FILE_OPTIONS[@]}")
  backup_tool say restore.sh check "$FILE_ARGUMENT" || backup_unusable 'Nothing was changed.'
  TOOL_OPTIONS=()
  RESTORE_MADE=${TOLD[made]}
  size=$(docker run --rm --network none -v "$volume:/data:ro" --entrypoint du "$(image_name db)" -sm /data 2>>"$LOG" | cut -f 1)
  if [ -z "$size" ] || [ "$(free_mb)" -lt $((size * 2 + 1000)) ]; then
    fail "There is not enough room on the disk to keep the damaged files (${size:-?} MB) and to load the backup. Nothing was changed." "${ROOM_ADVICE[@]}"
  fi
  RESTORE_ASIDE="$volume-damaged-$(date '+%Y%m%d-%H%M%S')"
  say '' 'If you go on, the site gets a new database with the contents of the backup. What was written after the backup was' \
    'made is not in it.'
  [ -z "$open" ] || say 'What is there now is saved in a file first, as far as it can still be read.'
  say "The damaged files stay on this server, in the Docker volume $RESTORE_ASIDE," \
    'for somebody who knows Postgres and wants to try to read more out of them.' ''
  restore_ask
  restore_note when "$(date '+%F %T %z')" file "$1" made "$RESTORE_MADE" log "$LOG" result cut-off back ''
  run_protected restore_new_now
}

restore_new_now() {
  local further=() way_back='' volume="${PROJECT}_db-data" helper=(docker run --rm --network none --user root --entrypoint sh)
  app_stop
  if [ "$(data_state)" = open ]; then
    say '' 'Making a backup of everything that can still be read.'
    TOOL_OPTIONS=(-e UNTRIED_TOO=yes)
    if backup_of_stopped_app before-restore; then way_back="./writers-room restore backups/${BACKUP_FILE##*/}"; else say "That did not work. $BACKUP_PROBLEM"; fi
    TOOL_OPTIONS=()
    restore_note back "$way_back"
  fi
  steady compose stop db
  say '' 'Keeping the damaged files...'
  if ! { quiet docker volume create "$RESTORE_ASIDE" &&
    quiet "${helper[@]}" -v "$volume:/from:ro" -v "$RESTORE_ASIDE:/to" "$(image_name db)" -c 'cp -a /from/. /to/ && sync'; }; then
    quiet docker volume rm "$RESTORE_ASIDE"
    restore_note result not-done
    fail 'The damaged files could not be copied, so nothing was changed.' "$SEND_LOG"
  fi
  say 'Starting a new database and loading the backup into it...'
  if ! { quiet "${helper[@]}" -v "$volume:/data" "$(image_name db)" -c 'find /data -mindepth 1 -delete' && bring_up db && db_wait 180; }; then
    fail "The new database does not start. $DB_PROBLEM" 'Try the same command once more.' "$SEND_LOG"
  fi
  TOOL_OPTIONS=("${FILE_OPTIONS[@]}" "${MIGRATION_OPTIONS[@]}")
  if ! backup_tool say restore.sh prepare "$FILE_ARGUMENT"; then
    fail 'The backup could not be loaded into the new database, which is empty now.' 'Try another one: ./writers-room restore' "$SEND_LOG"
  fi
  TOOL_OPTIONS=()
  RESTORE_DATABASE=${TOLD[database]} RESTORE_NUMBER=${TOLD[number]}
  restore_note number "$RESTORE_NUMBER" # by this, status sees whether the data are in the site
  restore_go_live "$RESTORE_DATABASE" "$RESTORE_NUMBER" || fail "$RESTORE_PROBLEM" 'Try the same command once more.' "$SEND_LOG"
  restore_note result done # the data are in the site, whatever comes after this
  WHEN_ILL=restore_skip
  quiet docker_exec 300 "$(container_of db)" psql -U writers_room -d postgres -c "drop database \"$RESTORE_KEPT\"" # the empty one
  say 'Starting the site. If the backup comes from an older version, the app now brings it up to date.'
  if ! { bring_up && app_wait 1800 && web_back; }; then
    web_back
    [ -z "${JOURNAL[phase]:-}" ] || further=('Go on with: ./writers-room update' 'If that does not help:')
    fail "The backup is in the new database, but the app does not work with it. $(start_problem)" "${further[@]}" "$SEND_LOG"
  fi
  backup_no_copies
  restore_ends_update
  say '' "Done. The site is running with the backup from $RESTORE_MADE, in a new database."
  restore_words
  [ -z "$way_back" ] || say '' 'If this was a mistake, this puts back what could still be read before:' '' "  $way_back"
  address_remark
}

# ---- The command ----

# restore_ask: the last question. Whatever is typed instead of the word stops here.
restore_ask() {
  printf 'To go on, type the word RESTORE in capital letters. Anything else stops here: '
  read_answer
  note "answer: $ANSWER"
  [ "$ANSWER" = RESTORE ] || restore_cancel
  trap - INT TERM HUP # from here on the work goes on even if this window is closed
}

# restore_cancel: the person stopped before anything was changed.
restore_cancel() {
  backup_interrupt
  [ -z "$RESTORE_DATABASE" ] || backup_tool note restore.sh drop "$RESTORE_DATABASE"
  say '' 'Stopped. Nothing was changed.'
  exit 130
}

# restore_offer_clearing: databases kept by earlier restores take up space. The newest one always stays, and so
# do those from today; for the others, ask.
restore_offer_clearing() {
  backup_tool note restore.sh kept
  [ -n "${TOLD[removable]:-}" ] || return 0
  say '' "The server still keeps the complete data from before earlier restores: ${TOLD[removable]}."
  SO_FAR='The restore itself is finished.'
  if ask_yes 'Remove these older ones?'; then
    backup_tool say restore.sh drop-kept
  else
    say 'They stay. They are removed by themselves when they are 30 days old.'
  fi
}

cmd_restore() {
  local result without='' prepare=prepare
  need_docker
  settings_or_stop
  if [ $# -ne 1 ]; then
    say 'This replaces everything on the site with the contents of one backup. Please name it:' '' \
      '  ./writers-room restore backups/<file>' '' 'Backups on this server, the newest first:' ''
    backup_list
    say 'Only trying a backup out, without changing anything: ./writers-room practice <file>' \
      'Only one script is damaged? Open it in the app and use History; that brings back an older version of it alone.'
    return 1
  fi
  start_log restore
  take_lock_or_stop restore
  CUT_OFF='The restore was cut off.'
  if journal_load; then restore_after_update; fi
  is_installed && [ -n "$(app_image)" ] || fail 'The site has not been started on this server yet.' 'Start it first with: ./writers-room update'
  end_on restore_cancel INT TERM HUP
  backup_known_migrations
  if ! database_usable; then restore_into_new "$1"; return; fi

  FILE_ARGUMENT=$1 FILE_OPTIONS=()
  case "$1" in writers_room_before_*) prepare=prepare-kept ;; *) backup_locate "$1" ;; esac
  say 'Loading the backup into a new database, next to the live one, to check it. The site is not touched yet.'
  TOOL_OPTIONS=("${FILE_OPTIONS[@]}" "${MIGRATION_OPTIONS[@]}")
  if ! backup_tool say restore.sh "$prepare" "$FILE_ARGUMENT"; then
    TOOL_OPTIONS=()
    if data_damaged "${TOLD[problem]}"; then say '' && restore_into_new "$1"; return; fi
    backup_unusable 'Nothing was changed.'
  fi
  TOOL_OPTIONS=()
  RESTORE_DATABASE=${TOLD[database]} RESTORE_NUMBER=${TOLD[number]} RESTORE_MADE=${TOLD[made]}

  say '' 'If you go on, the site gets the contents of the backup. What was added or changed since then disappears' \
    'from it: scripts, edits, comments, accounts, new passwords.'
  # Looked at now, and not when the site is away already.
  if backup_tool say backup.sh room; then
    say 'The present state is saved in a backup of its own first. The site is away for about a minute.' ''
  else
    without=without-backup
    say "The present state cannot be saved in a backup of its own first. ${TOLD[problem]}" \
      'It stays on this server all the same, in a database of its own, but there is no file of it.' ''
  fi
  restore_ask
  restore_note when "$(date '+%F %T %z')" file "$1" made "$RESTORE_MADE" log "$LOG" number "$RESTORE_NUMBER" result cut-off back ''
  run_protected restore_now "$without"
  result=$?
  if [ "$result" = 3 ]; then
    say '' 'The restore can be done without that backup. The present data then stays on this server in a database' \
      'of its own, but there is no complete file of it.'
    if ask_yes 'Restore without a backup of the present state?'; then
      run_protected restore_now without-backup
      result=$?
    fi
  fi
  case "$result" in
    0) restore_offer_clearing ;;
    3)
      restore_unchanged
      fail 'Nothing was changed.'
      ;;
    1) say '' "Details are in this file: $LOG" && return 1 ;;
    *) # somebody has ended it in the middle
      restore_unchanged 'Looking at how things are...'
      fail 'Try again: ./writers-room restore' ;;
  esac
}
