# shellcheck shell=bash
# ./writers-room update: get the newest version, build it while the site runs, change over, and go
# back by itself if the new version does not start. Sourced by ./writers-room.
#
# An update can be cut off at any point: a power failure, a full disk, a killed program. What has to
# be known then stands in the journal, a small file that exists from the moment the app is stopped
# until the update is finished. The next ./writers-room update reads it before anything else:
#   stopping     the present version was being stopped and backed up  -> start it again
#   switched     the new version was being started                    -> start it, then finish or go back
#   open         it works, and visitors are let in                    -> it stays
#   going-back   the data from before was being put back              -> do that again
#   gone-back    the data is in order; the version from before follows -> start it
# Every step can be repeated without harm. In "stopping", "open" and "gone-back" the data is in order, so
# there "settings" and "restore" work as well (not "settings" in "stopping"), and if the version that
# belongs to it does not start, the next run also tries whatever is newest.
#
# Weeks may pass until that next run, and after a restart of the server everything has started by itself.
# So before the data from before is put back, the database is asked whether anybody has written
# something since. If somebody has, if that cannot be found out, or if the backup from before is gone,
# nothing is put back and the new version stays (see update_stay).
#
# One version of this file hands over to the next one in the middle of an update (see update_pull),
# and reads the journal the other has written: keep --pulled, WRITERS_ROOM_LOG and the names in the
# journal as they are.

JOURNAL_FILE="$STATE/journal"
LAST_UPDATE="$STATE/last-update"            # how the last update ended, for "status"
OLD_ENV="$STATE/old-app.env"                # what the version from before was given and the new file no longer gives
KEPT_ENV="$STATE/previous-version.env"      # the same, in use after going back; named in docker-compose.prod.yml
# The variables here are for the automatic tests.
START_LIMIT=${WRITERS_ROOM_START_LIMIT:-900}        # seconds that a new version may take to start
BUILD_MARK=${WRITERS_ROOM_BUILD_MARK:-writers-room} # the word that every step in deploy/Dockerfile carries

NO_WEB='The app is running, but the web server in front of it does not answer. Try: ./writers-room settings'
SEND_LOG='Please send the file named below to the person who looks after the program.'
AGAIN='Then run ./writers-room update again.'

# as_before: the sentence for an update that ends before it has changed anything. Looked up, not assumed.
KIND='' # new or existing, see update_prepare
as_before() {
  local says
  if [ "$KIND" = new ]; then printf 'Nothing was installed.'; return; fi
  site_comes_up "$([ -n "$UP" ] && echo 40 || echo 10)" well # if Docker was restarted, everything is just starting
  case "$(site_state)" in
    works) printf 'Nothing has changed for anybody: the site runs on as before.' ;;
    nocert) printf 'Nothing has changed, but the web server has no certificate for its address.' ;;
    ill)
      says=$(app_says)
      printf 'The site opens, but something is wrong with it: %s Nothing was deleted.' "${says:-./writers-room status says what.}" ;;
    *) printf 'The site is not running at the moment. Nothing was deleted.' ;;
  esac
}

# ---- The command ----

cmd_update() {
  local pulled=''
  case "${1:-}" in
    '') ;;
    --pulled) pulled=1 ;; # the second half, run by the scripts of the version just fetched
    *) fail "./writers-room update does not know \"$1\"." 'Use it without anything behind it: ./writers-room update' ;;
  esac
  [ -n "$pulled" ] || sync # what "git pull" or an editor has written just now would not survive a power failure otherwise
  GO_ON='./writers-room update'
  CUT_OFF='The update was cut off. Run ./writers-room update again: it goes on from there.'
  need_docker
  docker buildx version >/dev/null 2>&1 || fail 'The part of Docker that builds programs is missing on this server.' \
    'Nothing was changed. Install it with: apt update && apt install docker-buildx-plugin'
  if [ -n "$pulled" ] && [ -f "${WRITERS_ROOM_LOG:-}" ]; then LOG=$WRITERS_ROOM_LOG; else start_log update; fi
  update_lock
  [ -n "$pulled" ] || say "Writers Room update, $(human_date now)" ''

  settings_or_stop
  if journal_load; then
    case "$pulled ${JOURNAL[phase]}" in
      '1 stopping' | '1 gone-back') ;; # the first half could not start what is here; now for the newest version
      *' open') update_was_done ;;
      *) update_unfinished ;;
    esac
  fi

  if [ -z "$pulled" ]; then
    update_prepare quick
    update_pull
    export WRITERS_ROOM_LOG="$LOG"
    exec bash "$ROOT/writers-room" update --pulled
  fi
  update_prepare full
  if [ "$(last_update result)" = went-back ] && [ "$(last_update commit)" = "$(commit_here)" ]; then
    say "There is nothing newer yet than the version that did not start on $(human_date "$(last_update when)")."
    if ! ask_yes 'Try the same one once more?'; then
      if site_is_up; then fail "$(as_before)"; fi
      fail "$(as_before)" 'This starts the version that is installed: ./writers-room settings' "If that does not help: $SEND_LOG"
    fi
  fi
  run_protected update_work || exit 1
  show_settings
  say '' 'You can close this window.'
}

# update_lock: take the lock. If another window is updating already, show what it says instead of
# starting a second update, and take over only if the other one dies before the end.
update_lock() {
  local worker result what told=''
  while ! take_lock update; do
    if [ "$(at_work)" != update ]; then take_lock_or_stop update; return; fi
    if [ -s "$STATE/lock.waits" ] && end_question; then continue; fi
    [ -n "$told" ] || say 'An update is running already, started in another window. This is what it says:' ''
    told=1
    worker=$(cat "$STATE/worker" 2>/dev/null)
    if [ -n "$worker" ] && kill -0 "$worker" 2>/dev/null; then
      follow "$worker"
      ! kill -0 "$worker" 2>/dev/null || exit 1 # nobody sees it any more: this window has been closed
      result='' what=''
      read -r result what 2>/dev/null <"$STATE/result" || say '' 'The update in the other window was cut off. Going on here...'
      [ "$what" != update_work ] || exit "$result"
    fi
    sleep 1
  done
}

