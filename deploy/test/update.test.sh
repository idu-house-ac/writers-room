#!/usr/bin/env bash
# Tests ./writers-room update, settings and status with real containers. A temporary folder plays the
# server: it starts with the version at 687baf6, installed the way that version was installed, and is
# then updated again and again, with the accidents that happen on a real server in between. A second
# folder plays GitHub. Nothing is fetched from the internet once the images are here.
#
#   deploy/test/update.test.sh             about 40 minutes, plus the time to build two images
#   KEEP=1 deploy/test/update.test.sh      leaves folder and containers behind for a look
#
# TEST_PROJECT, TEST_HTTP_PORT and TEST_HTTPS_PORT change names and ports, so that it can run next to
# other installations. TEST_OLD_IMAGE and TEST_NEW_IMAGE name images that are built already.
# Needs Linux with bash, git, docker, curl and script (in Ubuntu's package bsdutils).

set -u
OLD_COMMIT=687baf6
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
PROJECT=${TEST_PROJECT:-writers-room-test-update}
HTTP=${TEST_HTTP_PORT:-18080}
HTTPS=${TEST_HTTPS_PORT:-18443}
BUSY=$(((HTTP > HTTPS ? HTTP : HTTPS) + 1)) # a third port, for a program that is in the way
SITE=https://localhost:$HTTPS
WORK=$(mktemp -d "${TMPDIR:-/tmp}/$PROJECT.XXXXXX")
SERVER=$WORK/$PROJECT # the folder's name was the project's name in the old version
GITHUB=$WORK/github
# A registry where nobody answers, so that nothing is ever fetched and nobody else's images are changed.
OFFLINE=127.0.0.1:1/$PROJECT
export WRITERS_ROOM_EXTRA_FILE=$WORK/new.yml WRITERS_ROOM_START_LIMIT=60 WRITERS_ROOM_BUILD_MARK=$PROJECT \
  WRITERS_ROOM_WATCH_BEFORE=4 WRITERS_ROOM_WATCH_AFTER=3 WRITERS_ROOM_ANSWER_LIMIT=60

# ---- Checking ----

FAILED=0 PASSED=0
part() { printf '\n%s  (%s s)\n' "$1" "$SECONDS"; }
# check <what is expected> <command>...
check() {
  local text=$1
  shift
  if "$@" >/dev/null 2>&1; then
    PASSED=$((PASSED + 1)) && printf '  ok      %s\n' "$text"
  else
    FAILED=$((FAILED + 1)) && printf '  FAILED  %s\n' "$text"
    [ ! -f "$WORK/out" ] || sed 's/^/            | /' "$WORK/out"
    # What the last command has noted in its log, without what Docker has said.
    grep -E '^[0-9:]{8}  ' "$(find "$SERVER/logs" -name '*.log' -printf '%T@ %p\n' 2>/dev/null | sort -n | tail -n 1 | cut -d ' ' -f 2-)" 2>/dev/null |
      tail -n 12 | sed 's/^/            # /'
  fi
}
is() { [ "$1" = "$2" ]; }
isnt() { [ "$1" != "$2" ]; }
said() { grep -qF -- "$1" "$WORK/out"; }
quietly() { ! grep -qF -- "$1" "$WORK/out"; }

# ---- The server ----

