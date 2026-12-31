# shellcheck shell=bash
# ./writers-room settings: explain mistakes in .env in plain words, then use the settings.
# check_settings is also the first step of an update. Sourced by ./writers-room.

LAST_GOOD="$STATE/last-good.env" # a copy of the settings the site last started well with
BEFORE_ENV="$STATE/before.env"   # the settings the site worked with when the present command began, to go back to

# ---- Changing .env: only ever adding a line, never touching the others ----

# add_to_env <NAME> <value> <why>: adds one line at the end, after keeping a dated copy. The file is replaced in
# one step: a power failure leaves either the old one or the new one.
add_to_env() {
  local copy file new
  file=$(readlink -f "$ENV_FILE")
  copy="$ENV_FILE.before-$(date '+%Y%m%d-%H%M%S')"
  new="${file%/*}/.env.before-new"
  { [ -f "$copy" ] || cp -p "$file" "$copy"; } && sync "$copy" ||
    fail "No copy of $ENV_FILE could be made, so it was not changed. Is the disk full? Look with: df -h /" "${ROOM_ADVICE[@]}"
  if ! { cp -p "$file" "$new" && {
    [ -z "$(tail -c 1 "$file")" ] || printf '\n'
    printf '\n# %s (added by ./writers-room)\n%s=%s\n' "$3" "$1" "$2"
  } >>"$new" && sync "$new" && mv "$new" "$file" && sync "${file%/*}"; }; then
    rm -f "$new"
    fail "Nothing can be added to $ENV_FILE. Is the disk full? Look with: df -h /" "${ROOM_ADVICE[@]}"
  fi
  say "Added the line $1=$2 to .env. A copy of the file as it was: ${copy##*/}"
  read_settings
}

# find_installation: make sure that these commands, short "docker compose" commands and the containers
# all mean the same installation. Docker keeps the database under the project's name; under another
# name the site would start empty.
find_installation() {
  local name
  if [ -z "${SETTINGS[COMPOSE_FILE]:-}" ]; then
    add_to_env COMPOSE_FILE docker-compose.prod.yml 'Short "docker compose" commands in this folder mean the live site'
  fi
  PROJECT=$(project_name) # the name it runs under, see use_running_name
  if [ "$PROJECT" = "$(written_name)" ]; then
    if is_installed; then return 0; fi
    # Nothing under this name. Was it started from this folder under another one, and stopped?
    name=$(started_here -a)
    if [ -z "$name" ] || [ "$name" != "${name//$'\n'/}" ]; then find_moved_data; return 0; fi
    PROJECT=$name
  fi
  say "Your site runs under the name \"$PROJECT\" here. It keeps that name, because its data is stored under it."
  keep_name "$PROJECT"
}

# keep_name <project>: from now on everything means this one.
keep_name() {
  export COMPOSE_PROJECT_NAME=$1
  PROJECT=$1
  add_to_env COMPOSE_PROJECT_NAME "$1" 'The name this site was first started under; its data is stored under it'
}

# find_moved_data: if this folder was renamed or moved, its data is still there under the old name. Without a clear
# answer nothing is started: next to that data an empty site would look like a site that has lost everything.
# Data that belongs to a site in another folder that exists is none of our business.
find_moved_data() {
  local name folder found=''
  [ -z "$(written COMPOSE_PROJECT_NAME)" ] || return 0 # whoever writes the name there has decided
  for name in $(docker_says volume ls --filter label=com.docker.compose.volume=db-data --format '{{.Label "com.docker.compose.project"}}' | sort -u); do
    docker_says volume inspect "${name}_caddy-data" >/dev/null || continue
    folder=$(docker_says ps -a --filter "label=com.docker.compose.project=$name" --format '{{.Label "com.docker.compose.project.working_dir"}}' | head -n 1)
    [ -z "$folder" ] || [ ! -d "$folder" ] || continue
    warn "This folder has no site yet, but this server has the data of a Writers Room under the name \"$name\"," \
      "begun on $(human_date "$(docker_says volume inspect --format '{{.CreatedAt}}' "${name}_db-data")")."
    if ask_yes 'Is that the data of this site?'; then keep_name "$name"; return; fi
    found=1
  done
  [ -z "$found" ] || fail 'Nothing was started, and nothing was changed.' \
    'If you are not sure, ask the person who looks after the program.' \
    'If this is to be another site, a new and empty one, add this line to .env (nano .env) and try again:' '  COMPOSE_PROJECT_NAME=writers-room-2'
}

