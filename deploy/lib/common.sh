# shellcheck shell=bash
# What every ./writers-room command shares: talking to the person at the keyboard, questions to Docker,
# Docker Compose with the production file, the log, the lock, looking at the site as a visitor sees it,
# and taking the app away from visitors and back.
#
# Sourced by ./writers-room, which sets ROOT first. Needs only what an Ubuntu server has anyway:
# bash, git, docker, and the basic tools (coreutils, util-linux, sed, awk, grep).
# There is no "set -e" anywhere: every step looks at its own result, so that a failure always ends
# in a sentence and never in silence.

ENV_FILE="$ROOT/.env"
PROD_FILE="$ROOT/docker-compose.prod.yml"
LOG_DIR="$ROOT/logs"          # one file per run, for the details
STATE="$ROOT/.writers-room"   # what the commands remember between runs; holds copies of settings
SPARE="$STATE/spare"          # room set aside for the moment when the disk is full, see use_spare
LOG=''                        # the log file of this run, once start_log has been called
GO_ON='./writers-room status' # what to type after a run that had to stop in the middle
# These variables are for the automatic tests.
DOCKER_LIMIT=${WRITERS_ROOM_DOCKER_LIMIT:-120} # seconds that Docker may be away, for example while it is renewed
ANSWER_LIMIT=${WRITERS_ROOM_ANSWER_LIMIT:-900} # seconds that a question waits for an answer
WATCH_BEFORE=${WRITERS_ROOM_WATCH_BEFORE:-30}  # seconds that a new version must have run before visitors are let in
WATCH_AFTER=${WRITERS_ROOM_WATCH_AFTER:-60}    # seconds that it is watched afterwards

# ---- Talking to the person ----

# say <text>...: one line each, on the screen and in the log.
say() {
  local line
  for line in "$@"; do
    printf '%s\n' "$line" 2>/dev/null || { use_spare && printf '%s\n' "$line" 2>/dev/null; }
    note "$line"
  done
}

# warn <text>...: something the person should know, but the work goes on.
warn() {
  local first=1 line
  for line in "$@"; do
    if [ "$first" = 1 ]; then say "Please note: $line"; first=0; else say "  $line"; fi
  done
}

# note <text>: a line for the log only.
note() {
  [ -n "$LOG" ] || return 0
  _note() { printf '%s  %s\n' "$(date '+%H:%M:%S')" "$*" 2>/dev/null >>"$LOG"; }
  _note "$@" || { use_spare && _note "$@"; } || return 0
}

# fail <what went wrong> [<what to do next>...]: say it, name the log, stop with status 1.
fail() {
  say '' "$@"
  disk_remark "$*"
  [ -z "$LOG" ] || say "Details are in this file: $LOG"
  exit 1
}

# read_answer: a line from the keyboard, in ANSWER. Not for ever: the window may be on a laptop that went to sleep,
# and as long as the question is open no other command can work (see take_lock_or_stop).
ANSWER=''
SO_FAR='Nothing has been changed there yet.' # what somebody hears about this question in another window
read_answer() {
  local result
  [ "${WRITERS_ROOM_LOCKED:-}" != "$ROOT" ] || printf '%s %s %s\n' "$$" "$(date +%s)" "$SO_FAR" 2>/dev/null >"$STATE/lock.waits"
  ANSWER=''
  read -r -t "$ANSWER_LIMIT" ANSWER
  result=$?
  [ "${WRITERS_ROOM_LOCKED:-}" != "$ROOT" ] || rm -f "$STATE/lock.waits"
  [ "$result" = 0 ] || printf '\n'
  [ "$result" -le 128 ] || say "No answer came for $((ANSWER_LIMIT / 60)) minutes."
}

# ask_yes <question>: true only if the person types yes. Without anybody there the answer is no.
# ASSUME_YES=1 (the option --yes) answers yes.
ask_yes() {
  if [ "${ASSUME_YES:-}" = 1 ]; then say "$1 yes (because of --yes)"; return 0; fi
  printf '%s Type yes or no: ' "$1"
  read_answer
  note "$1 answer: $ANSWER"
  case "$ANSWER" in y | Y | yes | Yes | YES) return 0 ;; *) return 1 ;; esac
}

# ---- The log ----

# start_log <name>: start logs/<name>-<date>-<time>.log and remove logs older than 90 days.
start_log() {
  local again=''
  while :; do
    LOG="$LOG_DIR/$1-$(date '+%Y%m%d-%H%M%S').log"
    if { mkdir -p "$LOG_DIR" && chmod 700 "$LOG_DIR" && printf '%s  ./writers-room %s\n' "$(date '+%F %T %Z')" "$1" >"$LOG"; } 2>/dev/null; then break; fi
    LOG=''
    if [ -n "$again" ] || ! use_spare; then fail "Nothing can be written into $LOG_DIR. Is the disk full? Look with: df -h /" "${ROOM_ADVICE[@]}"; fi
    again=1
  done
  find "$LOG_DIR" -maxdepth 1 -name '*.log' -type f -mtime +90 -delete 2>/dev/null
  return 0
}

# quiet <command>...: run it with everything it prints going to the log. Returns its status.
quiet() {
  note "\$ $*"
  "$@" 2>&1 </dev/null | keep_lines
  return "${PIPESTATUS[0]}"
}

# keep_lines: writes what a program says to the log, and never stops reading, not even when the disk is full: that would
# end the program in the middle of its work.
keep_lines() { without_remarks >>"${LOG:-/dev/null}"; }
# without_remarks: leaves out what Compose says about "$" in .env. It can contain a piece of a password.
without_remarks() {
  local line
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in *'variable is not set. Defaulting'*) ;; *) printf '%s\n' "$line" 2>/dev/null ;; esac
  done
}

