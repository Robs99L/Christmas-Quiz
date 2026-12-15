# All-player tiebreaker verification

- All players registered before question 1 can answer, including those reconnecting during a round. New registrations close at the start. A clear leader does not prevent starting the optional round.
- Revealed tiebreaker points add to regular scores. Overall team ranks use cumulative average points across all registered members; equal averages remain shared places.
- Local regression suite: 64 tests passed. Syntax and question-bank checks passed.
- Isolated Supabase scoring, revisions, export, repeated reveal, migration and shared presentation selection passed. Production fingerprints were unchanged and disposable objects were removed.
- Browser QA: 14 scenarios passed at 1920, 1440, 1366, 1024, 800 and 390 pixel widths, including 100 tied players, automatic paging and two synchronized presentation windows. No browser exceptions, clipped score text or horizontal overflow.
- Projector screens show all eight teams without scrolling. Phones stack the team and player panels for readable results.
- The Excel workbook exposes cumulative totals and tiebreaker points. The README and existing Word admin guide describe the same rules.
- The production migration is prepared in supabase/migrations/202612150001_all_player_tiebreaker.sql, followed by supabase/migrations/202612150002_registration_before_start.sql. It has only been applied to disposable test copies; no production migration or site deployment was performed.
