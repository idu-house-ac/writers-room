# The server

For the person who looks after the server of Writers Room. You do not have to know how servers work: every step is a command to paste, and what you see afterwards.

**How to use the grey boxes.** Each box is one command. Copy it (the button at its right edge does that), paste it into the Terminal window with Cmd+V and press Enter. Wait until the line that ends in `#` is back before you do the next one. Words in capitals, such as YOUR.SERVER.IP, stand for something of your own; replace them before you press Enter.

| What you want to do | Where |
| --- | --- |
| Get onto the server. Always the first step | [Getting onto the server](#getting-onto-the-server) |
| Install the newest version | [Updating](#updating) |
| Change a setting, send emails | [Settings](#settings) |
| Give somebody a new password, close an account | [People and passwords](#people-and-passwords) |
| Get the site going again | [The site does not work](#the-site-does-not-work) |
| Understand a message on the screen | [After an update](#if-an-update-looks-different), [after a change of settings](#settings), [with the backups](backups.md#when-something-does-not-work) |
| The round to do once a month | [Once a month](#once-a-month) |
| See the backups, make one, bring something back | [backups.md](backups.md) |
| Set up a new server | [Setting up a server](#setting-up-a-server) |
| Change to another server | [Moving to another server](#moving-to-another-server) |

## Getting onto the server

1. Open the program Terminal on your Mac: press Cmd+Space, type `Terminal`, press Enter.

2. Connect. YOUR.SERVER.IP is the address of the server, four numbers with dots between them. The Hetzner Console shows it under **Servers**.

   ```bash
   ssh root@YOUR.SERVER.IP
   ```

   The address of your site does as well, without `https://`: `ssh root@writers.example.com`. (Not if it goes through another company first, such as Cloudflare with the orange cloud.)

   You see a few lines of greeting, and then a line that ends in `#`, for example `root@writers:~#`. From now on, what you type happens on the server.

3. Go into the folder of Writers Room. The commands on this page work only there.

   ```bash
   cd ~/writers-room
   ```

   The line now ends in `~/writers-room#`.

When you are done, close the window.

If it looks different:

- `Are you sure you want to continue connecting (yes/no/[fingerprint])?` This comes once for every new server. Type `yes` and press Enter.
- `Permission denied (publickey)`, or the question `root@YOUR.SERVER.IP's password:` The server does not know this Mac. Press Ctrl+C, then use the Mac it was set up with, or [let this one in](#letting-another-mac-in). Only if the server was set up without a key, there is a password; type it and press Enter. You do not see anything while you type.
- `WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!` That is right if you have just set up a new server under the old address. Then the next box makes your Mac forget the old one, and step 2 works again. Put there exactly what you typed behind `root@` in step 2, the numbers or the name. In any other case stop, and ask the person who looks after the program.

  ```bash
  ssh-keygen -R YOUR.SERVER.IP
  ```

- `Operation timed out` or `Connection refused`: see [The server does not answer](#the-server-does-not-answer).
- `./writers-room: No such file or directory`: you are not in the folder. Do step 3 again.

### Letting another Mac in

Do this for a second person as well, so that the server can still be reached when one Mac is lost.

1. On the Mac that should get in, make a key. It asks for a file name and a password; press Enter each time. If it says `Overwrite (y/n)?`, there is a key already: type `n` and press Enter.

   ```bash
   ssh-keygen -t ed25519
   ```

2. Show the public half of it, one line that begins with `ssh-ed25519`. This line is not a secret; send it to the person who can get onto the server.

   ```bash
   cat ~/.ssh/id_ed25519.pub
   ```

3. That person opens the list of keys on the server, goes to its end with the arrow keys, pastes the line there and leaves with Ctrl+O, Enter, Ctrl+X.

   ```bash
   nano ~/.ssh/authorized_keys
   ```

## Updating

An update fetches the newest version from GitHub, builds it while the site keeps running, makes a backup, and then changes over. For that last part the site is away for a minute or two. The new version first has to show that it works. If it does not, the update goes back to the version from before by itself.

A quiet moment is best, but nobody has to leave. Whoever opens the site meanwhile sees a page that says "Back in a moment" and loads again by itself. A script that is open somewhere connects again by itself, too, or asks to load the page again.

Before you start, you can look whether the newest version is a good one. On the GitHub page of the program, above the list of files, stands the newest change with a small sign: a green tick means that it was built, installed and tested automatically, a yellow dot that this is still going on (it takes some minutes). With a red cross, wait for the next version.

### The first time

The version that brings the command `./writers-room` needs a longer line, once. Two things before that:

- It changes the way scripts are stored. Ask everybody to close Writers Room in the browser, and to open it again when you are done. (In a page that was left open, scripts say "Not allowed to open this script" after that. Loading the page again is all it needs.)
- Backups are kept by [a new rule](backups.md#how-many-are-kept). The ones that are there now stay for 30 days, as before.

Then, on the server:

```bash
cd ~/writers-room && git pull && ./writers-room update
```

First you see a long list of file names. After that it looks like this:

```text
Writers Room update, 22 Dec 2026, 14:40 UTC

Added the line COMPOSE_FILE=docker-compose.prod.yml to .env. A copy of the file as it was: .env.before-20261222-144007
Getting the newest version...
  Nothing newer than what is here already.
Building the new version. The site keeps running meanwhile. This can take five minutes...
Built. Now the site is away for a minute or two; visitors see a page that says so.
Making a backup of everything written so far, and testing that it can be restored...
  backups/writers-room-20261222-144054.dump
Starting the new version. The first start can take some minutes, if it has to convert the scripts...
The site is open again. Watching for a minute whether it stays that way...

Done. The site is running again, with the version of 22 Dec 2026, 14:37 UTC.

All backups are on this server only. If the server is ever lost, they are lost with it.
How to keep a copy in a second place: docs/runbooks/backups.md, under "A copy in a second place".

You can close this window.
```

What counts is the word **Done**. Open the site and look at one of your scripts.

The two lines about the backups come after every update until there is [a second place](backups.md#a-copy-in-a-second-place) for them. There can also be remarks about your settings. They can wait, except this one: if it says that an account has the example password, [give it a new one](#somebody-has-forgotten-the-password) right away.

### Every other time

```bash
./writers-room update
```

It says the same things, without the list of file names. As soon as you see the word "Building", you can close the window or lose the connection: the work goes on. `./writers-room status` tells you later how it ended. If you type the update command again in the meantime, it shows the update that is running. Should the server itself have restarted in the middle, type it again, too: it finishes the update, or takes it back.

### The update that brings the page "People"

Since then Writers Room knows who belongs to your team, and who is a guest. **Guests** see only the projects they are invited to. **Our team** can also start projects and invite people. **Administrators** look after the accounts as well. Nobody has to prepare anything, and everybody stays signed in. When the update is done:

1. Sign in with the account that was the first one here. It is the administrator now. Click on your name at the top right, then on **People**. (If that is not in the menu, somebody else is the administrator. [This command](#nobody-can-open-the-page-people) makes you one, too.)
2. Look at everybody in the list. Whoever is an Owner of a project is on the team already, everybody else is a guest: choose **Our team** for those who should start projects or invite people, and click **Change**. If you do not know somebody, click **Close account**. When you are through, click **This is right** above the list.
3. Make somebody whom you trust the second administrator. Then a forgotten password never needs this server.
4. If emails are set up, everybody is asked above their projects whether their address is theirs, until they have confirmed it. They click **Send me a link** and open the link in the email. Only then can they get a new password by email.

Readers now see the script and its comments, and no longer the earlier versions. The email addresses of the others are now only shown to the Owners of a project, and to administrators on the page People.

If you should ever want the version from before back: only by [putting back the backup](backups.md#bringing-back-everything) from before the update, together with the person who looks after the program. It must not simply be undone on GitHub: the old version does not know that an account is closed, and lets that person in again.

### If an update looks different

Nothing has changed for anybody:

- `The newest version is running already. There was nothing to do.` All is well.
- An error or a question before the line `Writers Room update` (this can only happen the first time): the new version could not be fetched. If it asks for a `Username`, the program has been made private on GitHub, and the server needs a key: press Ctrl+C and see [The key for GitHub](#the-key-for-github). The same goes for `Permission denied (publickey)`. Send anything else to the person who looks after the program.
- `These settings in .env must be corrected first`, `The new version does not accept these settings in .env`, or `The new version needs a line in .env that is not there yet`: correct or add the lines that are named ([Settings](#settings)), then start the update again.
- `GitHub does not let this server in.` See [The key for GitHub](#the-key-for-github).
- `Only 1.4 GB of this server's disk are free` or `There is not enough free space on the server's disk`: see [The disk is nearly full](#the-disk-is-nearly-full).
- `There is a mistake in the new version` or `The new version could not be built`: the last line names a file. [Send it](#sending-a-file-from-the-server) to the person who looks after the program, and start the update again when there is a corrected version.

Something has happened:

- `The update was taken back.` The new version did not start. The site is running with the version from before, and nothing is lost. If the lines above it name something that you can put right, such as a full disk, do that and start the update again. If not, [send the file](#sending-a-file-from-the-server) that is named there, and wait for a corrected version.
- `The newest version is running, but the app has stopped by itself and was started again.` The site is open, and what was written is stored, but it can stop again at any time. [Send the file](#sending-a-file-from-the-server) that is named there.
- `somebody has already written something in the new version`: the last update was cut off, for example because the server restarted, and the site was open again in the meantime. Going back would lose what was written since, so the new version stays. It also stays if you read `the backup from before the update cannot be used any more`: then there is nothing to go back to. If the lines after that say `It works now, with everything that was written.`, all is well. If not, do what stands there.
- `The site opens, but something is wrong with it:` What it is stands behind that. If you cannot put it right yourself, [send the file](#sending-a-file-from-the-server) that is named there.
- `The site is not running at the moment.` Do what stands under it. If that does not help, go on with [The site does not work](#the-site-does-not-work).

It asks something:

- `Try the same one once more? Type yes or no:` There is no newer version than the one that did not start. Type `no` and wait for a corrected one.
- `In another window ./writers-room ... has been waiting for an answer since`: somewhere a window is still open with a question in it, perhaps on another Mac. Answer it there, or type `yes`: that one then ends, and your command goes on. How far the other one has come stands behind the question, for example `(Nothing has been changed there yet.)`.
- `This folder has no site yet, but this server has the data of a Writers Room`: that comes after the folder of the program was renamed or moved. If there has only ever been one Writers Room on this server, type `yes`.

### Sending a file from the server

The messages name files such as `/root/writers-room/logs/update-20261222-144007.log`. To get one onto your Mac, open a second Terminal window (Cmd+N) and put the last part of the name in the place of FILE. Keep the quotes.

```bash
scp 'root@YOUR.SERVER.IP:writers-room/logs/FILE' ~/Downloads/
```

The file is now in your folder Downloads, and you can attach it to an email.

## Settings

All settings are in one file, `.env`. Above each line stands what it is for. Newer settings may be missing in it: `.env.example`, a file in the same folder, always has all of them, with explanations. To use one of those, write its line at the end of your file.

1. Open the file. The mouse does nothing there; you move with the arrow keys.

   ```bash
   nano .env
   ```

2. Change what stands after the `=`. A value with a `$`, a `#` or a space in it needs single quotes around it: `NAME='like this'`. They must be straight ones; the Notes app and others on the Mac like to turn them into curly ones, which do not work. Ctrl+K deletes the whole line you are in.

3. Save with Ctrl+O and Enter, then leave with Ctrl+X.

4. Use the settings:

   ```bash
   ./writers-room settings
   ```

   At the end you see `Done. The site is running with these settings:` and the address. Remarks before that are for when you have a minute.

If it looks different:

- `These settings in .env must be corrected first` or `The app does not accept these settings in .env`: nothing was changed, the site runs as before. The lines are named, and what is wrong with them. Correct them, then do step 4 again.
- `The site is running again, with the settings from before your change.` The site did not start with the new ones. The lines above that say why. Your file still has the change in it: correct it, then do step 4 again.
- `It has worked with the same settings before, so the reason is another one.` See [The site does not work](#the-site-does-not-work).
- `A newer version of the program is in this folder, but it is not installed yet.` Run `./writers-room update`. It uses the settings as well.

One line must never be changed on a running site: `POSTGRES_PASSWORD`. The database keeps the password it was created with.

### Sending emails

Without this, everything works except that no emails are sent, and you pass on the links yourself. To invite somebody, open a script, click **Share**, enter the address, click **Make an invitation link** and then **Copy invitation link**, and send them the link. A link for a new password is on the page [People](#people-and-passwords).

To have invitations and links for new passwords sent by email, you need an account at a company that sends emails for programs, or a mailbox that allows it. Look for "SMTP" in its settings. It gives you a server name, a user name and a password for these lines:

```text
SMTP_HOST=THE-SERVER-NAME
SMTP_PORT=587
SMTP_SECURE=false
SMTP_USER=THE-USER-NAME
SMTP_PASS='THE-PASSWORD'
MAIL_FROM='Writers Room <writers-room@YOUR-DOMAIN>'
```

MAIL_FROM must be an address from which that company lets you send. Some examples; with Google Workspace, [there are two ways](#google-workspace):

| Company | SMTP_HOST | SMTP_USER | SMTP_PASS | MAIL_FROM |
| --- | --- | --- | --- | --- |
| Google Workspace, with a mailbox | `smtp.gmail.com` | the email address of the mailbox | an "app password" | the same email address |
| Google Workspace, for the whole domain | `smtp-relay.gmail.com` | nothing | nothing | an address of your domain |
| Resend | `smtp.resend.com` | `resend` | an API key | an address of a domain that you have verified there |
| Postmark | `smtp.postmarkapp.com` | the "Server API token" | the same token again | an address that you have confirmed there |

Fill in the lines as described under [Settings](#settings) and run `./writers-room settings`. Near the end it says whether the mail server lets this one in:

```text
Emails: The mail server smtp.gmail.com:587 accepts SMTP_USER and SMTP_PASS. Send yourself a test one:
  docker compose exec app node --import tsx src/cli.ts check-mail --email YOUR-ADDRESS
```

Do that, with your own address at the end. The email should be there within a minute. If it is not, look into the folder for spam first.

If it says `No emails can be sent` instead, the site works as before, and the rest of the line says what is wrong:

- `does not accept SMTP_USER and SMTP_PASS`: type or copy both once more. At Google it must be an app password; the password with which you read your emails does not work.
- `There is no server with the name`: there is a mistake in SMTP_HOST.
- `does not answer`: your hosting company blocks the port. At Hetzner port 587 is open, while 25 and 465 are closed at first. DigitalOcean closes all three; use port 2525 there, if your mail company offers it.
- `No encrypted connection`: SMTP_PORT and SMTP_SECURE do not belong together.
- `does not take the email` (only the test email can tell): the company does not accept the address in MAIL_FROM, or wants something else to be set up first. Its own words stand after `It says:`.

Until it works, the app says so to whoever invites somebody, and shows the link to pass on by hand. Administrators also read above their projects that the last email could not be sent, and why. To go on without emails, delete what stands after `SMTP_HOST=` and run `./writers-room settings` again.

Once it works, everybody should confirm their address. Writers Room asks them above their projects: they click **Send me a link** and open the link in the email. A link for a new password only goes to a confirmed address.

So that nobody can use your server to send junk, there is a limit: 40 invitations by email from one person in 24 hours, and 10 to the same address. After that the links can still be passed on by hand.

### Google Workspace

The names of the buttons are those of December 2026.

**With a mailbox.** Quick, if Google lets you. The emails come from that mailbox, so take one that belongs to nobody in particular, for example `writers@YOUR-DOMAIN`, if you have one.

1. Sign in to Google with that mailbox and switch on 2-Step Verification, if it is not on yet: [myaccount.google.com/security](https://myaccount.google.com/security).
2. Open [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords) and make a password with the name `Writers Room`. It has 16 characters and is shown only once. Copy it into the line SMTP_PASS, without the spaces. Whoever has it can use the mailbox, so do not send it to anybody; it is only needed on your server.
3. If the page says that the setting is not available for your account, use the other way.

When somebody changes the password of that mailbox, Google ends the app password. Then make a new one.

**For the whole domain.** Without a password: Google lets your server in by its address. You need to be an administrator of your Google Workspace.

1. Open [admin.google.com](https://admin.google.com) and choose **Apps**, **Google Workspace**, **Gmail**, **Routing**. At **SMTP relay service** click **Configure**.
2. Give it a name, for example `Writers Room`. **Allowed senders**: Only addresses in my domains. **Authentication**: switch on **Only accept mail from the specified IP addresses** and add the address of your server, the four numbers from [Getting onto the server](#getting-onto-the-server). Leave **Require SMTP Authentication** off. **Encryption**: switch on **Require TLS encryption**. Click **Save**.
3. Leave SMTP_USER and SMTP_PASS empty. `./writers-room settings` then only says that the mail server `answers`; whether it takes your emails, the test email shows. Google says that the change can take up to 24 hours, but is usually faster. Until then the test email ends with `does not take the email`.

### Another address for the site

1. At the company where your domain is managed, let the new name point to the server ([how](#2-let-the-address-point-to-the-server)), and wait until it does.
2. Change the line `DOMAIN=` in `.env`. If there is a line `APP_ORIGIN=`, delete it.
3. Run `./writers-room settings`. The last line shows the new address; compare it letter by letter.

Everybody signs in once more at the new address. Links in old invitations lead to the old one, and so do reading links that were sent already. Whoever made a reading link copies it again under **Share** and sends it once more: it is the same link with the new address.

## People and passwords

Administrators see everybody who has an account: click on your name at the top right, then on **People**. There you say who is on the team, close accounts, and make links for new passwords.

### Somebody has forgotten the password

- **By email.** "Forgot your password?" on the sign-in page sends them a link, if [emails are set up](#sending-emails) and they have confirmed their address.
- **With a link from you.** On the page **People**, click **Link for a new password** next to their name, then **Make the link** and **Copy link**, and send it to them and to nobody else: whoever has it can sign in as that person. It works once, for 24 hours. Any administrator can do this, for another administrator too.
- **On the server**, if nobody can get to that page any more. First [get onto the server](#getting-onto-the-server) and into the folder: the line you type in must end in `~/writers-room#`.

  Replace both parts in capitals. The password needs at least 8 characters, and one that is easy to guess is refused; leave the quotes, and do not use a `'` in it.

  ```bash
  docker compose exec app node --import tsx src/cli.ts set-password --email THE-ADDRESS --password 'THE-NEW-PASSWORD'
  ```

It answers that the address has a new password and is signed out everywhere. If it looks different:

- `service "app" is not running`, `no configuration file provided`, `no such file or directory` or `command not found`: most likely you are on your Mac, or not in the folder. Look at the beginning of the line. If it does end in `~/writers-room#`, go to [The site does not work](#the-site-does-not-work).
- `There is no account for`: the address is written in another way here. This shows all of them, and what each of them is:

  ```bash
  docker compose exec app node --import tsx src/cli.ts list-users
  ```

- `But the account is closed`: the next section says how to open it.

### Nobody can open the page People

If the only administrator has left, make somebody else one, [on the server](#getting-onto-the-server):

```bash
docker compose exec app node --import tsx src/cli.ts set-standing --email THE-ADDRESS --standing admin
```

And if all accounts are closed, this opens one of them again:

```bash
docker compose exec app node --import tsx src/cli.ts open-account --email THE-ADDRESS
```

### Somebody leaves

- **One project:** open it, click **Share**, and click **Remove** next to the name. That works at once, also in a script that is open. The reading links that they have made end with it.
- **Everything:** click **Close account** on the page **People**. What they wrote stays, and you can open the account again at any time. If they were the only Owner of a project, the page then lists that project, and you can take it over.

Somebody who once had a script open may still have a copy of it on their computer, as with any document that you have shown to somebody.

## The site does not work

First look what the browser shows.

- The page "Back in a moment": Writers Room is restarting. Wait five minutes; the page loads again by itself. If it is still there after that, go on below.
- The browser cannot find the server or waits for a long time, or you read `Something went wrong on the server.`: go on below as well.
- `Not saved on the server. Keep this tab open.` at the bottom of a script, or `Scripts cannot be stored right now.` above your projects: see [Nothing can be saved](#nothing-can-be-saved).

[Get onto the server](#getting-onto-the-server) and into the folder. If you do not even get that far, see [The server does not answer](#the-server-does-not-answer).

1. Ask what is wrong. This changes nothing.

   ```bash
   ./writers-room status
   ```

   When all is well it looks like this:

   ```text
   Writers Room, 22 Dec 2026, 14:41 UTC

     Address         https://writers.example.com
     Version         of 22 Dec 2026, 14:37 UTC (580b4f6)

     App             running since 22 Dec 2026, 14:41 UTC
     Database        running since 22 Dec 2026, 14:40 UTC
     Web server      running since 22 Dec 2026, 14:40 UTC
     Nightly backup  running since 22 Dec 2026, 14:41 UTC

     Disk            44 GB free, 40% used

     Last backup     22 Dec 2026, 14:40 UTC (just now), 31.2 KB
     Backups         12 on this server, together 344 KB
     Copies          none outside this server; docs/runbooks/backups.md says how to add some
   ```

   What is not well stands there in capitals, for example `IS NOT RUNNING`, or after the words `Please note`. If the `Disk` is `FULL`, [make room](#the-disk-is-nearly-full) before anything else.

2. Start whatever is not running. This also tells you if a setting is wrong.

   ```bash
   ./writers-room settings
   ```

   If it ends with `Done.`, open the site again.

3. Still nothing? This puts every part in order, and installs the newest version if there is one.

   ```bash
   ./writers-room update
   ```

4. Still nothing? Then collect what the parts of the site have said, and send it to the person who looks after the program. This writes it into a file:

   ```bash
   { ./writers-room status; docker compose logs --tail 200 app db caddy; } 2>&1 | grep -v 'variable is not set' > logs/problem.log
   ```

   And this, in a second Terminal window (Cmd+N), brings the file to your Mac, into the folder Downloads. It contains email addresses of your team, so do not put it anywhere public.

   ```bash
   scp 'root@YOUR.SERVER.IP:writers-room/logs/problem.log' ~/Downloads/
   ```

5. Only if nobody can look into it now, and the update has said `The version from before does not start either`: the data themselves may be damaged. Then a backup from a time when all was well is the way back, see [Bringing back everything](backups.md#bringing-back-everything). What is there now is kept, so this can be undone. If the status says that the `Database` does not run, or that nobody gets to the data, see [The database does not start](backups.md#the-database-does-not-start).

Steps 1 to 4 cannot delete a script. A backup is not needed only because the site is down.

### Nothing can be saved

At the bottom of a script you read `Not saved on the server. Keep this tab open.` Administrators also see `Scripts cannot be stored right now.` above their projects.

1. Tell everybody to do just that: keep the page with their script open. What they have written is in their browser. It goes to the server by itself, within a minute after the server can store it again.

2. Ask the server what is wrong.

   ```bash
   ./writers-room status
   ```

   - `Disk` is `FULL`: [make room](#the-disk-is-nearly-full).
   - `Database` is not running: start it with `./writers-room settings`.
   - Neither of the two: collect what the parts of the site have said, as in step 4 [above](#the-site-does-not-work), and send it to the person who looks after the program.

### The server does not answer

1. Open the [Hetzner Console](https://console.hetzner.com), your project, **Servers**, and click on the server.
2. Is it off? Choose **Power**, then **Power On**. Is it running? Choose **Power**, **Power off**, wait until it is off, and then **Power On**.
3. Wait two minutes, then try the site. Everything starts by itself.

If that does not help, look at Hetzner's page for disturbances, [status.hetzner.com](https://status.hetzner.com), and whether they have written to you, for example because of a bill.

If only the name does not work, ask your Mac where it leads. The number in brackets must be the address of the server. If it is another one, or the name is unknown, correct it [at the company that manages your domain](#2-let-the-address-point-to-the-server).

```bash
ping -c 3 writers.example.com
```

### The browser warns about the certificate

The site gets its certificate by itself, a few seconds after the address points to the server. Until then `./writers-room status` says `HAS NO CERTIFICATE YET`. If you have only just changed the address, this makes it try again at once:

```bash
docker compose restart caddy
```

Wait a minute and load the page again. If the warning stays, the ports 80 and 443 may be closed: look at the firewall ([step 1 of setting up](#1-rent-the-server)).

### The disk is nearly full

The app tells administrators when more than 80% of the disk is in use, and `./writers-room status` shows how much is free. An update needs about 3 GB on a server with a disk of 40 GB, and more on a larger one (a twentieth of the disk always stays free) or if the database is large; it looks first and says how much.

1. Remove what Docker has left behind. Nothing that is in use is touched.

   ```bash
   docker builder prune -af
   ```

2. See how much room the backups and logs take.

   ```bash
   du -sh backups logs
   ```

3. If it is the backups, [copy the older ones to your Mac](backups.md#copying-a-backup-to-your-mac), then delete them here, one by one. Leave the newest ones.

   ```bash
   rm backups/FILE
   ```

4. If the disk was completely full, restart the server. Some parts may have stopped without a word. The connection ends; after two minutes everything runs again.

   ```bash
   reboot
   ```

If the disk fills up again and again, the server is too small. In the Hetzner Console choose **Rescale** for the server and take a larger one; it has to be off for that.

### The commands do not work any more

`./writers-room status` prints nothing at all or only `cannot execute binary file: Exec format error`, or `The commands for the server cannot be read` stays although you have done what it says. That can happen if the power failed in the very moment in which a new version was being written to the disk. The scripts are not in this folder, but in the database, so nothing is lost. Make the folder anew:

1. Set the old folder aside and fetch the program again.

   ```bash
   cd ~ && mv writers-room writers-room-damaged && git clone "$(git -C writers-room-damaged remote get-url origin)" writers-room
   ```

   If the last line begins with `fatal`, use the command from [Get the program](#4-get-the-program) instead.

2. Take the settings and the backups over from the old one.

   ```bash
   tr -d '\000' < writers-room-damaged/.env > writers-room/.env && chmod 600 writers-room/.env && mv writers-room-damaged/backups writers-room/
   ```

3. Install.

   ```bash
   cd ~/writers-room && ./writers-room update
   ```

   If it says that something in `.env` is missing or wrong, the end of that file may have been lost, too. The settings that worked last are in the old folder: `cp ~/writers-room-damaged/.writers-room/last-good.env ~/writers-room/.env`. Then the command above once more.

4. Open the site and look at your scripts. If all is well, the old folder can go.

   ```bash
   rm -r ~/writers-room-damaged
   ```

## Once a month

It takes about a quarter of an hour. The site is away for a minute or two, so choose a time when nobody writes.

1. [Get onto the server](#getting-onto-the-server) and into the folder.

2. Install the updates of the server itself. If it asks something in between, press Enter: that keeps things as they are.

   ```bash
   apt update && apt -y upgrade
   ```

3. Restart the server. The connection ends; you see `Connection to YOUR.SERVER.IP closed`.

   ```bash
   reboot
   ```

4. Wait two minutes, then connect again and go into the folder.

5. Install the newest version of Writers Room.

   ```bash
   ./writers-room update
   ```

6. Try out whether the newest backup works. The last line must begin with `This backup works.`

   ```bash
   ./writers-room practice
   ```

7. Make a backup and copy it to your Mac. The last line of the answer is the command for the copy; paste it into a second Terminal window (Cmd+N).

   ```bash
   ./writers-room backup
   ```

8. In the browser, open the page **People** (in the menu at your name) and look whether everybody in the list still belongs there.

9. Look at everything once more. Every part should be `running`, and there should be no `Please note`.

   ```bash
   ./writers-room status
   ```

## Setting up a server

This takes about an hour, most of it waiting. You need an account at [Hetzner](https://www.hetzner.com/cloud), access to the settings of your domain, and access to the program on GitHub as an admin. Everything below is the same on a rented server of another company; only the buttons in step 1 have other names.

### 1. Rent the server

First the key with which your Mac will get in. Open Terminal on your Mac. It asks for a file name and a password; press Enter each time. If it says `Overwrite (y/n)?`, you have a key already: type `n` and press Enter.

```bash
ssh-keygen -t ed25519
```

Show the public half of the key, one line that begins with `ssh-ed25519`. Copy the whole line.

```bash
cat ~/.ssh/id_ed25519.pub
```

Now in the [Hetzner Console](https://console.hetzner.com): open or create a project, then **Servers**, **Add server**.

- **Type**: one whose name begins with CX or CPX, with at least 2 GB of memory; 4 GB is comfortable. (CAX servers have another kind of processor, on which nobody has tried Writers Room.) On 22 December 2026 the CX23 with 4 GB and 40 GB of disk cost about 6 EUR a month before tax, in Germany and Finland. In the US and in Singapore the smallest one that fits cost 16 to 18 EUR.
- **Location**: the one closest to the team.
- **Image**: Ubuntu 26.04.
- **Networking**: leave IPv4 and IPv6 switched on.
- **SSH key**: add one and paste the line you have copied. Add the key of a second person, too. Later this is only possible [on the server itself](#letting-another-mac-in).
- **Firewalls**: create one with these incoming rules, open for everybody: ICMP, and TCP for the ports 22, 80 and 443.
- **Backups**: switch them on. They cost 20% of the price of the server. Hetzner then copies the whole disk every day and keeps the last seven copies. That helps when the server is broken. It does not replace [the copy in a second place](backups.md#a-copy-in-a-second-place): these copies are deleted together with the server.
- **Name**: for example `writers`.

Click **Create & Buy now**. After a minute the server is in the list, with its address.

### 2. Let the address point to the server

At the company where your domain is managed, add a record of the type **A**. Name: the part in front of your domain, for example `writers`. Value: the address of the server. If there is already a record with that name, change it; if there is one of the type AAAA with that name, delete it. At Cloudflare, also switch the orange cloud off ("DNS only").

Then ask your Mac. The number in brackets must be the address of your server. It can take between a minute and an hour until that is so.

```bash
ping -c 3 writers.example.com
```

### 3. Prepare the server

Connect, and answer the question with `yes`.

```bash
ssh root@YOUR.SERVER.IP
```

Install the updates and two small tools. If it says `Waiting for cache lock`, the server is still installing its own updates; it goes on by itself.

```bash
apt update && apt -y upgrade && apt -y install git nano
```

Install Docker, the program in which everything else runs. It takes a minute. The last lines speak of "rootless mode" and contain a WARNING about a "remote API"; neither concerns you.

```bash
curl -fsSL https://get.docker.com | sh
```

### 4. Get the program

The server needs a key of its own to read the program: follow [The key for GitHub](#the-key-for-github). Then:

```bash
cd ~ && git clone git@github.com:idu-house-ac/writers-room.git
```

It asks whether you trust github.com. Two lines above the question you should see `SHA256:+DiY3wvvV6TuJJhbpZisF/zLDA0zPMSvHdkr4UvCOqU`, which is [GitHub's own number](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/githubs-ssh-key-fingerprints). Type `yes` and press Enter. When it is done, go into the new folder:

```bash
cd ~/writers-room
```

### 5. Fill in the settings

This makes the settings file `.env` and writes two long random passwords into it. If there is a settings file already, it does nothing.

```bash
[ -e .env ] || sed "s/^SESSION_SECRET=.*/SESSION_SECRET=$(openssl rand -hex 32)/; s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 16)/" .env.example > .env
```

Open it, and move with the arrow keys:

```bash
nano .env
```

Four lines are yours to change. Everything else can stay as it is.

| Line | What to put after the `=` |
| --- | --- |
| `DOMAIN` | the address of the site without `https://`, for example `writers.example.com` |
| `BOOTSTRAP_OWNER_EMAIL` | your email address. With it you sign in |
| `BOOTSTRAP_OWNER_NAME` | your name, as the others see it |
| `BOOTSTRAP_OWNER_PASSWORD` | the password with which you sign in, at least 8 characters and not easy to guess, for example three or four words, in single quotes: `'like this'` |

Save with Ctrl+O and Enter, leave with Ctrl+X.

### 6. Install

```bash
./writers-room update
```

It takes about five minutes. You see:

```text
Building Writers Room. This can take five minutes...
Starting Writers Room for the first time...

Done. Open https://writers.example.com and sign in as you@example.com.
```

If it says `These settings in .env must be corrected first`, do that with `nano .env` and start it again.

### 7. The first time in the browser

1. Open the address. If the browser warns about the certificate, wait a minute and load the page again.
2. Sign in with the email address and password from step 5.
3. Click **New project**, give it a title and click **Create project**. Open it and click **Share**. Enter the email address of somebody, choose what they may do and click **Make an invitation link**. Then click **Copy invitation link** and send them the link; it works once, for seven days. Whoever joins is a guest at first: they see only the projects they are invited to. Your account is the administrator: on the page **People**, in the menu at your name, you put others [on the team](#people-and-passwords).
4. Your password is still in the settings file, and it is not needed there any more. Open the file with `nano .env`, delete the line `BOOTSTRAP_OWNER_PASSWORD`, save and leave.

What is left for the next days: [sending emails](#sending-emails) and, more important, [the copy in a second place](backups.md#a-copy-in-a-second-place).

## The key for GitHub

With it the server may read the program on GitHub, and nothing else. You need it for a new server, when the program has been made private on GitHub, and when an update says `GitHub does not let this server in`.

1. On the server, show its key. If there is none yet, this makes one.

   ```bash
   [ -e ~/.ssh/id_ed25519 ] || ssh-keygen -q -t ed25519 -N "" -f ~/.ssh/id_ed25519; cat ~/.ssh/id_ed25519.pub
   ```

   Copy the line that begins with `ssh-ed25519`.

2. Open the page of the program on GitHub, then **Settings**, **Deploy keys**, **Add deploy key**. Only admins see these settings. Give it a title, for example `writers server`, and paste the line under **Key**. Leave **Allow write access** empty. Click **Add key**.

3. If the program is on this server already, go into its folder and make sure that it uses the key:

   ```bash
   cd ~/writers-room && git remote set-url origin git@github.com:idu-house-ac/writers-room.git
   ```

   Then try it. If it asks whether you trust github.com, type `yes`. If you see nothing after that, or a few lines with names, the server is let in. `Permission denied (publickey)` means that GitHub does not know the key yet.

   ```bash
   git fetch
   ```

## Moving to another server

For a larger server at Hetzner you do not have to move: **Rescale** in the Hetzner Console does it. This is for another company, another country, or a server that you want to set up afresh. Plan an hour in which nobody writes. If the old server is lost, see [A new server from one backup](backups.md#a-new-server-from-one-backup) instead.

You will have two Terminal windows for the two servers, and a third one for your Mac. Before you start, [update](#updating) the old server, so that both run the same version.

1. **New server.** Do steps 1, 3 and 4 of [Setting up a server](#setting-up-a-server): rent it, prepare it, get the program. Do not change the address of the site yet.

2. **Old server.** Close the site, so that nobody writes anything that would stay behind. The visitors see "Back in a moment".

   ```bash
   cd ~/writers-room && docker compose stop app
   ```

3. **Old server.** Make a backup. The answer names the file; it is called FILE below.

   ```bash
   ./writers-room backup
   ```

4. **Your Mac.** Fetch the backup and the settings from the old server.

   ```bash
   scp 'root@OLD.SERVER.IP:writers-room/backups/FILE' ~/Downloads/
   ```

   ```bash
   scp 'root@OLD.SERVER.IP:writers-room/.env' ~/Downloads/writers-room-settings
   ```

5. **Your Mac.** Bring the settings to the new server.

   ```bash
   scp ~/Downloads/writers-room-settings root@NEW.SERVER.IP:writers-room/.env
   ```

6. **New server.** Go into the folder and open the settings. After `BOOTSTRAP_OWNER_PASSWORD=` put any password that is not easy to guess, for example four words in a row, in single quotes; if the line is gone, write it again. It is only needed for the start: after step 9 everybody has the old password.

   ```bash
   cd ~/writers-room && nano .env
   ```

7. **New server.** Install Writers Room. It starts empty.

   ```bash
   ./writers-room update
   ```

8. **Your Mac.** Bring the backup to the new server.

   ```bash
   scp ~/Downloads/FILE root@NEW.SERVER.IP:writers-room/backups/
   ```

9. **New server.** Put the backup in. It shows what is in it and asks you to type the word RESTORE.

   ```bash
   ./writers-room restore backups/FILE
   ```

10. Now let the address of the site [point to the new server](#2-let-the-address-point-to-the-server), and wait until your Mac shows the new number.

11. **New server.** This makes it fetch its certificate at once.

    ```bash
    docker compose restart caddy
    ```

12. Open the site after a minute, sign in and look at your scripts. If something is wrong, let the address point to the old server again and run `./writers-room settings` there: it still has everything.

13. **New server.** Make its first backup. If you have a second place, it is copied there by itself.

    ```bash
    ./writers-room backup
    ```

14. **Your Mac.** The file with the settings contains all passwords. Delete it.

    ```bash
    rm ~/Downloads/writers-room-settings
    ```

15. **Old server.** Switch everything off. The data stays on it.

    ```bash
    docker compose --profile copy down
    ```

After a week or two without surprises, delete the old server in the Hetzner Console. Its Hetzner backups go with it. Then remove its key on GitHub, under **Settings**, **Deploy keys**.

## Other hosting companies

**Another rented server** (DigitalOcean, Akamai/Linode and so on): this page applies as it is. It needs Ubuntu, 2 GB of memory and 20 GB of disk. Some of these companies close the ports for sending emails; see [Sending emails](#sending-emails).

**Companies that run containers for you** (Railway, Render, Fly.io): possible, without a server to look after, but not tried with this version. The command `./writers-room` does not exist there, and with it neither the backups nor the update that goes back by itself. They build the program from the file `deploy/Dockerfile` in the main folder of the repository and offer a Postgres database. What to set, besides the table below:

- Exactly **one** instance. With two, nothing is overwritten, but people who are on different ones do not see each other write. These companies usually start the new version while the old one is still running, so publish a new version when nobody writes.
- The health check path `/api/health`. If the company goes on asking after the start, and takes away an app that is not well, give it `/api/alive`: the app has to stay reachable while the database is away, so that nobody loses what they are writing.
- At least 30 seconds to stop, because the app stores the open scripts first. Railway gives none by itself: set the variable `RAILWAY_DEPLOYMENT_DRAINING_SECONDS=30`. Fly.io gives 5 seconds: set `kill_timeout = 30` in `fly.toml`. Render gives 30.
- Railway finds the file with the variable `RAILWAY_DOCKERFILE_PATH=/deploy/Dockerfile`; Render has a field **Dockerfile Path**; Fly.io takes `fly launch --dockerfile deploy/Dockerfile --internal-port 3000 --ha=false --auto-stop off`.
- Emails: Railway lets them out only on its Pro plan and above, Render not from free services.
- Backups are the company's. Switch them on, and find out what happens to them when the database is deleted.

**Companies for web pages and short functions** (Vercel, Netlify): not possible. Writers Room is a program that has to run all the time, so that people can write together.

## For technicians

The app is one container: API, web files and the collaboration WebSocket (`/collab`) in one Node process on port 3000. It needs Postgres 16. Database migrations run when it starts. On a server `docker-compose.prod.yml` adds Caddy for HTTPS, Postgres, the nightly backup and, if wanted, the copies in a second place; `./writers-room` drives all of it, and its parts are in `deploy/lib`. It needs Docker 25.0.3, Compose 2.28 and buildx, or newer ones. Decisions are in [docs/decisions.md](../decisions.md).

| Variable | What |
| --- | --- |
| `PGHOST`, `PGPORT`, `PGUSER`, `PGPASSWORD`, `PGDATABASE` | the database; the password may contain any character |
| `DATABASE_URL` | the same as one address, `postgres://user:password@host:5432/name`; wins over the five above |
| `SESSION_SECRET` | signs the cookies, and the addresses of reading links are made from it; at least 16 characters. When it is changed, everybody signs in once more, and the reading links that were sent out open nothing any more. As long as it has the example value, no reading links can be made |
| `APP_ORIGIN` | the address people open, for example `https://writers.example.com`. Links in emails begin with it, and requests from other sites are refused |
| `BOOTSTRAP_OWNER_EMAIL`, `BOOTSTRAP_OWNER_NAME`, `BOOTSTRAP_OWNER_PASSWORD` | the first account, an administrator; made at the start if there is no account at all |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | outgoing email, see [Sending emails](#sending-emails) |
| `NODE_ENV`, `WEB_DIST`, `HOST`, `PORT` | set by `deploy/Dockerfile` |

`GET /api/health` answers with 200 when the app works, and with 503 when the database cannot be reached or does not fit this version of the app, scripts cannot be stored, or one could not be converted; `problems` says which. (One that came with a backup that was put back does not count here: `./writers-room restore` tells the app about it with `cli.ts skip-unconverted`. Administrators read about it above their projects.) `GET /api/alive` answers with 200 as long as the app runs.

To run the image by itself, for example on your own computer with a database of your own:

```bash
docker build -f deploy/Dockerfile -t writers-room .
```

```bash
docker run --rm -p 3000:3000 -e DATABASE_URL=postgres://USER:PASSWORD@host.docker.internal:5432/writers_room -e SESSION_SECRET=a-long-random-text-of-your-own -e APP_ORIGIN=http://localhost:3000 -e BOOTSTRAP_OWNER_EMAIL=you@example.com -e BOOTSTRAP_OWNER_PASSWORD=choose-a-password writers-room
```

Then open http://localhost:3000. (Docker on Linux needs `--add-host host.docker.internal:host-gateway` as well.)