# log_mark, log_since: what was written to the log since the mark.
log_mark() { LOG_MARK=$(wc -c <"${LOG:-/dev/null}"); }
log_since() { tail -c "+$((${LOG_MARK:-0} + 1))" "${LOG:-/dev/null}"; }

# ---- Room on the disk ----

ROOM_ADVICE=('This makes room; it removes what is left of building earlier versions, nothing that is in use: docker builder prune -af'
  'This shows how much room the backups and the logs take: du -sh backups logs')

# free_mb: free megabytes where Docker keeps its things or where this folder is, whichever is less.
free_mb() {
  local folder
  folder=$(docker info --format '{{.DockerRootDir}}' 2>/dev/null)
  [ -d "$folder" ] || folder=/
  df --output=avail -B 1000000 "$folder" "$ROOT" 2>/dev/null | tail -n +2 | sort -n | head -n 1 | tr -d ' '
}
disk_is_full() { [ "$(free_mb)" -lt 100 ] 2>/dev/null; }

# disk_remark <what has been said>: with a full disk every part fails in a way of its own, and hardly any names the reason.
# So this does, unless it has been said.
disk_remark() {
  case "$1" in *"${ROOM_ADVICE[0]}"*) return ;; esac
  disk_is_full || return
  case "$1" in *'disk of this server is full'*) ;; *) say 'The disk of this server is full. That alone can be the reason.' ;; esac
  say "${ROOM_ADVICE[@]}"
}

# keep_spare, use_spare: 50 MB are set aside while all is well. When nothing can be written any more they are given up, so
# that the work under way can be ended in good order and can say what happened.
keep_spare() { [ -s "$SPARE" ] || [ "$(free_mb)" -lt 1000 ] || fallocate -l 50M "$SPARE" 2>/dev/null; }
use_spare() { [ -s "$SPARE" ] && rm -f "$SPARE" && sync "$STATE" 2>/dev/null; }
# room_to_go_back: the same before the site is brought back, if there is no room at all: starting a container needs a little.
room_to_go_back() { [ "$(free_mb)" -ge 50 ] || use_spare; }

# ---- Questions to Docker ----

# What a program says when Docker goes away while it is at work, and what a step can then find when it is repeated.
DOCKER_AWAY='onnect to the Docker daemon|onnect to the docker API|error during connect|EOF|connection reset|broken pipe|context canceled|shutting down'
DOCKER_CONFUSED='has no healthcheck configured|already in use by container|No such container|is not running'
# A port can stay taken for a moment after the container that had it is gone.
PORT_TAKEN='address already in use|port is already allocated'

# docker_says <docker command>...: prints what Docker answers. 0 = an answer, 1 = there is no such thing. "No answer" must
# never be taken for "there is none", or an existing site would be treated like a new one. So as long as Docker does not
# answer it is asked again, and if it stays silent the whole run ends here, also from inside $(...).
docker_says() {
  local out problem until=$((SECONDS + DOCKER_LIMIT))
  while :; do
    if out=$(docker "$@" 2>/dev/null); then [ -z "$out" ] || printf '%s\n' "$out"; return 0; fi
    problem=$(docker "$@" 2>&1 >/dev/null)
    if [[ ! $problem =~ $DOCKER_AWAY ]]; then # "docker.sock: no such file" is no answer either
      case "$problem" in *[Nn]'o such '* | *'template: '* | *'value is empty'*) return 1 ;; esac
    fi
    note "no answer to \"docker $1 $2\": $problem"
    if [ "$SECONDS" -ge "$until" ]; then
      kill -USR1 "$MAIN"
      exit 1
    fi
    sleep 1
  done
}

# listen_for_silence: what MAIN, the process that does the work, does then.
listen_for_silence() {
  MAIN=$BASHPID
  end_on docker_silent USR1
}
docker_silent() {
  trap '' USR1
  fail 'Docker, the program that runs the site, does not answer any more, so this was stopped here.' \
    'Start it with: systemctl restart docker' "Then type: $GO_ON"
}

# end_on <command> <signal>...: what this process does when the signal comes; it ends with that. The bracket is for Bash 5.2,
# which Ubuntu 24.04 has. A signal that comes during the first $(...) of a line is only dealt with while the next one of that
# line is being read. Bash then still waits for a ")", would call the command a syntax error, and go on with an empty answer.
end_on() {
  # shellcheck disable=SC2064
  trap "$1; exit \$?"$'\n)' "${@:2}"
}

# docker_is_back: wait until Docker answers. ("docker info" is no good for this: up to version 25 it also succeeds without
# an answer when it is asked for a certain part.)
docker_is_back() { docker_says version --format '{{.Server.Version}}' >/dev/null; }

# steady <command>...: like quiet, for steps that can simply be done again. If Docker went away in the middle of it, for
# example because Ubuntu has just renewed it, wait until it is back and repeat the step. Also if a port is taken.
steady() {
  local result
  for _ in 1 2 3; do
    log_mark
    quiet "$@"
    result=$?
    [ "$result" != 0 ] || return 0
    [[ $(log_since) =~ $DOCKER_AWAY|$DOCKER_CONFUSED|$PORT_TAKEN ]] || return "$result"
    note 'Docker could not finish this step. Once more.'
    docker_is_back
    sleep 2 # what was running comes back by itself
    clear_half_made
  done
  return "$result"
}

# clear_half_made: removes containers that were made but have never run. One next to another one of the same service is what
# an interrupted replacement leaves behind; Compose would then look at the wrong one. And one that could not be started
# because a port was taken comes up without any network the next time, see mend_network.
clear_half_made() {
  local state service id
  while read -r state service id; do
    [ "$state" = created ] || continue
    if [ "$(container_of "$service")" != "$id" ] || [ -n "$(inspect "$id" '{{.State.Error}}')" ]; then quiet docker rm "$id"; fi
  done <<<"$(docker_says ps -a --filter "label=com.docker.compose.project=$(project_name)" --filter label=com.docker.compose.oneoff=False \
    --format '{{.State}} {{.Label "com.docker.compose.service"}} {{.ID}}')"
}

