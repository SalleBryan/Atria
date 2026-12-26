# Pain lane log

Append status notes here. Only the pain lane edits this file.

## 2026-11-13
- Merged: PR 20 (audit fixes F01, F03, F10 and wording; Flutter pinned), PR 21 (handoff, reference library, CLAUDE.md, ADR 0022).
- Queue slice 1 (`pain/queue-revision`): `next_call` rules with tests (never idle, bounded bypass, hold, late, urgent), call preview, per-ticket flags. Rules are settings by level: tenant, unit, session. New permissions `queue.configure`, `queue.tune_session`; new routes `PATCH /clinics/{id}/queue-policy` and `PATCH /sessions/{id}/policy`; tenant fields `queueHoldMinutes`, `queueLateGraceMinutes`, `queueMaxBypass`.
- Files this lane owns: `core/queue.py`, `services/booking/queue.py`, `data/sessions.py`, ticket fields. Business lane: ask here before editing them.
- Next: slice 2 (desk console and settings screens), then slice 3 (invitations).

## 2026-11-13 (later)
- PR 22 opened (queue slice 1), CI green. PR 20 Deploy succeeded.
- Owner decision: only the receptionist may mark a ticket urgent. Recorded in ADR 0022 R6 and the handoff. Slice 2 will add `queue.mark_urgent` (receptionist only) and the route; slice 2 starts after PR 22 merges.

## 2026-11-13 (slice 2)
- Branch `pain/queue-desk`: desk console for the queue rules (guard, hold countdown, override with reason, urgent marking, markers), rules dialogs at session and unit level, tenant defaults in Settings, `GET /clinics/{id}/queue-policy`, audit routes for the policy routes, dev preview persona `opd-manager`.
- Queue-quality metrics can be built from existing ticket stamps and `bypassCount`, `lateAt`, `urgent`; no new event is needed.
- Next: patient live ticket view, voice and local-language reminders, fee in reminders.
- Pain lane split between Claude (P1 to P3) and Codex (X1 to X4) is in the handoff, section 1. Codex notes go under a "Codex" heading below; requests for Claude's files go under "Codex requests".

## 2026-11-13 (later), Claude: language options (branch `pain/language-options`)
- French and Cameroonian Pidgin added beside English. Backend and spec: region pack `pcm`, notices and Cognito emails honour the saved `preferredLanguage`, `language_for` fixed. Web: i18n foundation, header switcher, Account, Edit details and Home translated.
- This takes Codex's X2 (local-language messages) for notices and account emails; Codex, skip those parts. Fee in reminders (X1) is untouched.
- Pidgin is unreviewed. Not done: remaining screens, staff, Flutter, FR-REM-10. Full CI not run by me (owner said not to); not pushed.

## Codex

## Codex requests

## 2026-11-13 (live ticket)
- Branch `pain/live-ticket` (stacked on `pain/queue-desk`): `GET /appointments/{id}/ticket`, `core/queue.py::outlook`, patient ticket screen shows patients ahead and the likely time, refreshed every 30 seconds. Added X5 (Flutter patient screen) to the Codex list.
- Checked Codex: five local worktrees, nothing committed or pushed, no Codex log entry. Status table and the split of the unclaimed audit items are in the handoff, section 1, "Where Codex ended". F16, F15 stay with Claude; F04, F13, F08, F14, F12 and the usage and comparison screens are proposed to the business lane.

## 2026-11-13 (Codex left)
- Codex is no longer working on the repo; the two Claude accounts split what is left (handoff, section 1, "Who does what now"). Its unfinished edits were saved as patches outside the repo and are to be adopted only after review and the full CI set. The "Codex" headings above are history.

## 2026-11-13 (offline and network-failure recovery, scope note)
Branch `pain/offline-recovery` (web only; Flutter is deferred by the owner). Audit F16, with F15 only if a small safe win appears.

Will do:
- One place that classifies a failed request (`web/src/api/network.ts`, `client.ts`): no connection, server trouble, conflict, refused, other. Plain words for each. A gateway error page is no longer a JSON parse crash.
- A connection banner in the patient and staff shells (reuses `Notice` and the M3 springs): says the screen may be out of date and that nothing is sent until the connection returns. "Back online" in a `Snackbar`.
- Polling that pauses when the device is offline or the tab is hidden, resumes with an immediate read, backs off after failures, and says "as of HH:MM" when it shows an old value (patient live ticket, staff queue hook-in of two lines).
- Idempotent reads (GET) retry twice with backoff; nothing else is ever retried by the client. Mutations: manual Retry only.
- Failed submissions keep what the person chose or typed (booking, join queue, procedure request, new-time offer) and say whether the outcome is unknown. `NewTimeOffer` stops calling every error "just taken": only a 409 does.
- A Retry on the initial patient load failure, and an automatic reload when the connection returns.
- Dev preview switch (`window.__atriaNetwork`) so offline can be simulated without devtools.

Will not do:
- No offline shell, no service worker fetch handler, no queued mutations, no storing visit data on the device (F16 says minimise retained sensitive data; a stale cached shell after a deploy is its own risk). Recorded as a follow-up decision for the owner.
- No new backend idempotency: only `POST /appointments` honours `Idempotency-Key` today. Tickets, procedure requests, reschedule and cancel stay manual-retry only; making them idempotent is a backend follow-up.
- Polling cadence (30 seconds) and backoff stay client fallbacks, not hospital policy; no setting added. Flutter parity later.
- `web/src/staff/Queue.tsx`: only the polling line, another session is changing that file.