# is_installed: is there a site already, running or not? Its database counts, and so does a part of it.
is_installed() {
  docker_says volume inspect "${PROJECT}_db-data" >/dev/null || [ -n "$(container_of db)$(container_of app)" ]
}

# ---- The check ----

PROBLEMS=() # must be corrected first
REMARKS=()  # worth knowing; the work goes on

# problem / remark <NAME> <explanation> [<line to put there instead>]
problem() { PROBLEMS+=("$1: $2${3:+$'\n'      Change the line to:  $3}"); }
remark() { REMARKS+=("$1: $2${3:+$'\n'      Change the line to:  $3}"); }

# written <NAME>: what stands in .env after "NAME=", exactly as typed.
written() { sed -n "s/^[[:space:]]*\(export[[:space:]][[:space:]]*\)\{0,1\}$1[[:space:]]*=[[:space:]]*//p" "$ENV_FILE" | tail -n 1; }

# example <NAME>: the value it has in .env.example.
example() { sed -n "s/^$1=//p" "$ROOT/.env.example" | head -n 1 | sed "s/^'\(.*\)'$/\1/"; }

# is_example <NAME>: does .env still have the value that everybody can read in .env.example?
is_example() { [ -n "$(setting "$1")" ] && [ "$(setting "$1")" = "$(example "$1")" ]; }