# ---- Docker Compose, always with the production file ----

# compose <arguments>... (WRITERS_ROOM_EXTRA_FILE adds a second file: for the automatic tests only.)
SITE_ENV=''  # a settings file to use instead of .env
MORE_FILE='' # a further Compose file, for one question: see app_accepts_settings and look_at_parts
compose() {
  docker compose --project-directory "$ROOT" --project-name "$(project_name)" -f "$PROD_FILE" \
    ${WRITERS_ROOM_EXTRA_FILE:+-f "$WRITERS_ROOM_EXTRA_FILE"} ${MORE_FILE:+-f "$MORE_FILE"} ${SITE_ENV:+--env-file "$SITE_ENV"} "$@"
}

# lost_network <container>: does it run without any network? Docker 29.4 starts a container like that, and says nothing, if an
# earlier start has failed because its port was taken. It never gets one, whatever becomes of the port.
lost_network() { [ "$(inspect "$1" '{{.State.Running}} {{len .NetworkSettings.Networks}}')" = 'true 0' ]; }
# mend_network <service>...: a new container does.
mend_network() {
  local service id lost=()
  for service in "$@"; do
    id=$(container_of "$service")
    if lost_network "$id"; then quiet docker rm -f "$id" && lost+=("$service"); fi
  done
  [ ${#lost[@]} -eq 0 ] || steady compose up -d --no-build --pull never "${lost[@]}"
}

# bring_up [<service>...]: start these parts as the Compose file and .env say, or all of them. Returns 1 if Docker cannot.
bring_up() {
  local service id
  steady compose up -d --no-build --pull never "$@" || return 1
  [ $# -gt 0 ] || { mapfile -t services < <(compose config --services 2>/dev/null) && set -- "${services[@]}"; }
  for service in "$@"; do
    id=$(container_of "$service")
    case "$(inspect "$id" '{{.State.Status}} {{.State.Running}}')" in
      '') ;;
      *' false') steady docker start "$id" ;; # after a full disk Compose can take a stopped container for a running one
      restarting*) steady docker restart "$id" ;; # Docker would wait up to a minute before it tries again
    esac
  done
  mend_network "$@"
}

# db_wait <seconds>: wait until the database can be asked. Returns 1 if that does not happen; DB_PROBLEM says why.
DB_PROBLEM=''
db_wait() {
  local id out until=$((SECONDS + $1)) began=$SECONDS
  while :; do
    id=$(container_of db)
    [ "$(state_of db)" != healthy ] || return 0
    [ "$SECONDS" -lt "$until" ] || break
    if [ $((SECONDS - began)) -ge 15 ]; then # a database that is damaged ends at once, again and again
      case "$(inspect "$id" '{{.State.Status}} {{gt .RestartCount 2}}')" in '' | 'restarting true') break ;; esac
    fi
    sleep 1
  done
  out=$(docker logs --tail 60 "$id" 2>&1)
  note "---- the database says:"
  printf '%s\n' "$out" | keep_lines
  case "$out" in
    *'No space left'* | *'no space left'*) DB_PROBLEM='The disk of this server is full.' ;;
    *) DB_PROBLEM=$(APP_PROBLEM='Its files may be damaged.' && start_problem) ;;
  esac
  return 1
}

# docker_exec <seconds> <arguments of docker exec>...: never without a limit. If the container stops or starts at that very
# moment, there may be no answer at all, ever (seen with Docker 25.0.5).
docker_exec() { timeout --foreground -k 5 "$1" docker exec "${@:2}"; }

# inside <container> <command>...: what the command prints in there, if it ends well. Docker writes complaints of its own,
# such as "cannot exec in a stopped container", to the same place.
inside() {
  local out
  out=$(docker_exec 60 "$@" 2>/dev/null) && printf '%s\n' "$out"
}

# ask_database <database> <question>: the answer, or nothing if it cannot be asked.
ask_database() { inside "$(container_of db)" psql -U writers_room -d "$1" -XtAc "$2"; }
# ask_server <question>: the same if it is not about the data of the site. See find_admin in deploy/backup/lib.sh.
ask_server() { ask_database postgres "$1" || ask_database template1 "$1"; }

# data_state: Docker calls the database healthy as soon as it listens. With damage in the lists that it needs first, nobody
# gets to the data of the site all the same. Prints
#   open     they can be reached
#   shut     they cannot, but the database can still take in a backup next to them
#   broken   nobody gets in, or the whole database stops for a moment whenever somebody asks for them
# or nothing, if the database is not running or does not say anything.
data_state() {
  local out code silent=0
  for _ in 1 2 3 4 5 6; do
    [ "$(state_of db)" = healthy ] || return
    out=$(docker_exec 30 "$(container_of db)" psql -U writers_room -d writers_room -XtAc 'select 1' 2>&1)
    code=$?
    case "$code $out" in
      '0 '*) printf open; return ;;
      124* | 137*) [ $((silent += 1)) -lt 2 ] || return ;; # nothing in time
      *PANIC:*'critical system index'*) break ;;
      *'closed the connection'* | *'terminating connection'* | *'in recovery mode'* | *'starting up'* | *'shutting down'* | \
        *'not yet accepting connections'*) ;; # the same again?
      *)
        if [ "$(ask_server 'select 1')" = 1 ]; then
          # Asked once more: the first answer may have come from a moment that is over.
          if [ "$(ask_database writers_room 'select 1')" = 1 ]; then printf open; else printf shut; fi
          return
        fi ;;
    esac
    sleep 5
  done
  printf broken
}
# data_damaged <problem>: does it come from damage in the database? It does if that says so, and also if parts of the database
# have crashed several times in the last minutes. (Signal 9 is not a crash: the server has run out of memory.)
data_damaged() {
  case "$1" in
    *'damaged on the disk'* | *'files may be damaged'*) ;;
    *'stopped or restarted in the middle'*)
      [ "$(docker logs --since 10m "$(container_of db)" 2>&1 | grep -cE 'was terminated by signal (6|7|11)([^0-9]|$)')" -ge 3 ] ;;
    *) return 1 ;;
  esac
}
DATA_ILL='Most likely a part of the database is damaged on the disk.'
DATA_ADVICE='What can be done is in docs/runbooks/backups.md, under "The database does not start".'

