# Nano load assessment — 5 December 2026

## Repeat verification — 7 December 2026

The current installed RPCs and uploaded questions were checked again in isolated
copies. The complete functional API and browser checks passed, including all
rounds, scoring, reconnect, Excel import/export and reset. The 300-player load
test did not pass: 299 of 300 simultaneous first answers were acknowledged,
one answer received a PostgreSQL statement timeout, and 109 phone-status
requests exceeded the test's 15-second deadline. The answer wave took
14.286 seconds (p95: 13.954 seconds). Corrections and later rounds were skipped
after that failure; an unacknowledged request was not counted as a saved answer.

The test's quiz deadline was 600 seconds, so these failures were not caused by
the question timer expiring. Two Realtime screens stayed connected. Temporary
objects were removed and production data fingerprints remained unchanged.
The current configuration is still not approved for reliable use with 300
simultaneous players. Review serialized answer writes and full-state publication,
consider Micro compute, and repeat the load test after changes. A compute upgrade
alone has not been verified as sufficient. No compute upgrade was performed.

Current evidence: `supabase-nano-load-report.json`,
`supabase-functional-report.json`, and `browser-functional-report.json`.

## Earlier assessment

Nano was not consistently reliable enough to approve for the event. An initial
300-player run worked, but repeated load produced database statement timeouts.
Upgrading compute alone is not a proven fix; the answer RPC also serializes all
answers on the same settings-row lock.

| Run | Result |
| --- | --- |
| Initial 300 players | All 900 answers/corrections/estimates acknowledged; latest answers and scores verified. Slowest answer wave: 5.589 seconds. No request errors. |
| Initial 600 players | First 600 answers acknowledged in 12.012 seconds. The correction wave acknowledged 19 of 600 requests; 581 requests timed out or failed. Later storage for timed-out requests was not verified. |
| Repeat 300 players, reusable HTTPS pool | 295 of 300 first answers acknowledged, five database statement timeouts. Wave duration: 31.843 seconds. 316 phone-status request timeouts. |

The initial run used the default fetch client. The repeat used reusable HTTPS
connections capped at 600. This reduced one source of test-client connection
churn but did not produce a stable result. Transport and gateway queuing may
contribute to elapsed times; these results should not be interpreted as a pure
CPU benchmark. Explicit PostgreSQL statement-timeout responses were observed.

The test copied the installed RPCs and table structures into temporary objects
on the same Supabase project. It simulated roughly one status request per second
per virtual phone and two Realtime screens, including simultaneous submissions,
answer revisions and estimate scoring. A 600-second test deadline avoided masking
performance problems behind normal quiz-round expiry. Mobile networks and a
full-event endurance run were not simulated.

All temporary schemas, tables and public RPCs were removed. Fingerprints verified
that the production questions, players, answers, settings, host sessions and live
state stayed unchanged. Final production state: lobby, zero players, zero answers.

Recommended next steps: switch the existing Pro project's Nano compute to Micro,
review answer-write serialization and per-answer full-state publication, and rerun
this load test before claiming a reliable participant capacity. According to
[Supabase's compute documentation](https://supabase.com/docs/guides/platform/compute-add-ons),
Nano compute in paid organizations is billed at the same price as Micro. No compute
upgrade or change to the production quiz logic was performed during this task.

Evidence: `supabase-nano-load-first-attempt.json`, `supabase-nano-load-report.json`
and the aggregate database sample in `supabase-nano-db-timings.json`.
