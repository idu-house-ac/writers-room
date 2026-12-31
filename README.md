# Writers Room

Private, self-hosted screenwriting for the Idu House team: live co-writing, comments, version history and an index-card board. The product brief is in [BRIEF.md](BRIEF.md); build notes are in [docs/decisions.md](docs/decisions.md).

**Status: milestone M4 (version history).** Accounts, invitations, roles, dashboard and backups (M0); the screenplay editor with the feature format, smart typing, page view, navigator, find and replace, themes and autosave (M1); live co-writing with named carets, presence, follow mode and offline merge (M2); comments: select text and comment, threads with replies, @mentions of members, resolve and reopen, open/resolved/mine filters, highlights that follow the text through edits, in-app notifications for mentions, replies and invitations, and server-side enforcement of every role (M3); version history: automatic copies every 10 minutes of editing and when the last person leaves, named drafts, preview, compare inline or side by side, and restore that keeps a "before restore" copy and reaches everyone connected (M4). On top of that comes Stage 1 of the improvements from the review of December 2026, *safe to write in together*: a new way to store and share scripts, "Saved" that means stored, access that ends at once, and backups, restores and updates that check themselves. Stage 2 is *accounts and sharing*: emails that say so when they cannot be sent, confirmed addresses, an account page, a page where administrators see everybody and can close an account, invitations that can be accepted under the bell, and Readers who see the script and its comments but not its history. Stage 3 is *typing and finding your way*. Stage 4 is *scripts in and out*: a title page, PDF and printing, files of Final Draft and Fountain in both directions, pasting a script from another program, page breaks that always say who is speaking, and links that let somebody read a script without an account. Index cards arrive in M5.

## Run it on your own computer