# need_docker: stop with an explanation if Docker cannot be used.
need_docker() {
  command -v docker >/dev/null 2>&1 || fail 'Docker is not installed on this computer.' \
    'These commands run on the server. Connect to it first (ssh), then try again.'
  docker compose version >/dev/null 2>&1 || fail 'The "docker compose" part of Docker is missing on this server.' \
    'Install it with: apt update && apt install docker-compose-plugin'
  docker info >/dev/null 2>&1 || fail 'Docker does not answer.' \
    'Either it is not running (start it with: systemctl start docker),' \
    'or this user is not allowed to use it (sign in as root).'
  local engine plugin
  engine=$(docker version --format '{{.Server.Version}}' 2>/dev/null)
  plugin=$(docker compose version --short 2>/dev/null)
  if ! newer_than 25.0.3 "$engine" || ! newer_than 2.28 "$plugin"; then
    fail "Docker on this server is too old (Docker $engine, Compose ${plugin#v}). At least 25.0.3 and 2.28 are needed." \
      'Bring it up to date with: apt update && apt upgrade' 'The site is away for a moment while Docker restarts. Then try again.'
  fi
  use_running_name
  PROJECT=$(project_name)
}

# newer_than <version> <version found>: true if what was found is at least that. An unreadable one passes.
newer_than() {
  [[ ${2#v} =~ ^[0-9]+\.[0-9]+ ]] || return 0
  [ "$(printf '%s\n' "$1" "${2#v}" | sort -V | head -n 1)" = "$1" ]
}

# read_settings: fills SETTINGS with NAME -> value, exactly as Docker Compose understands .env.
# Returns 1 if .env cannot be read; SETTINGS_PROBLEM then says why, without quoting any value.
declare -A SETTINGS=()
SETTINGS_PROBLEM=''
read_settings() {
  local out line
  SETTINGS=() SETTINGS_PROBLEM=''
  if [ ! -f "$ENV_FILE" ]; then SETTINGS_PROBLEM="There is no settings file $ENV_FILE yet."; return 1; fi
  if ! out=$(printf 'services: {}\n' | env -i HOME="${HOME:-/root}" PATH="$PATH" \
    docker compose -f - --project-directory "$ROOT" --env-file "$ENV_FILE" config --environment 2>&1); then
    line=$(printf '%s\n' "$out" | sed -n 's/.*\.env: line \([0-9][0-9]*\):.*/\1/p' | head -n 1)
    SETTINGS_PROBLEM="The settings file $ENV_FILE cannot be read${line:+: there is a mistake in or just before line $line}."
    note "Compose about .env: $(printf '%s\n' "$out" | tail -n 1 | sed "s/[\"'\`].*/.../")" # what stands in quotes may be a secret
    return 1
  fi
  while IFS= read -r line; do
    case "$line" in
      time=*level=* | HOME=* | PATH=* | PWD=* | DOCKER_CLI_* | COMPOSE_PROJECT_NAME=*) ;;
      [A-Za-z_]*=*)
        SETTINGS["${line%%=*}"]=${line#*=}
        unset "${line%%=*}" # what somebody once typed into this terminal must not win over .env
        ;;
    esac
  done <<<"$out"
  return 0
}

# settings_or_stop: read_settings, or say what is wrong with .env and stop.
settings_or_stop() {
  read_settings && return 0
  if [ -f "$ENV_FILE" ]; then fail "$SETTINGS_PROBLEM" 'Nothing was changed. Correct it with: nano .env'; fi
  fail "$SETTINGS_PROBLEM" 'Make one from the example and fill it in: cp .env.example .env && nano .env' 'docs/runbooks/deploy.md goes through the lines.'
}

# setting <NAME> [<value if missing or empty>]: one value out of .env. Call read_settings first.
setting() { printf '%s' "${SETTINGS[$1]:-${2:-}}"; }

# project_name: the name Docker knows this installation by.
project_name() { printf '%s' "${COMPOSE_PROJECT_NAME:-$(written_name)}"; }

# written_name: the name in .env, or else the one in the production file.
written_name() {
  local name
  name=$(sed -n "s/^[[:space:]]*COMPOSE_PROJECT_NAME[[:space:]]*=[[:space:]]*[\"']\{0,1\}\([A-Za-z0-9_-]*\).*/\1/p" "$ENV_FILE" 2>/dev/null | tail -n 1)
  [ -n "$name" ] || name=$(sed -n 's/^name:[[:space:]]*//p' "$PROD_FILE" | head -n 1)
  printf '%s' "${name:-writers-room}"
}

# use_running_name: older versions took the name of the folder. If the site was started from this very
# folder under another name than the written one, every command means that one. (The web server tells:
# only one can have the ports.) An update writes the name into .env, see find_installation.
use_running_name() {
  local name
  name=$(started_here --filter label=com.docker.compose.service=caddy)
  if [ -n "$name" ] && [ "$name" = "${name//$'\n'/}" ] && [ "$name" != "$(project_name)" ]; then export COMPOSE_PROJECT_NAME="$name"; fi
}

# started_here [<option for "docker ps">...]: the names of the projects that were started from this folder.
started_here() {
  docker_says ps "$@" --filter "label=com.docker.compose.project.working_dir=$ROOT" --format '{{.Label "com.docker.compose.project"}}' | sort -u
}

# container_of <service>: the id of its container (running or not); empty if there is none. Containers of
# "compose run" do not count. If an interrupted replacement has left two, the running one counts, and one that was
# never started comes last.
container_of() {
  docker_says ps -a --filter "label=com.docker.compose.project=$(project_name)" --filter "label=com.docker.compose.service=$1" \
    --filter label=com.docker.compose.oneoff=False --format '{{.State}} {{.ID}}' |
    awk '{ rank = $1 == "running" ? 1 : $1 == "restarting" ? 2 : $1 == "created" ? 4 : 3 } !best || rank < best { best = rank; id = $2 } END { if (best) print id }'
}

# inspect <container> <format>: one line about it; empty if it is not there.
inspect() { [ -z "$1" ] || docker_says inspect --format "$2" "$1"; }
is_running() { [ "$(inspect "$1" '{{.State.Running}}')" = true ]; }
# given <container> <NAME>: the value of a variable it was started with.
given() { inspect "$1" '{{range .Config.Env}}{{println .}}{{end}}' | sed -n "s/^$2=//p" | head -n 1; }

# state_of <service>: healthy, starting, unhealthy, running (no health check), restarting, exited, ... or missing.
state_of() {
  local state
  state=$(inspect "$(container_of "$1")" '{{if and .State.Running .State.Health (not .State.Restarting)}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}')
  printf '%s' "${state:-missing}"
}
# state_now <service>: the same, but the app is asked itself. Docker looks only now and then, so "unhealthy" can have been
# over for half a minute, and "starting" since the app has come up.
state_now() {
  local state
  state=$(state_of "$1")
  case "$1 $state" in 'app starting' | 'app unhealthy') [ "$(app_answers /api/health)" != 200 ] || state=healthy ;; esac
  printf '%s' "$state"
}

# crashed <service>: has it stopped by itself within the last quarter of an hour? Docker starts it again, so its state
# alone would look fine. Prints how often that has happened.
crashed() {
  local times since
  read -r times since <<<"$(inspect "$(container_of "$1")" '{{.RestartCount}} {{.State.StartedAt}}')"
  [ "${times:-0}" -gt 0 ] && [ $(($(date +%s) - $(date -d "$since" +%s 2>/dev/null || echo 0))) -lt 900 ] && printf '%s' "$times"
}

# taken_port: which port Docker could not get since the last log_mark. The number follows on the address, which on a server
# with IPv6 is "::" about every second time. One of Docker's complaints has no number at all.
taken_port() {
  local port
  port=$(log_since | sed -n 's/.*\(Bind for\|bind host port for\|bind host port\|listen tcp[46]\{0,1\}\) \(0\.0\.0\.0\|\[::\]\|::\|\):\([0-9][0-9]*\).*/\3/p' | head -n 1)
  printf '%s' "${port:-$(setting HTTP_PORT 80) or $(setting HTTPS_PORT 443)}"
}

# start_problem: why a start since the last log_mark has failed, in one sentence.
start_problem() {
  case "$(log_since)" in
    *'port is already allocated'* | *'address already in use'*)
      printf 'Another program on this server uses port %s already. Stop that one, or set HTTP_PORT and HTTPS_PORT in .env.' "$(taken_port)" ;;
    *'no space left'*) printf 'The disk of this server is full.' ;;
    *) if disk_is_full; then printf 'The disk of this server is full.'; else printf '%s' "${APP_PROBLEM:-Docker could not start every part.}"; fi ;;
  esac
}

