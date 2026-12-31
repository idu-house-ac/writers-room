#!/usr/bin/env bash
# Tests the backups, ./writers-room backup | practice | restore, with real containers. A temporary folder plays
# the server; a small stand-in plays the app: it sets up the tables with the real migrations, answers the
# health check (not well as long as a script is stored in the old way), and stores something at the moment it is
# asked to stop.
#
#   deploy/test/backup.test.sh             about ten minutes
#   KEEP=1 deploy/test/backup.test.sh      leaves folder and containers behind for a look
#
# Needs only Docker. On a Mac it runs itself inside a small Linux container, because the commands are made for
# a Linux server. TEST_PROJECT changes the name of everything it creates; TEST_RUNNER_IMAGE names another image
# for that small container.

set -u
REPO=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd -P)
PROJECT=${TEST_PROJECT:-writers-room-test-backup}
POSTGRES=postgres:16-alpine

if [ "$(uname -s)" != Linux ] || [ -n "${TEST_RUNNER_IMAGE:-}" ]; then
  WORK=$(mktemp -d "${TMPDIR:-/tmp}/$PROJECT.XXXXXX")
  docker run --rm --name "$PROJECT-runner" -e "TEST_WORK=$WORK" -e "TEST_PROJECT=$PROJECT" -e "KEEP=${KEEP:-}" \
    -v /var/run/docker.sock:/var/run/docker.sock -v "$REPO:$REPO:ro" -v "$WORK:$WORK" "${TEST_RUNNER_IMAGE:-docker:cli}" \
    sh -c "command -v bash >/dev/null || apk add --quiet --no-cache bash coreutils findutils grep sed || exit 1
           exec bash '$REPO/deploy/test/backup.test.sh'"
  RESULT=$?
  [ -n "${KEEP:-}" ] || rm -rf "$WORK"
  exit "$RESULT"
fi
WORK=${TEST_WORK:-$(mktemp -d "${TMPDIR:-/tmp}/$PROJECT.XXXXXX")}
SERVER=$WORK/server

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
  fi
}
is() { [ "$1" = "$2" ] || { printf 'expected: %s\n     got: %s\n' "$2" "$1" >>"$WORK/out" && return 1; }; }
isnt() { [ "$1" != "$2" ]; }
said() { grep -qF -- "$1" "$WORK/out"; }
# soon <seconds> <command>...: does it become true within that time?
soon() {
  local limit=$((SECONDS + $1))
  shift
  until "$@"; do
    [ "$SECONDS" -lt "$limit" ] || return 1
    sleep 0.5
  done
}

# ---- The server ----

