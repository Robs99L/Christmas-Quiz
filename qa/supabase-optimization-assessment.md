# Answer-processing optimization - 7 December 2026

**Two 200-player runs of the final implementation passed functional checks and all response-time targets, without request errors.**

Both runs used the reported Nano compute, disposable copies of the uploaded bank,
200 simulated phones and two Realtime screens. No compute or subscription change
was made. Production questions, participants, answers and sessions were preserved.

| Check | Successful baseline | Optimized run | Optimized repeat |
| --- | --- | --- | --- |
| First answer wave, 200 players | 2.757 s | 0.866 s | 1.248 s |
| Correction wave, 200 players | 1.948 s | 0.915 s | 0.812 s |
| Estimate wave, 200 players | 2.202 s | 0.799 s | 0.625 s |
| First-answer acknowledgement p95 | 2.642 s | 0.814 s | 1.237 s |
| Status-request p95 | 2.277 s | 0.566 s | 0.476 s |
| First question visible p95 | 1.571 s | 1.941 s | 1.858 s |
| Acknowledged answer submissions | 600/600 | 600/600 | 600/600 |
| Request errors | 0 | 0 | 0 |
| Live answer counts on both screens | Not explicitly asserted | PASS | PASS |
| Correct scoring and latest answers | PASS | PASS | PASS |
| All interactive targets met | No | Yes | Yes |

The deliberate polling delay increased from about 1.0 to 1.5 seconds, reducing
steady phone polling by roughly one third. Question delivery therefore has a
different latency/load tradeoff; both final runs remained below the three-second
p95 target. This is a comparison of the complete implementations, not an isolated
measurement attributing every difference to one SQL change.

## Changes

- Answers take a shared settings lock and an individual player lock. Different
  players save concurrently; competing edits of one player remain serialized.
- Host actions retain their exclusive settings lock. They wait for accepted
  writes before manual lock, reveal, next round or reset. Expiry runs before any
  shared lock, and the deadline is checked again after waiting for player locks.
- Answer writes no longer recalculate rankings or rewrite the shared live row.
  Public state reads the cached rankings and a current answer count. Host screens
  poll live counts during questions; host controls still publish through Realtime.
- A control transition loads public state and the authenticated player's profile
  in one request. Private profiles are not stored in the public snapshot.
- Successful saves use the acknowledgement without an extra profile RPC. Older
  pending status/profile reads cannot replace an acknowledged answer or team change.
- Admin snapshots reuse cached public rankings, avoiding a redundant calculation.

The first intermediate optimization (parallel answers before combined profile
reads) passed all answer/scoring checks but missed the status latency target
(p95 4.114 s). That result is preserved in
`supabase-200-optimized-load-report.json`. The final two runs above include the
combined profile read and explicit screen-count checks. The exact cause of the
earlier baseline's incomplete initial-state run remains undetermined.

## Correctness verification

The full Supabase API and browser flow passed with the candidate migration,
including the original Excel, all twelve rounds, answer corrections, reconnect,
deadlines, team averages, all leading-team finalists, export and reset. Separate
concurrency checks held real answer transactions open to verify independent saves,
revision conflicts, host lock/reset ordering and queued corrections past deadlines.
The existing 35 automated tests passed; three additional transport race tests passed.
Syntax validation and the production build passed.

These are short benchmarks from one machine/public IP, not physical event phones
or an event-length endurance test. The updated implementation was tested at 200;
the earlier failed 300-player benchmark measures the previous implementation.

Evidence: `supabase-200-load-repeat-report.json`,
`supabase-200-optimized-combined-load-report.json`,
`supabase-200-optimized-repeat-load-report.json`,
`supabase-concurrency-report.json`, `supabase-functional-report.json`,
`browser-functional-report.json`.