# ---- Only one command at a time ----

# take_lock <what>: true if this run may change the site now. The lock ends by itself with the last
# program of this run, also after a crash or a power failure.
take_lock() {
  mkdir -p "$STATE" 2>/dev/null && chmod 700 "$STATE" 2>/dev/null
  if [ "${WRITERS_ROOM_LOCKED:-}" != "$ROOT" ]; then
    exec 9>>"$STATE/lock" || fail "The folder $STATE cannot be written to. Is the disk full? Look with: df -h /"
  fi
  flock -n 9 || return 1
  export WRITERS_ROOM_LOCKED="$ROOT"
  printf '%s\n' "$1" 2>/dev/null >"$STATE/lock.what"
  rm -f "$STATE/lock.waits"
  keep_spare
  return 0
}
at_work() { cat "$STATE/lock.what" 2>/dev/null; }

# take_lock_or_stop <what>: the same, but explains and stops when another command is at work.
take_lock_or_stop() {
  while ! take_lock "$1"; do
    end_question || fail "Another ./writers-room command is at work right now: $(at_work)." \
      'Nothing was changed. Wait until it has finished, then try again.'
  done
}

# end_question: if the other command only waits for an answer, in a window that may be lost, offer to end it. 1 = it
# is at work.
end_question() {
  local pid since so_far
  read -r pid since so_far 2>/dev/null <"$STATE/lock.waits" && kill -0 "$pid" 2>/dev/null || return 1
  say "In another window ./writers-room $(at_work) has been waiting for an answer since $(date -d "@$since" '+%H:%M %Z')."
  ask_yes "End that one and go on here? (${so_far:-$SO_FAR})" ||
    fail 'Nothing was changed. Answer the question in the other window, or close that window.'
  kill -TERM "$pid" 2>/dev/null
  for _ in $(seq 1 40); do kill -0 "$pid" 2>/dev/null || return 0; sleep 1; done
  return 1
}

# ---- Work that must not stop half way ----

