# 200-player load verification — 7 December 2026

**The repeat run passed functional checks. The two runs do not establish consistently reliable performance.**

These are the historical baseline results. The subsequent optimized implementation
passed two 200-player runs with all response-time targets met; see
`supabase-optimization-assessment.md`.

Both runs used disposable copies of the installed Supabase functions and uploaded
questions, 200 simulated phone clients polling approximately once per second, and
two Realtime screens. Production data remained unchanged and temporary objects
were removed. The earlier 300-player report was preserved.

| Check | First run | Repeat run |
| --- | --- | --- |
| Registered players | 200 | 200 |
| Initial state delivered to every player | Not completed | PASS |
| Status-request timeouts | 190 | 0 |
| Simultaneous first answers | Not reached | 200/200; 2.757 seconds |
| Simultaneous corrections | Not reached | 200/200; 1.948 seconds |
| Simultaneous estimates | Not reached | 200/200; 2.202 seconds |
| Latest answers scored correctly | Not reached | PASS |
| Estimate top-five scoring | Not reached | PASS |
| Functional result | INCOMPLETE | PASS |
| All response-time targets met | No | No |

The first run stopped before opening a question because not every client obtained
the initial state. Single-client read checks between runs succeeded in 504, 217
and 206 milliseconds. This does not identify the exact cause of the first run's
timeouts.

The repeat run recorded 600 acknowledged answer submissions without request
errors. Its status polling p95 was 2.277 seconds, exceeding the 2-second test
target; maximum status-request latency was 5.879 seconds. Its answer and initial
round-delivery latency targets were met. The estimate test follows the actual
uploaded bank to its estimate question rather than assuming question 2 is an
estimate.

These results demonstrate a successful 200-player run, with substantial variation
between attempts. They do not constitute an event-readiness guarantee. Physical
mobile networks and an event-length endurance run were not simulated. The test
uses a 600-second quiz deadline to separate backend latency from timer expiry.

Evidence: `supabase-200-load-report.json`,
`supabase-200-load-repeat-report.json`.

Reproduce without overwriting earlier reports:

```powershell
npm.cmd run test:supabase:load -- 200 qa/supabase-200-load-report.json
```