## 2026-11-13 (offline and network-failure recovery, built)
Branch `pain/offline-recovery`, web only. Audit F16 done for the web client; F15 recorded, not built.
- `web/src/api/client.ts`: a request that gets no answer is an `ApiError` with status 0 and `outcomeUnknown` (true for a write that left the device, a 502 or 504 on a write). A gateway HTML page no longer crashes JSON parsing. Only GETs are asked again (two more tries, 600 ms then 1.8 s, never while the device is offline); no write is ever repeated by the client.
- `web/src/api/failure.ts`: `describeFailure` sorts offline, server, conflict, refused, other and words each in plain English, with "we cannot tell whether it went through" for an unknown outcome.
- `web/src/api/network.ts`: `useConnection` (device offline, Atria unreachable, or online), `useOnReconnect`, and `startPolling` (pauses offline and in a hidden tab, reads at once on return, doubles the wait after each failure up to 8x).
- `ConnectionBanner` in both shells (floats, no layout shift, polite announcement, "Try now" does a real check, "Back online" snackbar). `Notice` gained optional `role` and `className`.
- Patient live ticket polls through `startPolling`, keeps the last place and says when it was last updated if a refresh fails. Staff queue: two lines (`startPolling(load, 30000)`), nothing else in `Queue.tsx`.
- Forms keep what was typed or chosen: booking (same Idempotency-Key on retry, so it cannot book twice; the intake questionnaire stays open with its answers), join queue and procedure request (no longer say "no place was taken" when that is not known), new-time offer (only a 409 means "just taken"; a drop keeps every offered time and offers "Check my visit"; unreadable times say so with Try again). The patient data provider keeps stale data when a reload fails and reloads when the connection returns; Find care and My visits show Try again.
- Dev preview: `window.__atriaNetwork = "down" | "slow"` makes the mock API behave like a dead or slow connection.
- Verified in the preview (port 5180, because another session holds 5173): patient `/visits` and `/find-care` at 1280x720 and 390 wide, staff `?as=opd` queue at both sizes; banner, "Back online", booking drop with the questionnaire answers kept, 0 queue reads in 42 s offline and an immediate read on return. Not verified: a real throttled or flaky network, a real device, the patient live ticket in the preview (the mock unit has no queue; covered by unit tests), screen readers.
- Decisions left for the owner: (1) whether to cache an offline app shell with a service worker (F16 asks for minimal retained data; a stale shell after a deploy is a risk), (2) idempotency keys for tickets, procedure requests, reschedule and cancel (backend; today only `POST /appointments` has them), (3) whether the poll interval and backoff should become a setting.
- F15: measured with this branch, main chunk 1,949 kB (586 kB gzip), `exceljs` already its own 929 kB chunk loaded on export, jsPDF's html2canvas and purify already split. The remaining win is route level `lazy()` for `staff/routes.tsx` and `patient/routes.tsx` plus a Suspense in the two shells. Not done: about 15 tests render `staffRoutes` synchronously and a first lazy import in jsdom can exceed their 1 s waits, and `Reports.tsx` and `StaffAccounts.tsx` are business lane hotspots. Own PR, with a bundle budget for the patient entry path.

## 2026-11-13 (fee in reminders)
- Branch `pain/fee-in-reminders`: fee line in the confirmation and reminder by SMS and email (`core/notices.py::fee_text`, `rows_of`, `compose(fee=...)`; `services/notify/sender.py::appointment_fee`). The language work is left to the other account. Owner decisions recorded: MTN is the provider (OI-05), Flutter deferred.


## 2026-11-13 (slice 3, PR 1 of 4)
- Branch `pain/early-call`: pure invitation rules and settings. `core/queue.py`: `Policy` gains `invite_lead_minutes`, `invite_fanout`, `invite_open_minutes`, `early_call_invites`; `resolve_policy` and `policy_changes` handle them (one is a word, desk or auto); `invite_status`, `doctor_free_within`, `invite_targets` are the new pure functions. Tenant fields `queueInviteLeadMinutes`, `queueInviteFanout`, `queueInviteOpenMinutes`, `queueEarlyCallInvites` in `core/settings.py` and `services/admin/settings.py`; unit `queuePolicy` and session `policy` take the short names. `policy_view` returns them. Nothing sends anything yet.
- Decision to confirm: ADR 0022 R4 says a YES records an ETA and moves nothing, the task brief said a YES checks the patient in. The ADR wins, so a YES will not check anyone in; the patient arrives and checks in normally. The fallback for `earlyCallInvites` is `desk`.
- Next: PR 2 the `EARLY_CALL_INVITE` notice, sender and outbox; PR 3 the desk invite route and the patient reply route; PR 4 the desk screen and the settings fields.

## 2026-11-13 (slice 3, PR 2 of 4)
- Branch `pain/early-call-notice` (stacked on `pain/early-call`): `EARLY_CALL_INVITE` is a new message kind, SMS only, one segment, plain ASCII, English and French wording (French stays off behind `OFFERED`). Added to `core/notices.py` (`KINDS`, `SMS_TEXT`, `invite_minutes`), `services/notify/outbox.py` (an `inviteSentAt` written on a waiting ticket owes one SMS), `services/notify/sender.py` (still true only while the ticket is waiting and the invitation is open and unanswered; it pushes itself) and the web message log label. The message log row carries the kind, so the business lane's metering counts it with no change.
- Not touched: `language_for`, `OFFERED`, Flutter (the `oversight.dart` kind label is left for the Flutter slice).

## 2026-11-13 (slice 3, PR 3 of 4)
- Branch `pain/early-call-routes` (stacked on `pain/early-call-notice`): `POST /sessions/{id}/invites` (permission `queue.invite`: receptionist and unit manager, clinic scope) and `POST /appointments/{id}/invite-reply` (`queue.reply_invite`: the patient for their own place, the receptionist for a reply given by phone). Spec first, regenerated. Both are in `http/audit.py`, `infra/.../api.py` (an `invites` resource and the `invite-reply` visit action) with `infra/tests/test_stacks.py`, and `docs/openapi/atria.yaml`.
- The live queue now returns `invites` (mode, fan-out, open count, eligible tickets) and an `invite` object per ticket; the patient's `GET /appointments/{id}/ticket` returns their own `invite`. In `auto` mode the invitations go out when the desk's live queue is read and after a call (there is no scheduler yet, so they do not go out with the desk closed). Not verified against real SMS: MTN is not wired and SMS is in the AWS sandbox.
- A YES records the reply and an ETA only; it does not check the patient in (ADR 0022 R4).