# run_protected <function> [arguments]: runs a function of these files so that a closed window, a
# lost connection or Ctrl-C cannot stop it. What it says is shown here and kept in $STATE/said, its
# result in $STATE/result, so that a second window can follow it too (see update_lock). Returns the
# function's result. The function cannot ask questions: ask before.
CUT_OFF='' # what to say if somebody or something has killed it
run_protected() {
  local worker result
  : >"$STATE/said"
  rm -f "$STATE/result"
  set -m # gives the job its own process group, out of reach of this window's Ctrl-C and hang-up
  (
    trap '' HUP INT QUIT TERM
    end_on "_result \$? $1" EXIT # also when "fail" ends it
    listen_for_silence
    set +m
    "$@"
  ) </dev/null >>"$STATE/said" 2>&1 &
  worker=$!
  set +m
  printf '%s\n' "$worker" >"$STATE/worker"
  follow "$worker"
  { wait "$worker"; result=$?; } 2>/dev/null # bash would report a killed program in words of its own
  rm -f "$STATE/worker"
  [ "$result" -le 128 ] || say '' "${CUT_OFF:-That was cut off. See how things are with: ./writers-room status}"
  return "$result"
}
_result() {
  printf '%s %s\n' "$@" 2>/dev/null >"$STATE/result" || { use_spare && printf '%s %s\n' "$@" >"$STATE/result"; }
  rm -f "$STATE/worker"
  return "$1"
}

# follow <process id>: show what the protected work says until it ends.
follow() {
  trap 'printf "\n%s\n%s\n" "The work goes on by itself; closing this window does not stop it." \
    "To see how it is going: cd $ROOT && ./writers-room status"; exit 130' INT
  tail -n +1 -f --pid="$1" "$STATE/said" 9>&- # the lock is not its business
  trap - INT
}

# ---- What visitors see ----

# visit <path> <what the browser wants>: asks the web server like a visitor and prints the status of the answer (200, 503,
# ...), 000 if there is none, nocert if the web server has no certificate for the address, or nothing if it cannot be
# asked from here: the address is not a name, or Docker cannot start anything new because the disk is full.
visit() {
  local id since network address image domain host port scheme=https out way
  id=$(container_of caddy)
  since=$(inspect "$id" '{{.State.Status}} {{.State.StartedAt}}')
  if [[ $since != running\ * ]] || lost_network "$id"; then printf 000; return; fi # nor while Docker starts it again and again
  domain=$(given "$id" DOMAIN)
  domain=${domain%%[, ]*}
  case "$domain" in http://*) scheme=http ;; esac
  domain=${domain#http://} domain=${domain#https://} domain=${domain%%/*} host=${domain%%:*} port=${domain#"${domain%%:*}"}
  if [ "$port" = :80 ]; then scheme=http; fi
  if [[ $host =~ ^[0-9.]+$ ]]; then return; fi
  # Asked from a container of its own, for which the address leads straight to the web server.
  read -r network address image <<<"$(inspect "$id" '{{range $name, $n := .NetworkSettings.Networks}}{{$name}} {{$n.IPAddress}}{{end}} {{.Image}}')"
  if [ "${host:-localhost}" = localhost ]; then way=(--network "container:$id"); else way=(--network "$network" --add-host "$host:$address"); fi
  out=$(timeout 20 docker run --rm "${way[@]}" --entrypoint wget "$image" -S -O /dev/null -T 8 --no-check-certificate \
    --header "Accept: $2" "$scheme://${host:-localhost}$port$1" 2>&1)
  if [ $? = 125 ]; then # Docker cannot start anything, or the web server has stopped at this very moment
    [ "$(inspect "$id" '{{.State.Status}} {{.State.StartedAt}}')" = "$since" ] || printf 000
    return
  fi
  case "$out" in
    *HTTP/1.[01]' '[1-5]*) out=${out#*HTTP/1.[01] } && printf '%s' "${out:0:3}" ;;
    *'alert internal error'*) printf nocert ;;
    *) printf 000 ;;
  esac
}

# site_state: what they get at this moment.
#   works     the app answers and says that it is well
#   ill       the app answers and says that something is wrong
#   away      the web server answers, the app does not: the page "back in a moment"
#   nocert    the web server has no certificate for this address
#   down      no answer at all
site_state() {
  case "$(visit / text/html)" in
    [1-4]??) case "$(visit /api/health '*/*')" in 5??) printf ill ;; *) printf works ;; esac ;;
    5??) printf away ;;
    nocert) printf nocert ;;
    '') if app_looks_well; then printf works; else printf away; fi ;;
    *) printf down ;;
  esac
}
# site_is_up: can people work? A certificate that is missing is nothing a new version or a backup could change.
site_is_up() { case "$(site_state)" in works | ill) ;; nocert) app_looks_well ;; *) return 1 ;; esac; }
# app_looks_well: as far as can be told without a visit (running = a container without a health check).
app_looks_well() { case "$(state_now app)" in healthy | running) ;; *) return 1 ;; esac; }
# site_comes_up <seconds> [well]: the same, with a little patience. With "well" the app must not complain about anything.
site_comes_up() {
  local until=$((SECONDS + $1))
  until site_is_up && { [ "${2:-}" != well ] || [ "$(site_state)" != ill ]; }; do
    [ "$SECONDS" -lt "$until" ] || return 1
    sleep 2
  done
}

# ---- Taking the app away from visitors and bringing it back ----

# The web server uses the files in deploy, or, if there is a mistake in them, the last ones without (docker-compose.prod.yml
# does the same when it starts).
WEB_RELOAD='use() { WEB_FILES=$1 caddy reload --config "$1/Caddyfile" --adapter caddyfile; }
  good=/config/writers-room
  if use /etc/caddy; then mkdir -p $good && cp /etc/caddy/Caddyfile /etc/caddy/away.html $good/ || true
  else [ -s $good/Caddyfile ] && use $good; fi'