# wr <arguments>...: ./writers-room on the server, without anybody at the keyboard. STATUS is its result.
wr() { (cd "$SERVER" && ./writers-room "$@") >"$WORK/out" 2>&1 </dev/null; STATUS=$?; }
container() { docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1" --filter label=com.docker.compose.oneoff=False; }
started() { docker inspect --format '{{.State.StartedAt}}' "$(container "$1")"; }
image() { docker image inspect --format '{{.Id}}' "$1"; }
running_image() { docker inspect --format '{{.Image}}' "$(container app)"; }
version() { docker inspect --format '{{index .Config.Labels "test"}}' "$(container app)"; }
result() { sed -n 's/^result=//p' "$SERVER/.writers-room/last-update"; }
commit() { git -C "$SERVER" rev-parse HEAD; }
sql() { docker exec "$(container db)" psql -U writers_room -d writers_room -qXtAc "$1"; }
titles() { sql "select string_agg(title, '; ' order by title) from projects"; }
backups() { find "$SERVER/backups" -maxdepth 1 -name '*.dump' | wc -l; }
sign_in() { curl -skf -o /dev/null -c "$WORK/cookies" -H "Origin: $SITE" -H 'Content-Type: application/json' -d '{"email":"owner@example.com","password":"change-me-please"}' "$SITE/api/auth/sign-in"; }
write_something() { sign_in && curl -skf -o /dev/null -b "$WORK/cookies" -H "Origin: $SITE" -H 'Content-Type: application/json' -d "{\"title\":\"$1\",\"formatProfile\":\"feature\"}" "$SITE/api/projects"; }
site_works() { curl -skf "$SITE/api/health" && curl -skf -H 'Accept: text/html' "$SITE/" | grep -qi '<div id="root"' && sign_in; }
set_line() { sed -i "s|^$1=.*|$1=$2|" "$SERVER/.env"; }
phase() { sed -n 's/^phase=//p' "$SERVER/.writers-room/journal" 2>/dev/null; }

# publish <name> <Dockerfile>: a new version of the program appears on GitHub. Its Dockerfile starts
# from an image that is here already, so that building takes a second.
publish() {
  printf '%s\n' "$2" >"$GITHUB/deploy/Dockerfile"
  git -C "$GITHUB" add -A && git -C "$GITHUB" commit -qm "$1"
}
# take_back <file>...: the next version has these files as they are in the one that runs, HERE.
take_back() { git -C "$GITHUB" checkout -q "$HERE" -- "$@"; }
good() { printf 'FROM %s/base:new AS %s\nLABEL test=%s' "$OFFLINE" "$PROJECT" "$1"; }
broken() { printf 'FROM %s/base:new AS %s\nCOPY apps/server/src/broken.ts src/\nLABEL test=%s\nCMD ["node", "--import", "tsx", "src/broken.ts", "%s"]' "$OFFLINE" "$PROJECT" "$1" "$2"; }

# cut_off <phase> [started|healthy]: starts an update and pulls the plug when it is in that phase and the app is stopped (or:
# has started; or: works).
cut_off() {
  local worker there='' until=$((SECONDS + 300)) app
  (cd "$SERVER" && exec ./writers-room update) >"$WORK/cut" 2>&1 </dev/null &
  while [ -z "$there" ] && [ "$SECONDS" -lt "$until" ]; do
    sleep 0.1
    [ "$(phase)" = "$1" ] || continue
    app=$(docker inspect --format '{{.State.Running}} {{.State.Health.Status}}' "$(container app)" 2>/dev/null)
    case "${2:-stopped} $app" in 'healthy true healthy' | 'started true '*) there=yes ;; [!s]* | started* | *' true '*) ;; *) there=yes ;; esac
  done
  worker=$(cat "$SERVER/.writers-room/worker")
  kill -9 -- "-$worker" "$!" 2>/dev/null
  wait "$!" 2>/dev/null
  cp "$WORK/cut" "$WORK/out"
  # What was running for the update in Docker itself would be gone after a power failure, too.
  docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" --filter label=com.docker.compose.oneoff=True | xargs -r docker rm -fv >/dev/null
  [ -n "$there" ]
}
# power_is_back [<how often to look>]: the server has restarted, and everything that was running starts by itself. Does the
# site work then?
power_is_back() {
  local all
  all=$(docker ps -q --filter "label=com.docker.compose.project=$PROJECT" --filter label=com.docker.compose.oneoff=False)
  # shellcheck disable=SC2086
  docker kill $all >/dev/null && docker start $all >/dev/null
  for _ in $(seq 1 "${1:-150}"); do ! site_works >/dev/null 2>&1 || return 0; sleep 0.2; done
  return 1
}
# app_health_is <what Docker says about the app> <seconds to wait for it>
app_health_is() {
  local until=$((SECONDS + $2))
  until [ "$(docker inspect --format '{{.State.Health.Status}}' "$(container app)")" = "$1" ]; do
    [ "$SECONDS" -lt "$until" ] || return 1
    sleep 0.5
  done
}
# damage_the_database: a file without which it does not start is empty now.
damage_the_database() {
  docker stop "$(container db)" >/dev/null
  docker run --rm --network none --volumes-from "$(container db)" "$OFFLINE/caddy:2" sh -c ': >/var/lib/postgresql/data/global/pg_control'
  docker start "$(container db)" >/dev/null
}
# shut_the_database: it runs, but nobody gets to the data of the site, because the disk has lost what is needed first for that.
shut_the_database() {
  local file
  file=$(sql "select pg_relation_filepath('pg_attribute_relid_attnum_index')")
  docker stop "$(container db)" >/dev/null
  docker run --rm --network none --volumes-from "$(container db)" "$OFFLINE/caddy:2" \
    dd if=/dev/urandom of="/var/lib/postgresql/data/$file" bs=8192 seek=1 count=1 conv=notrunc 2>/dev/null
  docker start "$(container db)" >/dev/null
}
# restore <file>: with somebody who types the word.
restore() { (cd "$SERVER" && echo RESTORE | ./writers-room restore "backups/$1") >"$WORK/out" 2>&1; STATUS=$?; }
# a script that no version can convert: the app runs, but is not well.
spoil_a_script() { sql "update project_docs set format = 1, state = '\\x01020304' where project_id = (select id from projects order by created_at limit 1)"; }

cleanup() {
  [ -z "${WATCHER:-}" ] || kill "$WATCHER" 2>/dev/null
  docker rm -f "$PROJECT-private" >/dev/null 2>&1
  if [ -n "${KEEP:-}" ]; then printf '\nLeft for a look: %s\n' "$SERVER"; return; fi
  docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" | xargs -r docker rm -fv >/dev/null
  docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT" | xargs -r docker volume rm >/dev/null
  docker network ls -q --filter "label=com.docker.compose.project=$PROJECT" | xargs -r docker network rm >/dev/null
  docker images --format '{{.Repository}}:{{.Tag}}' | grep -E "^($OFFLINE/|$PROJECT-)" | xargs -r docker image rm -f >/dev/null
  docker image prune -f --filter "label=com.docker.compose.project=$PROJECT" >/dev/null
  # Files written by containers belong to root.
  rm -rf "$WORK" 2>/dev/null || docker run --rm -v "$WORK:/work" caddy:2-alpine rm -rf "/work/$PROJECT"
  rm -rf "$WORK"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# ---- What Docker says ----

part 'A port that is taken, in the words of Docker 25 to 29'
# in_plain_words <what Docker says>: what a person is told then.
in_plain_words() {
  printf '%s\n' 'Container web-1  Starting' "$1" >"$WORK/words"
  # shellcheck disable=SC2016,SC1091
  ROOT=$REPO bash -c '. "$ROOT/deploy/lib/common.sh"; SETTINGS[HTTP_PORT]=8080 LOG=$1; start_problem' - "$WORK/words"
}
while IFS= read -r line; do
  check "$line" eval 'in_plain_words "$line" | grep -qF "uses port 18099 already."'
done <<'TEXT'
Bind for 0.0.0.0:18099 failed: port is already allocated
Bind for :::18099 failed: port is already allocated
failed to bind host port 0.0.0.0:18099/tcp: address already in use
failed to bind host port [::]:18099/tcp: address already in use
failed to bind host port for 0.0.0.0:18099:172.18.0.2:80/tcp: address already in use
failed to bind host port for [::]:18099:[fd00::2]:80/tcp: address already in use
Error starting userland proxy: listen tcp4 0.0.0.0:18099: bind: address already in use
Error starting userland proxy: listen tcp6 [::]:18099: bind: address already in use
TEXT
check 'without a number: the ports from the settings' eval 'in_plain_words "failed to listen on tcp socket: address already in use" | grep -qF "uses port 8080 or 443 already."'

# ---- Preparing ----

part 'Preparing'
OLD_IMAGE=${TEST_OLD_IMAGE:-} NEW_IMAGE=${TEST_NEW_IMAGE:-}
mkdir "$WORK/old" "$GITHUB"
git -C "$REPO" archive "$OLD_COMMIT" | tar x -C "$WORK/old" || { echo "The commit $OLD_COMMIT is needed (in GitHub Actions: fetch-depth: 0)."; exit 1; }
if [ -z "$OLD_IMAGE" ]; then
  OLD_IMAGE=$OFFLINE/base:old
  # Alpine does not offer this package any more, and the program does not use it.
  sed -i 's/ && apk add --no-cache postgresql16-client//' "$WORK/old/deploy/Dockerfile"
  docker build -q -f "$WORK/old/deploy/Dockerfile" -t "$OLD_IMAGE" "$WORK/old" >/dev/null || exit 1
fi
if [ -z "$NEW_IMAGE" ]; then
  NEW_IMAGE=$OFFLINE/base:new
  docker build -q -f "$REPO/deploy/Dockerfile" -t "$NEW_IMAGE" "$REPO" >/dev/null || exit 1
fi
for name in postgres:16-alpine caddy:2-alpine; do docker image inspect "$name" >/dev/null 2>&1 || docker pull -q "$name" >/dev/null || exit 1; done
docker tag "$OLD_IMAGE" "$OFFLINE/base:old"
docker tag "$NEW_IMAGE" "$OFFLINE/base:new"
docker tag postgres:16-alpine "$OFFLINE/postgres:16"
docker tag caddy:2-alpine "$OFFLINE/caddy:2"
cat >"$WORK/new.yml" <<EOF
services:
  db: { image: "$OFFLINE/postgres:16" }
  backup: { image: "$OFFLINE/postgres:16" }
  caddy: { image: "$OFFLINE/caddy:2" }
EOF
cat >"$WORK/old.yml" <<EOF
services:
  db: { image: "$OFFLINE/postgres:16" }
  backup: { image: "$OFFLINE/postgres:16" }
  caddy: { image: "$OFFLINE/caddy:2", ports: !override ["$HTTP:80", "$HTTPS:443"] }
EOF

# A Docker that has bad days: again and again two questions in a row get no answer, in different words. While the file "full"
# is there, starting the app fails once. And the process that is named in the file "victim" is killed as soon as the web server
# has let visitors in.
mkdir "$WORK/bin"
cat >"$WORK/bin/docker" <<EOF
#!/bin/sh
case "\$1 \$2" in
  ps\ * | inspect\ * | 'image inspect' | 'volume inspect' | 'volume ls')
    n=\$((\$(cat "$WORK/questions" 2>/dev/null || echo 0) + 1))
    echo "\$n" >"$WORK/questions"
    case \$((n % 22)) in
      0 | 1) echo 'Error response from daemon: context deadline exceeded' >&2; exit 1 ;;
      11 | 12) echo 'failed to connect to the docker API at unix:///var/run/docker.sock: connect: no such file or directory' >&2; exit 1 ;;
    esac ;;
