# Ideas: beyond "report a bug"

What we have: an extension in every clinician's browser (rrweb replay, every request's outcome,
screen context), fleet metrics per instance, an LLM, dictation, a portal. Session replay, metrics
dashboards, rage-click detection and DAP walkthroughs already exist (Jam, LogRocket, Clarity,
WalkMe, Pendo). The ideas below go further, or reuse what's there in ways those tools don't.
They don't repeat the BACKLOG ideas (Repro Robot, Dialog Whisperer, Lifeboat, Incident Autopilot,
Living tickets, Ukaž mi to, Workflow X-ray, Help-demand radar, Release radar). Several build on them.

Legend: **[weekend]** buildable in 48 h · **[stretch]** a demo-able slice in 48 h · **[moonshot]** pitch only, maybe a fake demo

## Top picks

1. **Wrong-Patient Tripwire** (#1): moves the story from "bug reporting" to "patient safety". It catches the silent wrong-data bugs nobody would ever report.
2. **NIS Tax Meter** (#2): puts every bug in clinician-hours and CZK. Management understands that, and it sets IT's priorities.
3. **Vendor Dossier** (#3): leverage on the third-party vendor. Evidence-grade defect files and an SLA record, generated automatically.
4. **Finta** (#4): fleet-mined workarounds. When a colleague hits the same wall, the system shows them how the last person got past it.
5. **Shadow Twin** (#5): differential testing of the vendor's new release, using real hospital traffic captured from the browsers.

---

### 1. Wrong-Patient Tripwire [weekend] ★

**Pitch:** The extension checks clinical invariants on the screen in real time, so it catches bugs that show the wrong data and never throw an error.

- **How:** We already capture each response body and the DOM. Declarative rules compare them, for example: the patient in the header (rodné číslo) equals the patient in every API response rendered on the screen; a dose shown in the table equals the dose in the JSON; units and dates aren't shifted by a time zone; two panels on one screen don't show different patients. A violation means a red banner, an automatic report with the replay, and a priority of P1.
- **Novel:** Observability tools only see crashes and 5xx, and replay tools only record. Wrong-data defects are invisible to them. The EHR safety literature (wrong-patient errors, ONC SAFER guides) relies on audits after the fact. A live, client-side oracle for a black-box vendor app doesn't exist.
- **Demo:** In the admin panel, turn on "wrong data: lab results return another patient's values". A nurse opens Laboratorní výsledky. Instantly: "Pozor: zobrazená data nepatří pacientovi v hlavičce". The ticket appears in the portal with the API-vs-DOM diff highlighted.
- **Effort:** M. **Risks:** Rules are app-specific, but we control the mock. Pitch it as "rules written by ONIS once per screen".

### 2. NIS Tax Meter ("time lost to the NIS") [weekend] ★

**Pitch:** Measures how many clinician-minutes each defect costs the hospital, per bug, ward and release, and ranks the backlog by that.

- **How:** Replay plus network capture gives "stuck episodes": from the first failure (error dialog, failed save, spinner > 5 s) to the moment the user is productive again (a successful save, or a move to the next patient). Sum it across the fleet. Attach "−3.2 h/week, 41 users, ≈ 9 800 CZK" to every ticket. Optional: correlate with the Čekárna screen to estimate "patient waiting minutes added".
- **Novel:** Epic Signal / "pajama time" measures total time in the EHR (audit-log based, vendor-defined inactivity thresholds), not time _wasted on specific defects_. WalkMe's "digital friction cost" is a survey-ish estimate. Ours is measured per defect and comes from real sessions.
- **Demo:** Inject a slow save on Chemoterapie. Five simulated users hit it. The portal leaderboard shows "Ukládání chemo plánu: 47 min ztraceno dnes" in a "CZK burned" ticker.
- **Effort:** M. **Risks:** The episode heuristics are fuzzy, so show the method openly. Be careful to frame it as a measure of system cost, not of staff (works council concerns).

### 3. Vendor Dossier [stretch] ★

**Pitch:** Each defect is a vendor-ready evidence file, and the record of the vendor's responses becomes contract leverage.

- **How:** The LLM turns the replay event log plus failed requests into precise STR/expected/actual text (in the vendor's language), with the first-seen NIS version, instance, affected users, Tax Meter hours and the reproduction status (from Repro Robot). The portal tracks the vendor's response and fix times per severity and generates a monthly "defect statement" PDF for the account meeting.
- **Novel:** Jam/Marker create tickets _for your own devs_. Nobody builds the customer-side case against a third-party vendor with impact numbers and SLA tracking. That's how hospitals actually get leverage on EHR vendors.
- **Demo:** Click "Export pro dodavatele" on one ticket: a 1-page PDF with the replay link, a reproduction certificate, "affects 23 users, 6.1 h/week since v4.12".
- **Effort:** M. **Risks:** Contract/SLA data is imaginary. Present it as a template.

### 4. Finta (fleet-mined workarounds) [stretch] ★

**Pitch:** When you hit an error, the system shows how colleagues got past the same one, as a 5-second clip.

- **How:** Fingerprint each failure (endpoint + error text + screen). Across the fleet, mine the action sequence after it that ended in success (e.g. "closed the dialog, changed the date to today, saved"). The LLM names it. The next time the fingerprint fires, a toast says "4 kolegové to obešli takto ▶" and plays the cropped replay. ONIS can approve it or mark it "dangerous workaround" (also a safety signal).
- **Novel:** DAP content (WalkMe, Pendo guides) is written by admins in advance. Here, knowledge is harvested from successful recoveries no one wrote down. Workarounds are a known, hidden EHR safety risk that this also makes visible to IT.
- **Demo:** User A hits the "Verifikace" error, retries with a different value, succeeds. User B hits the same error, and a toast with A's 5 s replay clip appears.
- **Effort:** M–L. **Risks:** Recovery detection is noisy. For the demo, fingerprint exact matches only.

### 5. Shadow Twin [stretch]

**Pitch:** Before a new NIS release goes live, the hospital's real traffic is replayed against it and every response that changed is flagged.

- **How:** The extension already sees every request. Capture the idempotent GETs (patient lists, labs, plans) with their responses. When a new version lands on the test instance, a runner replays them there and diffs the responses (schema, values, latency). Report: "17 endpoints identical, 2 slower ×3, 1 now drops the `davka_jednotka` field".
- **Novel:** Traffic shadowing and differential testing (Twitter's Diffy, GoReplay) need server-side access to your own backend. We do it from the client side against a vendor black box. The hospital does its own acceptance testing with zero vendor cooperation.
- **Demo:** Two Chameleon instances. Inject a "new release" fault on B (a renamed field + slow endpoint). Click "Porovnat verze" and get a red/green diff table in 10 s.
- **Effort:** M. **Risks:** Auth/session cookies on the replay. Only replay GETs to stay side-effect free.

### 6. Nightly Ward Rounds (synthetic clinicians) [stretch]

**Pitch:** Every night a bot repeats the 20 most common real workflows, mined from the fleet, on the test instance. Clinicians end up writing the regression suite without knowing it.

- **How:** Cluster the replays into tasks (open patient, order labs, verify a chemo cycle). Pick a canonical path per cluster, convert it to Playwright (shares code with Repro Robot) and run it after each release. Morning report: "Objednání vyšetření: 3 kroky navíc, 2. krok 4× pomalejší".
- **Novel:** Meticulous.ai and Checksum generate tests from sessions for the app's _own_ dev team. Ours are acceptance tests owned by the customer for a third-party product, weighted by real usage frequency.
- **Demo:** Run the "night" on stage: 5 workflows go green, then inject a fault and 1 goes red with a replay of the failure.
- **Effort:** L. **Risks:** Flaky selectors. Use semantic selectors (labels, roles).

### 7. Flag It Later [weekend]

**Pitch:** One keystroke freezes "this moment". The report is written at the end of the shift, not in front of the patient.

- **How:** A hotkey (or a double-tap on the button) snapshots the replay ring buffer + context into a local draft with no UI at all. At shift end (or on logout) a digest says: "Dnes jste označil 3 chvíle", with a thumbnail each and one dictated sentence or a "zahodit" swipe. Unsent flags still count in the metrics.
- **Novel:** Jam's instant replay still demands writing _now_. Splitting capture (0 s, at the bedside) from description (later, in your own time) fits clinical interruption patterns. No reporting tool does this.
- **Demo:** Press Ctrl+Shift+F three times during a fast clinical scenario, then "konec směny": the digest with 3 frozen moments, dictate one, and it's sent.
- **Effort:** S. **Risks:** Adds to the after-hours "pajama time" if it's abused. Keep it a 30-second digest.

### 8. Self-Healing Manuals [stretch]

**Pitch:** Manuals are written from expert replays and flag themselves as stale when the UI changes.

- **How:** Take a clean replay of a task and have the LLM write steps, with screenshots rendered from DOM snapshots, highlighted elements and Czech text. Store the DOM anchor of each step. When the fleet sees screens where the anchors no longer match (after a release), mark the manual "zastaralý od v4.13" and draft a regenerated one.
- **Novel:** Scribe and Tango record-to-guide from a deliberate recording. They don't detect drift. Our manuals (e.g. `sonis-radioterapie-lekar.pdf`) rot silently today. Drift detection from passive fleet data is new.
- **Demo:** Generate a guide for "Nová událost Ambulance" from a replay in 20 s. Toggle a UI change in the mock, and the guide gets a red "neodpovídá aktuální obrazovce" badge.
- **Effort:** M. **Risks:** LLM step quality. Show the draft, then approve it.

### 9. NIS Atlas [stretch]

**Pitch:** An automatically built, living map of the vendor's black-box system: every screen, path, endpoint, error and manual.

- **How:** Aggregate the fleet's screen context + navigation + requests into a graph. Nodes are screens (with a DOM thumbnail), edges are real transitions with frequencies, and each node lists its endpoints, failure rates, open tickets and linked manuals. It becomes the help panel's index and IT's onboarding doc.
- **Novel:** Product analytics shows funnels _you_ define. Nobody reverse-engineers a third-party enterprise app's information architecture from usage. ONIS literally has no such map of SONIS today.
- **Demo:** The portal shows the Chameleon graph, with thick edges Čekárna → Dokumentace. Click Chemoterapie: 3 endpoints, 1 red, 2 manuals, 4 tickets.
- **Effort:** M. **Risks:** Layout aesthetics. Use a force graph or Mermaid.

### 10. Is It Just Me? [weekend]

**Pitch:** At the moment of frustration, the user instantly learns whether it's their PC or the whole hospital, before typing anything.

- **How:** On the report click (or automatically on a failure), query the fleet metrics for the same endpoint/screen in the last 5 minutes. The verdict: "Jen u vás → zkuste F5 / jiný PC" or "Postihuje 14 kolegů na 3 odděleních, ONIS ví, ticket #123". In the second case the report is a one-click "+1" with no text needed.
- **Novel:** Status pages are manual and coarse. This is per-endpoint and per-person, computed from peer browsers. It turns reporting into getting an answer, which is the real motivator clinicians lack.
- **Demo:** Inject a 500 on labs for "all users", and the toast says "Postihuje 9 uživatelů". Inject only for one client: "Jen u vás".
- **Effort:** S. **Risks:** Little traffic means weak verdicts. Show the confidence.

### 11. Change-Request Evidence Market [weekend]

**Pitch:** Change requests are ranked by measured friction, not by who shouts loudest.

- **How:** The LLM clusters free-text change requests ("chci vidět alergie na Čekárně"). Each cluster is joined with behavioral evidence from replays: how often users open screen X just to read field Y and come back (the "look-up detour"), clicks per task, copy-paste between screens. Output: a ranked list "Alergie v Čekárně: 212 odboček/den, ≈ 70 min".
- **Novel:** Feature-voting boards (Canny, Productboard) count votes. Pendo links feedback to usage for its _own_ product. Proving a change request's value with detour mining in a vendor product, so the hospital can buy the change, is new.
- **Demo:** Three dictated wishes get clustered into one. Click it: "uživatelé 38× dnes otevřeli Kompletní dokumentaci jen kvůli alergiím", with a replay clip of the detour.
- **Effort:** M. **Risks:** Detour detection needs clean demo data. Script it.

### 12. Copy-Paste Bridges [weekend]

**Pitch:** Detects where clinicians are the integration layer, copying values between screens or apps by hand, and turns each into an integration ticket.

- **How:** Listen for copy/paste events: the source screen/field, the destination screen/field, the frequency across the fleet. Every recurring pair is a missing integration (and a transcription risk). Bonus: flag pastes of a value into a different patient's context (wrong-patient risk, links to #1).
- **Novel:** Process mining (Celonis, UiPath Task Mining) does this with desktop agents for RPA in back offices. It hasn't been applied to clinical EHR safety, and nobody combines it with patient-context mismatch.
- **Demo:** Copy a lab value from Laboratorní výsledky into an Ambulance zpráva 3×. The portal shows "Most: Lab → Ambulantní zpráva, 3×/hod". Paste into another patient: a red flag.
- **Effort:** S. **Risks:** It may feel like surveillance. Aggregate by field only, no content.

### 13. Two-Minute Warning (proactive help) [stretch]

**Pitch:** Notices someone is stuck _before_ they give up and offers the right help: the manual page, a colleague's Finta, or "pošlu to ONIS za vás".

- **How:** A live classifier over the event stream: dwell time on one form, oscillating between two screens, repeated field edits, scrolling through a manual without clicking. It triggers a small non-modal hint in the help panel, pre-filled with the manual section for the current screen + element (shares the manual search). If ignored, nothing happens. If accepted, it logs "help succeeded", which feeds manual quality scores.
- **Novel:** Clarity/FullStory detect frustration _after the fact for analysts_. DAPs trigger on rules authors write. This is real-time, per-element struggle detection that routes to three kinds of help, including escalation.
- **Demo:** Hesitate on the chemo verification form for 20 s while toggling fields. The help panel slides in at the exact manual paragraph.
- **Effort:** M. **Risks:** Being annoying in clinical work. Strict cool-downs, and never modal.

### 14. Break-Glass Co-Pilot (live ONIS view) [stretch]

**Pitch:** IT joins the user's live screen in one click from the ticket and can point at things. No remote desktop, no phone tag.

- **How:** rrweb is already streaming, so with the user's one-click consent, live-stream events over WebSocket to the portal's player. The IT person's pointer/highlight is drawn in the user's page as an overlay. Mirroring only, no remote control (safety).
- **Novel:** Cobrowse.io and LogRocket Live exist as SaaS for customer support. Here the same recorder doubles as zero-install co-browse inside a hospital, attached to the ticket context, so the handover from report to help is seamless.
- **Demo:** A nurse clicks "Zavolat ONIS". On the second laptop the portal shows her live screen, the admin circles a button, and the circle appears on her screen.
- **Effort:** M. **Risks:** Latency is fine on a LAN. Consent UX must be crisp.

### 15. Flight Simulator (training from real incidents) [moonshot]

**Pitch:** New staff train on the real failures from last month, replayed as interactive scenarios.

- **How:** Turn a replay into an interactive sandbox: the DOM snapshot becomes live, mocked responses come from the captured network, and the failure is re-injected (the mock's fault injection). The trainee must recover correctly. Scoring compares to the Finta-approved path. ONIS curates the "top 10 incidents" course each quarter.
- **Novel:** EHR training uses static playground environments with happy paths. Training on the organisation's own real incidents, rebuilt from production telemetry, the way pilots train on accident reports, doesn't exist for EHRs.
- **Demo:** "Scénář: chyba skriptu při verifikaci chemo". The trainee clicks through and gets "✓ správně: neukládejte znovu, kontaktujte farmacii".
- **Effort:** L. **Risks:** Rebuilding interactive state from replays is hard. Fake it with the mock + fault injection.

### 16. Chameleon Autopilot (natural-language NIS) [moonshot]

**Pitch:** "Otevři laboratoř pana Nováka z minulého týdne" (dictated) and the extension drives the NIS there, learned from how the fleet does it.

- **How:** The NIS Atlas (#9) gives the graph of screens and actions, and mined workflows give the action sequences. An LLM agent plans over that graph and executes through DOM actions, with a visible ghost cursor and a confirmation step before anything that writes. Read/navigate only at first.
- **Novel:** Computer-use agents explore blindly. Ours is grounded in the hospital's own observed paths (safe, fast, explainable), retrofitted onto a vendor system with no API. EHR vendors' own AI is limited to their newest products.
- **Demo:** Dictate a command, and the cursor visibly clicks Čekárna → patient → Laboratorní výsledky → filter date, in 4 s.
- **Effort:** L. **Risks:** It's a moonshot. Scope it to 3 scripted intents for the demo.

### 17. Release Blame Card [weekend]

**Pitch:** Within an hour of a new NIS version, a one-page verdict: what got better, what got worse, who is hurting. Built on Release radar, but from the user's side.

- **How:** Diff the fleet metrics before and after the version change per screen: failure rate, latency, Tax Meter minutes, clicks per task, help-panel opens. The LLM writes a 5-line summary for the ward heads and the vendor. Auto-proposes a rollback ticket if patient-safety screens degrade.
- **Novel:** APM release markers (Datadog, Sentry releases) are built for your own code and measure tech metrics. Ours measures the _clinician experience_ of a vendor release, including usability regressions that throw no errors.
- **Demo:** Flip the mock "version" in the admin panel with 2 faults on. The card appears: "v4.13: Chemoterapie −18 % úspěšnost, +2 kliky na objednávku, 12 uživatelů".
- **Effort:** S–M. **Risks:** Needs enough baseline data. Pre-seed it.

---

## Suggested weekend combo

Wrong-Patient Tripwire + Is It Just Me? + NIS Tax Meter + Flag It Later all reuse what exists (response bodies, metrics, ring buffer, LLM). Together they tell one story: _zero-effort reporting → instant answer → measured cost → patient safety_. Then Vendor Dossier can be the closing slide.

## Sources (prior art checked)

- EHR time / pajama time and Epic Signal's audit-log method: [JMIR 2026](https://www.jmir.org/2026/1/e76872), [Annals Fam Med](https://www.annfammed.org/content/21/3/264.full.pdf), [PMC6712097](https://pmc.ncbi.nlm.nih.gov/articles/PMC6712097), [TechTarget](https://www.techtarget.com/searchhealthit/news/366578178/Standard-Metrics-Needed-to-Measure-After-Hours-Clinician-EHR-Work)
- DAP friction analytics: [WalkMe workflow analytics](https://www.walkme.com/adoption-analytics/workflow-analytics/), [WalkMe digital friction costs](https://www.walkme.com/blog/digital-friction-costs/), [Pendo AI pivot](https://www.softwarereviews.com/vendor-technology-notes/pendo-s-ai-pivot-from-product-analytics-to-enterprise-intelligence)
- Reporting/replay tools are listed in `materials/challenge-08.json` (Jam, Marker, LogRocket, Clarity, OpenReplay…)