# update_unfinished: the last update did not come to its end. The site comes first, then anything new.
update_unfinished() {
  say 'The last update stopped half way. Looking after the site first...'
  if [ "${JOURNAL[phase]}" = switched ] && [ "$(inspect "$(container_of app)" '{{.Image}}')" = "${JOURNAL[old_app]}" ]; then
    # The new one was never started, and the one from before may have been in use since. So if it comes to an update, then
    # once more from the beginning, with a new backup.
    journal phase stopping
  fi
  if site_came_back; then
    case "${JOURNAL[phase]}" in
      switched | going-back) # once visitors are in, nothing may be put back any more, as in update_switch
        journal phase open || journal_close
        update_result updated "${JOURNAL[commit]:-}" ;;
    esac
    web_back || warn "$NO_WEB"
    journal_close
    say 'It has come back by itself since. So the version that is there now stays, with everything written in it.' ''
    return
  fi
  SETTLING=1
  run_protected update_settle
  case $? in
    0 | "$STAYS") ;;
    *)
      journal_load || exit 1 # it runs again; what was said is for the person to read
      case "${JOURNAL[phase]}" in stopping | gone-back) ;; *) exit 1 ;; esac
      ;;
  esac
  say ''
}
STAYS=3 # what update_stay returns if the new version stays, but does not work

# update_was_done: the last update was cut off when nothing but clearing up was left. What does not run is started below.
update_was_done() {
  say 'The last update was cut off just before its end. The new version is in its place.' ''
  web_back
  if [ "${JOURNAL[proven]:-}" = yes ]; then keep_image app "${JOURNAL[old_app]}"; fi
  update_result updated "${JOURNAL[commit]:-}"
  journal_close
}

# site_came_back: does the app work again? After a restart of the server everything starts by itself, and somebody may
# have started it by hand. A new version has to show as much as in an update that is not cut off.
site_came_back() {
  local id until=$((SECONDS + 60))
  id=$(container_of app)
  while [ -n "$id" ] && is_running "$id"; do
    case "$(app_answers /api/health) ${JOURNAL[phase]}" in
      2??' switched' | 2??' going-back') app_proves_itself "$WATCH_BEFORE"; return ;;
      2??' '*) return 0 ;;
    esac
    [ "$SECONDS" -lt "$until" ] && [ "$(inspect "$id" '{{.RestartCount}}')" -lt 3 ] || break
    sleep 2
  done
  return 1
}

# update_prepare <quick|full>: everything that can be found out while the site runs. Before anything is fetched
# (quick: only what would stop the update), and again with the scripts of the new version, which may know more.
update_prepare() {
  local need=2000
  update_space "$need"
  find_installation
  if is_installed; then KIND=existing; else KIND=new; fi
  UP=''
  if [ "$KIND" = existing ] && site_comes_up 10; then UP=$(site_state); fi
  if [ "$1$KIND$UP" = quickexisting ]; then say 'The site is not running at the moment. This update tries to bring it back.'; fi
  if ! check_settings "$KIND" "$1"; then
    REMARKS=()
    show_settings
    fail "The update has not started. $(as_before)" 'Correct the lines above, then run ./writers-room update again.'
  fi
  [ "$1" = full ] || return 0
  compose_file_is_sound || fail "The update has not started. $(as_before)" "$AGAIN"
  folders_in_use
  # Later the backup and its test need room as well.
  if [ "$KIND" = existing ] && [ "$(state_of db)" = healthy ]; then
    backup_tool say backup.sh room
    [ $((1000 + ${TOLD[needs]:-0})) -le "$need" ] || need=$((1000 + TOLD[needs]))
  fi
  update_space "$need"
}

# update_space <MB>: is this much free on the disk?
update_space() {
  local free need=${WRITERS_ROOM_NEEDS_MB:-$1}
  free=$(free_mb)
  [ "$free" -lt "$need" ] || return 0
  say 'There is little room on the disk. Removing what earlier updates have left behind...'
  clean_up everything
  free=$(free_mb)
  [ "$free" -lt "$need" ] || return 0
  fail "Only $((free / 1000)).$((free % 1000 / 100)) GB of this server's disk are free; an update needs about $(((need + 99) / 1000)).$(((need + 99) % 1000 / 100)) GB." \
    "$(as_before)" "${ROOM_ADVICE[@]}" "$AGAIN"
}

# ---- Getting the newest version ----

update_pull() {
  local out before new
  if ! out=$(git rev-parse --git-dir 2>&1); then
    case "$out" in *'dubious ownership'*) explain_pull "$out" ;; esac
    say 'This folder is not connected to GitHub, so the version that is in it gets installed.'
    return 0
  fi
  if ! git rev-parse --verify --quiet '@{upstream}' >/dev/null; then
    fail 'This folder does not follow a version line (a branch) on GitHub, so there is no "newest version" for it.' \
      "$(as_before)" 'Usually this puts it right: git checkout main' "$AGAIN"
  fi
  say 'Getting the newest version...'
  # Without the lock (9>&-): git may leave a tidying program running in the background. And git must not
  # ask for a name and a password: GitHub takes no passwords, so nobody would know what to type.
  out=$(GIT_TERMINAL_PROMPT=0 timeout --foreground 600 git -c http.lowSpeedLimit=1000 -c http.lowSpeedTime=60 fetch 2>&1 9>&-) || explain_pull "$out"
  note "$out"
  before=$(commit_here)
  new=$(git rev-parse --verify --quiet '@{upstream}')
  if git merge-base --is-ancestor "$new" HEAD 2>/dev/null; then
    say '  Nothing newer than what is here already.'
    return 0
  fi
  # Looked at first: the next update has to be able to run with the scripts that are in this folder.
  if ! scripts_are_sound "$new"; then
    fail 'There is a mistake in the newest version, in the commands for the server. So it was not taken over.' "$(as_before)" "$SEND_LOG"
  fi
  compose_file_is_sound "$new" || fail "So the newest version was not taken over. $(as_before)" "$AGAIN"
  # From here on half a job would be worse than a late one.
  out=$( (trap '' HUP INT TERM; exec git merge --ff-only "$new") 2>&1 9>&-) || explain_pull "$out"
  note "$out"
  sync
  [ "$(commit_here)" = "$before" ] || say "  Here it is: the version of $(human_date "$(commit_date)")."
}

