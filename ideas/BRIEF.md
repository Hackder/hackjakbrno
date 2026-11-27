# How to write ideas for the idea board

Context: Hack jak Brno 2026, a 48-hour Czech healthcare hackathon (27–29 Nov 2026, Brno). We are picking a challenge and want a list of ideas per challenge.

## What an idea is

An idea is a **core capability of the product**: something the product does that clearly helps its users or the hospital and directly attacks the real problem. It is the kind of thing you would put as a headline bullet on the pitch slide, and it is concrete enough that the team knows what to build.

Obvious-but-essential capabilities count. They don't have to be clever; they have to matter.

**Good (the team's own example), for the bug-reporting challenge:**
> Record the user's last N actions in the hospital system and attach them to the ticket, so IT sees exactly how the bug happened.

**Bad: a small detail or polish, not a capability:**
> The child "walks closer" to the real machine sounds, turning the volume up step by step until they feel boring.

**Also not ideas:**
- technology or architecture choices: PWA, offline mode, FHIR, a specific library, "use an LLM";
- hygiene everyone assumes: privacy, encryption, language versions, accessibility;
- small UX touches, gimmicks or gamification sprinkles;
- restating the brief in other words.

## How to write each one

- One sentence, at most about 25 words, in plain English.
- Say what the product does and the value it brings, e.g. "X, so that Y".
- No filler opening like "An app that…".

## Process

1. Read the challenge file, including its "existing" research.
2. Think through the whole flow: who the users are, what happens before, during and after, what IT, management or researchers need, and what makes it actually adopted.
3. Write 20–30 capabilities that together cover the solution space. Mix essential basics with ambitious ones. Merge duplicates.
4. Self-check every line against the good and bad examples above. Cut anything that is a detail, a tech choice or hygiene.

## Output

Replace only the "ideas" array in the challenge file. Keep "id", "title", "org", "problem" and "existing" unchanged.

Each idea is an object:

```json
{"text": "...", "wildness": 1, "feasibility48h": 3, "tags": ["..."]}
```

- `wildness`: 1 = expected, 3 = ambitious.
- `feasibility48h`: 3 = easy to demo in 48 hours.

Validate the file with `python3 -c "import json;json.load(open(PATH))"`. Touch no other file.

Reply with only the number of ideas and your 3 most important ones.
