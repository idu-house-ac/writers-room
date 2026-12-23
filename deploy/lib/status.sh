# shellcheck shell=bash
# ./writers-room status: which version runs, is every part well, disk space, backups. Changes nothing.
# Sourced by ./writers-room.

cmd_status() {
  local service name state says times free enough well=1 last damaged=''
  [ $# -eq 0 ] || fail './writers-room status does not take anything after it.' 'Just: ./writers-room status'
  need_docker
  settings_or_stop

  say "Writers Room, $(human_date now)" ''
  if [ -z "$(container_of app)$(container_of db)" ]; then
    fail 'Nothing is installed here yet (or everything was removed).' 'Do that with: ./writers-room update'
  fi
  row Address "$(site_address)"
  case "$(site_state)" in
    away) row '' 'VISITORS SEE THE PAGE "BACK IN A MOMENT"' && well=0 ;;
    down) row '' 'NOBODY CAN OPEN IT AT THE MOMENT' && well=0 ;;
    nocert) row '' 'HAS NO CERTIFICATE YET, so browsers do not open it. It gets one by itself as soon as the' && row '' 'address leads to this server; docs/runbooks/deploy.md, "The browser warns about the certificate"' ;;
  esac
  row Version "of $(human_date "$(image_date)")$(version_remark)"
  say ''
  while read -r service name; do
    state=$(state_of "$service") says='' times=''
    # The app knows before Docker does, which after a start gives it half an hour, and it can say what is wrong.
    [ "$service" != app ] || says=$(app_says)
    [ -z "$says" ] || state=unhealthy
    if [ "$service $state$says" = 'app unhealthy' ] && [ "$(app_answers /api/health)" = 200 ]; then state=healthy; fi
    # And Docker calls the database healthy even if nobody gets to the data.
    if [ "$service $state" = 'db healthy' ]; then
      case "$(data_state)" in shut | broken) state=shut damaged=1 ;; esac
    fi
    case "$state" in healthy | running | starting | restarting) times=$(crashed "$service") ;; esac
    [ -z "$times" ] || { [ "$times" -lt 5 ] && state=crashed || state=restarting; }
    case "$state" in
      healthy | running) row "$name" "running since $(human_date "$(inspect "$(container_of "$service")" '{{.State.StartedAt}}')")" ;;
      starting) row "$name" 'is just starting' && well=0 ;;
      unhealthy)
        row "$name" 'RUNS, BUT REPORTS THAT SOMETHING IS WRONG' && well=0
        [ -z "$says" ] || row '' "$says"
        ;;
      shut) row "$name" 'RUNS, BUT NOBODY GETS TO THE DATA' && row '' "$DATA_ILL" && well=0 ;;
      crashed) row "$name" "HAS STOPPED BY ITSELF and was started again ($([ "$times" = 1 ] && echo once || echo "$times times") so far)" && well=0 ;;
      restarting) row "$name" "STOPS AND STARTS AGAIN AND AGAIN (${times:-many} times so far)" && well=0 ;;
      *) row "$name" 'IS NOT RUNNING' && well=0 ;;
    esac
  done <<'TEXT'