# scripts_are_sound <commit>: can the scripts of that version be read to their end?
scripts_are_sound() {
  local file shell out
  while IFS= read -r file; do
    case "$file" in
      writers-room | deploy/lib/*.sh) shell=bash ;;
      deploy/backup/*.sh) shell=sh ;;
      *) continue ;;
    esac
    if ! out=$(git show "$1:$file" 2>&1 | "$shell" -n 2>&1); then note "$file: $out"; return 1; fi
  done <<<"$(git ls-tree -r --name-only "$1" -- writers-room deploy 2>/dev/null)"
}

# compose_file_is_sound [<commit>]: does Docker Compose understand the file of the new version (in this folder, or of that
# commit), together with .env? If not, this says what is wrong.
compose_file_is_sound() {
  local out name
  if [ -n "${1:-}" ]; then
    out=$(git show "$1:${PROD_FILE##*/}" | docker compose --project-directory "$ROOT" -f - config --quiet 2>&1) && return 0
  else
    out=$(compose config --quiet 2>&1) && return 0
  fi
  out=$(printf '%s\n' "$out" | without_remarks)
  name=$(printf '%s\n' "$out" | sed -n 's/.*required variable \([A-Za-z_][A-Za-z0-9_]*\) is missing a value.*/\1/p' | head -n 1)
  if [ -n "$name" ]; then
    say '' "The new version needs a line in .env that is not there yet: $name="
    if [ -n "${1:-}" ]; then git show "$1:.env.example" 2>/dev/null; else cat "$ROOT/.env.example"; fi |
      awk -v name="$name" '/^#/ { text = text "  " $0 "\n" } $0 ~ "^#? ?" name "=" { print "  " $0; printf "%s", text; exit } /^$/ { text = "" }' >"$STATE/words" 2>/dev/null
    [ ! -s "$STATE/words" ] || say 'What it is for:'
    while IFS= read -r out; do say "$out"; done <"$STATE/words"
    say 'Add the line at the end of the file: nano .env'
  else
    note "$out"
    say '' "There is a mistake in the new version, in the file ${PROD_FILE##*/}." "$SEND_LOG"
    AGAIN='When there is a corrected version, run ./writers-room update again.'
  fi
  return 1
}

# explain_pull <what git said>: the same in plain words, with the way out.
explain_pull() {
  local files
  note "$1"
  files=$(printf '%s\n' "$1" | sed -n 's/^\t/    /p')
  case "$1" in
    *'dubious ownership'*)
      set -- 'Git does not trust this folder, because it belongs to another user of this server.' \
        "Tell it that this is fine: git config --global --add safe.directory $ROOT" ;;
    *'local changes'*'would be overwritten'*)
      set -- 'Files of the program were changed on this server, and the new version changes them too:' "$files" \
        'Set your changes aside with: git stash' '(They are kept; "git stash pop" would bring them back.)' ;;
    *'untracked working tree files would be overwritten'*)
      set -- 'Files on this server are in the way, because the new version brings files with the same names:' "$files" \
        'Rename them, for example: mv NAME NAME.old' ;;
    *index.lock*)
      set -- 'An earlier git command was cut off, or one is running in another window.' \
        'If none is running, clear its trace with: rm -f .git/index.lock' ;;
    *'fast-forward'* | *'iverging'*)
      set -- 'This folder has versions of its own that GitHub does not have, so the new one cannot simply follow.' \
        'Somebody must have used "git commit" on this server. Please ask the person who looks after the program.' ;;
    *'Authentication failed'* | *'could not read Username'* | *'could not read Password'* | *'Permission denied'* | *'epository not found'* | *'error: 401'* | *'error: 403'*)
      set -- 'GitHub does not let this server in. Either the program has been made private there, or the key of this server was removed.' \
        'docs/runbooks/deploy.md describes how to give it one: "The key for GitHub".' ;;
    *'Host key verification failed'*)
      set -- 'This server does not know GitHub yet.' 'Run "git fetch" once by hand and answer yes to the question.' ;;
    *'No space left'*)
      set -- 'The disk of this server is full.' "${ROOM_ADVICE[@]}" ;;
    *'resolve host'* | *'timed out'* | *'onnection refused'* | *'onnection reset'* | *'Failed to connect'* | *'unable to access'* | *'early EOF'* | *'too slow'* | *'unreachable'* | '')
      set -- 'GitHub cannot be reached at the moment.' 'Try again in a few minutes.' ;;
    *)
      set -- 'The newest version could not be fetched.' "$SEND_LOG" ;;
  esac
  fail "$@" "$(as_before)" 'When that is done, run ./writers-room update again.'
}

commit_here() { git -C "$ROOT" rev-parse --verify --quiet HEAD 2>/dev/null; }
commit_date() { git -C "$ROOT" show -s --format=%cI HEAD 2>/dev/null; }
human_date() { date -d "$1" '+%-d %b %Y, %H:%M %Z' 2>/dev/null || printf 'an unknown day'; }

# ---- The work. From here on nothing can be asked, and a closed window does not matter. ----

NEW_APP='' # the image that was built, or is being started
update_work() {
  update_build
  NEW_APP=$(image_id "$PROJECT-app:new")
  [ -n "$NEW_APP" ] || fail 'The new version was built, but Docker does not have it.' "$(as_before)" 'Try once more: ./writers-room update' "If that does not help: $SEND_LOG"
  note 'Are there newer versions of the database and the web server (same major version)?'
  quiet compose pull --quiet --ignore-buildable --ignore-pull-failures || note 'That could not be found out; the present ones stay.'
  if [ "$KIND" = new ]; then update_install; return; fi

  look_at_parts || fail 'Docker does not say which parts have to be renewed, so nothing was changed.' "$(as_before)" 'Try once more: ./writers-room update' "If that does not help: $SEND_LOG"
  note "Changed:${CHANGED:- nothing}. Not well:${UNWELL:- nothing}."
  case "$CHANGED " in *' app '* | *' db '*) update_change_over; return ;; esac
  quiet docker tag "$NEW_APP" "$PROJECT-app:latest"
  if [ -n "$CHANGED" ]; then
    say 'The app itself is up to date. Renewing the parts around it...'
  elif [ -n "$UNWELL" ]; then
    say 'The newest version is installed already, but not everything works. Trying to put that right...'
  else
    [ -n "$UP" ] || web_back || warn "$NO_WEB" # every part runs, but no visitor gets in
    update_finish 'The newest version is running already. There was nothing to do.'
    return
  fi
  remember_settings
  case "$CHANGED$UNWELL " in *' caddy '*) update_web ;; esac
  local started
  started=$(date +%s)
  if ! { bring_up && app_wait "$START_LIMIT" && app_proves_itself 5 && web_back; }; then
    update_result not-started
    say '' "Not everything works. $(start_problem)"
    app_problems "$started"
    keep_app_log "$started"
    case "$(start_problem)" in *disk*full*) fail "$(as_before)" "${ROOM_ADVICE[@]}" "$AGAIN" ;; esac
    if [ "$(state_of db)" = restarting ] || data_damaged "$(start_problem)"; then fail "$(as_before)" "$DATA_ADVICE" "$SEND_LOG"; fi
    fail "$(as_before)" './writers-room status shows what is running.' "$SEND_LOG"
  fi
  update_finish 'Done. Everything is up to date and running.'
}