esac
case "\$*" in
  *' up '*' app'*) [ ! -e "$WORK/full" ] || { rm "$WORK/full"; echo 'Error response from daemon: write /var/lib/docker/x: no space left on device' >&2; exit 1; } ;;
  *'caddy reload'*) [ ! -e "$WORK/victim" ] || { "$(command -v docker)" "\$@"; victim=\$(cat "$WORK/victim"); rm "$WORK/victim"; exec kill -9 "\$victim"; } ;;
esac
exec "$(command -v docker)" "\$@"
EOF
chmod +x "$WORK/bin/docker"

# A Docker that is late: it has not looked at the app since its start, so it says "starting", which can last half an hour.
# And what stands in the file "trouble" happens while it builds.
mkdir "$WORK/late"
cat >"$WORK/late/docker" <<EOF
#!/bin/sh
if [ "\$1" = build ] && [ -e "$WORK/trouble" ]; then mv "$WORK/trouble" "$WORK/trouble-now"; bash "$WORK/trouble-now" >/dev/null 2>&1; fi
case "\$*" in *'.State.Health.Status}}'*) ;; *) exec "$(command -v docker)" "\$@" ;; esac
says=\$("$(command -v docker)" "\$@") || exit
for id; do :; done
service=\$("$(command -v docker)" inspect --format '{{index .Config.Labels "com.docker.compose.service"}}' "\$id")
[ "\$service" != app ] || says=\$(printf '%s' "\$says" | sed 's/[a-z]*healthy\$/starting/')
printf '%s\n' "\$says"
EOF
chmod +x "$WORK/late/docker"

export GIT_AUTHOR_NAME=test GIT_AUTHOR_EMAIL=test@example.com GIT_COMMITTER_NAME=test GIT_COMMITTER_EMAIL=test@example.com
git init -q -b main "$GITHUB"
cp -a "$WORK/old/." "$GITHUB/"
publish 'the version from before' "FROM $OFFLINE/base:old"
git clone -q "$GITHUB" "$SERVER"
# The settings as somebody has filled them in by hand, with an example value left and no line break at the end.
printf '%s\n' 'DOMAIN=localhost' "APP_ORIGIN=$SITE" 'SESSION_SECRET=5b0c7a1f0e6d4d0c9a3e2f1b8c7d6e5f' 'POSTGRES_PASSWORD=8c1f0a9b7e6d5c4b' \
  "HTTP_PORT=$HTTP" "HTTPS_PORT=$HTTPS" 'BOOTSTRAP_OWNER_EMAIL=owner@example.com' 'BOOTSTRAP_OWNER_NAME=Owner' >"$SERVER/.env"
printf 'BOOTSTRAP_OWNER_PASSWORD=change-me-please' >>"$SERVER/.env"
chmod 600 "$SERVER/.env"

# The new version: what is in this folder now, committed or not.
find "$GITHUB" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
(cd "$REPO" && git ls-files -co --exclude-standard -z | xargs -0 -r ls -d 2>/dev/null | tar cf - -T -) | tar x -C "$GITHUB"
sed -i "s/^name: .*/name: $PROJECT-2/" "$GITHUB/docker-compose.prod.yml" # nothing here may ever touch a real site
cat >"$GITHUB/apps/server/src/broken.ts" <<'EOF'
// Stands for a version that converts the scripts and then cannot work: it stops again and again
// ("stops"), it runs and keeps reporting a problem ("ill"), it stops as soon as a visitor comes ("later"),
// or it calls itself well and gives nobody a page ("blank").
import { createServer } from 'node:http';
import { loadConfig } from './config';
import { createDb, migrate } from './db';
const db = createDb(loadConfig().DATABASE_URL);
await migrate(db);
process.on('SIGTERM', () => process.exit(0));
if (process.argv[2] === 'later') {
  createServer((req, res) => (req.headers['x-forwarded-for'] ? process.exit(1) : res.end('{"ok":true}'))).listen(3000);
} else if (process.argv[2] === 'blank') {
  await db.query('create table if not exists of_the_new_version ()');
  createServer((req, res) => res.writeHead(req.url === '/api/health' ? 200 : 500).end('{"ok":true}')).listen(3000);
} else {
  await db.query(`update projects set title = 'spoiled by the new version'`);
  console.error('Something unforeseen has happened');
  if (process.argv[2] === 'stops') process.exit(1);
  createServer((_, res) => res.writeHead(503).end('{"ok":false,"problems":["Nothing can be stored."]}')).listen(3000);
}
EOF

