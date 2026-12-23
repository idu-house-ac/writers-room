# Writers Room

Private, self-hosted screenwriting for the Idu House team: live co-writing, comments, version history and an index-card board. The product brief is in [BRIEF.md](BRIEF.md); build notes are in [docs/decisions.md](docs/decisions.md).

**Status: milestone M4 (version history).** Accounts, invitations, roles, dashboard and backups (M0); the screenplay editor with the feature format, smart typing, page view, navigator, find and replace, themes and autosave (M1); live co-writing with named carets, presence, follow mode and offline merge (M2); comments: select text and comment, threads with replies, @mentions of members, resolve and reopen, open/resolved/mine filters, highlights that follow the text through edits, in-app notifications for mentions, replies and invitations, and server-side enforcement of every role (M3); version history: automatic copies every 10 minutes of editing and when the last person leaves, named drafts, preview, compare inline or side by side, and restore that keeps a "before restore" copy and reaches everyone connected (M4). On top of that comes Stage 1 of the improvements from the review of December 2026, *safe to write in together*: a new way to store and share scripts, "Saved" that means stored, access that ends at once, and backups, restores and updates that check themselves. Index cards arrive in M5.

## Run it

Requirements: Docker with Compose.

```bash
cp .env.example .env
```

Edit `.env`: set `SESSION_SECRET` to a long random string and choose the first Owner's email, name and password (`BOOTSTRAP_OWNER_*`). Then:

```bash
docker compose up --build
```

| What | Where |
|---|---|
| Web app | http://localhost:5173 |
| API | http://localhost:3000/api/health |
| Collaboration WebSocket | same port as the API, at `/collab` |
| Mailpit (every email the app sends) | http://localhost:8025 |
| Nightly database dumps | `./backups/` |

Sign in with the bootstrap Owner. Create a project, open it, click **Share**, invite a second email address with a role. Open Mailpit, click the invitation link, create the second account, and it will see only the projects it belongs to. **Forgot your password?** on the sign-in page sends a reset link to Mailpit as well.

Backups and restore drills: [docs/runbooks/backups.md](docs/runbooks/backups.md). Putting it on a server for the team: [docs/runbooks/deploy.md](docs/runbooks/deploy.md).

To test co-writing on your own, sign in as two accounts in two browser profiles (for example a normal window and a private window) and open the same project in both. Without email set up, the Share dialog shows the invitation link to copy after you send an invite.

## Develop without Docker

Requirements: Node 22+, pnpm 10, a Postgres 16 database.

```bash
pnpm install
```

```bash
DATABASE_URL=postgres://user:pass@localhost:5432/writers_room \
SESSION_SECRET=some-long-random-string \
BOOTSTRAP_OWNER_EMAIL=you@example.com BOOTSTRAP_OWNER_PASSWORD=change-me-please \
pnpm dev
```

Without `SMTP_HOST`, emails are printed to the server log instead of sent. The web app runs on port 5173 and proxies `/api` to the server on port 3000.

Tests (the server tests need a database; default `postgres://postgres@127.0.0.1:5433/writers_room_test`, override with `TEST_DATABASE_URL`):

```bash
pnpm test
```

```bash
pnpm typecheck
```

Tests in a real browser, with two people in one script. They need a copy of the app that is running on this machine (`E2E_URL`, default `http://localhost:5173`, and the first Owner's `E2E_OWNER_EMAIL` and `E2E_OWNER_PASSWORD`) and, once, `pnpm --filter @writers-room/e2e exec playwright install chromium`:

```bash
pnpm test:browser
```

## Writing

Open a project and type. The editor follows the usual screenwriting flow:

- Start a line with `INT.` or `EXT.` for a scene heading. A line in capitals ending in `TO:` becomes a transition.
- Headings, names, transitions and shots are shown in capitals, however you type them. What you typed is kept: a heading that you turn back into action reads normally again.
- **Enter** moves to the next element (scene heading → action, character → dialogue, dialogue → action...). **Tab** switches (action → character, dialogue → parenthetical, empty character → action). Enter on an empty line turns it back into action.
- **Ctrl/Cmd+1..8** set the element directly: scene heading, action, character, parenthetical, dialogue, transition, shot, centered.
- Character names, locations and times of day are suggested from the script as you type; Enter accepts and moves on, Tab accepts, Esc hides.
- **Ctrl/Cmd+F** finds and replaces. The Characters tab renames a character everywhere.
- **Tab** on an empty line cycles through all eight elements in that order; Shift+Tab cycles back.
- Page view shows pages as they will print, with (MORE) and (CONT'D) on split dialogue. Draft view hides page breaks.
- Select text and press **Comment** (or Ctrl/Cmd+Alt+M) to start a thread. Type `@` in a comment to mention a member; they get a notification under the bell. Comments stay attached to their words as the script changes. Commenters can comment but not edit; Readers can only read.
- **History** lists every saved version. Name the current one as a draft, preview any version, compare two (or one against the script now), and restore. Restoring saves the current text first and updates everyone's screen; nothing is ever deleted.
- Everyone in the project can type at the same time, in the same scene and in the same line. Your caret and what you have selected stay where they are when others write, and **Undo** takes back only what you did yourself. A scene can be dragged in the list while somebody is typing in it. Avatars in the header show who is here; click one to follow their cursor.
- The status bar at the bottom says **Saved** only when everything you wrote is stored on the server. If the server cannot store it, it says so and keeps trying: leave the tab open.
- If your connection drops, keep writing. The status bar says "Offline, changes saved locally", and your words go into the script when it returns, also after closing the tab. If others changed the same lines while you were away, you are told, and your own copy is kept in the History.

## Layout

```
apps/server     Fastify API: auth, projects, members, invites, mail
apps/web        React + Vite front end
packages/shared Types and the permissions table shared by both
e2e             Tests in a real browser
deploy/         Dockerfile and backup scripts
docs/           Brief, mockups, decisions, runbooks
```

## Roles

| Action | Owner | Writer | Commenter | Reader |
|---|---|---|---|---|
| Read, export | Yes | Yes | Yes | Yes |
| Comment | Yes | Yes | Yes | No |
| Edit script, cards, title page, notes | Yes | Yes | No | No |
| Name drafts, restore versions, duplicate | Yes | Yes | No | No |
| Invite, remove, change roles | Yes | No | No | No |
| Archive | Yes | No | No | No |

The server enforces every row; the UI only hides what a role cannot do. There are no project caps, seat limits or paid tiers anywhere in the code.