# update_build: build the image <project>-app:new next to the running one.
update_build() {
  local built pull=1 again=0 meanwhile=''
  case "$UP" in works | nocert) meanwhile=' The site keeps running meanwhile.' ;; esac
  if [ "$KIND" = new ]; then
    say 'Building Writers Room. This can take five minutes...'
  elif folder_is_installed; then
    say "Checking whether the parts it is made of have been renewed.$meanwhile.."
  else
    say "Building the new version.$meanwhile This can take five minutes..."
  fi
  set -- docker build -f "$ROOT/deploy/Dockerfile" -t "$PROJECT-app:new" --progress plain --provenance=false \
    --label "com.docker.compose.project=$PROJECT" --label com.docker.compose.service=app \
    --label "org.opencontainers.image.revision=$(commit_here)" --label "org.opencontainers.image.created=$(commit_date)"
  while :; do
    log_mark
    if patiently '  Still building' "$@" ${pull:+--pull} "$ROOT"; then return 0; fi
    built=$(log_since)
    if [ "$again" -lt 2 ] && [[ $(tail -n 3 <<<"$built") =~ $DOCKER_AWAY ]]; then
      note 'Docker was interrupted while it was building. Once more.'
      again=$((again + 1))
      docker_is_back
    elif [ -n "$pull" ] && base_not_fetched "$built"; then
      note 'The newest base image cannot be fetched at the moment; the one that is here will do.'
      pull=''
    else
      break
    fi
  done
  update_result not-built
  case "$built" in
    *'no space left'* | *ENOSPC*)
      fail 'The new version could not be built: the disk of this server is full.' "$(as_before)" "${ROOM_ADVICE[@]}" "$AGAIN" ;;
    *'exit code: 137'* | *'heap out of memory'* | *'cannot allocate memory'*)
      fail 'The new version could not be built: this server ran out of memory.' "$(as_before)" \
        'Restart the server at a quiet moment (reboot).' "$AGAIN" ;;
    *ENOTFOUND* | *EAI_AGAIN* | *ETIMEDOUT* | *ECONNRESET* | *ERR_SOCKET_TIMEOUT* | *'i/o timeout'* | *'failed to resolve source metadata'* | *'failed to do request'*)
      fail 'The new version could not be built: something it needs could not be fetched from the internet.' "$(as_before)" \
        'Try again in a few minutes: ./writers-room update' ;;
    *) fail 'The new version could not be built.' "$(as_before)" "$SEND_LOG" ;;
  esac
}

# patiently <text> <command>...: like quiet, with a sign of life every minute.
patiently() {
  local text=$1 worker started=$SECONDS told=$SECONDS
  shift
  quiet "$@" &
  worker=$!
  while kill -0 "$worker" 2>/dev/null; do
    sleep 1
    if [ $((SECONDS - told)) -ge 60 ]; then
      told=$SECONDS
      say "$text ($(((SECONDS - started) / 60)) min)."
    fi
  done
  wait "$worker"
}

# base_not_fetched <what the build has said>: has it failed already at the question for the newest base image?
base_not_fetched() {
  local step
  for step in $(sed -n 's/^#\([0-9]*\) .*load metadata for .*/\1/p' <<<"$1"); do
    if grep -q "^#$step ERROR" <<<"$1"; then return 0; fi
  done
  return 1
}

image_id() { docker_says image inspect --format '{{.Id}}' "$1"; }

# look_at_parts: CHANGED are the services that the new version wants in another way than they run now, UNWELL those that are
# as they should be but do not work. Each name has a space in front of it. Returns 1 if that cannot be found out.
CHANGED='' UNWELL=''
look_at_parts() {
  local hashes service hash id image
  CHANGED='' UNWELL=''
  # Before version 5.5, Compose prints another fingerprint for a service with an env_file than it writes on the
  # container, also when that file does not exist. Without the entry both are the same in every version.
  MORE_FILE=$STATE/no-env-file.yml
  printf 'services: { app: { env_file: !reset null } }\n' >"$MORE_FILE"
  hashes=$(compose config --hash '*' 2> >(without_remarks >>"$LOG")) || hashes=''
  MORE_FILE=''
  [[ " $hashes " == *app\ * ]] || return 1
  while read -r service hash; do
    [ -n "$service" ] || continue
    id=$(container_of "$service")
    image=$PROJECT-app:new
    [ "$service" = app ] || image=$(inspect "$id" '{{.Config.Image}}')
    if [ -z "$id" ] || [ "$(inspect "$id" '{{index .Config.Labels "com.docker.compose.config-hash"}} {{.Image}}')" != "$hash $(image_id "$image")" ]; then
      CHANGED+=" $service"
    else
      # What Docker says about the app can be a minute old. UP is what the app itself has just said.
      case "$service $(state_of "$service") $UP" in
        *' healthy '* | *' running '* | 'app unhealthy works') ! lost_network "$id" || UNWELL+=" $service" ;;
        *) UNWELL+=" $service" ;;
      esac
    fi
  done <<<"$hashes"
  # It takes Docker a while to notice that the app complains, and it never notices that nobody gets a page.
  if [[ "$CHANGED$UNWELL " != *' app '* ]] && { [ "$UP" = ill ] || { [ -z "$UP" ] && ! app_proves_itself 0; }; }; then UNWELL+=' app'; fi
}