You need [Docker](https://docs.docker.com/get-docker/) with Compose. In the folder of the program:

```bash
docker compose up --build
```

The first time this takes a few minutes. Then open http://localhost:5173 and sign in as `owner@example.com` with the password `change-me-please`.

| What | Where |
|---|---|
| Web app | http://localhost:5173 |
| API | http://localhost:3000/api/health |
| Collaboration WebSocket | same port as the API, at `/collab` |
| Mailpit (every email the app sends) | http://localhost:8025 |
| Nightly backups | `./backups/` |

Create a project, open it, click **Share** and invite a second email address with a role. Open Mailpit, click the invitation link, create the second account, and it will see only the projects it belongs to. The Share window also has a link to pass on by hand. **Forgot your password?** on the sign-in page sends a link to Mailpit as well.

To test co-writing on your own, sign in as two accounts in two browser profiles (for example a normal window and a private window) and open the same project in both.

Nothing has to be set up for this. If you want another first account or another database password, copy `.env.example` to `.env` and change it there before the first start.

After a change to a `package.json`, also one that somebody else has made, run `docker compose up --build --renew-anon-volumes`; without the last word the containers keep the packages they had. `docker compose down` stops everything and keeps the data; `docker compose down --volumes` also deletes the data.

## Run it for the team

On a server, one command does everything: it installs, updates (and goes back if a new version does not start), checks the settings, and makes and restores backups.

```bash
./writers-room help
```

- [docs/runbooks/deploy.md](docs/runbooks/deploy.md): setting up a server, updating, changing settings, what to do when the site is down, moving to another server.
- [docs/runbooks/backups.md](docs/runbooks/backups.md): what is backed up, trying a backup out, bringing back one script or everything, a copy in a second place.

Both are written for somebody who is not a technician.

## Develop without Docker

You need Node 22 or newer, pnpm 10 and a Postgres 16 database.

```bash
pnpm install
```

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/writers_room \
SESSION_SECRET=some-long-random-string \
BOOTSTRAP_OWNER_EMAIL=you@example.com BOOTSTRAP_OWNER_PASSWORD=change-me-please \
pnpm dev
```

The web app runs on http://localhost:5173 and passes `/api` and `/collab` on to the server on port 3000. Without `SMTP_HOST`, every email appears in the terminal, with its links. The database is brought up to date by the server when it starts; the file `.env` is only read by Docker Compose. Backups are made by the Docker setup, not here.

```bash
pnpm test
```

```bash
pnpm typecheck
```

Tests in a real browser, with two people in one script. They need a copy of the app that is running on this machine (`E2E_URL`, default `http://localhost:5173`, and the administrator's `E2E_OWNER_EMAIL` and `E2E_OWNER_PASSWORD`), the mailbox it sends its emails to (`E2E_MAIL`, default `http://localhost:8025`, which is where `docker compose up` has it) and, once, `pnpm --filter @writers-room/e2e exec playwright install chromium`:

```bash
pnpm test:browser
```

The tests of the server need a database of their own, which they empty: `postgres://postgres@127.0.0.1:5433/writers_room_test`, or the one named in `TEST_DATABASE_URL`. With Docker, this makes one:

```bash
docker run -d --name writers-room-test-db -p 127.0.0.1:5433:5432 -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=writers_room_test postgres:16-alpine
```

The commands for the server have tests, too, which need Docker: `deploy/test/update.test.sh` (only on Linux) and `deploy/test/backup.test.sh`. GitHub runs the tests for every version that is pushed, and the two long ones for the server when something has changed that they cover.

## Writing

Open a project and type. The editor follows the usual screenwriting flow:

**Enter and Tab**

- **Enter** goes on to what usually comes next: heading → action, character → dialogue, dialogue → action. On an empty line it makes it an action line again, and an empty parenthetical becomes dialogue. In front of a heading, a name, a transition or a shot it puts an empty line above. Behind a name that you have just corrected it goes to the speech below.
- **Tab** at the end of a line goes the other way: action → character, dialogue or a name → parenthetical.
- **Tab** on an empty line, or with the caret in front of a line, changes the element of that line. Press it again and it goes through all eight; Shift+Tab goes back. With several lines selected it changes all of them, if they are the same element.
- **Shift+Enter** begins another line of the same element.
- **Ctrl/Cmd+1..8**, or the list at the left above the script, set the element directly: scene heading, action, character, parenthetical, dialogue, transition, shot, centered text.
- **Esc, then Tab** leaves the script for the buttons around it, for those who work without a mouse.

**What becomes something by itself**

- An action line that begins with `int`, `ext`, `int/ext` or `i/e` and a space becomes a scene heading, with or without the dots. `EST.` only in capitals.
- `Cut to:`, `Dissolve to:` and the like become a transition, and so does any line in capitals that ends in `TO:`. `Fade out.` and `Cut to black.` do when you press Enter behind them.
- `(` at the beginning of a dialogue line makes a parenthetical. In front of a speech that is there already it puts a new one above. If a bracket is missing when you leave the line with Enter or Tab, it is put in.
- If you did not mean it, press Backspace or Undo right away. That takes back only what happened by itself.
- Headings, names, transitions and shots are shown in capitals, however you type them. What you typed is kept: a heading that you turn back into action reads normally again.

**Suggestions** come from the script: names, places, times of day, and (V.O.), (O.S.), (CONT'D). Grey letters behind the caret show what Enter or Tab would put in. A name that is known already stays what it is, also when there is a longer one. For a new name that begins like another one ("TOM" when there is only TOMAS), press Esc first, or choose the last row, "new name". Backspace right after a suggestion was taken brings back what you typed. After a place from the list, or with Tab behind any place, you stay in the heading and are offered the times of day; Enter behind a place that you typed yourself ends the heading.

**Cutting and pasting.** Several lines that are selected from beginning to end are cut and pasted as whole lines: a scene keeps its heading, a speech keeps its name, and nothing empty stays behind. What a colleague is still writing in front of the first line or at the end of the last one goes along. Of a single line, only what you have selected goes.

**A script from another program** can be pasted: its headings, names and speeches are recognised, and bold, italics and underlines come along. A message says what was found, and its button gives you the same text as plain lines. When the program is not sure, the text is pasted as plain lines, and the button makes a script of it. Ctrl/Cmd+Shift+V always pastes only the words. Ctrl/Cmd+Z takes the whole back.

**Undo** goes back about a sentence at a time, and the window goes to what it has changed.

**Pages.** A page ends where a printed script would end it: speeches and action are only divided behind a sentence, a heading or a name never stands alone at the bottom, and a speech that goes on has (MORE) below it and the name with (CONT'D) on top of the next page. The number of pages at the bottom, the page view, the PDF and the printer all count in the same way.

**The File menu** is the first thing above the script.

- **Title page…** has fields for the title, the names, what it is based on, the draft, the day, and whom to contact, and shows beside them what it will look like. Several people can write in it at the same time. It has no page number and does not count as a page.
- **Page setup…** sets one or two empty lines above scene headings, for everybody in the project. Two is what most scripts have.
- **Download…** makes a PDF, a file for Final Draft, a Fountain file, or plain text. A PDF can leave out the title page, have scene numbers in the margins, and carry a name across every page, for example that of whoever gets it. Everybody in the project may download, Readers as well.
- **Print…** (or Ctrl/Cmd+P) prints the finished pages. In a preview of an old version it prints that version, and in a comparison the comparison.

**Reading links** let somebody read a script without an account. An Owner makes them under **Share**, one for each person: for the script as it is right now, for a draft from History, or always for the newest text. The list says when a link was opened, and Stop ends it at once. A link that has a name across every page shows it to whoever reads. Without the buttons for downloading and printing nobody is offered a file; that is a wish and no lock, because whoever can read a text can also copy it.

**Bringing in a script as a file**

- **Import a script** on the Projects page takes a Final Draft (.fdx), Fountain (.fountain) or text (.txt) file. You can also drop one anywhere on that page, or choose it under **New project**. It becomes a new project; a script that is already here is never changed by it. Starting projects is for the team.
- Before that you see how many pages, scenes and characters there are, the first page as it will look, and **what was not taken over**, with the words and where they stood. Notes are such a thing: **Copy all of this** puts them on the clipboard. Your file stays as it is.
- A PDF cannot be read. Save the script as Final Draft or Fountain in the program in which it was written.
- The Final Draft and Fountain files that **Download…** makes can be brought back in the same way.

**Finding your way**

- Page view shows the pages as they are printed. Draft view hides the page breaks.
- **Find** (Ctrl/Cmd+F) shows the first match from the caret on while you type. Enter, Shift+Enter and the arrows go on from match to match. Esc closes it: the match stays selected, or, if you have not gone on to one, you are back where you were. If you were writing a comment or the name of a draft, you go on in its field. A click on a button above the script does not take you out of such a field either. Next to it are **Match case**, **Whole words** and, for those who may write, **Replace**. It only changes a place that you can see: if it is out of the window, or you have clicked somewhere else, the first press shows it and the second one replaces it. Names in capitals stay in capitals, unless Match case is on or you replace TOMAS by Tomas. Ctrl/Cmd+Z in the bar takes back what Replace has just done, and nothing else.
- **Scenes, Characters and Locations** at the left lead to their lines: a scene to its heading, a name to its next line and a place to its next scene. Drag a scene to move it.
- **Rename** beside a character shows what will change before it does: the lines with the name above a speech all go along, and every other place is listed with its words and a tick to take off. It is one step for Undo.
- Select text and press **Comment** (or Ctrl/Cmd+Alt+M) to start a thread. Type `@` in a comment to mention a member; they get a notification under the bell. Comments stay attached to their words as the script changes. Commenters can comment but not edit; Readers can read the script and its comments.
- A click on a comment shows its words in the script. What you have half written in a comment stays when you close the comments or open something else. Writers Room asks before it is lost when you sign out, go to another page or load the page again. A comment that could not be sent stays with its words until you send it again or press Cancel.
- **History** lists every saved version with its day and time. Name the current one as a draft, preview any version as its finished pages, compare two (or one with the script now), and restore. A comparison also shows what has only become bold, italic or underlined. Restoring saves the current text first and updates everyone's screen; nothing is ever deleted. If you did not mean it, press **Take that back** in the message; once somebody has written on, use the version "Before restore" in History.
- Click the title above the script to rename the project, or choose **Rename…** in the menu of its card.
- Everyone in the project can type at the same time, in the same scene and in the same line. Your caret and what you have selected stay where they are when others write, and **Undo** takes back only what you did yourself. A scene can be dragged in the list while somebody is typing in it. Avatars in the header show who is here; click one to follow their cursor.
- The status bar at the bottom says **Saved** only when everything you wrote is stored on the server. If the server cannot store it, it says so and keeps trying: leave the tab open. Ctrl/Cmd+S is not needed; pressed out of habit, it tells you as soon as everything is saved.
- If your connection drops, keep writing. The status bar says "Offline, changes saved locally", and your words go into the script when it returns, also after closing the tab. If others changed the same lines while you were away, you are told, and your own copy is kept in the History.

## Layout

```
apps/server     Fastify API: auth, projects, members, invites, mail
apps/web        React + Vite front end
packages/shared Types and the permissions table shared by both
e2e             Tests in a real browser
deploy/         Docker image, web server, backups, and the parts of ./writers-room
docs/           Brief, mockups, decisions, runbooks
writers-room    The one command for the server
```

## Who may do what

What somebody may do in a project depends on their role there. An Owner sets it, under **Share**.

| In a project | Owner | Writer | Commenter | Reader |
|---|---|---|---|---|
| Read the script and its comments | Yes | Yes | Yes | Yes |
| Download and print the script | Yes | Yes | Yes | Yes |
| Comment | Yes | Yes | Yes | No |
| See earlier versions (History) | Yes | Yes | Yes | No |
| Edit the script and its title page, page setup | Yes | Yes | No | No |
| Name drafts, go back to a version | Yes | Yes | No | No |
| Duplicate, for people on the team | Yes | Yes | No | No |
| Invite, remove, change roles, see email addresses | Yes | No | No | No |
| Make and stop reading links, for people without an account | Yes | No | No | No |
| Archive | Yes | No | No | No |

What somebody is here at all, an administrator says, on the page **People**.

| Everywhere | Administrator | Our team | Guest |
|---|---|---|---|
| See the projects they are invited to | Yes | Yes | Yes |
| Start projects, be an Owner, invite | Yes | Yes | No |
| See everybody who has an account, close accounts, make links for new passwords | Yes | No | No |
| Hear about trouble with the server, the emails and the backups | Yes | No | No |

An administrator does not see other people's projects by that; only where a project has no Owner left can they take it over, and everybody in it is told. The server enforces every row; the UI only hides what somebody cannot do. Index cards (M5) and notes will follow the row for the script. There are no project caps, seat limits or paid tiers anywhere in the code.