# wr <what is typed> <arguments>...: ./writers-room on the server. STATUS is its result.
wr() {
  local typed=$1
  shift
  (cd "$SERVER" && printf '%s\n' "$typed" | ./writers-room "$@") >"$WORK/out" 2>&1
  STATUS=$?
}
# with_functions <commands>: runs commands with the functions of deploy/lib, in a function like all of them. ("eval" alone
# would hide what Bash 5.2 does with a signal, see end_on.)
with_functions() {
  # shellcheck disable=SC2016
  bash -c 'ROOT=$1 && cd "$ROOT" && for f in common backup restore settings status update; do . "deploy/lib/$f.sh"; done
    eval "main() { $2
    }"
    LOG=/dev/null PROJECT=$(project_name) && listen_for_silence && read_settings && main' - "$SERVER" "$1"
}
compose() { with_functions "compose $*"; }
container() { docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" --filter "label=com.docker.compose.service=$1" --filter label=com.docker.compose.oneoff=False; }
psql_in() { docker exec -i "$(container db)" psql -U writers_room -qXAt -v ON_ERROR_STOP=1 -d "$@"; }
sql() { psql_in writers_room -c "$1"; }
titles() { sql "select string_agg(title, '; ' order by lower(title)) from projects"; }
write() { sql "insert into projects (title, format_profile, created_by) select '$1', 'feature', id from users limit 1"; }
databases() { psql_in postgres -c "select count(*) from pg_database where datname ~ '^writers_room_($1)'"; }
newest() { find "$SERVER/backups" -maxdepth 1 -name '*.dump' | sort | tail -n 1; }
kept() { psql_in postgres -c "select max(datname) from pg_database where datname ~ '^writers_room_before_'"; }
remark() { psql_in postgres -c "select shobj_description(oid, 'pg_database') from pg_database where datname = '$(kept)'"; }
app_is_up() { [ "$(docker inspect --format '{{.State.Health.Status}}' "$(container app)")" = healthy ]; }
# box <arguments>...: a container that sees the backups, for files that only root may read.
box() { docker run --rm --network none -v "$SERVER/backups:/backups" -v "$WORK:/work" "$POSTGRES" "$@"; }

# spoil <zero|urandom> <table or index> <page>...: the disk has lost these pages of it while the server was off. The table can
# also be named by its file (base/... or global/...).
spoil() {
  local with=$1 file=$2
  [[ $file == */* ]] || file=$(sql "select pg_relation_filepath('$2')")
  shift 2
  docker stop "$(container db)" >/dev/null
  # shellcheck disable=SC2016
  docker run --rm --network none --user root --volumes-from "$(container db)" "$POSTGRES" sh -c 'with=$1 file=$PGDATA/$2 && shift 2
    for page; do dd if=/dev/$with of="$file" bs=8192 seek="$page" count=1 conv=notrunc; done' - "$with" "$file" "$@" 2>/dev/null
  docker start "$(container db)" >/dev/null
  # shellcheck disable=SC2016
  soon 60 eval '[ "$(docker inspect --format "{{.State.Health.Status}}" "$(container db)")" = healthy ]'
}

# remove_containers: everything of this test in Docker, also what a run that was killed has left behind.
remove_containers() {
  docker rm -fv "$PROJECT-clock" >/dev/null 2>&1
  docker ps -aq --filter "label=com.docker.compose.project=$PROJECT" | xargs -r docker rm -fv >/dev/null
  { docker volume ls -q --filter "label=com.docker.compose.project=$PROJECT" && docker volume ls -q | grep "^${PROJECT}_db-data-damaged-"; } |
    xargs -r docker volume rm >/dev/null
  docker network ls -q --filter "label=com.docker.compose.project=$PROJECT" | xargs -r docker network rm >/dev/null
}
cleanup() {
  if [ -n "${KEEP:-}" ]; then printf '\nLeft for a look: %s\n' "$SERVER"; return; fi
  remove_containers
  # Files written by containers belong to root.
  docker run --rm --network none -v "$WORK:/work" "$POSTGRES" find /work -mindepth 1 -delete
  rmdir "$WORK" 2>/dev/null
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# ---- Preparing ----

part 'Preparing'
remove_containers
for name in "$POSTGRES" caddy:2-alpine restic/restic:0.20.0; do docker image inspect "$name" >/dev/null 2>&1 || docker pull -q "$name" >/dev/null || exit 1; done
mkdir -p "$SERVER/apps/server" "$WORK/standin" "$WORK/shim" "$WORK/elsewhere"
cp -R "$REPO/writers-room" "$REPO/deploy" "$REPO/docker-compose.prod.yml" "$REPO/.env.example" "$SERVER/"
cp -R "$REPO/apps/server/migrations" "$SERVER/apps/server/"

# The settings have awkward characters in the password and some mistakes in the lines for the backups.
cat >"$SERVER/.env" <<EOF
COMPOSE_PROJECT_NAME=$PROJECT
DOMAIN=localhost
SESSION_SECRET=0123456789abcdef0123456789abcdef
POSTGRES_PASSWORD='p\$w #1/@:?"x'
BACKUP_TIME=3am
BACKUP_KEEP_DAILY=many
BACKUP_KEEP_DAYS=30
EOF
cat >"$WORK/standin/app.sh" <<'EOF'
#!/bin/sh
store() { psql -qc "insert into projects (title, format_profile, created_by) select 'typed at the last moment', 'feature', id from users limit 1"; }
trap 'store; exit 0' TERM
until psql -qAtc 'select 1' >/dev/null 2>&1; do sleep 0.2; done
[ "$(psql -qAtc "select to_regclass('public.app_cannot_start') is null")" = t ] || exit 1
psql -qc 'create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())' 2>/dev/null
for file in /app/apps/server/migrations/*.sql; do
  name=${file##*/}
  [ -z "$(psql -qAtc "select 1 from schema_migrations where name = '$name'")" ] || continue
  { echo 'begin;' && cat "$file" && echo ";insert into schema_migrations (name) values ('$name');commit;"; } | psql -qv ON_ERROR_STOP=1 || exit 1
done
nc -lk -p 3000 -e /standin/health.sh &
wait
EOF
cat >"$WORK/standin/health.sh" <<'EOF'
#!/bin/sh
while read -r line && [ "${#line}" -gt 1 ]; do :; done
if [ "$(psql -qAtc 'select count(*) > 0 from project_docs where format = 1')" = t ]; then
  printf 'HTTP/1.0 503 Service Unavailable\r\nContent-Length: 2\r\n\r\nno'
else
  printf 'HTTP/1.0 200 OK\r\nContent-Length: 2\r\n\r\nok'
fi
EOF
cat >"$WORK/standin/node" <<'EOF'
#!/bin/sh
case "$*" in
  *' src/cli.ts skip-unconverted')
    exec psql -qAtc 'update project_docs d set format = -format from projects p where p.id = d.project_id and d.format = 1 returning p.title' ;;
esac
EOF
chmod -R a+rx "$WORK/standin"
cat >"$WORK/extra.yml" <<EOF
services:
  app:
    image: $POSTGRES
    build: !reset null
    entrypoint: [sh, /standin/app.sh]
    stop_signal: SIGTERM
    volumes: ["$WORK/standin:/standin:ro", "$WORK/standin/node:/usr/local/bin/node:ro", "./apps/server/migrations:/app/apps/server/migrations:ro"]
  caddy: { ports: !reset null }
  copy:
    networks: [default]
    volumes: ["$WORK/elsewhere:/elsewhere"]
EOF
export WRITERS_ROOM_EXTRA_FILE=$WORK/extra.yml WRITERS_ROOM_ANSWER_LIMIT=60

compose up -d --wait db app caddy >"$WORK/out" 2>&1 || { cat "$WORK/out"; exit 1; }
sql "insert into users (email, name, colour, password_hash) select 'person' || n || '@example.com', 'Person ' || n, '#abc', 'x' from generate_series(1, 3) n" || exit 1
write 'First script'
sql "insert into project_docs (project_id, state) select id, decode(repeat(md5(id::text), 500), 'hex') from projects" || exit 1
sql "insert into sessions (id, user_id, expires_at) select 'signed in ' || email, id, now() + interval '30 days' from users" || exit 1

# ---- The tests ----

part 'The service, with mistakes in its settings'
compose up -d backup >/dev/null 2>&1
service_log() { docker logs "$(container backup)" >"$WORK/out" 2>&1; grep -qF -- "$1" "$WORK/out"; }
check 'a backup is made at once when the last night is missing' soon 30 service_log 'Backup done: writers-room-'
check 'a wrong time: says so and takes 03:00' said 'BACKUP_TIME is "3am", but it must be a time like 03:00. Using 03:00.'
check 'a wrong number: says so and takes the default' said 'BACKUP_KEEP_DAILY is "many"'
check 'the old setting BACKUP_KEEP_DAYS: one friendly line' said 'BACKUP_KEEP_DAYS in .env is no longer used'
with_functions 'backup_check_settings' >"$WORK/out" 2>&1
check './writers-room settings gets the same remarks' is "$(grep -c BACKUP_ "$WORK/out")" 2

part 'A normal backup'
sql 'create table busy (n int)'
sql 'do $$ begin loop insert into busy values (1); commit; end loop; end $$' 2>/dev/null & # thousands of times a second
wr '' backup
sql "select pg_terminate_backend(pid) from pg_stat_activity where query like 'do %'" >/dev/null
wait "$!"
check 'works while somebody is writing' is "$STATUS" 0
check 'says that nothing is missing' said 'nothing is missing'
FILE=$(newest)
check 'only root can read the file' is "$(stat -c %a "$FILE")" 600
check 'the app can show it: one row in backup_runs' is "$(sql "select ok || ' ' || kind || ' ' || bytes from backup_runs order by id desc limit 1")" "true manual $(stat -c %s "$FILE")"
check 'the test database is gone' is "$(databases check)" 0
sql 'drop table busy'

part 'A practice run'
BEFORE=$(titles)
wr '' practice
check 'works' is "$STATUS" 0
check 'says what is in the backup' grep -q 'Accounts  *3  *3$' "$WORK/out"
check 'leaves nothing behind and changes nothing' is "$(databases practice) $(titles)" "0 $BEFORE"
wr RESTORE practice "${FILE##*/}" writers_room
check 'more arguments do not make it a restore' is "$STATUS $(titles)" "1 $BEFORE"

part 'A question that nobody has answered'
mkfifo "$WORK/keyboard"
(cd "$SERVER" && exec ./writers-room restore "$FILE" <"$WORK/keyboard") >"$WORK/first" 2>&1 &
exec 8>"$WORK/keyboard" # a window that is still open somewhere
check 'the restore asks' soon 60 grep -q 'type the word RESTORE' "$WORK/first"
sleep 1
wr no backup
check 'another command says so' said 'In another window ./writers-room restore has been waiting for an answer since'
check 'and changes nothing without a yes' is "$STATUS" 1
wr yes backup
check 'with it the question is taken back, and the command goes on' is "$STATUS" 0
wait "$!"
check 'the other window says that nothing was changed' grep -q 'Stopped. Nothing was changed.' "$WORK/first"
check 'which is true' is "$(titles) $(databases restore)" "$BEFORE 0"
exec 8>&-

part 'A question that Docker never answers'
# Docker 25 does that when it is asked for a container that is just between two starts.
mkdir "$WORK/silent"
cat >"$WORK/silent/docker" <<EOF
#!/usr/bin/env bash
if [ "\$1" = exec ] && mkdir "$WORK/silent/asked" 2>/dev/null; then exec sleep 1000; fi
exec "$(command -v docker)" "\$@"
EOF
chmod +x "$WORK/silent/docker"
PATH="$WORK/silent:$PATH" wr '' status
check 'nothing waits for it for ever' [ -d "$WORK/silent/asked" ]
check 'and it is asked again' grep -q 'Database  *running since' "$WORK/out"
# Here the first of two questions in one line gets no answer, and the second does. Bash 5.2 made that an empty first answer.
with_functions 'DOCKER_LIMIT=0; docker() { [ "$2" != silent ] || { echo "Cannot connect to the Docker daemon" >&2; return 1; }; }
  work() { x="$(docker_says ps silent) $(docker_says ps)"; echo "It went on$x"; }; run_protected work; echo "status $?"' >"$WORK/out" 2>&1
check 'nothing goes on without an answer' eval 'said "does not answer any more" && said "status 1" && ! said "It went on"'
with_functions 'backup_interruptible "It stopped"; x="$(kill -TERM $$; sleep 0.1) $(date)"; echo "It went on$x"' >"$WORK/out" 2>&1
check 'nor after Ctrl+C at such a moment' eval 'said "It stopped" && ! said "It went on"'

part 'A mistake in .env, and a folder that was renamed'
cp -p "$SERVER/.env" "$WORK/env"
echo "SMTP_PASS='no quote at the end" >>"$SERVER/.env"
wr '' backup list
check 'a mistake in .env is not taken for "no backups"' eval 'said "cannot be read: there is a mistake in or just before line" && ! said "none yet"'
cp -p "$WORK/env" "$SERVER/.env"
mv "$SERVER/backups" "$SERVER/backups.old"
wr '' backup
check 'a new folder is noticed' said 'The folder "backups" has been renamed or deleted since the site was started.'
check 'and the nightly service uses it from now on' is "$(docker exec "$(container backup)" stat -c %i /backups)" "$(stat -c %i "$SERVER/backups")"
box sh -c 'rm -rf /backups/* /backups/.writers-room'
docker run --rm --network none -v "$SERVER:/server" "$POSTGRES" sh -c 'mv /server/backups.old/* /server/backups.old/.writers-room /server/backups/ && rmdir /server/backups.old'

part 'Files that are no good'
box sh -c "head -c 6000 '/backups/${FILE##*/}' >/work/cut.dump; chmod 644 /work/cut.dump; echo hello >/work/hello.dump"
wr '' practice "$WORK/cut.dump"
check 'a file cut short is found out' said 'its end is missing'
wr RESTORE restore "$WORK/cut.dump"
check 'and is not restored' is "$STATUS $(titles) $(databases 'restore|before')" "1 $BEFORE 0"
wr RESTORE restore "$WORK/hello.dump"
check 'a file that is no backup' said 'This is not a backup file'
wr RESTORE restore backups/nothing.dump
check 'a file that does not exist: shows the list' said "backups/${FILE##*/}"
SPOILED=writers-room-20260101-030000.dump
box sh -c "cp /backups/${FILE##*/} /backups/$SPOILED; printf 'made=here\nkind=nightly\ngood=yes\n' >/backups/.writers-room/files/$SPOILED
  dd if=/dev/zero of=/backups/$SPOILED bs=1 seek=5000 count=3000 conv=notrunc 2>/dev/null"
wr '' practice "$SPOILED"
check 'a good one that was damaged later is found out' said 'This backup cannot be used.'
wr '' backup list
check 'and does not count as a good one any more' grep -q "$SPOILED.*cannot be read completely" "$WORK/out"
box cp "/backups/${FILE##*/}" "/backups/$SPOILED"
wr '' practice "$SPOILED"
wr '' backup list
check 'when it is whole again, it counts again' eval 'said "$SPOILED" && ! grep -q "$SPOILED.*cannot be read" "$WORK/out"'
box rm "/backups/$SPOILED"
sql 'alter table users rename to users_gone'
wr '' backup
check 'a backup of a database in which tables are missing says so' said 'Such a backup cannot be put live.'
sql 'alter table users_gone rename to users'
USELESS=$(newest)
wr '' practice
check 'and is not taken for the newest good one' eval 'is "$STATUS" 0 && ! said "${USELESS##*/}"'

# other_backup <file> <sql>: a backup of the present database with a change.
other_backup() {
  psql_in postgres -c 'create database other template template0'
  docker exec "$(container db)" sh -c 'pg_dump -Fc -U writers_room writers_room | pg_restore -U writers_room -d other'
  psql_in other -c "$2"
  docker exec "$(container db)" pg_dump -Fc -U writers_room other >"$WORK/$1"
  psql_in postgres -c 'drop database other'
}
other_backup newer.dump "insert into schema_migrations (name) values ('999_from_the_future.sql')"
wr RESTORE restore "$WORK/newer.dump"
check 'a backup of a newer version is refused' said 'made by a newer version of Writers Room'
check 'and nothing was changed' is "$STATUS $(titles) $(databases 'restore|before')" "1 $BEFORE 0"

part 'An older backup over a newer database, live'
LAST=$(basename "$(find "$SERVER/apps/server/migrations" -name '*.sql' | sort | tail -n 1)")
sql "insert into invites (email, project_id, role, token_hash, invited_by, expires_at) select 'guest@example.com', p.id, 'reader', 'x', u.id, now() + interval '7 days' from projects p, users u limit 1"
LINK="insert into read_links (project_id, reader, title_page, buttons, fingerprint, created_by) select p.id, 'Dana', true, true, 'x', u.id from projects p, users u limit 1"
sql "$LINK"
sql "insert into users (email, name, colour, password_hash) values ('closed@example.com', 'Closed later', '#888', '')"
sql "insert into email_links (token_hash, user_id, email, expires_at) select 'x', id, email, now() + interval '1 day' from users limit 1"
other_backup older.dump "delete from schema_migrations where name = '005_backup_runs.sql'; drop table backup_runs; update projects set title = 'From the older version'"
write 'Written later'
sql "update users set closed_at = now() where email = 'closed@example.com'"
sql "alter table project_docs add column if not exists edition uuid not null default gen_random_uuid()"
wr no restore "$WORK/older.dump"
check 'without the word RESTORE nothing happens' is "$STATUS $(titles) $(databases 'restore|before')" '130 First script; Written later 0'
mkdir -p "$SERVER/.writers-room" && echo phase=switched >"$SERVER/.writers-room/journal"
wr RESTORE restore "$WORK/older.dump"
check 'nor while an update still has to be finished' is "$STATUS $(titles)" '1 First script; Written later'
# After an update that could not start any version, a backup may be just what is needed.
echo phase=gone-back >"$SERVER/.writers-room/journal"
APP=$(container app)
wr RESTORE restore "$WORK/older.dump"
check 'with it the backup is live' is "$STATUS $(titles)" '0 From the older version'
check 'and an update that was taken back counts as finished' test ! -e "$SERVER/.writers-room/journal"
check 'nobody is signed in by a session from then' is "$(sql 'select count(*) from sessions')" 0
check 'and no invitation from then opens anything' is "$(sql 'select count(*) from invites where revoked_at is null')" 0
check 'nor any reading link, and the Owners can see why' is "$(sql "select string_agg(ended || ' ' || (revoked_at <= now()), ', ') from read_links")" 'backup true'
check 'which is said' said 'Reading links do not work any more either'
check 'nor does a link that confirms an address' is "$(sql 'select count(*) from email_links')" 0
check 'it is said that a closed account is open again' said 'One account that was closed before this restore is open now.'
check 'the app runs and has brought it up to date' is "$(app_is_up && sql 'select max(name) from schema_migrations')" "$LAST"
check 'in the same container, so with the same version and settings' is "$(container app)" "$APP"
check 'the list of backups has gone along' is "$(sql "select kind from backup_runs where ok order by finished_at desc limit 1")" before-restore
check 'the data from before is kept' is "$(databases before)" 1
BACK=$(sed -n 's/^  \.\/writers-room restore \(backups\/.*\)$/\1/p' "$WORK/out")
KEPT=$(kept)
EDITIONS="select string_agg(edition::text, ' ' order by project_id) from project_docs"
OLD_EDITIONS=$(psql_in "$KEPT" -c "$EDITIONS")
sql 'delete from projects'
wr '' status
check 'status speaks of the restore, and of the way back' said "What was there before is still there, too: ./writers-room restore $BACK"
check 'next to an empty site it names a backup that has something in it' said 'There is nothing in the site, but there is a good backup on this server'
wr RESTORE restore "$BACK"
check 'the way back works, and has what was typed at the last moment' is "$STATUS $(titles)" '0 First script; typed at the last moment; Written later'
check 'a restored script is a new edition' isnt "$(sql "$EDITIONS")" "$OLD_EDITIONS"
sql "update projects set title = 'something else' where title = 'Written later'"
sql "insert into snapshots (project_id, content_hash, name, kind) select id, 'x', 'Own copy of Person 1', 'offline' from projects where title = 'First script'"
wr RESTORE restore "$KEPT"
check 'so does the kept database, without any file' is "$STATUS $(titles)" '0 First script; typed at the last moment; Written later'
check 'what a browser has handed in since then comes along' eval 'said "words that browsers had handed in since then (1)" && is "$(sql "select name from snapshots")" "Own copy of Person 1"'
# The same moment once more, as if one of the services had noted something before the list of backups was taken along.
NOTED=$(psql_in "$(kept)" -c 'select count(*) from backup_runs')
sql "delete from backup_runs; insert into backup_runs (finished_at, ok, kind, message) values
  ('2020-01-01', true, 'nightly', 'noted long ago'), (now(), true, 'check', 'noted at that moment')"
with_functions "backup_tool note restore.sh carry-over $(kept)"
check 'and what has been noted since the exchange stays in the list of backups' \
  is "$(sql "select count(*) || ' ' || string_agg(message, '; ') filter (where message like 'noted%') from backup_runs")" "$((NOTED + 1)) noted at that moment"

part 'What an update that was cut off must not go back over'
# goes_back: would the prepared database become live, or has somebody done something since? "written", or nothing if it is live.
goes_back() { with_functions "backup_tool note restore.sh go-live $PREPARED unless-written; echo \${TOLD[refused]:-}"; }
sql "insert into invites (email, project_id, role, token_hash, invited_by, expires_at) select 'asked@example.com', p.id, 'reader', 'y', u.id, now() + interval '7 days' from projects p, users u limit 1"
# The stand-in for the app makes nobody an administrator.
SOMEBODY=$(sql "select '''' || id || '''' from users order by created_at, email limit 1")
sql "update users set standing = 'admin' where id = $SOMEBODY"
# What earlier parts have done to accounts would count as well: a backup from before the accounts cannot have it.
sql 'update users set closed_at = null, email_confirmed_at = null'
COUNT=$(databases before)
for from in 'the same version' 'the version before the accounts'; do
  sql 'delete from read_links'
  [ "$from" != 'the same version' ] || sql "$LINK"
  # The columns that came with migration 007, and what they say about everybody. The reading links came even later.
  sql "insert into sessions (id, user_id, expires_at) select v, $SOMEBODY, now() + interval '30 days' from unnest(array['laptop', 'phone']) v on conflict do nothing"
  other_backup before.dump "$([ "$from" = 'the same version' ] || echo "alter table users drop column standing, drop column closed_at, drop column email_confirmed_at; alter table invites drop column declined_at; drop table read_links")"
  box cp /work/before.dump /backups/before.dump
  PREPARED=$(with_functions 'backup_tool note restore.sh prepare before.dump keep-sessions; echo "${TOLD[database]}"')
  sql "delete from sessions where id = 'laptop'"
  while IFS='|' read -r what do undo <&3; do
    sql "$do"
    check "$what, compared with $from" is "$(goes_back)" written
    sql "$undo"
  done 3<<SQL
an account was closed|update users set closed_at = now() where id = $SOMEBODY|update users set closed_at = null
an address was confirmed|update users set email_confirmed_at = now() where id = $SOMEBODY|update users set email_confirmed_at = null
an invitation was declined|update invites set declined_at = now() where email = 'asked@example.com'|update invites set declined_at = null
a reading link was made|$LINK|delete from read_links where created_at = (select max(created_at) from read_links)
somebody was given another place|insert into notifications (user_id, type, payload) values ($SOMEBODY, 'standing', '{}')|delete from notifications where type = 'standing'
SQL
  if [ "$from" = 'the same version' ]; then
    sql "update users set standing = 'guest' where id = $SOMEBODY"
    check 'an administrator has stepped down' is "$(goes_back)" written
    sql "update users set standing = 'admin' where id = $SOMEBODY"
    sql "update read_links set revoked_at = now(), ended = 'stopped'"
    check 'a reading link was stopped' is "$(goes_back)" written
    sql 'update read_links set revoked_at = null, ended = null'
  fi
  check "nothing at all, compared with $from: then it may" eval 'is "$(goes_back)" "" && is "$(databases before)" $((COUNT + 1))'
  check 'and whoever was signed out in the meantime stays so, but nobody else is' is "$(sql "select string_agg(id, ' ') from sessions where id in ('laptop', 'phone')")" phone
  with_functions "backup_tool note restore.sh go-back $(kept)"
  box rm /backups/before.dump
done
check 'nothing of this stays, and the app runs' eval 'is "$(databases before) $(databases restore)" "$COUNT 0" && soon 60 app_is_up'

part 'A backup with which the app does not start'
BEFORE=$(titles)
other_backup broken.dump 'create table app_cannot_start ()'
wr RESTORE restore "$WORK/broken.dump"
check 'goes back by itself' said 'The backup is not live. The site has the data it had before.'
check 'everything is as before' is "$STATUS $(titles | sed 's/typed at the last moment; typed/typed/') $(databases restore)" "1 $BEFORE 0"
check 'the app runs, and visitors reach it' eval 'app_is_up && said "The site is running."'

part 'A backup with a script that the installed version cannot convert'
BEFORE=$(titles)
other_backup unconverted.dump "update project_docs set format = 1; delete from backup_runs;
  insert into backup_runs (finished_at, ok, kind, message) values (now(), false, 'check', 'on another server')"
wr RESTORE restore "$WORK/unconverted.dump"
check 'is live all the same' eval 'is "$STATUS $(titles)" "0 $BEFORE" && app_is_up'
check 'and says which one cannot be opened' eval 'said "could not be converted to the version that is installed" && said "  First script"'
check 'but not in the log, which is made to be sent to somebody' eval '! grep -rq "First script" "$SERVER/logs"'
check 'what was checked on another server does not come along' is "$(sql "select count(*) > 0 and bool_and(coalesce(message, '') <> 'on another server') from backup_runs")" t

part 'No room for a backup of the present state'
sed -i 's/^_is_room() {$/&\n  REASON="The disk is nearly full." \&\& return 1/' "$SERVER/deploy/backup/backup.sh"
wr RESTORE restore "$(newest)"
check 'it says so before anything is changed' said 'The present state cannot be saved in a backup of its own first. The disk is nearly full.'
check 'and afterwards that the only copy stays' eval 'is "$STATUS" 0 && said "There is no complete file of what was there before."'
cp "$REPO/deploy/backup/backup.sh" "$SERVER/deploy/backup/backup.sh"
# Both are from long ago now, and only one of them has a remark.
psql_in postgres -c "alter database $(kept) rename to writers_room_before_20260101_000000"
psql_in postgres -c 'create database writers_room_before_20260102_000000 template template0'
(cd "$SERVER" && exec ./writers-room restore "$(newest)" <"$WORK/keyboard") >"$WORK/first" 2>&1 &
exec 8>"$WORK/keyboard"
soon 60 grep -q 'type the word RESTORE' "$WORK/first"
echo RESTORE >&8
check 'later restores ask whether older data can go' soon 120 grep -q 'Remove these older ones?' "$WORK/first"
sleep 1
wr no backup
check 'which nobody in another window takes for a restore that has not begun' said '(The restore itself is finished.)'
echo yes >&8
wait "$!"
exec 8>&-
check 'the only copy is not among what goes' is "$(psql_in postgres -c "select string_agg(datname, ' ') from pg_database where datname like 'writers_room_before_202601%'")" writers_room_before_20260101_000000

part 'A damaged spot on the disk, of all places in the list of the tables'
GOOD=$(newest)
write 'In no backup'
spoil urandom pg_class_relname_nsp_index 1 2 3
wr '' backup
check 'no backup can be made, and the reason is the true one' eval 'is "$STATUS" 1 && said "A part of the database is damaged on the disk and cannot be read."'
wr $'RESTORE\nyes' restore "$GOOD"
check 'a restore asks whether to go on without one' said 'Restore without a backup of the present state?'
check 'and brings the site back' eval 'is "$STATUS" 0 && app_is_up'
check 'it says where the damaged data are, and that there is no file of them' eval 'said "a part of it is damaged on the disk" && said "There is no complete file of it"'
check 'they are never cleared away' is "$(remark)" 'There is no backup file of this one.'

part 'A damaged spot where the database looks first, so that nobody gets to the data at all'
spoil urandom pg_attribute_relid_attnum_index 1
check 'nobody does' eval '! sql "select 1"'
wr '' status
check 'status does not call that well' eval 'is "$STATUS" 1 && said "RUNS, BUT NOBODY GETS TO THE DATA" && said "under \"The database does not start\""'
wr '' backup
check 'no backup can be made, and it says what to do' eval 'is "$STATUS" 1 && said "a part of the database is damaged on the disk" && said "under \"The database does not start\""'
wr RESTORE restore "$GOOD"
check 'a restore brings the site back' eval 'is "$STATUS" 0 && app_is_up && said "There is no complete file of it"'
check 'the damaged data are never cleared away' is "$(remark)" 'There is no backup file of this one.'

part 'A damaged spot that makes the database look empty'
spoil zero pg_namespace 0
wr '' backup
check 'it is not taken for a new one' eval 'is "$STATUS" 1 && said "A part of the database is damaged on the disk and cannot be read."'
wr $'RESTORE\nyes' restore "$GOOD"
check 'a restore brings the site back' eval 'is "$STATUS" 0 && app_is_up'
check 'the damaged data are never cleared away' is "$(remark)" 'There is no backup file of this one.'

part 'Every night one, whatever the clock does'
cat >"$WORK/shim/date" <<'EOF'
#!/bin/sh
case " $* " in *' -d '*) exec busybox date "$@" ;; esac
exec busybox date -d "@$(($(busybox date +%s) + $(cat /shim/offset)))" "$@"
EOF
printf '#!/bin/sh\nexec busybox sleep 0.3\n' >"$WORK/shim/sleep"
chmod a+rx "$WORK/shim" "$WORK/shim/date" "$WORK/shim/sleep"
clock() { # in one step: the service looks at it all the time
  echo $(($(date -u -d "$1" +%s) - $(date -u +%s))) >"$WORK/shim/offset.new" && mv "$WORK/shim/offset.new" "$WORK/shim/offset"
}
made() { find "$WORK/nights" -maxdepth 1 -name '*.dump' | wc -l; }
has_made() { [ "$(made)" -ge "$1" ]; }
mkdir "$WORK/nights"
clock '2030-03-01 14:00:00'
docker run -d --name "$PROJECT-clock" --network "${PROJECT}_default" -v "$WORK/shim:/shim:ro" -v "$WORK/nights:/backups" \
  -v "$SERVER/deploy/backup:/scripts:ro" -e PATH=/shim:/usr/local/bin:/usr/bin:/bin -e PGHOST=db -e PGUSER=writers_room \
  -e PGDATABASE=writers_room -e 'PGPASSWORD=p$w #1/@:?"x' "$POSTGRES" sh /scripts/backup.sh >/dev/null
check 'one at once when it starts for the first time' soon 20 has_made 1
clock '2030-03-02 02:59:58'
check 'one at 03:00' soon 20 has_made 2
docker restart "$PROJECT-clock" >/dev/null
sleep 2
clock '2030-03-02 01:30:00'
sleep 2
clock '2030-03-02 03:00:10'
sleep 2
check 'no more after a restart, or when the clock is put back and passes 03:00 again' is "$(made)" 2
clock '2030-03-03 14:00:00'
check 'one at once after a night without power' soon 20 has_made 3
sleep 2
docker logs "$PROJECT-clock" >"$WORK/out" 2>&1
check 'and only one' is "$(made)" 3
docker rm -fv "$PROJECT-clock" >/dev/null

part 'Which backups stay'
# Two years of backups with gaps, of every kind, a few of them no good; the database works out in another way what
# must stay. "Days" are days that have a backup.
box sh -c '
  mkdir -p /work/keep/.writers-room/files
  echo x >/work/keep/.writers-room/since
  n=0; t=$(($(date +%s) - 3600))
  while [ $n -lt 260 ]; do
    n=$((n + 1)); t=$((t - 9000 - (n * 7919) % (n * 2000)))
    kind=nightly; [ $((n % 5)) != 0 ] || kind=before-update; [ $((n % 7)) != 0 ] || kind=manual
    good=yes usable=yes compared=''; [ $((n % 11)) != 0 ] || usable=no; [ $((n % 13)) != 0 ] || good=no; [ $((n % 17)) != 0 ] || compared=no
    name=writers-room-$(date -u -d "@$t" +%Y%m%d-%H%M%S).dump
    echo backup >/work/keep/$name
    printf "made=here\nkind=%s\ngood=%s\nusable=%s\ncompared=%s\nbytes=7\n" $kind $good $usable $compared >/work/keep/.writers-room/files/$name
    [ $good$usable$compared = yesyes ] || kind=useless
    echo "$name|$kind"
  done >/work/names
  echo "of somebody else" >/work/keep/notes.txt
  cp "/backups/'"$(basename "$(newest)")"'" /work/keep/writers-room-20200101-000000.dump
  chmod -R a+rX /work/keep /work/names'
docker run --rm --network none -v "$SERVER/deploy/backup:/scripts:ro" -v "$WORK/keep:/backups" -e BACKUP_KEEP_DAILY=7 -e BACKUP_KEEP_WEEKLY=4 -e BACKUP_KEEP_MONTHLY=6 "$POSTGRES" sh /scripts/backup.sh clear-up >"$WORK/out" 2>&1
{
  echo 'create temp table f (name text, kind text); copy f from stdin with (delimiter $$|$$);'
  cat "$WORK/names"
  printf '\\.\n'
  cat <<'SQL'
with t as (select *, to_timestamp(substr(name, 14, 15), 'YYYYMMDD-HH24MISS')::timestamp t from f),
r as (select *, row_number() over (order by t desc) n,
  dense_rank() over (order by date_trunc('day', t) desc) d, row_number() over (partition by date_trunc('day', t) order by kind = 'nightly' desc, t desc) of_day,
  dense_rank() over (order by date_trunc('week', t) desc) w, row_number() over (partition by date_trunc('week', t) order by kind = 'nightly' desc, t desc) of_week,
  dense_rank() over (order by date_trunc('month', t) desc) m, row_number() over (partition by date_trunc('month', t) order by kind = 'nightly' desc, t desc) of_month
  from t where kind <> 'useless')
, limit_day as (select least(min(t)::date, (now() - interval '30 days')::date) as l from r where d <= 7)
select name from r, limit_day where n <= 3 or d <= 7 or (w <= 4 and of_week = 1) or (m <= 6 and of_month = 1) or (kind <> 'nightly' and t::date >= l)
union all select name from t, limit_day where kind = 'useless' and t::date >= l;
SQL
} | docker exec -i -e PGTZ=UTC "$(container db)" psql -U writers_room -qXAt | sort >"$WORK/expected"
check "of 260 files the right $(wc -l <"$WORK/expected") stay (all of 7 days, one for 4 weeks and 6 months, special ones 30 days)" \
  is "$(cd "$WORK/keep" && find . -maxdepth 1 -name '*.dump' | sed 's/^..//' | sort | tr '\n' ' ')" "$( (echo writers-room-20200101-000000.dump; cat "$WORK/expected") | sort | tr '\n' ' ')"
check 'a file somebody has put there stays' test -f "$WORK/keep/notes.txt"

part 'A copy in a second place'
cat >>"$SERVER/.env" <<'EOF'
BACKUP_COPY_TO=/elsewhere/copies
BACKUP_COPY_PASSWORD=a long password, kept elsewhere
EOF
wr '' backup copy
check 'the newest backup is copied and read back' said 'It was read back completely: the same.'
copy_is_noted() { [ "$(sql "select ok || ' ' || file from backup_runs where kind = 'copy'")" = "true $(basename "$(newest)")" ]; }
check 'and noted for the app' soon 40 copy_is_noted
check 'the second place holds nothing readable' docker run --rm --network none -v "$WORK/elsewhere:/elsewhere:ro" "$POSTGRES" sh -c '! grep -rlE "PGDMP|project_docs" /elsewhere'
# What was copied so far is missing there now, and the weekly check is due with the next copy.
docker run --rm --network none -v "$WORK/elsewhere:/elsewhere" "$POSTGRES" mv /elsewhere/copies/data /elsewhere/copies/data-elsewhere
box sh -c 'echo 1 >/backups/.writers-room/copy/last-check'
wr '' backup
wr '' backup copy
check 'the weekly check notices that something is missing' said 'The weekly check of the second place did not succeed.'
last_check() { [ "$(sql "select ok from backup_runs where kind = 'check' order by finished_at desc limit 1")" = "$1" ]; }
check 'and the app can say so' soon 40 last_check f
wr '' status
check 'like status' said 'The weekly check of the second place did not succeed.'
NEWEST=$(newest)
docker run --rm --network none -v "$WORK/elsewhere:/elsewhere" "$POSTGRES" find /elsewhere -mindepth 1 -delete
box sh -c "cp '/backups/${NEWEST##*/}' /backups/writers-room-20991231-030000.dump && cd /backups/.writers-room/files && cp '${NEWEST##*/}' writers-room-20991231-030000.dump"
wr '' backup copy
check 'a place that somebody has emptied is filled again' eval 'said "The second place is empty. Setting it up." && said "Copied to the second place"'
check 'with the newest backup, not with one that has a date in the future' said "Copied to the second place: ${NEWEST##*/}"
check 'and what was wrong with the old one is over' soon 40 last_check t
box sh -c 'rm /backups/writers-room-20991231-030000.dump /backups/.writers-room/files/writers-room-20991231-030000.dump'
SUM=$(box sha256sum "/backups/${NEWEST##*/}" | cut -c1-64)
box sh -c 'mkdir /work/lost && mv /backups/*.dump /backups/.writers-room /work/lost/'
wr '' backup fetch
check 'it comes back to a server that has lost everything' is "$STATUS $(box sha256sum "/backups/${NEWEST##*/}" | cut -c1-64)" "0 $SUM"
wr '' practice "backups/${NEWEST##*/}"
check 'and can be loaded' is "$STATUS" 0
box sh -c "dd if=/dev/zero of='/backups/${NEWEST##*/}' bs=1 seek=5000 count=3000 conv=notrunc 2>/dev/null"
wr '' backup fetch "${NEWEST##*/}"
check 'it also comes back if the file on this server is damaged' is "$STATUS $(box sha256sum "/backups/${NEWEST##*/}" | cut -c1-64)" "0 $SUM"
check 'which is set aside' eval 'said "It is called ${NEWEST##*/}.damaged now." && box test -f "/backups/${NEWEST##*/}.damaged"'
sed -i 's/^BACKUP_COPY_PASSWORD=.*/BACKUP_COPY_PASSWORD=another long password/' "$SERVER/.env"
wr '' backup copies
check 'without the right password nobody gets in' said 'encrypted with another password'
cp -p "$WORK/env" "$SERVER/.env"
with_functions backup_apply_settings
check 'when it is switched off, the app does not speak of it any more' is "$(sql "select count(*) from backup_runs where kind in ('copy', 'check')")" 0

part 'Damaged spots in an index, and in what only Postgres itself uses'
wr '' backup
GOOD=$(newest)
write 'In the last backup'
spoil urandom projects_pkey 0
spoil urandom base/4/1249 10 # the pattern for new databases
spoil urandom base/5/2659 1  # the database "postgres", from which others are made
wr '' backup
REST=$(newest)
check 'nobody can say that everything is in the backup, so it is not called one' eval 'is "$STATUS" 1 && said "under \"The database does not start\""'
check 'but what can still be read is in a file' eval 'isnt "$REST" "$GOOD" && said "What can still be read is in the file backups/${REST##*/}, but something may be missing in it."'
wr '' backup list
check 'the list says so, too' said 'something may be missing: made from a damaged database'
wr '' practice
check 'the last backup is still the one from before' eval 'is "$STATUS" 0 && said "Practice run with backups/${GOOD##*/}."'
wr '' practice "$REST"
check 'a look into the file shows what is in it' eval 'is "$STATUS" 0 && said "So something may be missing in it." && ! said "This backup works."'
wr $'RESTORE\nyes' restore "$REST"
check 'and it can be put into the site' eval 'is "$STATUS" 0 && app_is_up'
write 'Only on the site'
check 'with everything, and with a new index' eval 'case "$(titles)" in *"In the last backup"*"Only on the site"*) ;; *) false ;; esac'
wr '' status
check 'nothing speaks of damage any more' eval 'said "  Last backup     " && ! said "damaged on the disk"'

part 'A lost piece of a table, of which Postgres itself says nothing'
wr '' backup
GOOD=$(newest)
# When it is a rule for what may stand in a table that is lost, Postgres cannot write the file any more, see below.
sql "do 'declare c record; begin
  for c in select conrelid::regclass as tab, conname from pg_constraint where contype = ''c'' and conrelid <> 0 loop
    execute format(''alter table %s drop constraint %I'', c.tab, c.conname);
  end loop; end'"
sql vacuum # as after every backup: an index alone knows only what is in pages that have been tidied up
spoil zero project_docs 0
spoil zero pg_constraint "$(sql "select split_part(trim('()' from ctid::text), ',', 1) from pg_constraint where conname = 'project_docs_pkey'")"
wr '' backup
check 'the backup notices it' eval 'is "$STATUS" 1 && said "A part of the database is damaged on the disk and cannot be read."'
MISSING='At least this is missing in it: 1 of 1 scripts, notes of the database about its own tables.'
check 'and says what is missing, also of what Postgres notes about the tables' said "$MISSING"
wr '' practice "$(newest)"
check 'a look into the file says it, too' eval 'is "$STATUS" 0 && said "$MISSING"'
wr '' practice
check 'next to the last good one the numbers show what is missing' grep -qE '^  Scripts +1 +0$' "$WORK/out"
wr $'RESTORE\nyes' restore "$GOOD"
check 'the last good one brings it back' is "$STATUS $(sql 'select count(*) from project_docs')" '0 1'
spoil zero pg_constraint "$(sql "select split_part(trim('()' from ctid::text), ',', 1) from pg_constraint where contype = 'c' and conrelid = 'projects'::regclass limit 1")"
wr '' backup
check 'when it is such a rule that is lost, no backup can be made, and the reason is the true one' \
  eval 'is "$STATUS" 1 && said "A part of the database is damaged on the disk and cannot be read."'
wr $'RESTORE\nyes' restore "$GOOD"
check 'the last good one helps then as well' is "$STATUS $(sql "select count(*) > 0 from pg_constraint where contype = 'c' and conrelid = 'projects'::regclass")" '0 t'
write 'Only on the site again'

part 'So many of them that no other database can be made'
spoil urandom base/1/2659 1 # the second pattern, "template1"
wr '' backup
check 'no backup can be made, and the reason is the true one' eval 'is "$STATUS" 1 && said "A part of the database is damaged on the disk and cannot be read."'
wr RESTORE restore "$GOOD"
check 'the backup is put into a new one' eval 'is "$STATUS" 0 && app_is_up && said "in a new database."'
check 'without what is newer' eval 'case "$(titles)" in *"Only on the site again"*) false ;; *"In the last backup"*) ;; *) false ;; esac'
check 'what could still be read was saved first' eval 'said "this puts back what could still be read before" && said "restore backups/$(basename "$(newest)")"'
wr '' status
check 'the status knows that it is in the site' said 'was put into the site.'
check 'and speaks no more of damage' eval '! said "damaged on the disk"'
wr RESTORE restore "$(newest)"
check 'and can be put back' eval 'is "$STATUS" 0 && case "$(titles)" in *"Only on the site again"*) ;; *) false ;; esac'

part 'A damaged spot that stops the whole database whenever somebody asks for the data'
spoil zero pg_class "$(sql "select split_part(trim('()' from ctid::text), ',', 1) from pg_class where relname = 'pg_class_oid_index'")"
wr RESTORE restore "backups/${NEWEST##*/}"
check 'the backup is put into a new one' eval 'is "$STATUS" 0 && said "in a new database."'
check 'and the site works, with its contents' eval 'app_is_up && is "$(sql "select count(*) from projects where title = '"'First script'"'")" 1'

part 'A damaged list of accounts, so that the database calls every password wrong'
spoil zero global/1260 0
wr RESTORE restore "backups/${NEWEST##*/}"
check 'nobody is told to change the password: the backup is put into a new one' eval 'is "$STATUS" 0 && app_is_up && said "in a new database." && ! said POSTGRES_PASSWORD'

part 'A database that does not start any more'
docker exec "$(container db)" sh -c 'head -c 8192 /dev/zero >/var/lib/postgresql/data/global/pg_control'
docker kill "$(container db)" >/dev/null
docker start "$(container db)" >/dev/null
wr '' backup
check 'the commands name the part of the runbook that helps' eval 'is "$STATUS" 1 && said "under \"The database does not start\""'
wr '' status
check 'status uses the words that are written there' said 'STOPS AND STARTS AGAIN AND AGAIN'
check 'and still knows the backups' said '  Last backup     '
cp -p "$SERVER/.env" "$WORK/env"
sed -i '/^POSTGRES_PASSWORD=/d' "$SERVER/.env"
wr RESTORE restore "backups/${NEWEST##*/}"
check 'without a setting that it needs, the files are not to blame' eval 'is "$STATUS" 1 && said "POSTGRES_PASSWORD" && said "Nothing was changed." && ! said damaged'
cp -p "$WORK/env" "$SERVER/.env"
wr RESTORE restore "backups/${NEWEST##*/}"
check 'the backup is put into a new one' said 'in a new database.'
check 'and the site works' eval 'is "$STATUS" 0 && app_is_up'
check 'with its contents' is "$(sql "select count(*) from projects where title = 'First script'")" 1
check 'the damaged files are kept' docker volume inspect "$(sed -n 's/.*Docker volume \([^ ,]*\).*/\1/p' "$WORK/out")"

printf '\n%s checks passed, %s failed, %s seconds\n' "$PASSED" "$FAILED" "$SECONDS"
[ "$FAILED" = 0 ]