# update_install: the very first start on this server. There is nothing to back up or to go back to.
update_install() {
  local started
  if is_installed; then # it was not a moment ago
    fail 'There is a database of Writers Room on this server after all, so nothing was installed.' 'Start again with: ./writers-room update' "If that does not help: $SEND_LOG"
  fi
  started=$(date +%s)
  say 'Starting Writers Room for the first time...'
  if quiet docker tag "$NEW_APP" "$PROJECT-app:latest" && bring_up && app_wait "$START_LIMIT" && app_proves_itself 10 && web_back; then
    update_finish "Done. Open $(site_address) and sign in as $(setting BOOTSTRAP_OWNER_EMAIL)." "$started"
    return
  fi
  update_result not-started
  say '' "Writers Room does not start. $(start_problem)"
  app_problems "$started"
  keep_app_log "$started"
  fail 'If the reason is a setting, correct it (nano .env) and run ./writers-room update again.' "Otherwise: $SEND_LOG"
}

# update_change_over: the short time in which the site is away, and everything that can be tried out before it.
update_change_over() {
  local id image before proven=''
  if [ "$(state_of db)" != healthy ] && ! { bring_up db && db_wait 180; }; then # needed for the backup
    fail "The database of this site does not start, so nothing else was tried. ${DB_PROBLEM:-$(APP_PROBLEM='' && start_problem)}" "$(as_before)" \
      "$DATA_ADVICE" "$SEND_LOG"
  fi
  remember_settings
  if ! app_accepts_settings "$PROJECT-app:new"; then
    pin_images
    say '' 'The new version does not accept these settings in .env:'
    while IFS= read -r id; do say "  - $id"; done <<<"$SETTINGS_REFUSED"
    fail "Nothing was changed. $(as_before)" 'Correct the lines (nano .env), then run ./writers-room update again.'
  fi
  if ! backup_tool say backup.sh room; then
    clean_up everything keep-new
    if ! backup_tool note backup.sh room; then
      pin_images
      update_result no-backup
      cure_for "${TOLD[problem]}"
      fail "No backup could be made now, so the update was not done. ${TOLD[problem]}" "$(as_before)" "${CURE[@]:-$SEND_LOG}" "$AGAIN"
    fi
  fi
  update_web

  id=$(container_of app)
  image=$(inspect "$id" '{{.Image}}')
  if [ -n "$UP" ] && [ -z "$(crashed app)" ]; then proven=yes; fi
  # After an update that did not come to its end, the version from before is still the one from before that.
  before=${JOURNAL[old_app]:-}
  if [ -z "$before" ]; then before=${image:-$(image_id "$PROJECT-app:latest")}; else proven=${JOURNAL[proven]:-}; fi
  JOURNAL=()
  JOURNAL[old_app]=$before
  JOURNAL[proven]=$proven
  JOURNAL[old_db]=$(inspect "$(container_of db)" '{{.Image}}')
  JOURNAL[new_app]=$NEW_APP
  JOURNAL[commit]=$(commit_here)
  if [ -n "$before" ]; then quiet docker tag "$before" "$PROJECT-app:before-update"; fi # so that nothing clears it away
  if [ -z "$image" ] || [ "$image" = "$before" ]; then remember_environment "$id"; fi
  [ -z "$id" ] || app_log_file "$id"
  journal phase stopping when "$(date '+%F %T %z')" || fail 'Nothing can be written to the disk any more. Is it full? Look with: df -h /' "$(as_before)" "${ROOM_ADVICE[@]}"

  say "Built.${UP:+ Now the site is away for a minute or two; visitors see a page that says so.}"
  if ! app_stop; then
    put_back_running
    fail 'The app could not be stopped, so the update was not done.' "$BACK" "$SEND_LOG"
  fi
  say 'Making a backup of everything written so far, and testing that it can be restored...'
  backup_of_stopped_app before-update
  case $? in
    0) say "  ${BACKUP_FILE#"$ROOT"/}" ;;
    3) BACKUP_FILE='' && say '  Nothing has been written yet.' ;;
    *)
      put_back_running
      update_result no-backup
      cure_for "${BACKUP_PROBLEM:-} $BACK"
      fail "No backup could be made, so the update was not done. ${BACKUP_PROBLEM:-}" "$BACK" "${CURE[@]:-$SEND_LOG}"
      ;;
  esac
  if ! journal phase switched backup "$BACKUP_FILE" number "$(database_number)" web "$WEB_AWAY" when "$(date '+%F %T %z')"; then
    put_back_running
    fail 'Nothing can be written to the disk any more, so the update was not done. Is it full? Look with: df -h /' "$BACK" "${ROOM_ADVICE[@]}"
  fi
  update_switch
}

# update_web: the web server first, because it has the page for the visitors. Its new settings are tried out before. If it
# does not start with them all the same, for example because another program uses its port, it gets back what it had.
update_web() {
  local web problem changed=''
  web_accepts || changed=1
  if [ -n "$changed" ]; then
    pin_images
    if domain_is_wrong; then
      fail 'The web server does not accept the line DOMAIN in .env:' "  $WEB_PROBLEM" "$(as_before)" 'Correct it (nano .env), then run ./writers-room update again.'
    fi
    fail 'There is a mistake in the new version, in the settings of the web server:' "  $WEB_PROBLEM" "$(as_before)" "$SEND_LOG"
  fi
  web=$(inspect "$(container_of caddy)" '{{.Image}}')
  if bring_up caddy && web_back; then
    [ "$web" = "$(image_id "$(image_name caddy)")" ] || keep_image caddy "$web"
    return 0
  fi
  problem=$(APP_PROBLEM='' && start_problem)
  [ -z "$web" ] || quiet docker tag "$web" "$(image_name caddy)"
  pin_images
  SITE_ENV=$BEFORE_ENV
  bring_up caddy && web_back
  SITE_ENV=''
  case "$problem" in *'uses port'*) fail "The web server does not start. $problem" "$(as_before)" "$AGAIN" ;; esac
  fail "The web server does not start with its new settings. $problem" "$(as_before)" './writers-room status shows what is running.' "$SEND_LOG"
}

# put_back_running: nothing was replaced yet, so the stopped app only has to be started again.
# BACK then says how that went.
put_back_running() {
  pin_images
  if app_again 300; then
    web_back || warn "$NO_WEB"
    journal_close
    BACK='The site is running again as before.'
    return 0
  fi
  web_back
  BACK="The app does not come back: ${APP_PROBLEM:-Docker does not start it.} Nothing was deleted. Try ./writers-room settings, and then ./writers-room update once more."
  return 1
}