app App
db Database
caddy Web server
backup Nightly backup
TEXT
  say ''
  free=$(free_mb)
  if [ "$free" -lt 1000 ]; then
    well=0
    row 'Disk' "FULL: only $free MB are free. Nothing more can be stored soon, or already now"
    for last in "${ROOM_ADVICE[@]}"; do row '' "$last"; done
  else
    row 'Disk' "$((free / 1000)) GB free, $(df --output=pcent / | tail -n 1 | tr -d ' ') used"
    # What an update asks for at least: 1 GB, and what a backup leaves free (_room_on in deploy/backup/lib.sh).
    enough=$(($(df --output=size -B 1000000 / | tail -n 1) / 20))
    enough=$((1000 + (enough < 1000 ? 1000 : enough > 5000 ? 5000 : enough)))
    if [ "$free" -lt "$enough" ]; then row '' 'That is little; an update may ask for more. Old backups can be copied to another computer and deleted here'; fi
  fi
  say ''
  backup_status # also when the database does not work: that is when somebody needs to know
  lost_data_hint

  # Work under way, or cut off
  if ! flock -n "$STATE/lock" true 2>/dev/null && [ -n "$(at_work)" ]; then
    if [ -s "$STATE/lock.waits" ]; then
      status_restore
      say '' "./writers-room $(at_work) is waiting for an answer in another window. $(cut -d ' ' -f 3- "$STATE/lock.waits" 2>/dev/null)"
      return 0
    fi
    # Only what runs protected can be heard here (run_protected). Until then the file still has the words of the command before.
    last=''
    if kill -0 "$(cat "$STATE/worker" 2>/dev/null)" 2>/dev/null; then last=$(grep -v '^[[:space:]]*$' "$STATE/said" 2>/dev/null | tail -n 1); fi
    say '' "At work right now: $(at_work).${last:+ The last thing it said:}" ${last:+"  $last"}
    [ "$(at_work)" != update ] || say 'To watch it: ./writers-room update'
    return 0
  fi
  status_restore
  if journal_load; then
    say ''
    [ "$free" -ge 1000 ] || say 'Make room on the disk first, as it says above.'
    if [ "${JOURNAL[phase]}" = open ]; then
      say 'The last update was cut off just before its end. The new version is in its place. The rest: ./writers-room update'
    else
      say 'The last update stopped half way. Go on with it: ./writers-room update'
    fi
    if [ "${JOURNAL[phase]}" = gone-back ]; then
      say 'If that has been tried already, these may help: ./writers-room settings, or a backup: ./writers-room restore'
    elif [ -n "$damaged${JOURNAL[stuck]:-}" ]; then
      say 'If that has been tried already, a backup may help: ./writers-room restore'
      [ -z "$damaged" ] || say "$DATA_ADVICE"
    fi
    return 1
  fi
  case "$(last_update result)" in
    went-back) last='was taken back, because the new version did not start' ;;
    interrupted) last='was taken back, because something was in its way' ;;
    unsteady) last='was carried out, but the app has stopped by itself after it' ;;
    not-built) last='was not carried out, because the new version could not be built' ;;
    no-backup) last='was not carried out, because no backup could be made' ;;
    not-started) [ "$well" = 1 ] && last='' || last='did not end well: not everything could be started' ;; # over, if all is well now
    *) last='' ;;
  esac
  [ -z "$last" ] || say '' "The update of $(human_date "$(last_update when)") $last. Its log:" "  $(last_update log)"
  if [ "$free" -lt 1000 ]; then
    say '' 'Make room on the disk first, as it says above. All the steps are in docs/runbooks/deploy.md, under' '"The disk is nearly full".'
    return 1
  elif [ -n "$damaged" ]; then
    say '' "$DATA_ADVICE"
    return 1
  elif [ "$well" = 0 ]; then
    say '' 'If this does not change within a few minutes, try ./writers-room settings, which starts what is not' \
      'running and lets visitors in again, and then ./writers-room update, which puts every part in order.' \
      'If neither helps, send the output of this command to the person who looks after the program:' \
      '  docker compose logs --tail 200 app db caddy'
    return 1
  fi
  return 0
}

row() { say "$(printf '  %-15s %s' "$1" "$2")"; }

# status_restore: how the last restore went, for a month.
status_restore() {
  local when file
  when=$(date -d "$(last_restore when)" +%s 2>/dev/null) && [ $(($(date +%s) - when)) -lt 2592000 ] || return 0
  when=$(human_date "$(last_restore when)") file=$(last_restore file)
  case "$(last_restore result)" in
    done)
      say '' "On $when the backup $file was put into the site."
      [ -z "$(last_restore back)" ] || say "What was there before is still there, too: $(last_restore back)"
      ;;
    not-done) say '' "The restore of $when was not carried out; the site kept its data. Its log:" "  $(last_restore log)" ;;
    '') ;;
    *)
      if [ -n "$(last_restore number)" ] && restore_is_live "$(last_restore number)"; then
        say '' "The restore of $when was cut off, but the data of $file are in the site."
        [ -z "$(last_restore back)" ] || say "What was there before: $(last_restore back)"
      else
        say '' "The restore of $when was cut off before the data of $file were in the site." "To do it again: ./writers-room restore $file"
      fi
      ;;
  esac
}

# version_remark: the short name of the commit, and whether a newer one lies in this folder untried.
version_remark() {
  local commit
  commit=$(image_commit)
  [ -z "$commit" ] || printf ' (%s)' "${commit:0:7}"
  folder_is_installed || printf '. A newer one is in this folder; install it with ./writers-room update'
}