part 'The version from before runs, with something written in it'
(cd "$SERVER" && docker compose -f docker-compose.prod.yml -f "$WORK/old.yml" up -d --build) >"$WORK/out" 2>&1
for _ in $(seq 1 120); do ! curl -skf -o /dev/null "$SITE/api/health" || break; sleep 0.5; done
check 'the old version runs' site_works
check 'something is written' write_something 'First Draft'
OLD_RUNNING=$(running_image)

# Somebody looks at the site all the time.
(while :; do curl -sk -m 5 -H 'Accept: text/html' -w ' [%{http_code}]\n' "$SITE/" | tr -d '\n' | grep -oE 'back in a moment|\[[0-9]+\]|id="root"' | tr '\n' ' '; echo; sleep 0.2; done) >"$WORK/visitor" 2>/dev/null &
WATCHER=$!

# ---- The first update ----

part 'The first update brings a version that spoils the data and does not start'
publish 'a broken version' "$(broken 1 stops)"
git -C "$SERVER" pull -q
wr update
check 'it ends with an error' is "$STATUS" 1
check 'and says that it was taken back' said 'The update was taken back. The site is running again, with the version from before.'
check 'and that nothing is lost' said 'Nothing is lost'
check 'and names a log, which has the reason' grep -q 'Something unforeseen has happened' "$SERVER/$(sed -n 's|.*/\(logs/update-.*\.log\).*|\1|p' "$WORK/out" | tail -n 1)"
check 'the old image runs again' is "$(running_image)" "$OLD_RUNNING"
check 'the site works' site_works
check 'with the data from before' is "$(titles)" 'First Draft'
check 'visitors saw the waiting page meanwhile' grep -q 'back in a moment \[503\]' "$WORK/visitor"
check 'status speaks of it' eval 'wr status && said "was taken back"'
check '.env has the two new lines' grep -q "COMPOSE_PROJECT_NAME=$PROJECT" "$SERVER/.env"
check 'and nothing else in it has changed' is "$(head -c "$(wc -c <"$(ls "$SERVER"/.env.before-* | head -n 1)")" "$SERVER/.env")" "$(cat "$(ls "$SERVER"/.env.before-* | head -n 1)")"
check 'the copy of .env is as private as the original' is "$(stat -c %a "$SERVER"/.env.before-* | sort -u)" 600

part 'The same broken version is not tried again without asking'
BEFORE=$(started app)
wr update
check 'it says that there is nothing newer' said 'nothing newer yet than the version that did not start'
check 'and leaves the site alone' is "$(started app)" "$BEFORE"

part 'Everything was switched off with "docker compose down", and the next version does not start either'
publish 'broken in the same way' "$(broken 2 stops)"
UNNAMED=$(docker inspect --format '{{range .Mounts}}{{if eq .Type "volume"}}{{.Name}}{{end}}{{end}}' "$(container backup)")
(cd "$SERVER" && docker compose -f docker-compose.prod.yml -f "$WORK/new.yml" down) >/dev/null 2>&1
docker volume rm "$UNNAMED" >/dev/null # the image asks for one, nobody uses it, and "down" leaves it behind
wr update
check 'it says that the site is off' said 'The site is not running at the moment. This update tries to bring it back.'
check 'and brings the version from before back' is "$STATUS $(running_image)" "1 $OLD_RUNNING"
check 'the site works' site_works
check 'with the data from before' is "$(titles)" 'First Draft'

part 'A good version, and the terminal is lost in the middle; a second window follows'
publish 'a good version' "$(good 1)"
COUNT=$(backups)
(cd "$SERVER" && exec script -qefc './writers-room update' "$WORK/terminal") >/dev/null 2>&1 </dev/null &
TERMINAL=$!
for _ in $(seq 1 3000); do [ -z "$(phase)" ] || break; sleep 0.1; done
kill -9 "$TERMINAL"
wait "$TERMINAL" 2>/dev/null
wr update
check 'the second window finds the running update' said 'An update is running already'
check 'and sees it end well' is "$STATUS" 0
check 'the new image runs' isnt "$(running_image)" "$OLD_RUNNING"
check 'the site works' site_works
check 'with the data from before' is "$(titles)" 'First Draft'
check 'there is one more backup, so it was updated once' is "$(backups)" "$((COUNT + 1))"
check 'it says that there is no copy anywhere else yet' said 'All backups are on this server only.'
check 'the image from before is kept' is "$(image "$PROJECT-app:previous")" "$OLD_RUNNING"
check 'something new can be written' write_something 'Second Draft'

# ---- Ordinary days ----

part 'Nothing new, but a trace of an update that was cut off, although the site has come back and been used since'
printf '%s\n' phase=going-back 'when=2026-01-01 00:00:00 +0000' number=1 "old_app=$OLD_RUNNING" \
  "backup=$(find "$SERVER/backups" -maxdepth 1 -name '*.dump' | sort | tail -n 1)" >"$SERVER/.writers-room/journal"
BEFORE=$(started app)$(started db)$(started caddy)
wr update
check 'it leaves the site as it is' said 'It has come back by itself since.'
check 'and says that there is nothing new' said 'The newest version is running already'
check 'it warns about the example password' said 'BOOTSTRAP_OWNER_PASSWORD: It still has the example value'
check 'nothing was restarted' is "$(started app)$(started db)$(started caddy)" "$BEFORE"
check 'and nothing was put back' is "$(titles)" 'First Draft; Second Draft'
wr status
check 'status finds everything running' is "$STATUS" 0

