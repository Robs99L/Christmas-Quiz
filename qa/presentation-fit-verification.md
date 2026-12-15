# Presentation questions without scrolling

Verified on 2026-12-15 with a dedicated headless Edge browser and an isolated
local quiz server. No production questions, players or quiz state were changed.

- 458 layout scenarios and 78 real live-broadcast scenarios passed, with no
  browser exceptions. The layout checks also inspect estimate table cells,
  categories, input hints and phase labels, and reject hidden questions or options.
- The 69 tests, JavaScript syntax check and frontend build passed with nine teams,
  including PA & Group Functions. Its signup, team changes, scoring and Excel
  export also passed in the isolated Supabase migration check.
  All 23 presentation ranking browser scenarios passed for both lists of ten people,
  including the ten closest final guesses when 100 players share a rank.
- Final team rows show **Tiebreaker +X** separately beneath their cumulative
  totals, including +0 for missing answers and empty teams. Scores match the
  backend after reload and with 100 tied answers. Text fits within each team
  row at every checked viewport, including 1024×600; compact headers and
  adaptive score sizes preserve all nine teams without scrolling.
- All 13 built-in questions were checked while open and locked, and after
  reveal. Final result and twelve-question ranking frames were also checked on
  laptop and projector viewports.
- Viewports: 1920×1080, 1440×900, 1366×768, 1280×720, 1024×768, 1024×600,
  800×900 and 390×844. The narrow-screen checks cover question frames.
- Stress cases include 500-character prompts, 2/4/6 options of 500 characters,
  80-character categories, 2000-character explanations, 200-character text
  solutions, 40-character units, ten estimates, and unbroken strings.
- Text ranges were checked against question cards, individual option cards and
  the viewport. Question and option text were compared with the source strings.
  The question regions and document have no overflow or scroll movement.
- Long explanations and estimates rotate automatically every ten seconds.
  Every page was checked, complete explanation text and all estimates were
  retained, and the tallest pages determine the stable question text size.
- Three additional resize checks passed through the frontend's actual resize
  listener, without calling the fitting helper from the test after resizing.
- Two complete quiz runs through the real backend and frontend passed at
  1366×768 and 1024×600. Every question was checked when open, locked and
  revealed; the thirteenth reveal checked the final results. The tests use the
  application's live updates and automatic fitting, without manually rendering
  or fitting those views. All prompt and option strings match the source bank,
  and text bounds, hidden content, panel bounds and attempted scrolling passed.
  Screenshots of every revealed question from both runs are available under
  `qa/screenshots/presentation-live-<question>-<width>x<height>.png`.
- Extremely dense imported text requires smaller type, especially on narrow
  screens; no prompt or answer option is truncated or hidden behind scrolling.

Reproduce with `npm.cmd run test:presentation:browser` and an isolated Chromium
debugging endpoint on port 9226. Machine-readable results are in
`qa/presentation-fit-report.json`; visual captures are under the ignored
`qa/screenshots/` directory.
