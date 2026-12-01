# Roland Berger Christmas Quiz

A live team quiz for the Christmas party: players at `/`, presentation at `/presentation`, and a password-protected control room at `/admin`. The design uses the logo and festive colour palette from the neighbouring RB Auction Tool. The Auction Tool has not been changed.

## Getting started

Requires Node.js 22 or later. There are no external runtime packages and no `npm install` step.

```powershell
npm.cmd start
```

- Players: <http://localhost:3000/>
- Presentation: <http://localhost:3000/presentation>
- Host: <http://localhost:3000/admin>

Without configuration, the server prints a random host password when it starts. For a permanent password, copy `.env.example` to `.env` and set `QUIZ_ADMIN_PASSWORD`. `.env` is excluded from Git. Host sessions last twelve hours and expire when the server restarts.

If port 3000 is already in use, set `PORT=3010` in `.env` or in the terminal before starting the server, and use port 3010 in the links. The current local preview runs on port 3010.

For phones, use the computer’s LAN IP instead of `localhost`, for example `http://192.168.1.25:3000/`. The computer and phones need to be on a network where they can reach each other. The server listens on `0.0.0.0` by default.

The QR code will be supplied separately and added later. For now, the presentation shows a large labelled placeholder. Its lobby fits the available laptop or projector screen height without scrolling, with live counts for all seven teams. The control room has no player-link or QR-upload section. The join form does not show a participant-count line; live counts remain available on the presentation and admin screens.

## Hosting the quiz

1. Players enter their names and choose exactly one of the seven fixed teams. The screens show actual registration counts without an assumed participant total. Registration closes when the first question starts; registered players can still reconnect.
2. Select **Next question**. The shared countdown starts with the question’s time limit.
3. Each player submits one final answer. Retrying the same request after a connection error does not create a duplicate answer.
4. **Lock answers** ends submissions early. The server locks automatically when time runs out; the phone’s clock does not determine the deadline.
5. For text questions, review answers after locking: **Correct**, **Incorrect**, or **Automatic**. Select **Reveal answer** to award points. Later text corrections recalculate the score without double-counting.
6. **Show rankings** displays team and player standings. Continue with the next question.
7. After revealing question 12, choose finalists and select **Start tiebreaker**. Leading players are preselected. For a team tie, choose representatives; **Leading teams** selects all members of the leading teams.
8. To start fresh, type `RESET` in the control room and select **Reset quiz**. This removes players, answers, scores and QR settings. All devices return to registration.

The browser saves the player ID, session and a random access token in `localStorage`. Registration is restored after a reload or Wi-Fi interruption. Names do not need to be unique; every player receives a separate ID. An answer counts once the player sees the saved confirmation. Short connection failures trigger automatic retries followed by a check against the server’s saved answer.

## Scoring

| Question type | Points |
| --- | --- |
| Multiple choice | 3 for a correct answer |
| Text answer | 5 for a correct answer; accepted spellings and manual corrections supported |
| Estimate | The top five ranks earn 5, 4, 3, 2 and 1 point |
| Tiebreaker | Separate final ranking by distance from the answer; regular scores stay unchanged |

Estimates are sorted by absolute difference. Equal differences share a rank and score, including estimates on opposite sides of the correct answer. Occupied positions are skipped: ranks `1, 1, 3, 3, 5, 5, 7` earn `5, 5, 3, 3, 1, 1, 0` points. Ties can therefore award points to more than five players.

Team score = **total points ÷ all registered team members**. Players who have not answered stay in the denominator. Rankings show both the average and total score. Players are ranked by total points; equal scores share a rank. The presentation shows the top five, the public API provides the top ten, and the control room includes all players. A tied tiebreaker remains a shared final rank.

## Editing the demo questions

`questions.json` contains twelve regular questions and a tiebreaker in position 13. The server validates and loads the file at startup. The current bank contains six multiple-choice questions, four estimates and two text questions. All content is in English and intended as demo material.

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

For multiple choice, `correctAnswer` is the **zero-based option index**. `number` and `tiebreaker` expect a JSON number and an optional `unit`. For `text`, the answer is a string; additional accepted spellings go in `acceptedAnswers`. Capitalisation and excess whitespace are normalised. Number fields accept a decimal point or decimal comma, without thousands separators. Displayed numbers use English formatting.

Edit questions between sessions: reset the quiz in the control room, stop the server, archive or remove `.data/quiz-state.json`, edit `questions.json`, and restart. A checksum prevents an old state from being used with a changed question bank. Correct answers are not served as a public file and remain hidden in the player API until the reveal.

## Realtime and persistence

The Node server is the shared authority for all devices. It distributes state through Server-Sent Events, batches updates within 150 ms and runs a shared server-side timer. Player answers and access tokens are not publicly broadcast. Rankings are recalculated from revealed questions.

The server saves changes atomically to `.data/quiz-state.json` after a 100 ms delay. A normal shutdown waits for saving to finish. An abrupt process or computer failure can lose changes that have not been written yet. The control room reports save failures. Use only one server instance per data directory.

## Connecting Supabase and Netlify later

This version needs the local Node server for live games. Supabase and Netlify are not yet connected.

`public/transport.js` isolates the API connection. Later, replace this transport with Supabase RPC and Realtime. Password checks, deadlines, one-answer enforcement and scoring must still run on the server or in the database. Credentials and unrevealed answers must stay out of public client files. The database model and hosting configuration will be implemented during the connection step.

```powershell
npm.cmd run build
```

Builds `dist/` with the frontend and Netlify routing rules for the three URLs. It contains no answer bank, server password or saved state. A static Netlify deployment has **no working live API** until the backend is connected; the UI reports that the quiz server is unavailable. The local Node server with SSE and file storage cannot be deployed unchanged as a scaling Netlify Function.

## Verification

```powershell
npm.cmd run check
npm.cmd test
npm.cmd run test:load
```

Syntax checks, question validation and twelve functional/API tests. The load test creates a temporary server without persistent player data, connects 300 live clients and sends 300 answer requests simultaneously. Results are written to `qa/load-test-report.json`, including connection retries and timings. This local test does not validate a future Supabase plan or the event Wi-Fi.

`scripts/browser-check.mjs` also runs browser verification through an existing Chromium debugging endpoint on port 9222. It requires a preview server on port 3000; set `QUIZ_TEST_PASSWORD` to its host password. **This check resets the preview state** and is intended only for a test instance. Results are written to `qa/browser-test-report.json`, with local screenshots in `qa/screenshots/`.