part 'Mistakes that can be seen before a version is taken over'
HERE=$(commit)
printf '\nif then\n' >>"$GITHUB/deploy/lib/status.sh"
publish 'a mistake in the commands' "$(good 1)"
wr update
check 'a command that cannot be read' eval 'said "There is a mistake in the newest version, in the commands for the server." && is "$(commit)" "$HERE"'
take_back deploy/lib/status.sh
# shellcheck disable=SC2016
sed -i 's/^      PORT: 3000$/      PORT: 3000\n      NEW_KEY: ${NEW_KEY:?set it in .env}/' "$GITHUB/docker-compose.prod.yml"
printf '\n# The key for the new thing.\nNEW_KEY=\n' >>"$GITHUB/.env.example"
publish 'a new setting' "$(good 1)"
wr update
check 'a new setting that is not in .env yet: named and explained' eval 'said "needs a line in .env that is not there yet: NEW_KEY=" && said "The key for the new thing."'
check 'that version is not here either' is "$(commit)" "$HERE"
take_back docker-compose.prod.yml .env.example
sed -i 's/^services:$/services: nonsense/' "$GITHUB/docker-compose.prod.yml"
publish 'a mistake in the Compose file' "$(good 1)"
git -C "$SERVER" pull -q
cp -p "$SERVER/.env" "$WORK/env"
printf '\nSMTP_PASS=pa$rest_of_it\n' >>"$SERVER/.env"
wr update
check 'a file that Compose does not understand, although it is here already' said 'There is a mistake in the new version, in the file docker-compose.prod.yml.'
check 'what Compose says about the $ in a password is not in any log' eval '! grep -rq rest_of_it "$SERVER/logs"'
cp -p "$WORK/env" "$SERVER/.env"
check 'status still knows which version runs' eval 'wr status; said "(${HERE:0:7}). A newer one is in this folder"'
take_back docker-compose.prod.yml
echo 'nonsense {' >>"$GITHUB/deploy/Caddyfile"
publish 'a mistake for the web server' "$(good 2)"
cp -p "$SERVER/.env" "$WORK/env"
set_line APP_ORIGIN https://localhost:99999
wr update
check 'a setting that the new version does not accept' eval 'said "The new version does not accept these settings in .env:" && said "APP_ORIGIN is not a web address"'
cp -p "$WORK/env" "$SERVER/.env"
wr update
check 'a mistake in the settings of the web server, with its own words' eval 'said "There is a mistake in the new version, in the settings of the web server:" && quietly "It does not say why"'
check 'nothing was restarted for any of them' is "$(started app)$(started db)$(started caddy)" "$BEFORE"
docker restart "$(container caddy)" >/dev/null
for _ in $(seq 1 50); do ! curl -skf -o /dev/null "$SITE/api/health" || break; sleep 0.2; done
check 'and the web server starts again all the same' site_works
docker exec "$(container caddy)" sh -c 'echo "nonsense {" >/config/writers-room/Caddyfile'
docker restart "$(container caddy)" >/dev/null
wr status
check 'if it has nothing good any more, status sees that nobody can open the site' eval '[ "$STATUS" = 1 ] && said "NOBODY CAN OPEN IT AT THE MOMENT"'
wr update
check 'and an update does not say that it runs' eval 'said "The site is not running at the moment." && quietly "runs on as before"'
cp "$REPO/deploy/Caddyfile" "$SERVER/deploy/Caddyfile"
wr settings
check 'settings starts it again when the file is in order' eval '[ "$STATUS" = 0 ] && site_works'
git -C "$SERVER" checkout -q -- deploy/Caddyfile
(cd "$SERVER" && docker compose -f docker-compose.prod.yml -f "$WORK/new.yml" down) >/dev/null 2>&1
wr update
check 'also after "docker compose down" it is not taken for a wrong address' eval 'said "in the settings of the web server:" && quietly "the line DOMAIN"'
take_back deploy/Caddyfile
publish 'without mistakes' "$(good 1)"
wr update
check 'without the mistake the next update starts everything again' eval '[ "$STATUS" = 0 ] && site_works'
# A GitHub that wants to know who is asking, as it does when the program is private and the server has no key.
docker run -d --name "$PROJECT-private" -p "127.0.0.1:$BUSY:80" caddy:2-alpine \
  caddy respond --listen :80 --status 401 --header 'WWW-Authenticate: Basic realm="GitHub"' >/dev/null
for _ in $(seq 1 50); do ! curl -s -o /dev/null "http://127.0.0.1:$BUSY/" || break; sleep 0.2; done
git -C "$SERVER" remote set-url origin "http://127.0.0.1:$BUSY/program.git"
(cd "$SERVER" && timeout 30 env -u GIT_TERMINAL_PROMPT script -qefc './writers-room update' "$WORK/out") < <(sleep 30) >/dev/null 2>&1
check 'a program that has become private: the key is explained, and git asks nothing' eval 'said "GitHub does not let this server in." && quietly Username'
git -C "$SERVER" remote set-url origin "$GITHUB"
docker rm -f "$PROJECT-private" >/dev/null

part 'The disk is full for a moment, just when the new version is started'
publish 'a better version' "$(good 2)"
touch "$WORK/full"
PATH=$WORK/bin:$PATH wr update
check 'it goes back' eval 'is "$STATUS" 1 && site_works'
check 'and gives the reason' said 'The new version does not start. The disk of this server is full.'
check 'which is not held against the version' is "$(result)" interrupted
PATH=$WORK/bin:$PATH wr update
check 'so the next time it is installed without a question' eval 'is "$STATUS" 0 && ! said "yes or no"'
check 'the site works, with everything' eval 'site_works && is "$(titles)" "First Draft; Second Draft"'

part 'A version that stops when the first visitor comes'
PROVEN=$(running_image)
publish 'it does not last' "$(broken 3 later)"
wr update
check 'this is not called "Done"' eval 'is "$STATUS" 1 && ! said Done.'
check 'but said' said 'the app has stopped by itself and was started again'
check 'by status, too' eval 'wr status; said "HAS STOPPED BY ITSELF" || said "STOPS AND STARTS AGAIN AND AGAIN"'
publish 'a version that lasts' "$(good 1)"
wr update
check 'the next one ends well' is "$STATUS" 0
check 'and what is kept is the last one that was good' is "$(image "$PROJECT-app:previous")" "$PROVEN"
check 'the site works, with everything' eval 'site_works && is "$(titles)" "First Draft; Second Draft"'
BEFORE=$(started app)$(started db)$(started caddy)

