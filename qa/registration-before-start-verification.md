# Registration before quiz start

- New registrations are accepted only in the lobby before question 1. The gate stays closed in all regular and tiebreaker phases and after restoring a saved game.
- Existing-token reconnects and normalized name/team recovery preserve player identity, points, saved answers, participant counts and team averages. Different names or teams cannot create new registrations after the start.
- Reset invalidates old access tokens and reopens registration for the new session.
- The phone explains the closure and retains the rejoin form for existing participants. Admin guidance and the Word quick guide describe the same behavior.
- Local suite: 64 tests passed. JavaScript and question-bank checks passed.
- Isolated Supabase registration checks passed, including registration/start concurrency. Production fingerprints stayed unchanged and temporary objects were removed.
- The migration is prepared in supabase/migrations/202612150002_registration_before_start.sql, after the preceding tiebreaker migration. No production migration or deployment was performed.
