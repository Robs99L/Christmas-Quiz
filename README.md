# Merry Quizmas – OPS-PXP Advent Calendar Quiz

A live team quiz for the Christmas party: players at `/`, presentation at `/presentation`, and a password-protected control room at `/admin`. The design follows the two Xmas screenshot references: a night-blue canvas, golden lights and accents, white typography, an outlined 2026 and golden answer highlights. All three views share the theme and retain the Roland Berger logo.

## Getting started

Requires Node.js 22.19 or later. Install the Supabase client and build tool once:

```powershell
npm.cmd install
```

```powershell
npm.cmd start
```

- Players: <http://localhost:3000/>
- Presentation: <http://localhost:3000/presentation>
- Host: <http://localhost:3000/admin>

The configured Supabase project is `nnndfatuvmramzueexof` (RB Christmas Quiz). `.env.local` contains the public project URL/key and the private setup credentials and is excluded from Git. With a public key configured, the local website also uses Supabase. Set `QUIZ_BACKEND=local` to run an independent, file-backed local game instead.

In Supabase mode, the admin password is stored as a bcrypt hash in the private database schema. Host sessions last twelve hours, survive website reloads, and are revoked by signing out. The browser stores the host session token in `sessionStorage`. In standalone local mode, the server prints a random password if `QUIZ_ADMIN_PASSWORD` is not set.

If port 3000 is already in use, set `PORT=3010` in `.env` or in the terminal before starting the server, and use port 3010 in the links. The current local preview runs on port 3010.

For phones, use the computer’s LAN IP instead of `localhost`, for example `http://192.168.1.25:3000/`. The computer and phones need to be on a network where they can reach each other. The server listens on `0.0.0.0` by default.

The presentation uses the supplied QR code in `public/assets/quiz-qr-code.jpg`, displayed prominently in the lobby and in its header throughout questions, answer reveals and rankings. Both always use this image, including when older QR settings are stored in the quiz state. The image URL includes a version to refresh cached copies. The header also links to the player view; registered players can reconnect during the quiz. Its lobby fits the available laptop or projector screen height without scrolling, with live counts for all nine teams. The control room has no player-link or QR-upload section. The join form does not show a participant-count line; live counts remain available on the presentation and admin screens.

Presentation questions and all answer options fit together in one frame without page or panel scrolling. Text and spacing adapt to the available width and height, including imported questions and fullscreen resizing. Long explanations and lists of estimates change pages automatically every ten seconds; the question and every answer option remain visible throughout. All pages are measured before fitting so later pages stay within the frame at the same text size.

## Hosting the quiz

The English [Admin quick guide (Word)](docs/OPS-PXP-Christmas-Quiz-2026_Admin_Kurzanleitung.docx) covers question import, per-question timing, live rounds, scoring, the tiebreaker and result export in the style of the Auction Tool guide.