## 2026-11-13 (slice 3, PR 4 of 4)
- Branch `pain/early-call-desk` (stacked on `pain/early-call-routes`): the desk's "Invite to come earlier" button and per-ticket chips (Invited, Coming by HH:MM, Said no, Invite ended) in `web/src/staff/Queue.tsx`; the four invitation rules added to the session and unit dialog (`QueueRules.tsx`, a heading and seven rules) and to the tenant Settings card ("The queue"); a Yes or No answer on the patient's ticket (`patient/QueueVisit.tsx`); mock API and web tests. The invitation mode (desk or automatic) is the one rule that is a word, so `KNOBS` stays numeric and `INVITE_MODE` sits beside it.
- Verified in the dev preview (`/__preview?as=opd&at=/console/queue`; the screen is `/console/queue`, not `/queue`) at 1280x720 and 375x812: the rules dialog has all seven rules, scrolls inside, no horizontal overflow. Not verified in the browser: the enabled invite button and the chips (the mock's morning session has patients here, and the walk-in search gave no suggestions in the preview); those are covered by vitest only.
- Flutter: not done (deferred by the owner). `app/lib/staff/oversight.dart` has a kind label map that lacks `EARLY_CALL_INVITE`; add it in the Flutter slice.

## 2026-11-13 (fee on the desk)
- Branch `pain/desk-fee` from `origin/main`: the live queue shows the fee each place will be asked for ("Fee 5,000 XAF", "Free", nothing when the type has no band) and the walk-in dialog states the walk-in fee. Backend `FeeLookup` (one band read per type, band in force on the session date). Touched `services/booking/queue.py` only in `live_queue` and a small `walk_in_fee` helper, plus the queue view in `Queue.tsx`, so the early-call work should rebase cleanly.
- `pain/fee-in-reminders` was not merged yet (its work was uncommitted in another worktree). To avoid two copies of the band logic, that branch should call `FeeLookup` instead of its own `appointment_fee` lookup when it rebases.
- Not done: Flutter desk (deferred by the owner).

## 2026-11-13 (PR integration)
- PR 29 clears button ripple timers on unmount to fix the failing web check.

## 2026-11-13 (appointment payment, sandbox)
- Owner asked to pay an appointment through Fapshi and confirm it at the desk. Built on `feat/appointment-payment-sandbox`: `services/payment_sandbox/appointment_payment.py` (amount from `FeeLookup`, verified against Fapshi's status), `PayFee` and `FeePayment` in `web/src/components/SandboxPayment.tsx`, routes, read-only main table grant, OpenAPI, runbook. Ran it in the dev preview: patient paid 5,000 XAF (mock checkout), receptionist and administrator saw "Paid in full". A real sandbox payment needs the secret and a deploy.
## 2026-11-13 (deploy fix, pitch, cost model)
- Root cause of the failed dev deploys: booking function resource policy over 20,480 bytes (two statements per API method). Fix on `fix/lambda-policy-size`: one API invoke statement per function, with a test.
- Ran every pain point flow in the dev preview on the PR 36 code: desk guard, hold and Call anyway, urgent, rules dialog, fee on every place, patient join and live ticket, language switch (Home, Account, Edit details are translated; other screens are still English), offline notice and recovery, phone width.
- Pitch deck published as an artifact; cost model in `docs/reference/research/atria_cost_model.py`.

- PR 35 integrates the fee and invitation templates with all three message languages.

## 2026-11-13 pain lane: visit payments by mobile money and queue display

- Recovered the unmerged Direct Pay backend on a branch from main after PR 38. Completed patient phone entry and polling, desk status, preview, API contract, ADR 0023 and the runbook. A single atomic claim protects a visit from overlapping prompts.
- Grouped the queue actions, clarified the doctor selector and gave the hold override its own place in the notice. Queue rows keep enough height for their fee and status.
- Observed the queue at desktop and phone widths, and a failed synthetic prompt followed by a successful retry and desk confirmation. No provider transaction, deployment or Flutter check. No demo video.

## 2026-12-22 pain lane: AWS cost alerts

- `atria-dev-monthly` leaves out credits and refunds; counted in, they held it at zero. It filters on the `Project` tag, which is now an active cost allocation tag in Billing. Untagged costs do not reach it.
- One alarm, `atria-dev-function-throttles`, replaces the twelve per-function throttle alarms. It sums every Lambda function in the account and region, so it can fire for another project; the Throttles metric by function name shows which. Error alarms stay one per function.
- `atria-dev-trail` is the account's only CloudTrail trail that is logging. Do not remove it without starting another.
- Checked: infra lint, tests and the synthesised templates against main. Backend, web and Flutter checks were not run locally, since nothing there changed.
- The alarm and cost alert topics had no subscriber until today (the September confirmations had expired), and their policies let no service publish: `enforce_ssl` replaces a topic's default policy. Each topic now lets its own service in, CloudWatch or AWS Budgets, from this account only. Any new topic with `enforce_ssl` needs the same grant.

## 2026-12-22 pain lane: SMS cost

- Branch `fix/sms-cost`. New: `core/sms.py` (segments, prices, budget), `services/notify/smspro.py`, `services/notify/smspro_reports.py`, `infra/atria_infra/smspro.py`. Changed: the outbox marks a reminder rearranged after a queue move as told, the sender reserves the budget and pushes queue notices first, `GET /appointments/{id}/ticket` notes that the patient looked when a push is waiting. Settings `smsDailyCapXaf` and `smsAfterPushMinutes`.
- Not verified: no text went through SMSPRO, and no push was tried on a real phone. eTech Keys has no documented response, so it has no adapter. Flutter untouched except generated seed data.
- Run the backend tests as CI does, with `pytest` and not `python -m pytest`. The second adds the current folder to the import path and hid a broken import on PR 48.

## 2026-12-22 pain lane: working notes leave the repository

- PR 48 merged. `CLAUDE.md` and `CONTRIBUTING.md` are untracked and ignored; the README carries the short version of the contribution rules. No code changed.

## 2026-12-23 pain lane: My visits and the queue ticket

- Branch `feat/visits-new-time-first`, web only. The state is in the handoff, section 8. `components/controls.tsx` gained `RippleButton`; nothing already there changed.
- The place, patients ahead and estimate disagreed only in the preview. Its `/ticket` route in `mockApi.ts` now follows `core/queue.py::outlook`; the backend was right.
- A disrupted procedure that gets a new time returns to `BOOKED`, so the patient is asked to confirm it again.
- Checked: the full web set, and no sideways overflow at ten sizes from 344 to 1440 wide, with synthetic data. Not looked at on screen: reduced motion, a ticket after check-in, and a disrupted procedure. Flutter untouched.

## 2026-12-23 pain lane: See a doctor and Find care

- Branch `feat/see-a-doctor-clarity`, web only. The state is in the handoff, section 8. `useRipples` in `components/controls.tsx` is now exported.
- A failed read of the sessions offers another try, and a session that fills while it is being chosen can no longer be sent.
- Checked: the full web set and ten sizes from 344 to 1440 wide, with synthetic data. Flutter untouched.

## 2026-12-23 pain lane: patient Home

- Branch `feat/patient-home-first`, web only. The state is in the handoff, section 8.
- Home reads the queue through `queueSessions.ts`, so it cannot offer a place the next screen does not have. It costs Home one more request.
- Checked: the full web set and ten sizes from 344 to 1440 wide, with synthetic data. Flutter untouched.

## 2026-12-23 pain lane: terms, privacy and the hospital's name

- Branch `feat/terms-and-privacy-pages`. The state is in the handoff, section 8. Touches spec, infra (deploy role), tools, web, and in the app only the default name, a placeholder and the demo data.
- Fixed on the way: `devkit.put_tenant`, used by the seed and four smoke scripts, reset the hospital's name on every run.
- The site no longer shows the hospital's town, because no setting holds it.

## 2026-12-23 pain lane: calmer patient Home, menus, Account, and no procedure requests

- Branch `feat/patient-home-redesign`. The state is in the handoff, section 8; the decision is ADR 0025. Touches spec, backend, infra, web, docs, and in the app only a generated file.
- `REQUESTED` stays in the lifecycle as history, so old requests can still be answered.
- `StaffShell` now needs `LanguageProvider`; the staff tests are wrapped in it. The console itself is still English only.
- UML-01 is Approved in Lucidchart, which locks it. The exported figure is corrected; the original is unchanged until the owner reopens it.
- Checked: the full CI set, and Home and Account at 12 sizes from 344 to 1440 wide with synthetic data. Not checked: a dark theme, which does not exist yet.

## 2026-12-23 pain lane: the front desk's day

- Branch `feat/front-desk-redesign`, web only. The state is in the handoff, section 8.
- `useSchedule`'s `reload(true)` keeps the rows on screen when a refresh fails; `reload()` is unchanged.
- `DaySchedule.test.tsx` now signs in a unit manager; the desk is covered by `FrontDesk.test.tsx`.
- Checked: the full web set, and 12 sizes from 344 to 1440 wide with a full and an empty day, on synthetic data. Not checked: a real unit's data, and a screen reader. Flutter untouched.

## 2026-12-23 pain lane: the front desk's day, second version

- Branch `feat/schedule-separate-cards`, web only. The owner rejected the first version, above all on phones, because the list was one box. The state is in the handoff, section 8.
- Checked: the full web set, and 12 sizes from 344 to 1440 wide with a full and an empty day, on synthetic data. Flutter untouched.
- Branch `fix/empty-day-section`: on phones the schedule's empty sections are centred with one sentence and a full-width button (owner's note). Home and Account keep their grouped rows, by the owner's decision.

## 2026-12-23 pain lane: the doctor's day

- Branch `feat/doctor-day-redesign`, web only. The state is in the handoff, section 8. No permission or endpoint changed.
- Dev preview: `as=clinician` and `as=surgeon` are given the day's visits as their own; `&day=busy|free|done|none` picks the moment. `as=gp&day=busy` has a patient called from the queue.
- Checked: the full web set, and 12 sizes from 344 to 1440 wide with synthetic data. Not checked: a real doctor's calendar, and a screen reader. The French and Pidgin text needs a speaker's review. Flutter untouched.

## 2026-12-23 pain lane: the unit manager's day

- Branch `feat/unit-manager-dashboard`, web only. The state is in the handoff, section 8. No permission or endpoint changed.
- `DaySchedule.test.tsx` now signs in an administrator, the only role left on that page, and expects no cancel button: the role may not cancel.
- Dev preview: `as=manager&day=busy` has a doctor on leave with patients booked, a visit without a time and failed messages; `&day=free` has nothing in trouble. A unit's day now includes its queue tickets, as the API does.
- Checked: the full web set, and 12 sizes from 344 to 1440 wide with synthetic data. Not checked: a real unit's data, and a screen reader. The French and Pidgin text needs a speaker's review. Flutter untouched.

## 2026-12-23 pain lane: one rule for status colours

- Branch `fix/harmonised-status-colours`, web only, from the owner's note on mixed colours. The rule is in the handoff, section 8.
- The older `--status-*` names carry the new tones once someone is signed in, so older screens follow without edits. `styles/tones.test.ts` holds the contrast.
- Checked: the full web set, 16 screens by eye, and the landing, staff sign-in and terms pages, whose computed colours are unchanged. A colour-blindness simulation (red and green types) sets teal and amber about twice as far apart as the old green and amber. Not checked: every dialog. Flutter untouched.

## 2026-12-24 pain lane: old status colours back

- Branch `fix/restore-status-colours`. The owner saw PR 60 and kept the old colours, so its web changes are reverted in full.

## 2026-12-24 pain lane: the administrator's dashboard

- Branch `feat/admin-dashboard`, web only. The rules are in the handoff, section 8.
- Fixed on the way: the old overview counted a bounced email twice (`failed` already holds it); on an upright tablet a long list of doctors could run under the manager's list.
- `/console/staff?status=awaiting` and `/console/onboarding?unit=` now open where they say.
- Checked: the full web set, 12 sizes, a new hospital, a calm one, and a failed reading in tests. Not checked: the real hospital's data, a screen reader, a native reading of the French and Pidgin. The menu and the pages behind it are still English only.

## 2026-12-24 pain lane: charts back on the administrator's dashboard

- Branch `feat/admin-charts`, web only. The owner missed the charts. The ring in `components/ExpressiveCharts.tsx` now draws separate rounded blocks to scale (it used to overlap its ends), so Reports changes with it.
- Amber always sits between green and red on the dashboard, so colour-blind readers can tell the parts apart; every figure is also in words.
- Checked: the full web set and 12 sizes. Not checked: a screen reader, the real hospital's data, a native reading of the French and Pidgin.

## 2026-12-24 pain lane: the administrator's Schedule

- Branch `feat/admin-schedule`, web only. The rules are in the handoff, section 8.
- A link to one unit or day now opens it even as the first page of a session; it used to go to the overview.
- The dashboard no longer tells an administrator to move or cancel visits, which their role may not do: it says to ask the unit.
- Checked: the full web set, 12 sizes, a hospital with no unit, a unit with no doctor, a failed reading. Not checked: the real hospital's data, a screen reader, a native reading of the French and Pidgin.

## 2026-12-24 (the administrator's other pages)
- Merged by four sessions working at once: week and visit (PR 65), messages and audit log (PR 66), settings, unit set-up and reports (PR 67), patients and staff accounts (PR 68). Each has its own style sheet and translations.
- Branch `feat/admin-pages-tidy`: about 3,300 lines of styles these pages no longer use are gone from `staff.css` and `tiers.css`, and the visit page's card is no taller than its words.
- Not verified: real hospital data, a real phone, a screen reader, and the French and Pidgin wording.

## 2026-12-24 pain lane: the queue desk

- Branch `feat/queue-desk`, web only. The page is redesigned and speaks French and Pidgin; no route, rule or permission changed. New on it: a search, tabs by where each patient is, a question before a session is closed, and which doctor is with whom in the doctor list.
- The invite button now shows only when nobody is here, which is when the server allows it.
- Checked: the full web set, 12 sizes, French on 5, every empty state, and that no other page's look changed. Not checked: real hospital data, a real phone, a screen reader, a native reading of the French and Pidgin.

## 2026-12-24 pain lane: booking for a patient

- Branch `feat/desk-booking`, web only. The page is redesigned and speaks French and Pidgin; no route, rule or permission changed. `WeekSlots` takes an optional `none`, which this page uses to say why a week is empty and turn to the next; the Move dialog and Requests look as before.
- A booking whose answer was lost used to say "Nothing was booked", which was not known. It now says so and can be sent again safely.
- Checked: the full web set, 12 sizes, French on 3, Pidgin on 1, and the empty and failed states. Not checked: real hospital data, a real phone, a screen reader, a native reading of the French and Pidgin.

## 2026-12-24 (the roster)
- Branch `feat/roster`, web only. `/console/roster` in the new design: day tiles, a card for each doctor with their hours, time off and visits drawn to one scale, and what can be done from there. English, French and Pidgin. It reads the roster again every minute.
- Rules moved to `staff/rosterView.ts` with tests; `UnitBoard.tsx` and `HospitalDay.tsx` import from there now. No server change.
- Next: availability, then requests, each on its own after the owner's notes.

## 2026-12-24 (the audit log's card)
- Branch `fix/audit-card`, web only, from the owner's note. On a narrow card the person, their role and the kind of action are now the head, the action has the full width under them, and the facts are one line. The unit is no longer said twice.

## 2026-12-24 (availability)
- Branch `feat/availability`, web only. `/console/availability` in the new design, in English, French and Pidgin; no route, rule or permission changed. New on it: undo, going back to the unit's hours, one day's hours for every working day on a phone, and a question before time is given back.
- Shared: the date pickers and the Snackbar follow the language on every page that uses them. The unused `WeekHours` editor and 188 lines of old styles are gone.
- Checked: the full web set, 12 sizes, French on 3, Pidgin on 1, every empty and failed state. Not checked: real hospital data, a real phone, a screen reader, a native reading of the French and Pidgin.
- Next: requests, after the owner's notes.

## 2026-12-24 (web dependency updates)
- Branch `chore/web-updates`: i18next 27.2.16, vitest 5.1.2, aws-amplify 6.22.3, in place of three Dependabot PRs that could not pass. Dependabot updates only `web/pnpm-lock.yaml`, while CI and the deployment install with `npm ci` from `web/package-lock.json`, so every web update it opens fails until both files are brought in step.
- i18next 27 changes the defaults of `fallbackLng` and `returnEmptyString`; `fallbackLng` was already set here. The full web set passes.
- Still open: one lock file for the web client, and the Dependabot security alerts.

## 2026-12-24 (requests)
- Branch `feat/requests`, web only. `/console/requests` in the new design, in English, French and Pidgin; no route, rule or permission changed. It was the last console page in the old design; 257 lines of old styles are gone.
- A lost answer no longer reads "Nothing was placed", which was not known. A refused decline keeps the reason that was typed.
- Fixed for every blue card, the booking page's included: an error on it was red on blue and could not be read.
- `useLive` also gives `refresh`, which reads again without emptying the page.
- Checked: the full web set, 12 sizes, French on 3, Pidgin on 1, every empty and failed state. Not checked: real hospital data, a real phone, a screen reader, a native reading of the French and Pidgin.

## 2026-12-24 (security alerts)
- Branch `fix/security-alerts`. vite 8.3.7, unzipper 0.12.5, dompurify 3.5.0, fast-xml-parser 5.12.1, ws 8.23.0, parse5 8.1.1: each the first fixed version. `pnpm audit` finds nothing.
- `exceljs` asks for an older unzipper, so it is overridden. The app never unzips with it: it only writes workbooks, and reads imports with SheetJS.
- One lock file: `web/package-lock.json` is gone, and CI and the deployment install with pnpm, so Dependabot's web pull requests can pass on their own.
- Same branch: between midnight and 1am the shared date picker's "Today" went to the day before, because it read the universal date. It and the credentials file name now use the hospital's day (`clock.isoDate`); so does the one booking test that failed in that hour.

## 2026-12-25 (procedure requests dropped)
- Branch `feat/drop-procedure-requests`, the owner's decision (ADR 0026). Removed for every role: the inbox, place and decline routes, `procedure.size_and_place`, the `BOOKING_DECLINED` message in all three languages, the web's Requests page and the app's request screens. Staff booking a procedure is unchanged.
- `REQUESTED` and `DECLINED` are retired states in `spec/atria_spec/lifecycle.py`. The seven unanswered requests on dev were deleted the same day at the owner's word; none is left. Preview: `as=patient&visits=request`.
- For the languages lane: `core/pidgin.py` lost its `BOOKING_DECLINED` block only.
- The app was touched only to remove the option; other app work is still deferred.

## 2026-12-25 (patient sign-in)
- Branch `feat/patient-sign-in`, web only: the first of the sign-in screens in the new design. What it changed and what is still in the old design are in the handoff, section 8.
- `auth/errors.ts` reads its sentences from `signIn.json`, so the other sign-in screens now refuse in French and Pidgin too, though the rest of their words are still English.

## 2026-12-25 (creating a patient account)
- Branch `feat/create-account`: web pages, plus one backend change (consent version at sign-up). Details and the four known gaps are in the handoff, section 8.
- New working rule from the owner: read the SRS, TD, Design Spec and ADRs for a feature before redesigning it, then check the workflow still holds.
- `TERMS_VERSION` went from "2026-09" to "0.1", the version printed on the documents. Records made before keep the old value.

## 2026-12-25 (sign-in roles)
- Branch `fix/sign-in-roles`. The token's roles, hospital and person come only from the person record; the fallback to `custom:` attributes is gone from the trigger and the authoriser (ADR 0017). All 119 real development accounts have a record; only the five smoke accounts relied on the fallback, and `devkit.ensure_account` now writes theirs.
- A name longer than 60 letters at sign-up is cut, so it can no longer stop the record being written.
- Backend tests take about half the time: the AWS service descriptions are read once for the whole run (`tests/conftest.py`).

## 2026-12-25 (visits and messages against the SRS)
- Branch `fix/visits-and-messages`, backend and web; ADR 0027 has the rules. Found by the workflow checks, not reported by users.
- Lifecycle: `RESCHEDULED` to `CONFIRMED` and to `DISRUPTED`. Before this, a moved visit was skipped when its clinician became unavailable, and its patient was never told.
- A visit that did not happen (no-show, needs a new time) refuses a payment prompt and is not shown as a fee owed. A payment already made still shows.
- The seniority band is worked out from the registration year when read, so it no longer goes stale.
- Web: a week of free times that could not be read is no longer shown as empty; a taken time keeps the answers already typed; someone checked in stays under Upcoming until the day is over.
- The app shares the backend rules but its screens were not touched (Flutter is deferred), so it words the new refusals as before.

## 2026-12-25 (queue and front desk against the SRS)
- Branch `fix/queue-and-desk`, ADR 0028. Second batch of fixes from the check of the built workflows. Order of call is unchanged; what changed is that the record matches the room (walk-in arrives at once, one patient a doctor, doctors can be changed, closing tells everyone, places given back can be taken).
- API: `PATCH /sessions/{id}`, rules NOT_TODAY, CALLED_FROM_QUEUE, CLINICIAN_AWAY, DOCTOR_HAS_PATIENT, TURN_AFTER_CLOSING, PATIENTS_HERE; sessions carry `taken`, the live queue `heldPhone`, the ticket `lateGraceMinutes`. The Flutter app still reads `issuedTickets` and sends no `callbackPhone` for a phone place; it needs both when app work resumes.
- Left for the owner: undoing an arrival, leaving unseen, order among several urgent patients, walk-ins with no phone.

## 2026-12-25 (staff accounts and the audit log against the SRS)
- Branch `fix/staff-and-audit`, ADR 0029. Third and last batch from the first four workflow checks.
- API: `POST /admin/staff/{id}/reinstate`, `POST /admin/staff/{id}/authenticator`, `GET /admin/staff/{id}/visits`; rules OWN_ACCOUNT, LAST_ADMINISTRATOR, ROLE_NEEDS_MORE, UNIT_IN_USE; `/capacity` adds `left`, `/messages/delivery` adds `unreached`, `/audit` takes `role` and entries carry `changes`.
- Creating staff in a unit that does not exist is now refused, so seeds and tests must create the unit first.
- Left for the owner: what happens to a departing doctor's visits, help for a hospital whose only administrator is locked out, guardian consent for minors.

## 2026-12-25 (access, erasure and alarms)
- Branch `fix/access-and-alarms`: first batch from the check of every built feature, not only the redesigned ones.
- A suspended account, or a role taken away, counts at once on every route; role changes end the sessions; two administrators who each got a new password can no longer remove the last one.
- Erasure removes the call-back number on visits and the push subscriptions, and blanks the provider's reason on messages. New message rows expire after 365 days (the rows already there do not).
- Alarms added: closing, the three sign-in triggers, payment, SMS provider reports. The closing job now ends in an error when a visit could not be closed. The payments table has point-in-time recovery. `tools/redrive.py` knows the delivery report queue and takes `--env`.
- Coming next from the same check: messages and payments, the desk and queue, the patient pages, the rest of administration.

## 2026-12-25 (messages and payments)
- Branch `fix/messages-and-payments`, second batch from the check of every built feature.
- Moves: `DISRUPTED` to `BOOKED` is a move and not a first booking; a procedure moved by staff asks for a yes again; a procedure is asked about by text where there is no email; a move inside the reminder time is one text.
- Reminders: the email goes even when the SMS gateway is down; one that comes after the visit is held back; one that never went is listed as failed. `DISRUPTED` is no longer a state to remind in.
- Retries: a message already sent is not sent again. The stream consumer now reports the sequence number, so one bad record no longer drags its batch along (not tried on AWS).
- SMSPRO: a report that beats the sender is kept and applied.
- Payments: an attempt that never reached a phone expires after three minutes. The payment card is translated. Nothing says any more that no money passes through Atria; the hospital makes refunds itself.

## 2026-12-25 (desk, queue and register)
- Branch `fix/desk-and-queue`, third batch from the check of every built feature; built on `fix/messages-and-payments`.
- Tests wait up to five seconds for an element (`web/src/test/setup.ts`): one second failed the larger pages when the whole suite ran on a busy machine.
- After the merge: run `tools/backfill_register.py` once (owner's yes first), then the patient pages and the remaining administration findings.

## 2026-12-26 (patient pages)
- Branch `fix/patient-pages`, fourth batch from the check of every built feature.
- API: `GET /me/push` also lists `subscriptions` (ids only) and `DELETE /me/push` takes `{"all": true}`; `GET /appointments/{id}/ticket` counts as opened only with `opened=1`; the missed-visit refusal carries the rule `MISSED_VISITS`. The Flutter app reads the ticket without `opened`, so its patients get the follow-up text until it sends it.
- Web: the menu, the connection banner and signing out are translated. My visits, the ticket, before your visit, password reset and account restore are still in English and get their words with their redesign.
- Left for the owner: changing the email, Google beside a password, how many queue places a patient may hold, visits without a connection.
- CI on main failed once after the merge: a test of the patient home gave no openings, and `AvailableToday` read the reply while React was drawing, so an odd reply took the whole page down. It is read before that now and counts as unread (branch `fix/openings-reply`).

## 2026-12-26 (administration)
- Branch `fix/administration`, fifth and last batch from the check of every built feature.
- Audit log: days are the hospital's, not London's; any earlier period can be picked; a staff account is named; opening a clinician's profile and a colleague's new mobile are recorded. Since the web moved behind Amplify every entry held Amazon's address, so the address the web host reports is kept beside it (`source.reportedIp`) and shown as reported.
- Public holidays close specialist booking, unless the unit has `opensOnHolidays`. Queue sessions are not held to them.
- The web client comes in parts (`components/LaterPage.tsx`): the first page is 165 KB instead of 761 KB. `pnpm size` holds the limits, in CI too. The preview and the tests load all the words at once (`i18n/all.ts`).
- Staff sign in and reset with an email or a mobile. Exports carry late cancellations per unit and never a formula.
- `docs/openapi/atria.yaml` has all routes and a test keeps it so; the Roles page leaves out powers no route uses (`NOT_BUILT` in `spec/atria_spec/roles.py`). A test names them, so building one means taking it off that list.
- `docs/runbooks/restore.md` is written but **not tried**; a trial on development needs the owner's yes, since it creates tables.
- Not built, for the owner: sending staff invitations and resending them (FR-ADM-02).

## 2026-12-26 (my visits)
- Branch `feat/my-visits`, web only: the list, one visit, and the pop-ups for moving, cancelling and answering a new time, in English, French and Pidgin. No route or rule changed.
- Staff share the move pop-up, so theirs changed too; their cancel dialog waits for the console's pop-ups.
- Moving then cancelling was tried in the preview only, not on the deployed app, since its patients are real.

## 2026-12-26 (find care)
- Branch `feat/find-care`, web only: the list, booking a specialist, taking a queue place, and the pop-ups for a taken time and for the questions before a visit, in English, French and Pidgin. No route or rule changed.
- What a lost connection says (`web/src/api/failure.ts`) is translated for every page now.
- On Home the date of the next visit no longer runs under the doctor's initials.
- Tried in the preview only, since the deployed app's patients are real.

## 2026-12-26 (headline cards)
- Branch `fix/headline-cards`, web only. The rule that kept the date on Home clear of the doctor's circle also narrowed the headline card on every staff page, breaking its words. It applies to Home alone now (`styles/care.css`).

## 2026-12-26 (the console's pop-ups)
- Branch `feat/console-pop-ups`, web only: every staff pop-up on the shared sheet, in English, French and Pidgin. No route or rule changed.
- Cancelling a visit now asks for a missing reason when the desk presses the button, and shows what the cancellation means for the patient and the fee before it is sent.
- Adding a unit or a visit type goes in short steps instead of one long form.
- Tried in the preview only, since the deployed app's patients are real.

## 2026-12-26 (the front page's photo)
- Branch `fix/landing-photo`, web only: the doctor's photo showed as a square for about a second before its shape began. Measured frame by frame: 41 square frames before, none after.

## 2026-12-26 (refused forms and the cursor)
- Branch `fix/refused-form-cursor`, web only. CI on main failed once after the pop-ups merged, on "asks a clinician's roll details": the cursor was moved to the first wrong field a frame after typing had begun elsewhere. Reproduced with a slow frame, fixed in `components/useTouched.ts`, with tests.

## 2026-12-26 (the phone front page)
- Branch `feat/landing-phone-hero`, web only: the first screen on phones, asked for by the owner. Laptops and tablets were compared picture by picture and did not change.
- A pop-up that closes gives focus back without scrolling; before, a menu link to a section was pulled back to the top.

## 2026-12-26 (resetting a password)
- Branch `feat/password-reset`, web only, for patients and staff: three short steps (the account, the code, the new password) in English, French and Pidgin. FR-ACC-06 and the rules for who may reset did not change.
- A wrong or expired code is known only when the password is saved, since Cognito takes both together. It goes back to the code with the password kept, so the right code saves at once.
- Creating an account and resetting a password share `PasswordFields`; both code screens share `useCountdown`.
- The dev preview has a signed-out visitor (`?as=visitor&at=/reset-password`) with invented codes: 000000 is wrong, 111111 has expired.
- Tried in the preview only: no real reset email was sent.

## 2026-12-26 (staff sign-in, first sign-in, authenticator, account restore)
- Branch `feat/staff-sign-in`, on top of `feat/password-reset`, web only: the last pages on the old two-pane layout now use `components/EntryPage.tsx`, in English, French and Pidgin. Staff have their own photograph and line. `AuthLayout`, `NewPassword` and their styles are gone.
- Cognito gives only a few minutes to finish a sign-in. Taking longer over a first password or a code used to say the email and password did not match; it now goes back to sign-in and says the time ran out.
- A wrong authenticator code no longer talks about an email. A closed staff account is sent to the administrator, not the front desk.
- On a phone, setting up an authenticator opens the app with the key, since a phone cannot scan its own screen.
- An account the hospital deleted cannot be restored by the patient (the API refused it already), so the page says who can.
- The design specification greys out Save until every rule passes, and lists three steps beside a first sign-in. The page points at what is missing instead, as the other pages do.
- The dev preview can be walked from sign-in to the console: `?as=visitor&at=/staff/sign-in`, with new@, admin@ and wrong@ names. No real sign-in was tried.
- `LegalPage.test.tsx` failed about one run in three on a busy machine: it read the tab's title before the page had set it. It waits now; the page itself was right.

## 2026-12-26 (terms and privacy)
- Branch `feat/legal-pages`, web only, the wording untouched: `/terms` and `/privacy` have the new design. A laptop shows the parts, the text and the short version side by side; a tablet and a phone show each part as a card that opens. The part being read is marked, and a link to one part (`/privacy#rights`) opens it.
- Over the sign-up forms the text opens in `components/Sheet.tsx`, like every other pop-up. Tab now goes round inside every sheet; before, it could reach the page behind.
- A reader in French or Pidgin is told that the text is only in English for now.
- No page is left on the old look.

## 2026-12-26 (the last pieces of the old look)
- Branch `fix/last-old-pieces`, web only: the loading screen, "We cannot reach Atria", a page that did not load, the filter menu's button and the test payments in Settings use the shared parts. The old `Button` and its styles are gone; use `Go`, `RippleButton` or `GoButton`.
- On a laptop the test payments sat half way down Settings, because they were a second row beside the list of sections. They open at the top now.
- Preview: `?state=unreachable` and `?state=loading`, with `as=` for staff.

## 2026-12-26 (who sets a doctor's hours)
- Branch `feat/manager-sets-hours`, server, web and app. The owner decided that a doctor does not set their own hours or leave: the unit manager does (ADR 0032). `availability.write` is the manager's alone.
- New permission `absence.report`: a doctor for themselves, the desk for the unit, **today only**. Marking a doctor away on another day answers 403 for them.
- A unit with doctors and no manager is named on the availability page and on the administrator's overview (`unmanaged` in `GET /capacity`).
- Changed hours are saved and the visits they leave outside are listed with a link to each (`visitsOutside`), until each is moved or cancelled.
- `tools/smoke_availability.py` now creates a unit manager too. It has not been run against the deployed API.
- SRS, technical document and design specification are Rev B.3; UML-01, DFD-0 and DFD-1 changed with them.
- Open with the owner: whether a doctor can ask for leave inside Atria. Nothing tells a doctor when their hours change, beyond the date on the page.

## 2026-12-26 (undoing a wrong tap, and patients who left)
- Branch `feat/undo-and-left-unseen`, server and web (ADR 0033). The desk can take back a wrong arrival or missed visit on the same day, with a reason, and can record a patient who was here and left before being seen.
- The lifecycle has the new moves; `NO_SHOW` is no longer an end state. An undone no-show loses its fee entry and no longer counts against the patient. `move()` takes `without` for what a step removes.
- A visit left unseen is `PATIENT_CANCELLED` with the outcome `LEFT_UNSEEN`, refunded in full, and lets the session close. `outcome` is now on every appointment the API returns.
- Once a patient is called, only the clinician who called them or the unit manager can say they left. Before, the only way out was to complete a consultation that never happened.
- The patient hears nothing about an undo. `services/notify/outbox.py` leaves those moves out, or a visit back at BOOKED would have sent a second confirmation.
- A finished card no longer says "Seen by" for somebody who did not come or left.
- Not built: the app's side, and a count in the reports of how many leave unseen.
- SRS, technical document and design specification are Rev B.4; UML-07a and UML-07c changed with them.

## 2026-12-26 (the phone menu)
- Same branch, a commit of its own. The bottom menu floats for every role, Account beside it in a circle; the chosen place slides. Three older versions of the menu's styles were replaced by one.
- One look for all buttons and statuses was built and reverted the same day on the owner's word. Nothing of it remains.
- A pop-up that asks for a reason opened with its error already showing, because the cursor was moved off the box. It now waits in the box (`AskSheet`).

## 2026-12-26 (the price of a visit, and payments nobody answered for)
- Branch `feat/price-at-booking`, server, infrastructure and web, with a one-line match in the app. The owner decided both points.
- A visit keeps the price and the free cancellation window it was booked on, through every move (ADR 0034). Before, a price raised after the booking was charged to the patient who had already booked.
- Each payment schedules its own check, 10 minutes after it starts, then an hour and a day later (ADR 0035). A settled one costs a single read. The owner asked for this in place of an hourly round, to spend nothing when nobody pays.
- What is left goes on Payments for the desk, the manager and the administrators. They can ask Fapshi again or close it with a note; closing never marks a visit paid.
- A visit paid through an older prompt now reads as paid. Before, it kept showing the newer, unpaid one. If both were paid, the second is listed to be given back.
- The payments table gains an index (`UnresolvedIndex`) and the function a schedule group and a role that may start it only. Payments started before this have no check of their own.

## 2026-12-26 (the Queue, with one clear order of importance)
- Branch `feat/clearer-queue`, web only. The owner asked for a review of visual hierarchy, mostly on phones, and of colours; they approved both sets of rules together (HANDOFF section 8).
- On a phone the first patient in the list used to start 633 px down; now it is at 335, and five patients fit on the first screen.
- Urgent, Did not come, Undo, Left and the answer to an invitation are behind three dots. The booking reference is on the visit page only; the search still finds it. The fee shows once the patient is here.
- The light end of the blue card is darker everywhere, so white reads on it (4.8 to 1, was 3.6).

## 2026-12-26 (Payments, to the same rules)
- The blue card with the count is now one line under the title. Each payment is a card with one button; the oldest one's is the page's only solid button. "No money taken" and the visit are behind three dots.
- The words of a menu under three dots go on to a second line instead of being cut.

## 2026-12-26 (the front desk's day, to the same rules)
- Branch `feat/clearer-desk`, web only. The next arrival is the one blue card; the two amber cards are one line that asks which; Book is a plain button; visits are short rows (`VisitRow`), so the list starts at 470 px on a phone and three to four fit.
- The day in numbers (FR-STF-02) stands beside the tabs on wide screens, and with All on a phone. The ones that are nought are left out.
- "Did they come?" has a tab only while it is open. A chosen visit with nothing to record is a white card.
- The head of the day (`DayHead`) is the shared `PageTop`, so the manager's and the administrator's day have it too; the rest of those pages is still to do. "Open the queue" went from the phone's page: the menu under it leads there.

## 2026-12-26 (the unit manager's day, to the same rules)
- Branch `feat/clearer-unit-day`, web only. The blue card that counted the visits is one line under the title. What needs the manager comes first, each a card that opens the matter as a whole (`OpenRow`); the first starts at 224 px on a phone, and the buttons on them are gone.
- On a phone up to four doctors at work stand under it, with their next patient or the time they blocked; all of them are on the Doctors tab. On wide screens the doctors moved to the right, beside what needs the manager.
- The visits are the desk's short rows. One whose time was taken away no longer offers Arrived in the manager's list: the card opens it to be given a new time. A patient who came anyway is still recorded on the visit (lifecycle, DISRUPTED to ARRIVED).
- The numbers of the day (FR-STF-02) are beside the Visits tab. "Open the queue" on the card went; the menu and the head lead there.

## 2026-12-26 (the staff visit page, to the same rules)
- Branch `feat/clearer-visit-page`, web only. The patient's name is the title, with how the visit stands and its time in one line under it. The reference moved to the last row of the facts.
- The blue card holds what is due now, in this order: did they come, a new time, the arrival, the consultation, the fee of somebody who is here. With none of these there is no such card. The fee is on it for whoever takes payments at the desk (`payment.resolve` and `appointment.check_in`); a doctor and an administrator read it among the facts.
- Undo arrival, Undo missed visit and Left unseen stand last, under "Put something right". Move and Cancel are plain buttons beside the phone number, which has a Call button.
- The facts are one table. "Booked by" and the channel are one row. A doctor's page has the patient's answers above it.
- Open: Atria has no record of a fee paid in cash, so a visit paid at the desk goes on reading "Not paid". Raised with the owner; nothing was changed.

## 2026-12-26 (the reports page, to the same rules)
- Branch `feat/clearer-reports`, web only. The title is the period ("This week", "Last month"), with its dates, and for an administrator the unit, in one line under it. That line opens "What to show": day, week, month or year, the date, the unit and the comparison. The arrows and the download stay beside the title.
- The share of patients who came is the largest thing on the page, on no card, with the wavy bar under it. Before anybody was due it says how many are booked. The figures and their rules are unchanged (FR-MSR-01 to 08); the comparison still says that a difference is shown, not a reason.
- On a phone each ring sits beside its key, so both charts are on the first screen of a 390 x 844 phone. Tablets keep the large ring over its key, with one unit's attendance under the charts in place of a tab.
- The endings are worded as on the rest of the console: Came, Cancelled in time, Cancelled late, Did not come, Not closed yet. The files keep their own wording.
- A calendar opened by an administrator is violet like their other menus.

## 2026-12-26 (the patient's Home, to the same rules)
- Branch `feat/clearer-home`, web only. A visit that needs a new time is the only strong card, with one blue button; the next visit turns white under it until that is settled. With nothing to settle the next visit stays blue. What the amber card says is unchanged (FR-STF-10): who, when, and please do not come.
- The day and the hour each stay whole. On a phone the ways to book are one list under "Book", each a card: the places left and the hours of today's session in one line, and the first free time today beside "Choose a specialist".
- Each visit under Coming up is a card of its own.
- "Free today" shows once every doctor has answered. It used to sort itself again as each answer arrived, which could leave the row scrolled to its end.
- `useFreeToday` reads those times once for the page. Wider screens still ask for them only when nothing is booked.

## 2026-12-26 (the doctor's day and the week, to the same rules)
- Branch `feat/clearer-calendar`, web only. Both use the shared title row, tabs and visit rows. No rule about who sees what changed (FR-STF-01).
- The week's blue card is gone: what the week comes to is a line, and on a phone the visits start under the days. A phone lists six visits a day, not four, since each takes half the height. Reminders still to send are said on tablets and laptops only.
- The doctor's day keeps one strong card, the patient of the moment, and it is white when there is nothing to do about the visit it shows. Visits with no arrival recorded are one line, as at the front desk.
- A doctor's own week says how full it is without naming them, and on a phone after the visits.
- "+3" in the week is outlined, not solid: solid blue is kept for the next thing to do.

## 2026-12-26 (the roster and the hospital's day, to the same rules)
- Branch `feat/clearer-roster`, web only. In both, the coloured card that only stated a fact is a line under the name, and the list starts under the days.
- Roster (FR-STF-08): a doctor's status is a coloured word after their specialty. On phones and narrow lists how full the day is is said in words over the one bar, the day itself, and turns amber when nearly full. On tablets a doctor opens on a sheet, as on phones; on a laptop the panel beside the list is white with one blue button, "Book a visit".
- Hospital's day: a unit is a short card with its hours, visits, who is here and what is not recorded. On a phone the unit is changed from a menu in the line under the name, which takes the place of the chip that only went back to every unit. Visits are the same rows as everywhere else.
- Fixed: an administrator who opened a link to one unit or day, then pressed "All units" or "Today", was sent to the overview.

## 2026-12-26 (messages, delivery and the audit log, to the same rules)
- Branch `feat/clearer-messages`, web only. No rule about who reads what changed (FR-MSG-05, FR-MSG-06, FR-ADM-04, FR-ADM-05, FR-STF-13).
- The coloured card over each list is one line, such as "4 of 14 messages did not arrive". The failed messages come first, each with one button, the call; only the first is solid. The visit, and the number of a message that did arrive, are behind the three dots.
- What is shown (day, unit, text or email; for the audit log the period, person, action and kind) is one line under the name that opens "What to show" on phones and tablets. A laptop has the same choices in the bar. `Shown`, `Pick` and `PickDay` in `staff/logParts.tsx` draw both from one list of choices.
- Delivery and usage are pages opened from Messages, with a way back, not tabs beside it. The addresses are the same (`?view=delivery`, `?view=usage`). Delivery opens on the share that arrived, as the reports page does.
- An audit entry is when, who and what, with the rest in one line under it. A visit staff moved or cancelled is a card that opens the visit.

## 2026-12-26 (availability, to the same rules)
- Branch `feat/clearer-availability`, web only. Who sets hours and leave is unchanged (ADR 0032, FR-DIR-03 to FR-DIR-05, FR-STF-10).
- The doctor's name is the page's title and opens the list of the unit's doctors: `PageTop` has a `pick` for a title that is a menu. A doctor's own page keeps the name "Availability". The blue card is gone: how today stands is the line under the name, amber while they are away.
- "Time off" is the button beside the name; the front desk and a doctor have "Report absence" there, for today only as before.
- The week's total and whether the hours are the doctor's own or the unit's are one line over the days. On a phone "Use the unit's hours" and who the manager is come after the days. A unit with no manager still says so first, in amber, since nobody can change anything until that is put right.
- Visits outside the hours are the same white rows as everywhere else, under an amber heading.