# web_load [<address>]: give the web server its settings again, with this address for the app.
web_load() {
  local id
  for _ in 1 2 3 4 5; do
    id=$(container_of caddy)
    [ -n "$id" ] && is_running "$id" || return 1
    quiet docker_exec 60 ${1:+-e "APP_ADDRESS=$1"} "$id" sh -c "$WEB_RELOAD" && return 0
    sleep 1 # it may have been started just now
  done
  return 1
}

# web_mark: the web server as it runs now. Whenever it is started anew it shows the app again, whatever it did before.
web_mark() { inspect "$(container_of caddy)" '{{.Id}} {{.State.StartedAt}}'; }

# web_away: visitors see the "back in a moment" page, and everybody's live connection is closed, so
# that nothing new can be typed into the app while it stores what it has. As long as web_mark says the same as WEB_AWAY,
# nobody has come in since.
WEB_AWAY=''
web_away() {
  local mark
  WEB_AWAY='' mark=$(web_mark)
  web_load 127.0.0.1:9 && WEB_AWAY=$mark
}

# web_back: visitors reach the app again, or see the waiting page only as long as the app is not there. Every command
# that has called web_away ends with this. Returns 1 if the web server does not work.
web_back() {
  local id
  app_policy unless-stopped
  WEB_AWAY=''
  web_load && return 0
  id=$(container_of caddy)
  [ -z "$id" ] || steady docker restart "$id"
  mend_network caddy
  web_load
}

# web_accepts [any]: does the web server understand its settings, the files in deploy together with .env? Tried out without
# touching the running one. If not, WEB_PROBLEM is what it says itself. With "any" the last good files will do as well.
WEB_PROBLEM=''
OTHER_DOMAIN='' # an address to try instead of the one in .env
web_accepts() {
  local out
  WEB_PROBLEM=''
  _web_accepts() {
    steady compose run --rm --no-deps -T ${OTHER_DOMAIN:+-e "DOMAIN=$OTHER_DOMAIN"} caddy sh -c 'export WEB_FILES=$0; exec caddy validate --config "$0/Caddyfile" --adapter caddyfile' "$1" && return 0
    # A line "Error: ...", or {"level":"error",...,"msg":"..."}
    out=$(log_since | sed -n 's/^Error: //p; s/^{"level":"error".*"msg":"\(\([^"\\]\|\\.\)*\)".*/\1/p' | head -n 1 | sed 's/\\"/"/g; s/\\n/ /g' | cut -c 1-300)
    return 1
  }
  _web_accepts /etc/caddy && return 0
  WEB_PROBLEM=${out:-It does not say why.}
  [ "${1:-}" = any ] && _web_accepts /config/writers-room
}
# domain_is_wrong: is it the line DOMAIN that the web server does not accept? With another address the same files are fine.
domain_is_wrong() (OTHER_DOMAIN=localhost && web_accepts)

# app_stop: take the app away from visitors and stop it once every open script is stored. The
# database and the web server keep running. Returns 1 if the app is still running afterwards.
app_stop() {
  local id
  id=$(container_of app)
  web_away || note 'the web server could not be switched to the waiting page'
  [ -n "$id" ] && is_running "$id" || return 0
  app_policy always
  case "$(inspect "$id" '{{json .Config.Cmd}}')" in
    # Started through pnpm: it stores every open script within ten seconds after the last change, and
    # nobody is connected any more. So it gets that time first.
    *pnpm*) sleep 12 && steady docker stop -t 1 "$id" ;;
    *) steady docker stop -t 30 "$id" ;;
  esac
  ! is_running "$id"
}

# app_policy <always|unless-stopped>: with "always" the app comes back with a restart of the server although it was
# stopped here. So a restart in the middle of an update does not leave the site away until somebody notices.
app_policy() {
  local id
  id=$(container_of app)
  if [ -z "$id" ] || [ "$(inspect "$id" '{{.HostConfig.RestartPolicy.Name}}')" = "$1" ]; then return 0; fi
  if [ "$1" = always ] || is_running "$id"; then quiet docker update --restart "$1" "$id"; fi
}

# app_is_stopped: is it still? If Docker or the server was restarted since, it has come back.
app_is_stopped() {
  local id
  id=$(container_of app)
  [ -z "$id" ] || ! is_running "$id"
}

# app_again: start the app again in the container it had, so that nothing but the data can have changed, or if that is
# gone, as the Compose file says. Then wait for it (<seconds>). Returns 1 if it does not become healthy; APP_PROBLEM says
# why. It does not let visitors in.
app_again() {
  local id
  room_to_go_back
  id=$(container_of app)
  if [ -z "$id" ] || ! steady docker start "$id"; then
    [ -n "$id" ] || remember_environment ''
    if ! bring_up db app; then
      APP_PROBLEM=$(APP_PROBLEM='Docker could not start it.' && start_problem)
      return 1
    fi
  fi
  app_wait "${1:-300}"
}

# app_says: what the running app itself reports as wrong, in its own words. Empty: nothing, or it does not answer.
app_says() {
  inside "$(container_of app)" node -e 'fetch("http://127.0.0.1:3000/api/health", { signal: AbortSignal.timeout(9000) })
    .then(async (r) => r.ok || console.log(((await r.json()).problems || []).join(" "))).catch(() => {})'
}

