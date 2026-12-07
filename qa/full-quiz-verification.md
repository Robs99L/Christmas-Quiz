# Complete quiz verification — 7 December 2026

**Functional behavior passes. The original 300-player benchmark below predates the answer-processing optimization. It does not measure the updated implementation.**

The final optimized implementation passed two subsequent 200-player runs with
all response-time targets met. See `supabase-optimization-assessment.md` for
measurements, implementation changes and concurrency verification.

The checks used the installed Supabase functions and the uploaded question bank in
disposable copies. Production questions, participants, answers, host sessions and
live state were preserved, verified by database fingerprints after cleanup.

| Area | Result |
| --- | --- |
| Host password, protected operations, player tokens, logout | PASS |
| Seven teams, duplicate names, registration retries and team corrections | PASS |
| Original Excel import and persistent Admin running order | PASS |
| Per-question durations and database-enforced deadlines | PASS |
| Answer corrections, latest revisions and idempotent retries | PASS |
| Smartphone offline/reload reconnect with saved identity and answer | PASS |
| All twelve questions, MC scoring and repeated reveals | PASS |
| Estimate distances, ties, skipped ranks and fifth-place ties | PASS |
| Team averages, totals and registered-member denominator | PASS |
| Every member of tied leading teams qualifies for the separate final | PASS |
| Other teams excluded; final does not change regular points | PASS |
| Real Excel download; all five worksheets reopened; missing answers included | PASS |
| Reset removes identities/answers and preserves questions/durations | PASS |
| Presentation sizing at 1280×720 and 1920×1080, long options and QR image | PASS |
| Initial backend outage and automatic recovery | FIXED / PASS |
| JPEG QR delivery from the local preview server | FIXED / PASS |
| Existing automated tests | 35 PASS |
| Syntax validation and production build | PASS |
| 300-participant concurrent-answer load | FAIL |

Two small defects were corrected: the first-load offline fallback referenced an
unimported team list, and the local server did not serve JPEG assets. The join
button now waits for the backend connection while name/team drafts remain editable.

The browser check first exercised the published frontend. The final rerun exercised
the corrected frontend locally against the real Supabase Data API in a disposable
backend, including import, offline recovery and an actual Excel download.

## Load-test finding

The first simultaneous answer wave acknowledged **299 of 300** requests. One
request received PostgreSQL error `57014` (statement timeout). The wave took
**14.286 seconds**, with p95 **13.954 seconds**. There were **109** status-request
timeouts at the test's 15-second deadline. Both Realtime screens connected, and
all players initially received the round. Corrections and later load-test rounds
were skipped after the first failure. The quiz deadline was 600 seconds.

Before the event, review serialized answer writes and full-state publication,
consider Micro compute, and rerun the 300-player load test after changes. No
compute upgrade was made, and an upgrade alone is not a verified fix.

These are automated API/browser checks and a short benchmark from one machine.
Physical phones, event mobile networks and a full-event endurance run were not tested.

Evidence: `supabase-functional-report.json`, `browser-functional-report.json`,
`supabase-nano-load-report.json`. Private screenshots and downloaded workbooks are
excluded from Git.
