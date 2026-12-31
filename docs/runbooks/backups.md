# Backups

For the person who looks after the server of Writers Room. How to use the grey boxes, and how to get onto the server, stands at the top of [deploy.md](deploy.md#getting-onto-the-server). Unless a step says "your Mac", every command here is for the server, in the folder `writers-room`:

```bash
cd ~/writers-room
```

| What you want to do | Where |
| --- | --- |
| See whether there is a good backup | [Is all well?](#is-all-well) |
| Make a backup now, and copy backups to your Mac | [Making a backup](#making-a-backup) |
| Try out once a month whether a backup works | [The practice run](#the-practice-run) |
| Bring back **one** script, or a part of it | [One script is damaged](#one-script-is-damaged) |
| Bring back everything as it was | [Bringing back everything](#bringing-back-everything) |
| Get going again when the database is damaged | [The database does not start](#the-database-does-not-start) |
| Start again after the server is lost | [A new server from one backup](#a-new-server-from-one-backup) |
| Keep a copy outside the server | [A copy in a second place](#a-copy-in-a-second-place) |
| Find out why something does not work | [When something does not work](#when-something-does-not-work) |

## What happens every night

At 03:00 UTC (the time of London in winter) the server writes everything that is stored in Writers Room into one file: accounts, projects, scripts, saved versions, comments. The site keeps running.

The file counts as a backup only after the server has loaded it into a test database and found everything in it that is on the site. If that fails, it tries again after a few minutes, and goes on until it works. If the server was off at night, it makes the backup as soon as it is on again.

The files are in the folder `backups` on the server. Their names say when they were made, in UTC: `writers-room-20261222-030000.dump` is from 22 December 2026, 03:00. Before every update and before every restore the server makes one more. Old ones are removed by themselves; [the rule is at the end](#how-many-are-kept).

As long as nothing else is set up, all of them are on the same disk as the site. So do one of these two things, better both: [copy a backup to your Mac](#copying-a-backup-to-your-mac) once a month, and [set up a second place](#a-copy-in-a-second-place), where every backup is copied by itself.

## Is all well?

In the app: open the page with all your projects. If you are an administrator, the last line says when the last backup was made. If something is wrong with the backups, it stands at the top.

On the server:

```bash
./writers-room status
```

The last lines are about the backups:

```text
  Last backup     22 Dec 2026, 03:00 UTC (5 hours ago), 31.2 KB
  Backups         12 on this server, together 344 KB
  Last copy       22 Dec 2026, 03:00 UTC (5 hours ago), in the second place
```

The last backup should not be older than a day. If something is wrong, there are more lines, which begin with `Please note` and say what it is.

This shows all the files, the newest first, with what is in them:

```bash
./writers-room backup list
```

## Making a backup

```bash
./writers-room backup
```

You see:

```text
Making a backup. The site keeps running.
Backup done: writers-room-20261222-144149.dump, 45.4 KB. It was loaded into a test database and compared: nothing is missing.
It is in the folder backups on this server.
```

After that stands the command that copies it to your Mac.

### Copying a backup to your Mac

Open a second Terminal window (Cmd+N). There you are on your Mac. Paste the command that `./writers-room backup` has shown. It looks like this:

```bash
scp 'root@YOUR.SERVER.IP:writers-room/backups/FILE' ~/Downloads/
```

The quotes have to stay. The file is now in your folder Downloads. Whoever has it can read all your scripts, so keep it in a place that only you can open.

This copies all backups that are on the server, into a folder of their own in Downloads:

```bash
mkdir -p ~/Downloads/writers-room-backups && scp 'root@YOUR.SERVER.IP:writers-room/backups/*.dump' ~/Downloads/writers-room-backups/
```

## The practice run

Do this once a month. It is the proof that you could bring everything back.

```bash
./writers-room practice
```

It loads the newest backup into a database of its own, shows what is in it, and removes that database again. The site is not changed, whatever happens. You see something like this:

```text
Practice run with backups/writers-room-20261222-030000.dump. The site and its database are not changed.
It was made 22 Dec 2026, 03:00 UTC (12 hours ago) and can be loaded completely. This is in it:

                            in this backup           on the site now
  Accounts                               2                         2
  Projects                               3                         3
  Scripts                                3                         3
  Saved versions                        41                        44
  Comments                              12                        12
  Newest edit       21 Dec 2026, 22:16 UTC    22 Dec 2026, 15:03 UTC

This backup works. The practice database has been removed again.
```

The numbers on the left should be the same as on the right, or a little smaller if people have written since then.

If it says `This backup cannot be used`, the file is damaged. Try the next older one, and tell the person who looks after the program:

```bash
./writers-room practice backups/FILE
```

If it says `That could not be tried out`, the backup is not to blame. The line above that says what was in the way, for example a full disk.

## One script is damaged

Somebody has deleted a scene, or a whole script is empty? Do not use a backup for that. It would put everything back for everybody, also the scripts that are fine. Every script has its own older versions in the app:

1. Open the script and click **History** at the top.
2. The list shows the versions that somebody has named, and the automatic ones: one for every ten minutes of writing, and one whenever the last person has left.
3. Click **Preview** at a version to read it, or **Compare with now** to see what has changed since then.
4. Click **Restore** at the right one, and then **OK**. Everybody who has the script open sees it at once.

The text that was there before is in the list, too, as "Before restore". So this can be undone in the same way. Only Owners and Writers can restore a version.

If only a few lines are missing, copy them out of the preview and paste them into the script.

## Bringing back everything

This puts the whole site back to the moment of the backup, for everybody. What was written after that is no longer there. It is right when many things are gone or wrong at once, and hardly ever otherwise. If the site does not start, begin with [The site does not work](deploy.md#the-site-does-not-work); it sends you here if a backup is what is needed.

1. Tell everybody to stop writing.

2. Look for the right backup. In the list, the date is the moment up to which everything is in it.

   ```bash
   ./writers-room backup list
   ```

3. Start, with the name from the list:

   ```bash
   ./writers-room restore backups/FILE
   ```

   At first the site keeps running. The backup is loaded next to it and checked, and you see what is in it compared with the site now, as in the practice run.

4. If it is the right one, type the word `RESTORE` in capitals and press Enter. Anything else stops here and changes nothing.

   The site goes away for about a minute. Before anything is exchanged, the present state is saved in a backup of its own. You can close the window from here on; the work goes on, and `./writers-room status` says how it ended.

5. You see `Done. The site is running with the backup from` and the date.

6. Look whether something new is missing. A project that did not exist yet when the backup was made is not there any more. It is in the backup that was made just before the restore. The browsers of the people who had it open still have its script, too: their list of projects says so, and there they can make a new project with it. Somebody who joined a project after the backup was made has to be invited again.

7. Look at who has access. Everybody signs in again, with the password they had at that time. Accounts that you have closed since then are open again: the end of the restore says how many, and on the page **People** (in the menu at your name) you close them once more. Whoever was an administrator or on the team then is that again, so look at that there, too. Members that were removed since then are back in their projects as well. You only see your own projects: ask the Owner of every project to click **Share** and remove them. Invitations that nobody had accepted yet at that time do not work any more, and neither do links for new passwords; send them again. All reading links have ended, because one of them may have been stopped since the backup was made: whoever sent one makes a new one, under **Share**, **Reading links**.

Whoever had a script open during all this has to sign in again there. Words that had not reached the server at that moment are not lost: they are in the History of the script, as "Own copy of" and the name of the person.

If it does not work:

- **It was the wrong backup.** The last line on the screen is the command that brings back exactly what was there before. Paste it; it works for 30 days. If the window is closed already, `./writers-room status` shows the same command. Words that a browser has handed in since then ("Own copy of") come along.
- **`These scripts in the backup could not be converted`**, and their names. Something was wrong with them in the backup already. Everything else is there and works. These scripts stay in the list of projects but cannot be opened; after every update the app tries again. [Send the file](deploy.md#sending-a-file-from-the-server) that is named there to the person who looks after the program.
- **`This backup cannot be used.`** The line before that says why, for example that the file is damaged. Nothing was changed. Take the next older one. If you have [a second place](#working-with-the-copies), there may be a good copy of the damaged one.
- **`The backup is not live. The site has the data it had before.`** The lines before that say why. If the app does not work with the backup, everything is put back as it was, by itself, and the message names a file for the person who looks after the program.

### The database does not start

This is rare. `./writers-room status` says that the `Database` `STOPS AND STARTS AGAIN AND AGAIN`, or that it `RUNS, BUT NOBODY GETS TO THE DATA`, and neither `./writers-room settings` nor a restart of the server (`reboot`) helps. Then its files are most likely damaged, for example after a power failure. The same steps help if the site still runs, but a command says that `a part of the database is damaged on the disk`.

1. Look at the line `Disk` in the status. If it says `FULL`, that is the reason, and nothing is damaged: [make room](deploy.md#the-disk-is-nearly-full).

2. If the site still runs, ask everybody to close it, and make a backup (`./writers-room backup`). How it ends tells you what to do:

   - `Backup done`: everything is in that file. Go on with step 4 and take this file.
   - `What can still be read is in the file backups/…`, and then `At least this is missing in it: …`: the new file has what was written since the last good backup, but not what is named there, for example `37 of 23063 comments`. If only comments or saved versions are named, the new file is usually the better one: take it in step 4. If anything else is named, go on with step 3.
   - `What can still be read is in the file backups/…`, and then `something may be missing in it`: nobody can tell for sure, but most likely it has everything. Look into it, and into the last good backup:

     ```bash
     ./writers-room practice backups/THAT-FILE
     ```

     ```bash
     ./writers-room practice
     ```

     Compare the numbers under `in this backup`. If none is smaller in the new file than in the last good backup, take the new file in step 4. If one is smaller, go on with step 3. The members of the projects are not among these numbers: when the site works again, look whether everybody still finds their projects.
   - Anything else: go on with step 3.

3. Ask the person who looks after the program first, if you can. What was written after the last good backup is only in the damaged data then, and somebody who knows Postgres may be able to read it. If you cannot ask anybody, take the last good backup in step 4. The damaged data stay on the server, so somebody can still do that later.

4. Put the backup in, with the same command as always:

   ```bash
   ./writers-room restore backups/FILE
   ```

   It finds out by itself what is still possible, reads the backup completely, and asks for the word `RESTORE`. If it asks whether to go on without a backup of the present state, type `yes`: a complete one cannot be made any more, and the damaged data stay on the server.

   If it says `Finish it first with: ./writers-room update`, do that. If the update cannot go on either, use the command above once more; from then on it may go first.

5. You see `Done.` and the site works again, with everything up to the moment of that backup. Everybody signs in again.

The damaged data stay on the server. If they are still in the same database, the last lines on the screen say so, and [What a restore leaves behind](#what-a-restore-leaves-behind) tells how to remove them. If the site got a new database, the damaged files are in a Docker volume and take up as much room as the database. The screen has shown its name; it contains the word `damaged`, and `docker volume ls` shows it again. When nobody needs it any more, this removes it:

```bash
docker volume rm THE-NAME
```

## A new server from one backup

For the case that the server is lost. You need one backup file: on your Mac, or in the second place.

1. Follow [Setting up a server](deploy.md#setting-up-a-server), steps 1 to 6. The account that you put in there is only needed until step 4; after that there are the accounts from the backup. The old settings file is not needed.

2. Bring the backup to the new server.

   If it is **on your Mac**, paste this there, in a second Terminal window (Cmd+N):

   ```bash
   scp ~/Downloads/FILE root@YOUR.SERVER.IP:writers-room/backups/
   ```

   If it is **in the second place**, put the lines that begin with `BACKUP_COPY_` into the settings file (`nano .env`), with the same values as on the old server. Then use them, and fetch the newest copy:

   ```bash
   ./writers-room settings
   ```

   ```bash
   ./writers-room backup fetch
   ```

   If the new server has already made copies of its own, it shows the newest one of each server and what is in it. The right one is marked "from another server"; name it: `./writers-room backup fetch FILE`. If it says that there is no copy, compare the line `BACKUP_COPY_TO` letter by letter with the one of the old server.

3. Put it in. If you have fetched it, the command stands on the screen already.

   ```bash
   ./writers-room restore backups/FILE
   ```

4. Type `RESTORE`, wait for `Done.`, and open the site. Everybody signs in with the address and password from before, you too. What was written after the backup may still be in people's browsers, if the site has the same web address as before: ask everybody to open the scripts they worked on last, on the computer they used. What is newer there is then in the History of the script. If a whole project is missing, their list of projects offers to make a new one with its script. The line `BOOTSTRAP_OWNER_PASSWORD` in the settings file is not used any more; delete it.

5. Make the first backup of the new server. If you have a second place, it is copied there by itself. The copies of the old server stay there as well, marked "from another server" in the list.

   ```bash
   ./writers-room backup
   ```

## A copy in a second place

With this the server copies every backup to another storage by itself, about a minute after it was made. The copy is encrypted before it leaves the server, and it is read back completely before it counts. It is off until you fill in a few lines.

You need storage that you rent for it. Two kinds work. Choose one:

- **A: S3 storage at another company** than the one of the server. The copies then survive even trouble with your account there. The steps below are for Backblaze B2; nearly every hosting company has storage of this kind.
- **B: a Hetzner Storage Box.** Quickly done, in the same account as the server. Take it if one account and one bill are more important to you.

The backups are small; the smallest size is enough.

### A: S3 storage at another company

These are the steps at [Backblaze](https://www.backblaze.com/cloud-storage) in December 2026. The first 10 GB cost nothing there, and then 6.95 USD a month for every 1,000 GB ([prices](https://www.backblaze.com/cloud-storage/pricing)); look at the page before you sign up. How much your backups take, `./writers-room status` shows in the line `Backups`.

1. Make an account for **B2 Cloud Storage**. While you do that, you are asked for the region. Take one near you, but not the city of your server: **EU Central** is in Amsterdam. It cannot be changed later.

2. In the menu on the left choose **Buckets**, then **Create a Bucket**. Think of a name that nobody else in the world has, for example with your domain in it. Choose **Private**, leave **Object Lock** off, and click **Create a Bucket**.

3. In the list of buckets, note down what stands after **Endpoint**, for example `s3.eu-central-003.backblazeb2.com`. The part between the first two dots is the region, here `eu-central-003`.

4. At the same bucket click **Lifecycle Settings** and choose to keep prior versions for a number of days: `30`. So what is deleted there stays for another 30 days, in case it was deleted by mistake. After that it really goes. (The usual setting keeps everything for ever, and the storage grows and grows.)

5. In the menu on the left choose **Application Keys**, then **Add a New Application Key**. (The "master key" that is there already does not work for this.) Give it a name, choose your bucket under **Allow Access to Bucket(s)**, tick **Allow List All Bucket Names**, choose **Read and Write**, and click **Create New Key**. Note down both parts now: the **applicationKey** is shown only once.

6. These are your lines:

   ```text
   BACKUP_COPY_TO=s3:https://THE-ENDPOINT/THE-BUCKET
   BACKUP_COPY_KEY=THE-KEY-ID
   BACKUP_COPY_SECRET='THE-APPLICATION-KEY'
   BACKUP_COPY_REGION=THE-REGION
   BACKUP_COPY_PASSWORD=THE-RANDOM-TEXT
   ```

At another company it is the same: a private **bucket**, an **access key** for it, which has two parts, the **endpoint** and the **region**. At Hetzner, for example, this is called **Object Storage** (about 6.50 EUR a month before tax on 22 December 2026); the endpoint is `fsn1.your-objectstorage.com` and the region `fsn1`, or `nbg1` or `hel1` in both, depending on where the bucket is.

Go on with [Switching it on](#switching-it-on).

### B: a Hetzner Storage Box

1. In the [Hetzner Console](https://console.hetzner.com), in the project of the server: **Storage Boxes**, **Create Storage Box**. Take the smallest one (BX11, about 3 EUR a month before tax on 22 December 2026), if possible in another place than the server. Set a password and note it down; it is not shown again. Under **Additional settings** switch on **SSH Support** and **External Reachability**. Click **Create & Buy now**.

2. The Console shows the name of the new box, for example `u123456.your-storagebox.de`. What stands before the first dot is the user name.

3. These are your lines. Put your user name in both places.

   ```text
   BACKUP_COPY_TO=sftp://u123456@u123456.your-storagebox.de:23/writers-room
   BACKUP_COPY_KEY=
   BACKUP_COPY_SECRET='THE-PASSWORD-OF-THE-BOX'
   BACKUP_COPY_REGION=
   BACKUP_COPY_PASSWORD=THE-RANDOM-TEXT
   ```

### Switching it on

1. This makes the random text for the last line, with which the copies are encrypted. Copy it.

   ```bash
   openssl rand -hex 24
   ```

2. **Write your five lines into your password manager, with all values filled in, and keep them there.** If the server is lost, they are the only way to the copies. Without BACKUP_COPY_PASSWORD nobody can read them, not even the company that stores them.

3. Copy the five lines from there into the settings file ([how](deploy.md#settings)). If lines with these names are there already, change those. If not, go to the end of the file with the arrow keys and paste the lines there.

   ```bash
   nano .env
   ```

4. Use them:

   ```bash
   ./writers-room settings
   ```

   Among the other lines you see `Copied to the second place:` and `It was read back completely: the same.` If something is wrong, it stands in the same place, and what to do about it. The site is not affected by that.

5. Try the way back once. This fetches the newest copy. If the file is still on the server, it says so.

   ```bash
   ./writers-room backup fetch
   ```

From now on `./writers-room status` has a line `Last copy`, and the app shows administrators when the last copy was made. Once a week the server also looks whether something is missing in the second place. If so, both say it.

### Working with the copies

What is there:

```bash
./writers-room backup copies
```

Bring a certain one back into the folder `backups`. Nothing on the site changes until you use `./writers-room restore`. If the file on the server is damaged, the copy takes its place, and the damaged one is called `FILE.damaged` from then on.

```bash
./writers-room backup fetch FILE
```

Copy the newest backup now, without waiting:

```bash
./writers-room backup copy
```

To switch it off, delete what stands after `BACKUP_COPY_TO=` in the settings file and run `./writers-room settings`. The copies stay where they are.

Somebody who breaks into the server could delete the copies from there as well. It is harder if the company of the storage keeps older states of it: for a bucket, that is the setting in step 4 above, elsewhere often called "versioning"; for a Storage Box, click on it, then **Snapshots**, and switch the automatic ones on. Only a backup on your own Mac is quite out of reach for them, so copy one there [once a month](#copying-a-backup-to-your-mac).

## How many are kept

| | On the server | In the second place |
| --- | --- | --- |
| all | 7 days | 7 days |
| the newest one of each week | 4 weeks | 4 weeks |
| the newest one of each month | 6 months | 12 months |

Those that were not made at night stay for 30 days: the ones from before an update or a restore, and the ones that you have made. So does a backup that was put into the site. A server that was off for a while loses nothing: in the table only days with a backup count, those of the 30 days stay until there are backups from 7 newer days, and the newest three always stay.

A file that you put into the folder yourself is never removed. Which ones are its own, the server remembers in the hidden folder `.writers-room` inside `backups`. So if you ever move the backups, move the whole folder.

To change the numbers, or the time of the nightly backup (in UTC), use these lines in the settings file ([how](deploy.md#settings)). If one of them is not there yet, add it at the end. These are the usual values. If you want more than 7 days, only the newest one of each day stays from the days before that.

```text
BACKUP_TIME=03:00
BACKUP_KEEP_DAILY=7
BACKUP_KEEP_WEEKLY=4
BACKUP_KEEP_MONTHLY=6
BACKUP_COPY_KEEP_DAILY=7
BACKUP_COPY_KEEP_WEEKLY=4
BACKUP_COPY_KEEP_MONTHLY=12
```

### What a restore leaves behind

What was on the site before a restore stays on the server as well, complete, in a database of its own: the newest one always, older ones for 30 days. After a later restore you are asked whether the older ones can go at once.

If no backup of the present state could be made first, for example because the disk was full or a part of the database is damaged, the restore says that there is no complete file of what was there before. Then that database is the only copy, and it is never removed by itself. When nobody needs it any more, this shows the names:

```bash
docker compose exec db psql -U writers_room -d postgres -Atc "select datname from pg_database where datname like '%before%' order by 1"
```

And this removes one of them, for good:

```bash
docker compose exec db dropdb -U writers_room THE-NAME
```

## When something does not work

The messages say what is wrong. The most frequent ones:

- `There is not enough free space on the server's disk`: a part of the disk always stays free for the database. See [The disk is nearly full](deploy.md#the-disk-is-nearly-full).
- `A part of the database is damaged on the disk and cannot be read.`, or `Most likely a part of the database is damaged on the disk.`: this is rare, for example after a power failure or when the disk itself is failing. No new backup can be made then, and the older ones stay. If something could still be read, the message names a file; the list of backups calls it `something may be missing: made from a damaged database`. What to do is under [The database does not start](#the-database-does-not-start), also if the site still seems to work.
- `The server cannot use its disk properly any more. The disk may be failing.`: [copy the newest backup to your Mac](#copying-a-backup-to-your-mac) now, and then write to the company that the server is rented from. If they give you another server, go on with [A new server from one backup](#a-new-server-from-one-backup).
- `The database does not answer.`, or `The database was stopped or restarted in the middle of it.`: try once more after a few minutes. If it stays like that, run `./writers-room settings`.
- `The database does not accept the password POSTGRES_PASSWORD`: somebody has changed that line in the settings file. Run `./writers-room settings`; it says where you find the old value. Put that one back.
- `The second place does not accept the user name ...` or `... does not accept BACKUP_COPY_KEY and BACKUP_COPY_SECRET`: type or copy these values once more, and put them in single quotes.
- `The second place does not answer`: for a Storage Box, look whether SSH Support and External Reachability are on, and whether the address ends in `:23/writers-room`.
- `The second place does not accept the request. Most likely BACKUP_COPY_REGION is not the region of the bucket.`: at Backblaze it is the part of the endpoint between the first two dots.
- `The second place refuses to store anything. Most likely it is full.`, or `The second place is full, or a limit set there is reached.`: look at the company how much room is left, and take a larger size. Until then the old copies stay as they are.
- `The copies there were encrypted with another password`: put the old BACKUP_COPY_PASSWORD back. If it is lost, these copies are lost, too; then give BACKUP_COPY_TO a new folder, for example `.../writers-room-2`, and start afresh.
- `The weekly check of the second place did not succeed`: what stands behind it says why. If something there is damaged or missing, give BACKUP_COPY_TO a new folder in the same way. The backups on the server are not affected.
- `The folder "backups" has been renamed or deleted`: new backups go into the folder with that name again. If the older ones are in another folder now, move them back.
- `In another window ./writers-room ... has been waiting for an answer since`: somewhere a window is still open with a question in it, perhaps on another Mac. Answer it there, or type `yes`: that one then ends, and your command goes on. How far the other one has come stands behind the question.

For everything else, send the person who looks after the program the file that is named on the screen ([how](deploy.md#sending-a-file-from-the-server)), and what the nightly service has said:

```bash
docker compose logs --tail 50 backup
```

## On your own computer

For technicians. `docker compose up` (see the [README](../../README.md)) runs the same scripts, from `deploy/backup`, and writes to `./backups` as well. The command `./writers-room` is for the server; with the development setup, use the scripts directly:

```bash
docker compose exec backup sh /scripts/backup.sh now manual
```

```bash
docker compose exec backup sh /scripts/restore.sh practice
```

A backup is an ordinary `pg_dump` file in the custom format of Postgres 16. `pg_restore` can load it into any Postgres from version 16 on.