1. Players enter their names and choose exactly one of the nine fixed teams, including Sustainability and PA & Group Functions. The screens show actual registration counts without an assumed participant total. Before question 1 starts, registered players can select **Change team** on their phone and save a corrected team without registering again. Team counts update live. Registration and team changes close when question 1 starts. Existing players can reconnect throughout the quiz using their saved access token or the same full name and team.
2. In **The running order**, set each upcoming question’s **Answer time (seconds)** and click **Save** (whole seconds, 5–600). The host can also choose the tiebreaker answer time directly in **The tiebreaker** panel. **Start tiebreaker** saves and uses that selected time, so a separate save is optional. Both answer-time fields show the saved value. Times are saved in the backend, survive resets and cannot change once that question starts. Select **Next question** to start the shared countdown with the saved time limit.
3. Players can change their saved answer while the round is open and the timer is running. Multiple-choice options stay selectable; estimates can be edited and saved with **Update answer**. The last saved answer counts. Locking the round or reaching the database deadline prevents further changes. Each player/question keeps one answer row; saved revisions prevent delayed retries from overwriting a newer answer.
4. **Lock answers** ends submissions early. The server locks automatically when time runs out; the phone’s clock does not determine the deadline.
5. Select **Reveal answer** to show the solution and award points. This event uses multiple-choice and estimation questions.
6. **Show rankings** displays team and player standings. Continue with the next question.
7. After revealing question 12, the host can select **Start tiebreaker** for an optional estimate round, whether one team leads or teams share first place. Every registered player from every team can participate, including registered players reconnecting while the timer is running. At least one player must be registered.
   Estimates earn 5, 4, 3, 2 and 1 point by distance, with shared competition ranks for equal distances. These points add to the scores from the twelve regular questions. The final team ranking uses total points from all 13 questions divided by all registered team members. Missing answers earn zero; teams without a tiebreaker answer retain their previous points and remain eligible to win. Empty teams have no rank. Equal final averages produce shared overall winners. All answers contribute, including ties beyond the ten-player preview.
   After reveal, the player and host views show the overall winner and all populated teams with total and average points, followed by the closest individual estimates. The presentation shows all nine teams on the left, ranked by cumulative average points from all thirteen questions; empty teams have no rank or average. Under each team's cumulative total, **Tiebreaker +X** separately identifies the points earned in the extra round, including **+0** for teams without round points. These points are already included in the displayed total and average. On the right it shows up to ten participant guesses from the tiebreaker alone, ordered by distance to the correct answer, with their tiebreaker points. Tied guesses retain their shared ranks; the ten-entry display does not restrict anyone's scoring. The host's **Presentation ranking** control switches between **Standings after 12 questions** and **Final standings including tiebreaker**. The default is the final standings. The twelve-question ranking is frozen when the final starts, and remains unchanged during rejoining. Both presentation rankings show the top ten people together on laptop and projector screens; the regular view uses points after twelve questions. The selection is shared across presentation windows and survives reloads. The presentation shows the correct answer and its unit alongside the winner; narrow screens show the ten guesses on automatic pages of three entries.
8. Select **Export Excel** in the control room to save an `.xlsx` workbook with Overview, Teams, Players, Answers and Questions sheets. The answer sheet includes every player/question combination, including missing answers, selected option text, scores, manual text decisions, estimate distances/ranks and UTC timestamps. Player IDs distinguish people with the same name. Team ranks use cumulative average points including the tiebreaker. The Players sheet includes a Tiebreaker points column. Export is available during the quiz and does not change game state; unrevealed answers are marked as awaiting evaluation. Only authenticated hosts can retrieve the export data.
9. Export results before resetting. To start fresh, type `RESET` in the control room and select **Reset quiz**. This removes players, answers, scores and QR settings. Question content and saved answer times for all 13 questions, including the tiebreaker, are kept. All devices return to registration.

There is no fixed participant-count limit in the application or Supabase registration RPC, and no signup rate limit shared by users with the same public IP address. New players must register in the lobby before question 1 starts. After the start, only existing registrations can reconnect. A different name or team cannot create a new participant. Rejoining preserves the player ID, team, points and saved answers without changing participant counts or team averages. Existing players can answer an open regular question or the tiebreaker after reconnecting; previous questions stay locked. The recorded concurrent-answer load test used 300 players and is not an unlimited-capacity guarantee.

The browser saves the player ID, session and a random access token in `localStorage`. Registration is restored after a reload or Wi-Fi interruption. Manual registration with the same full name and team restores the existing participant, including points and answers, without increasing participant or team counts. Matching ignores capitalization and extra whitespace. Use distinct full names for different people within one team; the same name in different teams represents different participants. Existing browser tokens remain valid after recovery. If older data contains several matching registrations, recovery asks the player to use the original browser or contact the host rather than creating another participant. A new or updated answer counts once the player sees the saved confirmation. The previous saved answer remains valid until an update is accepted. Short connection failures trigger automatic retries followed by a check against the server’s saved answer.

## Scoring

| Question type | Points |
| --- | --- |
| Multiple choice | 3 for a correct answer |
| Estimate | The top five ranks earn 5, 4, 3, 2 and 1 point |
| Tiebreaker | The top five ranks earn 5, 4, 3, 2 and 1 point, added to total quiz scores |