# app_wait [<seconds>]: wait until the app is healthy. Gives up early when it stops again and again,
# or when it answers but keeps reporting a problem. APP_PROBLEM says why.
APP_PROBLEM=''
WHEN_ILL='' # a function to call as soon as it reports one
app_wait() {
  _app_wait "$@" && return 0
  # Without its data no version of the app can start.
  case "$(data_state)" in shut | broken) APP_PROBLEM+=" $DATA_ILL" ;; esac
  return 1
}
_app_wait() {
  local limit=${1:-300} started=$SECONDS told=$SECONDS ill='' id status running restarts health last answer watched='' before=0 helped=''
  local patience=$((limit / 3))
  [ "$patience" -le 300 ] || patience=300
  APP_PROBLEM=''
  while :; do
    id=$(container_of app)
    if [ -z "$id" ]; then APP_PROBLEM='It was not started.'; return 1; fi
    read -r status running restarts health <<<"$(inspect "$id" \
      '{{.State.Status}} {{.State.Running}} {{.RestartCount}} {{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}')"
    # A container of an older version has no health check of its own.
    if [ "$health" = none ] && [ "$running" = true ] && docker_exec 30 "$id" wget -q -O /dev/null http://127.0.0.1:3000/api/health 2>/dev/null; then
      health=healthy
    fi
    answer=''
    if [ "$health" = healthy ] && [ "$running" = true ]; then
      # Still the same start a moment later? Then it is really up, if it says so itself: Docker may have asked it for the last
      # time a minute ago.
      last=$(inspect "$id" '{{.State.StartedAt}}')
      sleep 2
      if [ "$(inspect "$id" '{{.State.StartedAt}} {{.State.Running}}')" = "$last true" ]; then
        answer="HTTP/1.1 $(app_answers /api/health)"
        [[ $answer != *' 2'?? ]] || return 0
      fi
    fi
    if [ "$id" != "$watched" ]; then watched=$id before=${restarts:-0}; fi # Docker counts from its last start by hand
    if [ $((${restarts:-0} - before)) -ge 3 ]; then APP_PROBLEM='It starts, stops by itself, and starts again.'; return 1; fi
    case "$status" in
      exited | dead | created)
        # An app that ends is started again by Docker. If it was not, something else has happened, such as a full disk.
        if [ -n "$helped" ]; then APP_PROBLEM=$(APP_PROBLEM='It stopped by itself.' && start_problem); return 1; fi
        helped=1
        steady docker start "$id"
        ;;
    esac
    # What the last check of its health said. After a trouble that is over, the next one takes up to 30 seconds.
    last=$(inspect "$id" '{{if .State.Health}}{{range .State.Health.Log}}{{.Output}}{{end}}{{end}}' | grep . | tail -n 1)
    case "$status $health ${answer:-$last}" in
      'running unhealthy '* | 'running '*'HTTP/1'*' 5'*)
        if [ -z "$ill" ]; then
          ill=$SECONDS
          ${WHEN_ILL:-:}
        fi
        if [ $((SECONDS - ill)) -ge "$patience" ]; then
          last=$(app_says)
          APP_PROBLEM="It runs, but reports that something is wrong${last:+: ${last%.}}."
          return 1
        fi
        ;;
      *) ill='' ;;
    esac
    if [ $((SECONDS - started)) -ge "$limit" ]; then
      APP_PROBLEM="It was not ready after $(((limit + 59) / 60)) minutes."
      return 1
    fi
    if [ $((SECONDS - told)) -ge 60 ]; then
      told=$SECONDS
      if [ -n "$ill" ]; then last='It runs, but reports that something is wrong. Waiting whether that passes'; else last='Still starting'; fi
      say "  $last ($(((SECONDS - started) / 60)) min)."
    fi
    sleep 1
  done
}

# app_answers <path> [<header>...]: the status of the app's own answer, asked inside its container.
app_answers() {
  local path=$1 header headers=() out
  shift
  for header in "$@"; do headers+=(--header "$header"); done
  out=$(docker_exec 30 "$(container_of app)" wget -S -O /dev/null -T 15 "${headers[@]}" "http://127.0.0.1:3000$path" 2>&1)
  case "$out" in *HTTP/1.[01]' '*) out=${out#*HTTP/1.[01] } && printf '%s' "${out:0:3}" ;; *) printf 000 ;; esac
}

# app_proves_itself <seconds>: healthy is what the app says about itself. Before visitors are let in, it has to give a page,
# an answer to a question and a live connection, as a browser would ask for them, and it must have been running for this long.
app_proves_itself() {
  local answers
  answers="$(app_answers / 'Accept: text/html') $(app_answers /api/auth/me) $(app_answers /collab 'Connection: Upgrade' \
    'Upgrade: websocket' 'Sec-WebSocket-Version: 13' 'Sec-WebSocket-Key: d3JpdGVycy1yb29tLWNoZWNrIQ==')"
  note "page, question, live connection: $answers"
  if ! [[ $answers =~ ^[23]..\ [1-4]..\ [1-4]..$ ]]; then
    app_stays_up 5 && APP_PROBLEM="It starts, but does not give a browser what it asks for ($answers)."
    return 1
  fi
  app_stays_up "$1" since-start
}

# app_stays_up <seconds> [since-start]: watch it for this long, or until it has been running for this long. Returns 1 as
# soon as it has stopped by itself. (If Docker was restarted, the app was, too, and that is not its fault.)
app_stays_up() {
  local id=$(container_of app) count until=$((SECONDS + $1)) now started running
  count=$(inspect "$id" '{{.RestartCount}}')
  while :; do
    read -r now running started <<<"$(inspect "$id" '{{.RestartCount}} {{.State.Running}} {{.State.StartedAt}}')"
    if [ "${now:-0}" -gt "${count:-0}" ] || [ "$running" != true ]; then
      sleep 3 # Docker may just be coming back
      if [ "$(inspect "$id" '{{.RestartCount}} {{.State.Running}}')" != "$count true" ]; then
        APP_PROBLEM='It stops by itself a short time after it was started.'
        return 1
      fi
    fi
    if [ "${2:-}" = since-start ]; then
      [ $(($(date +%s) - $(date -d "$started" +%s 2>/dev/null || echo 0))) -lt "$1" ] || return 0
    elif [ "$SECONDS" -ge "$until" ]; then
      return 0
    fi
    sleep 1
  done
}