part 'A version that cannot be built, started in two windows'
publish 'cannot be built' "$(printf '%s\nRUN sleep 5 && echo "error TS2304: Cannot find name" && exit 1' "$(good 2)")"
(cd "$SERVER" && exec ./writers-room update) >"$WORK/first" 2>&1 </dev/null &
FIRST=$!
for _ in $(seq 1 600); do [ ! -f "$SERVER/.writers-room/worker" ] || break; sleep 0.1; done
wr update
check 'it ends with an error' is "$STATUS" 1
check 'and says that the site runs on' said 'the site runs on as before'
check 'which is true' is "$(started app)$(started db)$(started caddy)" "$BEFORE"
check 'this was the window that looked on' said 'An update is running already'
wait "$FIRST"
STATUS=$?
check 'the other one ended with an error as well' is "$STATUS" 1
check 'and says the same' grep -q 'the site runs on as before' "$WORK/first"

part 'A file was changed on the server that the new version changes too'
publish 'a better version' "$(good 3)"
echo '# changed here' >>"$SERVER/deploy/Dockerfile"
wr update
check 'it names the file' said '    deploy/Dockerfile'
check 'and the way out' said 'git stash'
check 'which works' git -C "$SERVER" stash

# ---- Power failures ----

part 'The power fails while the backup is made'
check 'the plug was pulled' cut_off stopping
check 'the site is away' eval '! curl -skf "$SITE/api/health"'
wr update
check 'the next update tidies up' said 'The last update stopped half way'
check 'and goes on to the end' is "$STATUS" 0
check 'the site works' site_works
check 'with everything' is "$(titles)" 'First Draft; Second Draft'

part 'The power fails while the version from before is being put back, and somebody has removed that version'
publish 'another broken version' "$(broken 2 ill)"
check 'the plug was pulled' cut_off going-back
check 'what the new version reported was understood' said 'It runs, but reports that something is wrong: Nothing can be stored.'
sed -i 's/^old_app=.*/old_app=sha256:removed/' "$SERVER/.writers-room/journal"
wr update
check 'the next update ends with an error' is "$STATUS" 1
check 'it says what is missing' said 'The version from before is not on this server any more.'
check 'that there is nothing newer' said 'nothing newer yet than the version that did not start'
check 'and that the site does not run' said 'The site is not running at the moment. Nothing was deleted.'
publish 'a corrected version' "$(good 4)"
wr update
check 'a newer version is the way out' is "$STATUS" 0
check 'the site works' site_works
check 'with everything' is "$(titles)" 'First Draft; Second Draft'

part 'The power fails after the backup, before the new version is started'
publish 'a better version' "$(good 5)"
COUNT=$(backups)
check 'the plug was pulled' cut_off switched
wr update
check 'the next update starts the site again first, then it goes on to the end' eval 'is "$STATUS" 0 && said "The last update stopped half way"'
check 'the site works' site_works
check 'with everything' is "$(titles)" 'First Draft; Second Draft'

part 'The power fails when the new version runs; people write in it, and then it cannot work any more'
publish 'a better version' "$(good 6)"
check 'the plug was pulled' cut_off switched healthy
check 'everything comes back by itself, with the new version' eval 'power_is_back && is "$(version)" 6'
check 'something is written' write_something 'Third Draft'
spoil_a_script
wr update
check 'nothing is put back over it' said 'somebody has already written something in the new version'
check 'everything is still there' is "$(titles)" 'First Draft; Second Draft; Third Draft'
check 'there is no question that somebody would have to answer' quietly 'yes or no'
check 'it ends with an error, and with what the app reports' eval 'is "$STATUS" 1 && said "The site opens, but something is wrong with it: One script could not be converted"'
sql "update project_docs set format = 2, state = '\\x0000' where format = 1"
publish 'a better version' "$(good 7)"
wr update
check 'the next version is installed without a detour' eval 'is "$STATUS" 0 && quietly "stopped half way"'
check 'the site works, with everything' eval 'site_works && is "$(titles)" "First Draft; Second Draft; Third Draft"'

part 'The same, but nobody has written anything'
RUNNING=$(running_image)
publish 'a better version' "$(good 8)"
check 'the plug was pulled' cut_off switched healthy
check 'everything comes back by itself, and somebody looks at it' power_is_back
spoil_a_script
wr update
check 'then it goes back to the version from before' eval 'is "$STATUS" 1 && said "The update was taken back."'
check 'which runs' is "$(running_image)" "$RUNNING"
check 'the site works, with everything' eval 'site_works && is "$(titles)" "First Draft; Second Draft; Third Draft"'

part 'The power fails just before the end, when visitors are in the new version'
publish 'a better version' "$(good 9)"
check 'the plug was pulled' cut_off open healthy
check 'everything comes back by itself' power_is_back
check 'Docker has seen it well once, which decides what it says about it from now on' app_health_is healthy 30
spoil_a_script
wr update
check 'nothing goes back any more, whatever the new version reports' eval 'said "The new version is in its place." && quietly "Going back"'
check 'and it runs' is "$(version)" 9
# Docker takes a while to notice that the app complains, and another while to notice that this is over.
check 'after a while Docker has noticed, too' app_health_is unhealthy 150
sql "update project_docs set format = 2, state = '\\x0000' where format = 1"
wr status
check 'the status says at once that all is well again' eval 'is "$STATUS" 0 && quietly "SOMETHING IS WRONG"'
PATH=$WORK/late:$PATH wr status
check 'also while Docker has not looked at the app since its start' eval 'is "$STATUS" 0 && quietly "is just starting"'
PATH=$WORK/late:$PATH wr update
check 'nor does an update find anything to do then' eval 'is "$STATUS" 0 && said "There was nothing to do."'
{
  declare -p PROJECT
  declare -f container sql spoil_a_script
  echo 'spoil_a_script; docker restart "$(container app)"'
  echo 'for _ in $(seq 1 100); do ! docker exec "$(container app)" wget -qO- http://127.0.0.1:3000/api/health 2>&1 | grep 503 || break; sleep 0.3; done'
} >"$WORK/trouble"
PATH=$WORK/late:$PATH wr update
check 'unless the app has got into trouble while it was building' eval 'is "$STATUS" 1 && quietly "There was nothing to do." && said "One script could not be converted"'
sql "update project_docs set format = 2, state = '\\x0000' where format = 1"
wr update
check 'the next update finds everything in order' eval 'is "$STATUS" 0 && said "There was nothing to do." && site_works'