Estimates are sorted by absolute difference. Equal differences share a rank and score, including estimates on opposite sides of the correct answer. Occupied positions are skipped: ranks `1, 1, 3, 3, 5, 5, 7` earn `5, 5, 3, 3, 1, 1, 0` points. Ties can therefore award points to more than five players.

Team score = **total points ÷ all registered team members**. Players who have not answered stay in the denominator. Rankings show both the average and total score. Players are ranked by total points; equal scores share a rank. The presentation and public API provide the top ten, and the control room includes all players. A tied tiebreaker remains a shared final rank.

## Uploading and editing questions

Hosts can download **Download template** under **Question upload** in `/admin`, edit the 13 demo rows and upload the resulting `.xlsx` file. The template is also available at `public/assets/OPS-PXP-Quiz-Question-Template.xlsx` and contains one Questions sheet with **Type**, **Question**, separate **Option A** through **Option F** columns, and **Correct answer**. Row order determines question order: 12 regular questions followed by the tiebreaker. Choose types from the dropdown. For multiple choice, enter one option per column, filling 2–6 options from Option A onwards without gaps; leave unused options blank. Each answer option can contain up to 500 characters. The solution is the correct letter A–F. Leave all option columns blank for estimates and enter an Excel numeric value as the correct answer. Only Multiple choice, Estimate and Tiebreaker are supported for uploads. Imported questions default to 30 seconds; set individual answer times in the Admin running order after importing. The browser shows row-specific errors and a full preview before **Import 13 questions** saves the complete bank.

Import is allowed only in the lobby before question 1, with no existing answers. Registered players retain their IDs and teams. Backend validation and an atomic database write prevent partial banks or changes during a running quiz. Uploaded questions survive resets and restarts. Supabase setup preserves an Excel-imported or Admin-edited bank instead of replacing it with `questions.json`. The template always uses the repository's demo questions, not the private uploaded solutions. The original JSON file remains the initial question source. Use `node scripts/create-question-template.mjs` to regenerate the template.

Hosts can also select **Edit question** next to any upcoming question in **The running order**, with or without an Excel upload. Edit the type (Multiple choice or Estimate), question text, 2-6 options, correct answer, time limit, category, numeric unit and reveal explanation, then select **Save question**. The final stays a numeric Tiebreaker. Edits preserve all other questions, registered players, answers, scores and the session; they survive reloads, resets and server restarts. Live registration updates preserve the open editor draft. Started questions are locked. If another host edits the same question or changes its time while the editor is open, saving is rejected: cancel and reopen the editor to load the latest version.

`questions.json` contains twelve regular questions and a tiebreaker in position 13. The server validates and loads the file at startup. The current bank contains eight multiple-choice questions and four estimates. All content is in English and intended as demo material.

Common fields: a unique `id`, `type`, `prompt`, `durationSeconds` (5–600), and optional `category` and `explanation`.

```json
{
  "id": "q01",
  "type": "multiple-choice",
  "prompt": "Example question?",
  "durationSeconds": 30,
  "options": ["Answer A", "Answer B", "Answer C"],
  "correctAnswer": 1,
  "explanation": "Answer B is correct."
}
```

For multiple choice, `correctAnswer` is the **zero-based option index**. `number` and `tiebreaker` expect a JSON number and an optional `unit`. Legacy text-question records remain readable for existing answer archives, but new Excel imports do not accept text questions. Number fields accept a decimal point or decimal comma, without thousands separators. Displayed numbers use English formatting.

In Supabase mode, edit questions between sessions: reset the quiz in the control room, edit `questions.json`, then run `npm.cmd run setup:supabase`. Setup refuses to replace a changed question bank while players are registered or a round is active. It can safely reapply the same question bank without resetting the quiz.

For standalone local mode, reset the quiz, stop the server, archive or remove `.data/quiz-state.json`, edit `questions.json`, and restart. Correct answers are never built into the public website and remain hidden in the player API until reveal.

## Realtime and persistence

In Supabase mode, Postgres is the shared authority for all devices. Protected RPC functions validate registration, player tokens, deadlines, one current answer per player/question, admin actions and scoring. An answer is acknowledged only after the database transaction commits. Numeric scoring uses exact Postgres decimal arithmetic, including equal differences on opposite sides of the target.