# update_switch: start the new version, and go back if that does not work. Everything it needs is in the journal.
update_switch() {
  local started problem verdict=interrupted
  started=$(date +%s)
  NEW_APP=${JOURNAL[new_app]}
  [ "${JOURNAL[old_db]}" = "$(image_id "$(image_name db)")" ] || keep_image db "${JOURNAL[old_db]}"
  rm -f "$KEPT_ENV"
  say 'Starting the new version. The first start can take some minutes, if it has to convert the scripts...'
  if ! quiet docker tag "$NEW_APP" "$PROJECT-app:latest"; then
    problem='It is not on this server any more.'
  elif ! bring_up db app || [ "$(inspect "$(container_of app)" '{{.Image}}')" != "$NEW_APP" ]; then
    problem=$(APP_PROBLEM='' && start_problem)
  elif app_wait "$START_LIMIT" && app_proves_itself "$WATCH_BEFORE"; then
    # From here on nothing goes back any more. If that cannot be written down, there must be no journal: it would say otherwise.
    journal phase open || journal_close
    web_back || warn "$NO_WEB"
    say 'The site is open again. Watching for a minute whether it stays that way...'
    update_finish "Done. The site is running again, with the version of $(human_date "$(image_date)")." "$started"
    return
  else
    problem=$(start_problem)
    if [ -n "$(app_refuses "$started")" ]; then
      problem='It does not accept a setting in .env:'
    elif [ "$(data_state)" = open ] && ! disk_is_full && [[ $problem != *disk*full* ]]; then
      verdict=went-back # the version had everything it needs
    fi
  fi
  say '' "The new version does not start. $problem"
  app_problems "$started"
  keep_app_log "$started"
  problem=${problem//$'\n'/ }
  JOURNAL[result]=$verdict JOURNAL[problem]=${problem%[.:]}
  update_go_back
}

# update_go_back: the database from before, if the new version has touched it, then the version from
# before. Everything it needs is in the journal.
update_go_back() {
  local visitors=unless-written
  JOURNAL[stuck]=''
  # The same web server as when the app was stopped, without a break: it has shown nothing but the waiting page.
  if [ -n "${JOURNAL[web]:-}" ] && [ "${JOURNAL[web]}" = "$(web_mark)" ]; then visitors=''; fi
  say 'Going back to the version from before...'
  room_to_go_back
  journal phase going-back
  web_away
  [ "$(state_of db)" = healthy ] || { bring_up db && db_wait 60; } # so that the app can store what it still holds
  steady compose stop app
  if [ -n "${JOURNAL[old_db]}" ]; then quiet docker tag "${JOURNAL[old_db]}" "$(image_name db)"; fi
  if ! { bring_up db && db_wait 180; }; then update_stuck 'The database does not start.' "${DB_PROBLEM:-$(APP_PROBLEM='' && start_problem)}"; fi
  # If nobody gets to the data, no version works with them, and nobody can find out what visitors may have written.
  if [ -n "$visitors" ]; then case "$(data_state)" in shut | broken) update_stuck 'The data of the site cannot be opened.' "$DATA_ILL" ;; esac; fi

  if [ -n "${JOURNAL[backup]}" ] && [ "$(database_number)" != "${JOURNAL[number]}" ]; then
    say '  The new version had already changed the database, so the backup from just before is put back.'
    if ! restore_swap_in "${JOURNAL[backup]}" "$visitors"; then
      if [ -n "$RESTORE_REFUSED" ]; then update_stay; return; fi
      update_stuck 'The backup could not be put back.' "${RESTORE_PROBLEM:-}" "Everything is in this file: ${JOURNAL[backup]}"
    fi
    note "The database as the new version left it is kept as ${RESTORE_KEPT:-?}."
  fi
  update_result "${JOURNAL[result]:-went-back}" "${JOURNAL[commit]}"
  journal phase gone-back # from here on nothing is put back any more
  update_start_before
}

# update_stuck <what does not work> <why> [<remark>]: neither on nor back. The next update goes on from here, but from now on
# the journal also says that ./writers-room restore may go first.
update_stuck() {
  local further=("${@:3}" 'Run ./writers-room update once more: it goes on from here. If that does not help:')
  journal stuck 1
  cure_for "$2"
  if data_damaged "$2"; then further+=("$DATA_ADVICE"); else further=("${CURE[@]}" "${further[@]}"); fi
  fail "$1 $2" "$(as_before)" "${further[@]}" "$SEND_LOG"
}

# update_stay: people have written something in the new version already, for example because the server was restarted in the
# middle of the update. The backup from before does not have that. Or that backup is gone. So nothing is put back, and the
# new version stays, whether it works at the moment or not. Returns 0 if it does.
update_stay() {
  local problem started
  started=$(date +%s)
  case "$RESTORE_REFUSED" in
    written) say '  No: somebody has already written something in the new version. So nothing is put back, and that version stays.' ;;
    file)
      say "  No: the backup from before the update cannot be used any more. $RESTORE_PROBLEM" \
        '  So nothing is put back, and the new version stays.' ;;
    *)
      say '  No: it cannot be found out whether somebody has already written something in the new version. So nothing is put' \
        '  back, and that version stays.' ;;
  esac
  quiet docker tag "${JOURNAL[new_app]}" "$PROJECT-app:latest"
  journal phase open || journal_close
  bring_up
  web_back
  if app_wait 120 && app_proves_itself "$WATCH_BEFORE"; then
    keep_good_settings
    update_result updated "${JOURNAL[commit]:-}"
    journal_close
    say 'It works now, with everything that was written.'
    return 0
  fi
  problem=$(start_problem)
  update_result not-started
  journal_close
  say '' "It does not work at the moment. $problem"
  app_problems "$started"
  keep_app_log "$started"
  [ -z "${SETTLING:-}" ] || return "$STAYS" # update_unfinished goes on with whatever is newest
  cure_for "$problem"
  fail 'Nothing was deleted: everything that was written is still there. ./writers-room status shows how things are.' \
    "${CURE[@]}" "$AGAIN" "If that does not help: $SEND_LOG"
}

# cure_for <problem>: puts into CURE what helps against it, if that is known.
CURE=()
cure_for() {
  CURE=()
  case "$1" in
    *'damaged on the disk'* | *'files may be damaged'*) CURE=("$DATA_ADVICE") ;;
    *'may be failing'*) CURE=('Copy the newest backup to your own computer now, then write to the company that the server is rented from.') ;;
    *disk*) CURE=("${ROOM_ADVICE[@]}") ;;
    *) ! disk_is_full || CURE=('The disk of this server is full. That alone can be the reason.' "${ROOM_ADVICE[@]}") ;;
  esac
}