part 'The same, but then somebody changes a setting instead'
publish 'a better version' "$(good 10)"
check 'the plug was pulled' cut_off open healthy
power_is_back
wr settings
check 'the new version stays' is "$STATUS $(version)" '0 10'
check 'the site works, with everything' eval 'site_works && is "$(titles)" "First Draft; Second Draft; Third Draft"'

part 'A version that calls itself well and gives nobody a page, and the power fails before that is found out'
RUNNING=$(running_image)
publish 'nobody gets a page' "$(broken 5 blank)"
check 'the plug was pulled' cut_off switched healthy
power_is_back 10
wr update
check 'nobody says that the site has come back' quietly 'It has come back by itself since.'
check 'it goes back to the version from before' eval 'is "$STATUS" 1 && said "The update was taken back."'
check 'which runs, with the data from before' is "$(running_image) $(sql "select to_regclass('public.of_the_new_version') is null")" "$RUNNING t"
check 'the site works, with everything' eval 'site_works && is "$(titles)" "First Draft; Second Draft; Third Draft"'

part 'The same, but the backup from before the update is gone'
publish 'nobody gets a page' "$(broken 6 blank)"
check 'the plug was pulled' cut_off switched healthy
FILE=$(sed -n 's/^backup=.*\///p' "$SERVER/.writers-room/journal")
docker run --rm --network none -v "$SERVER/backups:/backups" "$OFFLINE/caddy:2" mv "/backups/$FILE" /backups/set-aside
power_is_back 10
wr update
check 'it says why nothing is put back' said 'the backup from before the update cannot be used any more.'
check 'and that the new version does not work' eval 'is "$STATUS" 1 && quietly "It works now" && said "It starts, but does not give a browser what it asks for"'
publish 'a corrected version' "$(good 11)"
wr update
check 'a newer version is the way out' is "$STATUS $(version)" '0 11'
check 'the site works, with everything' eval 'site_works && is "$(titles)" "First Draft; Second Draft; Third Draft"'

part 'Only the update is killed, and the next one as well, just when it has let the visitors in'
publish 'a better version' "$(good 12)"
check 'it was killed' cut_off switched healthy
(cd "$SERVER" && echo "$BASHPID" >"$WORK/victim" && PATH=$WORK/bin:$PATH exec ./writers-room update) >"$WORK/out" 2>&1 </dev/null &
wait "$!" 2>/dev/null
check 'and the next one' test ! -e "$WORK/victim"
check 'something is written' write_something 'Fourth Draft'
spoil_a_script
wr update
check 'nothing is put back over it' eval 'quietly "Going back" && is "$(titles)" "First Draft; Fourth Draft; Second Draft; Third Draft"'
check 'the new version stays' is "$(version)" 12
sql "update project_docs set format = 2, state = '\\x0000' where format = 1"

part 'The power fails before the new version is started, and the files of the database are damaged'
RUNNING=$(running_image)
publish 'a better version' "$(good 13)"
check 'the plug was pulled' cut_off switched
FILE=$(sed -n 's/^backup=.*\///p' "$SERVER/.writers-room/journal")
damage_the_database
wr update
check 'the next update can go neither on nor back, and says what can be done' eval 'is "$STATUS" 1 && said "under \"The database does not start\""'
restore "$FILE"
check 'then a backup may go first' eval 'is "$STATUS" 0 && said "in a new database."'
check 'the site works, with the version from before and with everything' eval 'site_works && is "$(running_image) $(titles)" "$RUNNING First Draft; Fourth Draft; Second Draft; Third Draft"'
wr update
check 'and the next update starts from the beginning' eval 'is "$STATUS $(version)" "0 13" && quietly "stopped half way"'

part 'The same, once the new version has been started'
publish 'a better version' "$(good 14)"
check 'the plug was pulled' cut_off switched healthy
FILE=$(sed -n 's/^backup=.*\///p' "$SERVER/.writers-room/journal")
damage_the_database
wr update
check 'the next update can go neither on nor back' eval 'is "$STATUS" 1 && said "under \"The database does not start\""'
restore "$FILE"
check 'then a backup may go first' eval 'is "$STATUS" 0 && said "in a new database."'
check 'the site works, with the new version and with everything' eval 'site_works && is "$(version) $(titles)" "14 First Draft; Fourth Draft; Second Draft; Third Draft"'
wr update
check 'and nothing is left to do' eval 'is "$STATUS" 0 && said "There was nothing to do."'

part 'The same, while a version that did not start is being taken back'
publish 'a broken version' "$(broken 7 ill)"
check 'the plug was pulled' cut_off going-back
FILE=$(sed -n 's/^backup=.*\///p' "$SERVER/.writers-room/journal")
damage_the_database
wr update
check 'the next update cannot go on' eval 'is "$STATUS" 1 && said "under \"The database does not start\""'
restore "$FILE"
check 'then a backup may go first' eval 'is "$STATUS" 0 && said "in a new database."'
check 'the site works, with the version from before and with everything' eval 'site_works && is "$(version) $(titles)" "14 First Draft; Fourth Draft; Second Draft; Third Draft"'
wr update
check 'the one that did not start is not tried again without asking' eval 'is "$STATUS $(version)" "1 14" && said "nothing newer yet than the version that did not start"'

part 'The power fails when a version that does not work has been started, and then nobody gets to the data'
publish 'a broken version' "$(broken 8 stops)"
check 'the plug was pulled' cut_off switched started
FILE=$(sed -n 's/^backup=.*\///p' "$SERVER/.writers-room/journal")
shut_the_database
check 'the site is away' eval '! power_is_back 1'
wr update
check 'the next update does not leave it at the broken version' eval 'is "$STATUS" 1 && said "under \"The database does not start\""'
restore "$FILE"
check 'a restore cannot help that version either' eval 'is "$STATUS" 1 && said "do the same restore once more: it uses the version from before the update"'
restore "$FILE"
check 'the second one takes the version from before' eval 'is "$STATUS" 0 && site_works'
check 'with everything' is "$(version) $(titles)" '14 First Draft; Fourth Draft; Second Draft; Third Draft'