Questions, answers, players, password hashes and admin sessions are held in `quiz_private`, which is excluded from the public Data API and has no browser permissions. Only the sanitized `public.quiz_live` snapshot is readable. Browsers cannot write this table or see unrevealed solutions or other players' access tokens.

Presentation and admin use Supabase Realtime with an HTTP fallback. Smartphones check a small control revision roughly every 1.5 seconds and fetch the public state and their own profile in one request when the host changes the round. This keeps Realtime connections limited to the host screens. Reconnect and tab-focus refresh the state and restore the player's saved answer. Timers use the database deadline; the database rejects late answers regardless of the phone clock.

Answers from different players save in parallel, using a shared settings lock and a lock on the individual player. Host controls take an exclusive settings lock, so manual locking, reveal and reset wait for accepted writes to commit. Revisions still reject conflicting edits of one player. Saving an answer does not rebuild the full ranking or write the shared live snapshot. Host screens read current answer counts about once per second during a question; scores and rankings are published on reveal. Successful saves use the server acknowledgement without an extra profile request, and older status responses cannot replace an acknowledged answer or team correction.

In standalone local mode, the Node server distributes state through Server-Sent Events, batches updates within 150 ms and runs a shared server-side timer.

The server saves changes atomically to `.data/quiz-state.json` after a 100 ms delay. A normal shutdown waits for saving to finish. An abrupt process or computer failure can lose changes that have not been written yet. The control room reports save failures. Use only one server instance per data directory.

## Supabase setup and Netlify deployment

The Supabase database and 13 demo questions are installed in the configured project. To reapply the schema or update questions between games:

```powershell
npm.cmd run setup:supabase
```

Setup uses `SUPABASE_ACCESS_TOKEN` and `QUIZ_ADMIN_PASSWORD` from `.env.local`. The Personal Access Token is used only for management/setup; the deployed quiz does not need it. The database schema and subsequent changes are versioned in `supabase/migrations/`.

For Netlify, import this repository and set these **build environment variables**:

| Variable | Value |
| --- | --- |
| `SUPABASE_URL` | `https://nnndfatuvmramzueexof.supabase.co` |
| `SUPABASE_PUBLISHABLE_KEY` | Copy the value from your local `.env.local`, or Supabase Project Settings → API Keys |

`netlify.toml` sets the build command to `npm run build`, the publish directory to `dist`, and Node to version 22. Private tokens, database passwords and the quiz admin password are not needed in Netlify.