# update_start_before: the data is in order, now the version from before, with the settings it had. Returns 1
# in any case: either the person has to read that the update was taken back, or the site is not running.
update_start_before() {
  local problem
  cure_for ''
  room_to_go_back
  if [ -s "$BEFORE_ENV" ]; then SITE_ENV=$BEFORE_ENV; fi
  if ! version_from_before; then
    say '' 'The version from before is not on this server any more.'
  elif bring_up db app && app_wait 600; then
    web_back || warn "$NO_WEB"
    journal_close
    quiet docker image rm "$PROJECT-app:before-update"
    rm -f "$OLD_ENV"
    bring_up
    SITE_ENV=''
    say '' 'The update was taken back. The site is running again, with the version from before.' \
      'Nothing is lost: everything that was written before the update is there.' ''
    if [ "$(last_update result)" = interrupted ]; then
      say 'The reason stands above. When that is put right, run ./writers-room update again.' "Details are in this file: $LOG"
    else
      say 'Please send this file to the person who looks after the program:' "  $LOG" \
        'There is nothing else for you to do. When there is a corrected version, run ./writers-room update again.'
    fi
    return 1
  else
    problem=$(start_problem)
    cure_for "$problem"
    say '' "The version from before does not start either. $problem"
    keep_app_log "$(date -d "${JOURNAL[when]}" +%s 2>/dev/null || echo 0)"
  fi
  SITE_ENV=''
  web_back # the page "Back in a moment" is there as long as the app is not, and no longer
  [ -n "${SETTLING:-}" ] || fail "$(as_before)" "${CURE[@]}" 'Try these, one after the other:' '  ./writers-room settings   starts it again with the settings that are in .env now' \
    '  ./writers-room update     goes on from here, with a newer version if there is one' \
    "  ./writers-room restore ${JOURNAL[backup]:+backups/${JOURNAL[backup]##*/}   }puts a backup in" "If none of them helps: $SEND_LOG"
  return 1 # update_unfinished goes on with whatever is newest
}

# version_from_before: from now on that is the one Docker Compose starts, and it gets what it was given. 1 = it is not on this
# server any more.
version_from_before() {
  if [ -s "$OLD_ENV" ]; then cp -p "$OLD_ENV" "$KEPT_ENV"; fi
  [ -n "${JOURNAL[old_app]}" ] && quiet docker tag "${JOURNAL[old_app]}" "$PROJECT-app:latest"
}

# update_settle: what the journal of a cut-off update asks for. 1 = the person has to read what was said,
# or the site does not run yet; then the journal is still there.
update_settle() {
  case "${JOURNAL[phase]}" in
    stopping)
      if ! put_back_running; then
        say "The version from before does not start. ${APP_PROBLEM:-}"
        return 1
      fi
      say 'The site is running again, with the version from before.' ;;
    switched)
      say 'It had got as far as starting the new version. Going on from there.'
      update_switch ;;
    going-back)
      say 'It had got as far as going back to the version from before. Going on from there.'
      [ -z "${JOURNAL[problem]:-}" ] || say "The new one had not started: ${JOURNAL[problem]}."
      update_go_back ;;
    gone-back)
      say 'Starting the version from before once more...'
      update_start_before ;;
    *) journal_close ;;
  esac
}

# update_finish <what to say> [<start of the new version>]: the new version runs; put everything else in order.
update_finish() {
  local text=$1 since=${2:-} began=$SECONDS times
  if [ "${JOURNAL[proven]:-}" = yes ]; then keep_image app "${JOURNAL[old_app]}"; fi
  journal_close
  times=$(crashed app)
  bring_up || warn "One of the parts around the app did not start. $(APP_PROBLEM='' && start_problem)" './writers-room status shows which one.'
  keep_good_settings
  rm -f "$OLD_ENV"
  folders_in_use
  backup_apply_settings
  clean_up
  if [ -n "$since" ] && ! app_stays_up $((began + WATCH_AFTER > SECONDS ? began + WATCH_AFTER - SECONDS : 1)); then times=1; fi
  times=${times:-$(crashed app)}
  if [ -n "$times" ]; then
    update_result unsteady
    keep_app_log "${since:-$(($(date +%s) - 900))}"
    fail 'The newest version is running, but the app has stopped by itself and was started again. That can happen again at any time.' \
      'Everything that was written is stored.' './writers-room status shows how things are.' "$SEND_LOG"
  fi
  update_result updated
  say '' "$text"
  [ -z "$since" ] || app_remarks "$since"
  backup_only_here
  address_remark
  lost_data_hint
  ! disk_is_full || say '' 'But the disk of this server is full now, and soon nothing can be stored any more.' "${ROOM_ADVICE[@]}"
  return 0
}

# ---- Small things ----

# image_name <db|caddy>: the name of the image that the production file asks for. (For a service that
# depends on others, Compose would list theirs as well.)
image_name() { compose config --images "$1" 2>/dev/null | head -n 1; }

# pin_images: let the names of the images mean the ones that are in use. An update that was not carried out may
# have fetched newer ones; nothing but an update, which makes a backup first, may change over to them.
pin_images() {
  local service id name
  for service in db caddy app; do
    id=$(inspect "$(container_of "$service")" '{{.Image}}')
    if [ "$service" = app ]; then
      name=$PROJECT-app:latest
      # After an update that was cut off, the container may be of the one that did not start.
      [ "${JOURNAL[phase]:-}" = open ] || id=${JOURNAL[old_app]:-$id}
    else
      name=$(image_name "$service")
    fi
    if [ -n "$id" ] && [ -n "$name" ] && [ "$id" != "$(image_id "$name")" ]; then quiet docker tag "$id" "$name"; fi
  done
}

# app_image: the version that is installed: the one in the app's container, or if there is none, the one that Compose would
# start.
app_image() {
  local id
  id=$(inspect "$(container_of app)" '{{.Image}}')
  printf '%s' "${id:-$(image_id "$PROJECT-app:latest")}"
}
# image_date: when the installed version was made (or, for older ones, when it was built here).
image_date() {
  docker_says image inspect --format '{{with .Config.Labels}}{{index . "org.opencontainers.image.created"}}{{end}}|{{.Created}}' "$(app_image)" | sed 's/^|//; s/|.*//'
}
image_commit() { docker_says image inspect --format '{{with .Config.Labels}}{{index . "org.opencontainers.image.revision"}}{{end}}' "$(app_image)"; }