# ---- Settings ----

part 'Another command has only just begun'
echo 'the last words of the command before' >"$SERVER/.writers-room/said"
echo settings >"$SERVER/.writers-room/lock.what"
exec 8>>"$SERVER/.writers-room/lock"
flock 8
wr status
exec 8>&-
check 'status does not take the last words of the one before for its own' eval 'said "At work right now: settings." && quietly "the last words"'

part 'Settings with mistakes'
BEFORE=$(started app)$(started db)$(started caddy)
wr settings now
check 'a word too many is not taken for a yes' eval 'is "$STATUS" 1 && said "does not take anything after it"'
cp -p "$SERVER/.env" "$WORK/env"
set_line SESSION_SECRET ''
set_line POSTGRES_PASSWORD 'another one'
set_line DOMAIN https://writers.example.com/
set_line APP_ORIGIN https://old.example.com
printf '%s\n' 'SMTP_PASS=pa$word' 'SMTP_HSOT=smtp.example.com' >>"$SERVER/.env"
wr settings
check 'it ends with an error' is "$STATUS" 1
check 'a missing value is named' said 'SESSION_SECRET: It is missing.'
check 'a changed database password is explained' said 'The database keeps the password it was created with'
check 'an address with https:// is corrected' said 'DOMAIN=writers.example.com'
check 'also where the other line is compared with it' eval 'said "APP_ORIGIN=https://writers.example.com:$HTTPS" && quietly "https://https://"'
check 'a $ without quotes is noticed' said "SMTP_PASS='<the same value>'"
check 'a typing mistake in a name is noticed' said 'SMTP_HSOT: No setting has this name'
check 'no value of a secret is shown' eval 'quietly "another one" && quietly "pa\$word"'
check 'the site was left alone' is "$(started app)$(started db)$(started caddy)" "$BEFORE"

part 'A new setting is used, without building anything'
cp -p "$WORK/env" "$SERVER/.env"
printf '%s\n' "SMTP_PASS='pa\$word'" >>"$SERVER/.env"
BEFORE=$(started db)$(started caddy)$(running_image)
wr settings
check 'it ends well' is "$STATUS" 0
check 'the app has it' is "$(docker exec "$(container app)" printenv SMTP_PASS)" 'pa$word'
check 'only the app was restarted' is "$(started db)$(started caddy)$(running_image)" "$BEFORE"
check 'the site works' site_works

part 'A setting the site cannot start with'
docker run -d --rm --name "$PROJECT-busy" --label "com.docker.compose.project=$PROJECT" -p "$BUSY:80" "$OFFLINE/caddy:2" >/dev/null
set_line HTTP_PORT "$BUSY"
wr settings
check 'it ends with an error' is "$STATUS" 1
check 'the port in the way is named' said "Another program on this server uses port $BUSY already."
check 'and has gone back by itself' said 'The site is running again, with the settings from before your change.'
check 'which is true' site_works

part 'The same, but that program is in the way only for a moment'
touch "$WORK/now"
# in_vain: the log of this change, once the port was asked for in vain.
in_vain() { find "$SERVER/logs" -name 'settings-*' -newer "$WORK/now" -exec grep -lE 'address already in use|port is already allocated' {} +; }
(for _ in $(seq 1 3000); do [ -z "$(in_vain)" ] || break; sleep 0.1; done; docker rm -f "$PROJECT-busy") >/dev/null 2>&1 &
wr settings
wait "$!"
check 'the program was in the way' [ -n "$(in_vain)" ]
check 'it ends well all the same' is "$STATUS" 0
check 'nobody hears of the port' quietly 'Another program'
check 'the site works' site_works
check 'also at that port' eval 'curl -s -o /dev/null -w "%{redirect_url}" "http://localhost:$BUSY/" | grep -q "^https://localhost"'

part 'The app runs, but cannot store anything, and nobody has changed a setting'
cp -p "$SERVER/.writers-room/last-good.env" "$SERVER/.env"
broken 4 ill | docker build -q -t "$PROJECT-app:latest" --label "org.opencontainers.image.revision=$(commit)" -f - "$GITHUB" >/dev/null
(cd "$SERVER" && docker compose -f docker-compose.prod.yml -f "$WORK/new.yml" up -d app) >/dev/null 2>&1
wr settings
check 'it ends with an error' is "$STATUS" 1
check 'and says what the app reports' said 'The app is not well. It runs, but reports that something is wrong: Nothing can be stored.'
check 'and that the settings are not the reason' said 'It has worked with the same settings before'
wr status
check 'status ends with an error, too' is "$STATUS" 1
check 'and has the words of the app' eval 'said "RUNS, BUT REPORTS THAT SOMETHING IS WRONG" && said "Nothing can be stored."'

# ---- Other folders ----

part 'The folder was renamed, and nobody is there to say whose data that is'
mv "$SERVER" "$WORK/renamed"
git clone -q "$GITHUB" "$WORK/another"
grep -v COMPOSE_PROJECT_NAME "$WORK/renamed/.env" >"$WORK/another/.env"
(cd "$WORK/another" && ./writers-room update) >"$WORK/out" 2>&1 </dev/null
STATUS=$?
mv "$WORK/renamed" "$SERVER"
check 'it finds the data' said "under the name \"$PROJECT\""
check 'and does not start an empty site next to it' eval 'is "$STATUS" 1 && said "Nothing was started, and nothing was changed."'
check 'which is true' is "$(docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT-2")" ''

check 'and in none of all these logs is a password' eval '! grep -rqE "$(sed -n "s/^\(SESSION_SECRET\|POSTGRES_PASSWORD\)=//p" "$SERVER/.env" | paste -sd "|")" "$SERVER/logs"'

printf '\n%s passed, %s failed, %s seconds\n' "$PASSED" "$FAILED" "$SECONDS"
[ "$FAILED" -eq 0 ]