# check_settings <new|existing> [quick]: fills PROBLEMS and REMARKS. For a site that has data already,
# only what would keep it from running is a problem. "quick" leaves out some remarks.
check_settings() {
  local kind=$1 name value origin expected port host names
  local new=remark
  [ "$kind" != new ] || new=problem
  PROBLEMS=() REMARKS=()

  # DOMAIN and the address in links
  host=$(setting DOMAIN)
  port=$(setting HTTPS_PORT 443)
  if [ -z "$host" ]; then
    problem DOMAIN 'It is missing. It is the address people open, without https:// in front.' 'DOMAIN=writers.example.com   (your address)'
  elif is_example DOMAIN; then
    $new DOMAIN 'It still has the example address.' 'DOMAIN=<the address people open, without https://>'
  elif [[ ! $host =~ ^[A-Za-z0-9]([A-Za-z0-9.-]*[A-Za-z0-9])?$ ]]; then
    value=${host#*://}
    value=${value%%[/:, ]*}
    [[ $value =~ ^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]] || value='<the address people open, without https://>'
    # The site may have been running like this for a long time.
    name=problem
    [ "$host" != "$(given "$(container_of caddy)" DOMAIN)" ] || name=remark
    $name DOMAIN "\"$host\" is more than an address: leave out https://, slashes, ports and spaces." "DOMAIN=$value"
    case "$value" in '<'*) host='' ;; *) host=$value ;; esac # what is said about APP_ORIGIN goes with the corrected line
  elif [ "$host" = localhost ]; then
    remark DOMAIN 'It is localhost, so the site can only be opened on this very computer.' 'DOMAIN=<the address people open, without https://>'
  elif [[ $host =~ ^[0-9.]+$ ]]; then
    remark DOMAIN "\"$host\" is a number, not a name. Browsers only trust a site with a name." 'DOMAIN=<the address people open, without https://>'
  fi
  expected="https://${host:-<the address people open>}"
  [ "$port" = 443 ] || expected="$expected:$port"
  origin=$(setting APP_ORIGIN)
  value=$(printf '%s' "${origin%/}" | tr '[:upper:]' '[:lower:]')
  if [ -z "$origin" ]; then
    if [ -n "$host" ] && [ "$port" != 443 ]; then
      remark APP_ORIGIN "It is needed because HTTPS_PORT is $port: without it, links in emails miss the port." "APP_ORIGIN=$expected"
    fi
  elif [ "$origin" != "${origin%/}" ] && [ "$value" = "$(printf '%s' "$expected" | tr '[:upper:]' '[:lower:]')" ]; then
    remark APP_ORIGIN 'It ends with a slash. That does no harm, but the line is not needed: the address follows from DOMAIN. You can delete it.'
  elif [[ ! $origin =~ ^https?://([^][/:[:space:]]+|\[[0-9A-Fa-f:.]+\])(:[0-9]+)?(/[^[:space:]]*)?$ ]]; then
    problem APP_ORIGIN "\"$origin\" is not a web address." "APP_ORIGIN=$expected   (or delete the line: the address then follows from DOMAIN)"
  elif [[ $value =~ ^https?://(localhost|127\.) ]] && [ "$host" != localhost ]; then
    $new APP_ORIGIN "It is $origin, so the links in invitations do not work for anybody else. Delete the line: the address then follows from DOMAIN."
  elif [ -n "$host" ] && [ "$value" != "$(printf '%s' "$expected" | tr '[:upper:]' '[:lower:]')" ]; then
    $new APP_ORIGIN "It is $origin, but DOMAIN says that people open $expected. Links in invitations lead to the first one." "APP_ORIGIN=$expected   (or delete the line)"
  fi
  for name in HTTP_PORT HTTPS_PORT; do
    value=$(setting "$name")
    if [ -n "$value" ] && { [[ ! $value =~ ^[0-9]{1,5}$ ]] || [ "$value" -lt 1 ] || [ "$value" -gt 65535 ]; }; then
      problem "$name" "\"$value\" is not a port number. Delete the line to use the usual one."
    fi
  done
  [ "$(setting HTTP_PORT 80)" != "$port" ] || problem HTTPS_PORT 'HTTP_PORT and HTTPS_PORT must be two different numbers.'

  # Secrets
  value=$(setting SESSION_SECRET)
  if [ -z "$value" ]; then
    problem SESSION_SECRET 'It is missing. It protects the sign-in cookies.' 'SESSION_SECRET=<the output of: openssl rand -hex 32>'
  elif [ ${#value} -lt 16 ]; then
    problem SESSION_SECRET "It is too short (${#value} characters, at least 16 are needed). If it contains a \$, it was cut there." 'SESSION_SECRET=<the output of: openssl rand -hex 32>'
  elif is_example SESSION_SECRET; then
    $new SESSION_SECRET "It still has the example value, which anybody can read.$([ "$kind" = new ] || echo ' After the change everybody signs in once more, and the Owners can make reading links.')" 'SESSION_SECRET=<the output of: openssl rand -hex 32>'
  fi
  if [ -z "$(setting POSTGRES_PASSWORD)" ]; then
    if [ "$kind" = new ]; then
      problem POSTGRES_PASSWORD 'It is missing. The app uses it to get into its database.' 'POSTGRES_PASSWORD=<the output of: openssl rand -hex 16>'
    else
      problem POSTGRES_PASSWORD "It is missing. Put back the one this site was started with; $(old_settings_hint)"
    fi
  elif [ "$kind" = new ] && is_example POSTGRES_PASSWORD; then
    problem POSTGRES_PASSWORD 'It still has the example value. Now, before the first start, is the time to choose another one.' 'POSTGRES_PASSWORD=<the output of: openssl rand -hex 16>'
  elif [ "$kind" != new ]; then
    if ! database_accepts_password; then
      problem POSTGRES_PASSWORD "The database does not accept it. The database keeps the password it was created with; changing this line does not change that, it only locks the app out. Put the old value back; $(old_settings_hint)"
    elif is_example POSTGRES_PASSWORD; then
      remark POSTGRES_PASSWORD 'It has the example value. That is not urgent, because nothing outside this server can reach the database. Do not simply change the line: the database keeps the password it was created with.'
    fi
  fi

  # The first account
  value=$(setting BOOTSTRAP_OWNER_EMAIL)
  if [ "$kind" = new ]; then
    if [ -z "$value" ] || is_example BOOTSTRAP_OWNER_EMAIL; then
      problem BOOTSTRAP_OWNER_EMAIL 'Put your own email address there: it becomes the first account.' 'BOOTSTRAP_OWNER_EMAIL=<your email address>'
    fi
    if [ -z "$(setting BOOTSTRAP_OWNER_PASSWORD)" ] || is_example BOOTSTRAP_OWNER_PASSWORD; then
      problem BOOTSTRAP_OWNER_PASSWORD 'Choose a password for the first account: at least 8 characters and not easy to guess, for example three or four words.' "BOOTSTRAP_OWNER_PASSWORD='<your password>'"
    elif [ "$(setting BOOTSTRAP_OWNER_PASSWORD | wc -m)" -lt 8 ]; then
      problem BOOTSTRAP_OWNER_PASSWORD 'It is too short. Take at least 8 characters that are not easy to guess, for example three or four words.' "BOOTSTRAP_OWNER_PASSWORD='<your password>'"
    fi
  elif is_example BOOTSTRAP_OWNER_PASSWORD; then
    remark BOOTSTRAP_OWNER_PASSWORD 'It still has the example value. The line is not used any more once the first account exists, so delete it. If that account still has this password, change it: anybody can read it.'
  fi
  if [ -n "$value" ] && ! is_address "$value"; then
    $new BOOTSTRAP_OWNER_EMAIL "\"$value\" is not an email address, and people sign in with one." 'BOOTSTRAP_OWNER_EMAIL=<your email address>'
  fi

  # Email
  if [ -n "$(setting SMTP_HOST)" ]; then
    value=$(setting SMTP_PORT 587)
    if [[ ! $value =~ ^[0-9]{1,5}$ ]]; then
      remark SMTP_PORT "\"$value\" is not a number; 587 is used instead." 'SMTP_PORT=587'
    elif [ "$value" = 587 ] && [[ $(setting SMTP_SECURE) =~ ^(true|1|yes|on)$ ]]; then
      remark SMTP_SECURE 'With port 587 it must be false; the connection switches to encryption by itself. As it is, emails will most likely not be sent.' 'SMTP_SECURE=false'
    fi
    value=$(setting MAIL_FROM)
    if [ -z "$value" ] || is_example MAIL_FROM; then
      remark MAIL_FROM 'Put an address there that your mail provider lets you send from. Most providers refuse the example.' "MAIL_FROM='Writers Room <you@your-domain>'"
    elif ! is_address "$(printf '%s' "$value" | sed 's/.*<\(.*\)>.*/\1/')"; then
      remark MAIL_FROM "\"$value\" contains no email address." "MAIL_FROM='Writers Room <you@your-domain>'"
    fi
    if [ -n "$(setting SMTP_USER)" ] && [ -z "$(setting SMTP_PASS)" ]; then remark SMTP_PASS 'SMTP_USER is set, but the password for it is missing.' "SMTP_PASS='<the password from your mail provider>'"; fi
  elif [ -n "$(setting SMTP_USER)$(setting SMTP_PASS)" ]; then
    remark SMTP_HOST 'It is empty, so no emails are sent, although the other SMTP lines are filled in.' 'SMTP_HOST=<the server name from your mail provider>'
  fi

  # Values that Docker Compose does not take as they were typed
  names=$(sed -n 's/^[[:space:]]*\(export[[:space:]][[:space:]]*\)\{0,1\}\([A-Za-z_][A-Za-z0-9_]*\)[[:space:]]*=.*/\2/p' "$ENV_FILE")
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    value=$(written "$name")
    [[ $value != \'* && $value =~ \$[A-Za-z_{$] ]] || continue
    value=remark
    case "$name" in
      # Checked above by trying it out; and not used any more once the first account exists.
      POSTGRES_PASSWORD | BOOTSTRAP_OWNER_PASSWORD)
        [ "$kind" = new ] || continue
        value=problem ;;
    esac
    $value "$name" 'It contains a $, and a part of the value gets lost there. Single quotes around the value prevent that.' "$name='<the same value>'"
  done <<<"$(printf '%s\n' "$names" | sort -u)"
  while IFS= read -r name; do
    [ -z "$name" ] || remark "$name" "It stands in .env twice (lines $(grep -nE "^[[:space:]]*(export[[:space:]]+)?${name}[[:space:]]*=" "$ENV_FILE" | cut -d: -f1 | paste -sd ' ' | sed 's/ / and /g')). Only the last one counts; delete the other."
  done <<<"$(printf '%s\n' "$names" | sort | uniq -d)"
  while IFS= read -r name; do
    [ -z "$name" ] || known_setting "$name" || remark "$name" 'No setting has this name, so the line has no effect. Is it a typing mistake?'
  done <<<"$(printf '%s\n' "$names" | sort -u)"

  # Backups have their own check.
  if [ "${2:-}" != quick ] && declare -F backup_check_settings >/dev/null; then
    while IFS= read -r value; do [ -z "$value" ] || REMARKS+=("$value"); done <<<"$(backup_check_settings)"
  fi
  [ ${#PROBLEMS[@]} -eq 0 ]
}

is_address() { [[ $1 =~ ^[^@[:space:]]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$ ]]; }

# known_setting <NAME>: is it mentioned in .env.example or in the Compose file?
known_setting() {
  case "$1" in COMPOSE_*) return 0 ;; esac
  grep -qE "^#? ?$1=" "$ROOT/.env.example" || grep -qE "\\\$\{?$1([^A-Za-z0-9_]|\$)" "$PROD_FILE"
}

old_settings_hint() {
  if [ -f "$LAST_GOOD" ]; then printf 'you find it in %s' "$LAST_GOOD"; else printf 'look for it in an older copy of .env.'; fi
}

# database_accepts_password: false only if the running database says that the password is wrong. (If its list of users is
# damaged, it says so of every password.)
database_accepts_password() {
  local id
  [ "$(state_of db)" = healthy ] && [ "$(data_state)" = open ] || return 0
  id=$(container_of db)
  # Through the container's own network address: from "localhost" the database lets anybody in.
  ! PGPASSWORD=$(setting POSTGRES_PASSWORD) docker_exec 30 -e PGPASSWORD "$id" sh -c \
    'psql -h "$(hostname -i | cut -d" " -f1)" -U writers_room -d postgres -XtAc "select 1"' 2>&1 | grep -q 'password authentication failed'
}

# show_settings: say what check_settings found. Returns 1 if something must be corrected first.
show_settings() {
  local one
  if [ ${#REMARKS[@]} -gt 0 ]; then
    say '' 'About the settings in .env, for when you have a minute (nano .env):'
    for one in "${REMARKS[@]}"; do say "  - $one"; done
  fi
  [ ${#PROBLEMS[@]} -gt 0 ] || return 0
  say '' 'These settings in .env must be corrected first (nano .env):'
  for one in "${PROBLEMS[@]}"; do say "  - $one"; done
  return 1
}

# ---- The command ----

cmd_settings() {
  local one as_it_was='Nothing was changed; the site is as it was before.' again='then run ./writers-room settings again.'
  [ $# -eq 0 ] || fail './writers-room settings does not take anything after it.' 'Change the file with: nano .env   Then: ./writers-room settings'
  GO_ON='./writers-room settings'
  need_docker
  start_log settings
  take_lock_or_stop settings
  settings_or_stop
  find_installation
  if journal_load; then
    # Only with the data in order and the version that belongs to it in its place.
    if [ "${JOURNAL[phase]}" != open ] && { [ "${JOURNAL[phase]}" != gone-back ] || ! version_from_before; }; then
      fail 'The last update stopped half way. Go on with it first: ./writers-room update' '(It uses the settings as well.)'
    fi
  fi
  if ! is_installed; then
    check_settings new
    show_settings || fail "Nothing was started. Correct the lines above, $again"
    say '' 'The settings are fine. This site is not installed yet; do that with: ./writers-room update'
    return 0
  fi
  check_settings existing
  show_settings || fail "$as_it_was" "Correct the lines above, $again"
  [ -n "$(app_image)" ] || fail 'The app itself is not installed yet.' 'Do that with: ./writers-room update'
  # The running version with the Compose file of another one: only an update may do that.
  if ! folder_is_installed && ! git diff --quiet "$(image_commit)" -- "$PROD_FILE" 2>/dev/null; then
    fail 'A newer version of the program is in this folder, but it is not installed yet.' \
      'Install it with: ./writers-room update   (it uses the settings as well)'
  fi
  pin_images
  if ! app_accepts_settings "$PROJECT-app:latest"; then
    say '' 'The app does not accept these settings in .env:'
    while IFS= read -r one; do say "  - $one"; done <<<"$SETTINGS_REFUSED"
    fail "$as_it_was" "Correct the lines (nano .env), $again"
  fi
  if ! web_accepts any; then
    if ! domain_is_wrong; then
      fail 'The web server does not accept its settings:' "  $WEB_PROBLEM" "$as_it_was" "$SEND_LOG"
    fi
    fail 'The web server does not accept the line DOMAIN in .env:' "  $WEB_PROBLEM" "$as_it_was" "Correct it (nano .env), $again"
  elif [ -n "$WEB_PROBLEM" ]; then
    warn 'There is a mistake in this version, in the file deploy/Caddyfile. The web server goes on with the last one that was good.' "$WEB_PROBLEM"
  fi
  remember_settings
  say '' 'Using the settings. If something changed, the site is away for a few seconds...'
  run_protected settings_apply
}

# settings_apply: start what has changed, wait, and go back to the settings from before if that fails.
settings_apply() {
  local started problem limit=$((START_LIMIT < 600 ? START_LIMIT : 600))
  started=$(date +%s)
  if bring_up && app_wait "$limit" && app_stays_up 5 && web_back; then
    keep_good_settings
    journal_close
    folders_in_use
    backup_apply_settings
    say '' "Done. The site is running with these settings: $(site_address)"
    app_remarks "$started"
    mail_check
    address_remark
    lost_data_hint
    return 0
  fi
  problem=$(start_problem)
  case "$problem" in
    'It runs, '*) say '' "The app is not well. $problem" ;;
    *) say '' "The site does not start with these settings. $problem" ;;
  esac
  app_problems "$started"
  keep_app_log "$started"
  if [ "$(compose config --hash '*' 2>/dev/null)" = "$(SITE_ENV=$BEFORE_ENV && compose config --hash '*' 2>/dev/null)" ]; then
    web_back # whatever the reason is: as soon as the app works, visitors must be able to reach it
    case "$problem" in
      *disk*full*) fail "$(as_before)" "${ROOM_ADVICE[@]}" 'Then restart the server (reboot). Everything starts by itself.' ;;
      *'uses port'*) fail "$(as_before)" 'When the port is free again: ./writers-room settings' ;;
    esac
    if [ "$(state_of db)" = restarting ] || data_damaged "$problem"; then
      fail 'It has worked with the same settings before, so the reason is another one.' "$(as_before)" "$DATA_ADVICE"
    fi
    fail 'It has worked with the same settings before, so the reason is another one.' "$(as_before)" \
      'What to do is in docs/runbooks/deploy.md, under "The site does not work".'
  fi
  say 'Going back to the settings from before...'
  room_to_go_back
  SITE_ENV=$BEFORE_ENV
  if bring_up && app_wait "$limit" && web_back && site_comes_up 20; then
    fail 'The site is running again, with the settings from before your change.' \
      "Your .env was not touched: correct it (nano .env), $again"
  fi
  web_back
  if data_damaged "$(start_problem)"; then set -- "$DATA_ADVICE"; else set -- 'Try: ./writers-room update'; fi
  fail 'The site does not start with the settings from before either, so the reason is another one.' "$(as_before)" "$@"
}

# keep_good_settings: remember the settings the site has just started well with.
keep_good_settings() { (umask 077 && cp "$ENV_FILE" "$LAST_GOOD.new" && mv "$LAST_GOOD.new" "$LAST_GOOD") 2>/dev/null; }

# remember_settings: writes down the settings the site works with at this moment, in case the new ones do not do: what its
# containers were given, because .env has been changed since. If the site does not work, the last good ones have to do.
remember_settings() {
  local service line name value address='postgres://writers_room:'
  local -A now=()
  if [ -n "$UP" ] || site_is_up; then
    for service in db copy backup caddy app; do # the later ones win
      while IFS= read -r line; do
        [[ $line != *=* ]] || now["${line%%=*}"]=${line#*=}
      done <<<"$(inspect "$(container_of "$service")" '{{range .Config.Env}}{{println .}}{{end}}')"
    done
    value=${now[DATABASE_URL]:-} # how versions before ./writers-room were given the password
    case "$value" in "$address"*) value=${value#"$address"} && now[PGPASSWORD]=${value%@db:5432/writers_room} ;; esac
    now[POSTGRES_PASSWORD]=${now[PGPASSWORD]:-}
    for name in HTTP_PORT:80 HTTPS_PORT:443; do
      now[${name%:*}]=$(inspect "$(container_of caddy)" "{{range index .HostConfig.PortBindings \"${name#*:}/tcp\"}}{{.HostPort}}{{end}}")
    done
  fi
  (
    umask 077
    for name in $(grep -oE '\$\{[A-Z_][A-Z0-9_]*' "$PROD_FILE" | cut -c 3- | sort -u); do
      if [ -n "${now[$name]+given}" ]; then value=${now[$name]}; else value=$(setting "$name"); fi
      [ -z "$value" ] || printf '%s=%s\n' "$name" "$(quoted "$value")"
    done >"$BEFORE_ENV"
    if [ ${#now[@]} -eq 0 ]; then cat "$LAST_GOOD" 2>/dev/null >"$BEFORE_ENV.good" && mv "$BEFORE_ENV.good" "$BEFORE_ENV"; fi
  )
  (SITE_ENV=$BEFORE_ENV && quiet compose config --quiet) || (umask 077 && cat "$ENV_FILE" >"$BEFORE_ENV")
}
UP=''

# quoted <value>: in the form in which Docker Compose reads exactly this value from a settings file.
quoted() {
  local value=$1
  case "$value" in
    *\\ | *\\\'*)
      value=${value//\\/\\\\}
      value=${value//\"/\\\"}
      printf '"%s"' "${value//\$/\\\$}"
      ;;
    *) printf "'%s'" "${value//\'/\\\'}" ;;
  esac
}

# site_address: what people open.
site_address() {
  local origin
  origin=$(setting APP_ORIGIN)
  printf '%s' "${origin:-https://$(setting DOMAIN)}"
}

# address_remark: every part runs; can the site be opened at its address as well?
address_remark() {
  if site_comes_up 20 && [ "$(site_state)" != nocert ]; then return 0; fi
  case "$(site_state)" in
    nocert) say '' "The web server has no certificate for $(setting DOMAIN) yet, so browsers do not open the site." \
      'It gets one by itself as soon as that address leads to this server. If it stays so for longer than a few minutes:' \
      'docs/runbooks/deploy.md, "The browser warns about the certificate".' ;;
    away | down) say '' 'But the site cannot be opened at the moment. Look in a minute what is wrong: ./writers-room status' ;;
  esac
}

# ---- What the app itself says about its settings ----

# app_accepts_settings <image>: would this version of the app start with .env? It is asked without touching the one that
# runs. Only a clear no counts; then SETTINGS_REFUSED holds its own words, one line for each setting.
SETTINGS_REFUSED=''
app_accepts_settings() {
  local out
  MORE_FILE=$STATE/other-image.yml
  printf 'services: { app: { image: "%s" } }\n' "$1" >"$MORE_FILE"
  out=$(compose run --rm --no-deps -T app node --import tsx --input-type=module \
    -e 'const { loadConfig } = await import("./src/config.ts"); loadConfig()' 2>&1 </dev/null)
  MORE_FILE=''
  SETTINGS_REFUSED=$(printf '%s\n' "$out" | sed -n 's/.*Settings problem: //p' | sort -u)
  note "The settings, asked of $1: ${SETTINGS_REFUSED:-no objection}"
  [ -z "$SETTINGS_REFUSED" ]
}

app_log() { docker logs --since "$1" "$(container_of app)" 2>&1; }

# app_refuses <since>: the settings it does not accept, one line for each. app_problems says them.
app_refuses() { app_log "$1" | sed -n 's/.*Settings problem: //p' | sort -u; }
app_problems() {
  local line
  while IFS= read -r line; do
    [ -z "$line" ] || say "  - $line"
  done <<<"$(app_refuses "$1")"
}

# app_remarks <since>: what it noticed while starting.
app_remarks() {
  local line first=1
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    [ "$first" = 0 ] || say '' 'The app noticed this while starting:'
    first=0
    say "  - $line"
    case "$line" in
      *'has the example password'*)
        say '    To set a new one, replace both parts in capitals and paste this in the folder writers-room:' \
          "    docker compose exec app node --import tsx src/cli.ts set-password --email THE-ADDRESS --password 'THE-NEW-PASSWORD'"
        ;;
    esac
  done <<<"$(app_log "$1" | sed -n 's/.*"msg":"Settings: \(.*\)"}$/\1/p; s/^Settings: //p' | sed 's/\\"/"/g' | sort -u)"
}

# mail_check: does the mail server let the app in? Nobody would notice otherwise until an invitation does not arrive. The
# site works without emails, so this is only said.
mail_check() {
  local out
  [ -n "$(setting SMTP_HOST)" ] || return 0
  out=$(docker_exec 90 "$(container_of app)" node --import tsx src/cli.ts check-mail 2>&1 </dev/null | grep '^The\(re\| mail server\) \|^No encrypted' | head -n 1)
  case "$out" in
    '') ;; # a version that cannot do this yet
    *' accepts SMTP_USER and SMTP_PASS.' | *' answers.')
      say '' "Emails: $out Send yourself a test one:" \
        '  docker compose exec app node --import tsx src/cli.ts check-mail --email YOUR-ADDRESS' ;;
    *) say '' "No emails can be sent. $out" "Correct the SMTP lines (nano .env), then run ./writers-room settings again." ;;
  esac
}

# keep_app_log <since>: the app's own words, for whoever looks into it.
keep_app_log() {
  note '---- the app says:'
  app_log "$1" | tail -n 200 >>"${LOG:-/dev/null}"
  note '---- end'
}