# folder_is_installed: is the version in this folder the one that is installed? Yes also if it was
# tried and taken back: the version from before then runs with the files of this folder.
folder_is_installed() {
  [ "$(image_commit)" = "$(commit_here)" ] || {
    case "$(last_update result)" in went-back | interrupted) [ "$(last_update commit)" = "$(commit_here)" ] ;; *) false ;; esac
  }
}

# keep_image <service> <id>: keep it as <project>-<service>:previous. The one that was kept before goes.
keep_image() {
  local before
  before=$(image_id "$PROJECT-$1:previous")
  if [ -z "$2" ] || [ "$before" = "$2" ] || { [ "$1" = app ] && [ "$2" = "$NEW_APP" ]; }; then return 0; fi
  quiet docker tag "$2" "$PROJECT-$1:previous" || return 0
  [ -z "$before" ] || quiet docker image rm "$before" # Docker refuses if it is still in use
  return 0
}

# clean_up [everything [keep-new]]: remove what earlier versions of this project have left behind. The image
# that is running and the last good one before it have names and stay. The parts of the build that were used
# within the last day stay as well, so that the next one is quick.
clean_up() {
  local age='--filter until=24h'
  [ -z "${1:-}" ] || age=''
  if [ "${2:-}" != keep-new ]; then
    quiet docker image rm "$PROJECT-app:new"
    [ -s "$JOURNAL_FILE" ] || quiet docker image rm "$PROJECT-app:before-update"
  fi
  quiet docker image prune --force --filter "label=com.docker.compose.project=$PROJECT"
  # shellcheck disable=SC2086
  quiet docker builder prune --force --filter "description~=$BUILD_MARK" $age ||
    quiet docker builder prune --force --filter until=168h # an older buildx cannot tell whose they are
}

# app_log_file <container>: what the present version has said goes with its container. Kept for whoever looks into something.
app_log_file() {
  (umask 077 && docker logs --timestamps --tail 2000 "$1" >"$LOG_DIR/app-$(date '+%Y%m%d-%H%M%S').log" 2>&1)
}

# remember_environment <container>: write down what the present version was given and the new
# Compose file no longer gives, in case the version has to come back.
remember_environment() {
  local line name given
  if [ -z "$1" ]; then # its container was removed ("docker compose down"), so it can only come back with the new file
    if [ -s "$OLD_ENV" ]; then
      : # known from an update that was cut off
    elif [ -s "$KEPT_ENV" ]; then
      cp -p "$KEPT_ENV" "$OLD_ENV"
    elif [ -n "$(app_image)" ] && [ -z "$(image_commit)" ]; then
      # The versions before ./writers-room do not carry a commit. They were given the database as one address.
      (umask 077 && printf 'DATABASE_URL=%s\n' "$(quoted "postgres://writers_room:$(setting POSTGRES_PASSWORD)@db:5432/writers_room")" >"$OLD_ENV")
    fi
    [ ! -s "$OLD_ENV" ] || cp -p "$OLD_ENV" "$KEPT_ENV"
    return 0
  fi
  rm -f "$OLD_ENV"
  given=" $(sed -n '/^  app:/,/^  [a-z]/{/^    environment:/,/^    [a-z]/s/^      \([A-Z_][A-Z0-9_]*\):.*/\1/p}' "$PROD_FILE" | tr '\n' ' ') "
  given+="$(docker_says image inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$(inspect "$1" '{{.Image}}')" | sed 's/=.*//' | tr '\n' ' ') "
  (
    umask 077
    while IFS= read -r line; do
      name=${line%%=*}
      [[ $name =~ ^[A-Za-z_][A-Za-z0-9_]*$ && $given != *" $name "* ]] || continue
      printf '%s=%s\n' "$name" "$(quoted "${line#*=}")"
    done <<<"$(inspect "$1" '{{range .Config.Env}}{{println .}}{{end}}')" >"$OLD_ENV"
  )
}

# database_number: grows whenever anything is written to the database, whatever it is.
database_number() { ask_database writers_room 'select pg_snapshot_xmax(pg_current_snapshot())'; }

# journal <name> <value>...: remember these, safely on the disk before the next step begins.
declare -A JOURNAL=()
journal() {
  while [ $# -ge 2 ]; do
    JOURNAL[$1]=$2
    shift 2
  done
  note "journal: phase ${JOURNAL[phase]:-}"
  _journal || { use_spare && _journal; }
}
_journal() {
  local name
  (
    umask 077
    for name in "${!JOURNAL[@]}"; do printf '%s=%s\n' "$name" "${JOURNAL[$name]}" || exit 1; done >"$JOURNAL_FILE.new"
  ) 2>/dev/null && sync "$JOURNAL_FILE.new" && mv "$JOURNAL_FILE.new" "$JOURNAL_FILE" && sync "$STATE"
}

# journal_load: true if an update was cut off; JOURNAL then says where.
journal_load() {
  local name value
  JOURNAL=()
  [ -s "$JOURNAL_FILE" ] || return 1
  while IFS='=' read -r name value; do [ -z "$name" ] || JOURNAL[$name]=$value; done <"$JOURNAL_FILE"
}

journal_close() {
  JOURNAL=()
  [ ! -e "$JOURNAL_FILE" ] || { rm -f "$JOURNAL_FILE" && sync "$STATE"; }
}

# update_result <result> [<commit>]: for "status", and so that the same broken version is not tried again and again.
#   updated       the new version runs
#   unsteady      it runs, but has stopped by itself
#   went-back     it had everything it needs and did not start, so the one from before runs
#   interrupted   something else was in the way (the disk, a port, a setting), so the one from before runs
#   not-built, no-backup, not-started
update_result() {
  _result_line() { printf 'when=%s\nresult=%s\ncommit=%s\nlog=%s\n' "$(date '+%F %T %z')" "$1" "${2:-$(commit_here)}" "$LOG" 2>/dev/null >"$LAST_UPDATE.new"; }
  { _result_line "$@" || { use_spare && _result_line "$@"; }; } && mv "$LAST_UPDATE.new" "$LAST_UPDATE"
}
last_update() { sed -n "s/^$1=//p" "$LAST_UPDATE" 2>/dev/null; }