The project URL and publishable key are public browser settings. `netlify.toml` excludes only `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from Netlify's environment-value secret scan so they can appear in the frontend configuration. Secret scanning remains enabled for other credentials; the build also rejects secret, service-role and management keys in the publishable-key setting.

```powershell
npm.cmd run build
```

Builds `dist/` with the frontend, bundled official Supabase client, public configuration, CSP headers and routing rules for `/`, `/admin` and `/presentation`. All three views connect directly to Supabase. The Node server is only needed for local preview; Netlify serves the static website. Build fails on Netlify if the public Supabase configuration is missing. Redeploy after changing these environment variables.

## Verification

```powershell
npm.cmd run check
npm.cmd test
npm.cmd run test:load
```

Syntax checks, question validation, scoring/API tests and protection against exposing privileged keys in the frontend. The standalone local load test connects 300 SSE clients and submits 300 answers.

For a complete check against the installed Supabase functions with synthetic test data:

```powershell
npm.cmd run test:supabase:functional
npm.cmd run test:supabase:concurrency
npm.cmd run test:supabase:registration
npm.cmd run test:supabase:teams
npm.cmd run test:supabase:tiebreaker
npm.cmd run test:supabase:browser:isolated
```

These checks copy database structure and RPC code into disposable schemas, then seed the repository's demo questions, artificial participants and a random test password. They do not copy private questions, players, answers, passwords or host sessions. Production state is checked with database fingerprints before and after cleanup. The API check covers host authentication, all nine teams, reconnect tokens, team changes, per-question durations, answer revisions, MC and estimate scoring, average team rankings, every round, all-player tiebreaker eligibility, export and reset. Its report is `qa/supabase-functional-report.json`. A valid SUPABASE_ACCESS_TOKEN is required to create and remove test schemas.

The registration check applies the latest tiebreaker and registration migrations to a disposable copy. It verifies rejection of new participants after the start, same-name/team recovery, preserved answers and scores, original and recovered browser tokens, registration/start ordering, validation, unchanged team counts and reset reopening the lobby.

Run `node --use-system-ca scripts/supabase-reset-durations-isolated.mjs` to verify that the installed backend keeps all 13 individually saved answer times through a full quiz, RESET, reload and a second RESET. It also checks the admin fields, countdowns and export in a disposable copy without resetting the live game.

The concurrency check holds real answer transactions open to verify independent-player saves, same-player revision conflicts, live counts without snapshot writes, manual lock and reset ordering, and corrections queued past the deadline. Its report is `qa/supabase-concurrency-report.json`. To verify a new migration before installing it in production, set `QUIZ_TEST_MIGRATION` to its relative path under `supabase/migrations/` (or comma-separated paths in application order); the isolated API, concurrency, browser and load checks apply it only to their disposable copies.

The browser check starts a fresh local server for the current working tree and redirects Supabase requests within its isolated browser contexts to the disposable backend. It imports the supplied demo workbook by default; an optional workbook path can be passed after --. It requires a headless Chromium debugging endpoint on port 9226. It verifies the smartphone flow, closed registration, offline/reload reconnect, Excel upload, all twelve rounds and the additive tiebreaker, presentation sizing, both ranking views, reset and natural timer expiry. It downloads and reopens all five Excel sheets, comparing cumulative team points, exact averages and each player's separate tiebreaker points with the backend. Its report is `qa/browser-functional-report.json`. Screenshots and downloaded workbooks are ignored by Git.

`npm.cmd run test:presentation:browser` checks the local presentation in an isolated browser context using the same debugging endpoint. It verifies all thirteen rounds, complete prompts and options, maximum-length imported text, every explanation and estimate page, and resizing across eight viewport sizes. It also checks projector ranking frames for page overflow. Results are saved in `qa/presentation-fit-report.json`.

The older `test:supabase` and `test:supabase:browser` scripts operate on production and assume the original demo bank. Use the isolated checks above with uploaded questions.

To benchmark the current Supabase compute without resetting the real quiz:

```powershell
npm.cmd run test:supabase:load -- 300,600
```

For 200 simulated players with a separate report (preserving earlier results):

```powershell
npm.cmd run test:supabase:load -- 200 qa/supabase-200-load-report.json
```

This copies current RPC code and table structure into a temporary schema on the same project and seeds the repository's demo questions with synthetic players. It simulates roughly one status check every 1.5 seconds per phone, connects two Realtime screens, and sends simultaneous answers, corrections and estimates. It uses a reusable HTTPS connection pool from one test machine. Temporary objects are removed afterwards, and fingerprints verify that real questions, participants, answers, host sessions and live state stayed unchanged. Results are saved in `qa/supabase-nano-load-report.json`. Response targets in that report are test criteria, not a hosting guarantee; mobile networks and a full-event endurance test are outside this benchmark.

`scripts/browser-check.mjs` is the original standalone-local browser check; use it only with `QUIZ_BACKEND=local` and set its test URL and password. It resets that local quiz. Screenshots from both checks are in `qa/screenshots/`.

`npm.cmd run test:upload:browser -- path/to/questions.xlsx` checks the native Excel picker during live updates, cancellation, validation errors, selecting the same file again and the final import. It starts an isolated local quiz with no saved data. A headless Chromium debugging endpoint must already be running on port 9226; set `QUIZ_BROWSER_DEBUG_URL` to use another endpoint.

The isolated question-editing check applies `supabase/migrations/202612100001_question_editing.sql` to a disposable backend copy and verifies authenticated saves, invalid and stale drafts, started-question protection, type changes, preserved players and reset persistence. The local upload browser check also verifies editing imported questions, draft preservation during live updates, decimal-comma validation, stale-edit errors and reload persistence.
