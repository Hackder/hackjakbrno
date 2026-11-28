# Runner brief: record the demo bug reports

You are a browser agent. You work in the user's Chrome, where our extension
(the "Nahlásit problém" button) is installed. You will get this file, the
file `reporter/seed/scenarios.json` and a list of scenario ids, for example
`S01–S10`. For each id you make one bug report with a real session replay.

Follow the steps literally. Do not improve, shorten or translate any text.
Do not make decisions that the steps do not ask for.

## What is in scenarios.json

- `scenarios`: a list. Find each of your ids by its `id` field ("S07").
  You need its `problem`, `text`, and, if present, its own `faults`,
  `steps` and `expect`.
- `problems`: an object keyed by problem id. Look up the scenario's
  `problem` there. It holds `faults`, `steps` and `expect`.
- A scenario's own `faults`, `steps` or `expect` replace the problem's.
  An empty list (`"faults": []`, `"steps": []`) means: none.
- Ignore `personas`, `daysAgo`, `time` and `title`. They are for the seed.

## Once, before the first scenario

1. Open a tab with `http://localhost:5173/admin`. This is the ADMIN tab.
2. Open a second tab with `http://localhost:5173`. This is the APP tab.
   Make the window as large as possible (1920 px wide is best).
3. In the APP tab, check that the window "Čekárna" is shown and that the
   button "Nahlásit problém" is at the bottom left, below the "MENU"
   column. If the button is missing, stop and report
   `SETUP | failed | no Nahlásit problém button`.

## For each scenario, in this order

### A. Set the faults (ADMIN tab)

1. Go to the ADMIN tab.
2. Run this JavaScript in the page (javascript tool). Replace `FAULTS` with
   the scenario's `faults` list, copied exactly from the JSON (it may be
   `[]`). It deletes all old faults, resets the hospital data to its start
   state, and adds the scenario's faults.

```js
await(async (faults) => {
  const base = {
    label: "seed",
    enabled: true,
    mode: "always",
    probability: 0.5,
    method: null,
    routePattern: null,
    screenId: null,
    actionId: null,
    status: null,
    message: null,
    delayMs: null,
    variant: null,
  };
  const list = async () =>
    (await (await fetch("/admin-api/faults")).json()).faults;
  for (const fault of await list()) {
    await fetch(`/admin-api/faults/${fault.id}`, { method: "DELETE" });
  }
  await fetch("/admin-api/reset-db", { method: "POST" });
  for (const fault of faults) {
    const response = await fetch("/admin-api/faults", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ...base, ...fault }),
    });
    if (!response.ok) throw new Error(await response.text());
  }
  return (await list()).map((f) => `${f.kind} ${f.label}`);
})(FAULTS);
```

3. This script also cleans up after the previous scenario. You need no
   other cleanup between scenarios.
4. Check: the result lists one line per fault of the scenario (an empty
   list for `[]`). If the script throws, mark the scenario failed with the
   error text and go to the next scenario.

### B. Start clean (APP tab)

1. Go to the APP tab.
2. Reload the page (navigate to `http://localhost:5173` again).
3. Wait until the window "Čekárna" is shown.

### C. Do the steps (APP tab)

1. Do the `steps` one by one, exactly as written. One step is one action.
   Labels in quotes are the exact texts on the screen. "Type: X" means type
   X exactly, including its spelling.
2. Steps that start with "Check:" are checks. If what you see does not
   match, write it down and continue anyway.
3. After the last step, the failure described in `expect` should be
   visible. Do NOT close error dialogs. Do NOT click anything else.
4. Speed matters: the recording keeps only the last 10–20 seconds before
   the report window opens. So after the last step, go straight to D. Do
   not take extra screenshots or read the page first.

If a step cannot be done (a label is missing, a button is grey/disabled),
take one screenshot, then still go to D and send the report: the report is
still useful. Mark the scenario `done-with-deviation` and say which step.

### D. Send the report (APP tab)

1. Click the button "Nahlásit problém" at the bottom left, below
   "Návody k obrazovce". It is in a shadow DOM, so `find` and `read_page`
   cannot see it. Take a screenshot and click it by coordinates (about
   (120, 672) in a 1323x712 viewport). If the page is frozen, click it
   once and wait up to 20 seconds.
2. A window "Podpora Chameleon" opens at the top left, on top of any open
   error dialog. Do not close the error dialog first. Take one screenshot.
   The window has the tab "Nahlásit problém" and the text box "Co se
   stalo?" (about (200, 200)). Click the text box.
3. Type the scenario's `text` exactly, character by character. Keep its
   typos, missing accents, capitals and punctuation. Do not press Enter.
4. Do not touch the dictation (microphone) button. Do not add images.
5. Click the green button "Odeslat", near the bottom of the window.
6. Wait until the window shows "Číslo hlášení N". Write down N.
7. Click "Zavřít".
8. Verify: run this in the terminal. N must be the top id, and the text
   must be yours. A scenario is done only when its report shows here.

```sh
sqlite3 /Users/vladko/Projects/hackjakbrno/reporter/data/reporter.db "select id, substr(message,1,60) from reports order by id desc limit 3;"
```

If you see "Hlášení se nepodařilo odeslat", click "Zkusit znovu" once. If
it fails again, mark the scenario failed with the error text shown.

Then continue with the next scenario at A.

## After the last scenario

Run the script from A with `[]`, so no fault stays on.

## What to return

One line per scenario, in the order you ran them, and nothing else:

```
S07 | done | report 42
S08 | done-with-deviation | report 43 | step 6: button "Verifikovat" was grey
S09 | failed | Hlášení se nepodařilo odeslat: Server neodpovídá
```

## Good to know

- The hospital data is dated around 27.11.2026. Some steps click the day
  "27" in the Čekárna calendar for that reason.
- To open a patient that is not visible, type the surname in the search
  field first, then double-click the first row.
- The patient used in most steps is "Hukill Jesus".
- Error dialogs of the hospital system are titled "Varování" and have one
  "OK" button. Leave them open when you report.
- Never type anything into the hospital system that the steps do not say.
