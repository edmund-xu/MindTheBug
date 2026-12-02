# Mind the Bug

**AI help that waits for you, and shows its work.**

Mind the Bug is a browser-based Python workspace for beginner programmers (CS1/CS2) who use AI assistants. It
watches for two signals that a student may be stuck or may not understand their code: the same error twice, and a
large paste of code. It then *offers* help at a natural pause. The student decides whether to take it. The help explains the
concept behind the error or checks understanding of pasted code; it never edits the student's code.

CSCI 599 · Intelligent User Interactions — Edmund Xu, Sukanya Sanjay Nadagadalli, Omkar Shinde, Vaishnavi Padiya,
Hiten Raju.

---

## Contents

- [The two intelligent interactions](#the-two-intelligent-interactions)
- [Architecture](#architecture)
- [How a request flows](#how-a-request-flows)
- [Trigger and adaptation rules](#trigger-and-adaptation-rules)
- [API](#api)
- [Privacy and data](#privacy-and-data)
- [Setup](#setup)
- [Evaluating the AI grader](#evaluating-the-ai-grader)
- [Final presentation and demo videos](#final-presentation-and-demo-videos)
- [Project layout](#project-layout)
- [What the study found, and what changed](#what-the-study-found-and-what-changed)
- [Known limitations](#known-limitations)

---

## The two intelligent interactions

| | Misconception-aware debugging | Understanding-aware coding assistance |
|---|---|---|
| **User need** | N1: connect an error to the misconception behind it | N2: check understanding of AI code you didn't write |
| **Signal** | The same error signature on consecutive runs | A paste of 5 or more non-empty lines |
| **Offer** | "Debugging Hint Available" — Show Hint / Skip / Later | "Understanding Check Available" — Start Check / Skip / Later |
| **AI output** | A misconception title, a 1–2 sentence explanation, a worked example, a guiding question, a confidence level and the evidence behind it | One question about the *mechanism* behind a concrete value, a graded answer, feedback that traces that value, and up to two adaptive follow-ups |
| **Grounding** | A step-through trace of the student's real run | The same trace, from the "Not sure?" button |

Both interactions share the same rule (user need N3): **the system offers, the student decides**. Every offer can be
skipped or deferred, every offer says why it appeared, and nothing changes the student's code.

---

## Architecture

```mermaid
flowchart LR
  subgraph Browser["Browser (Vite + React)"]
    direction TB
    Editor["Monaco editor"]
    App["App.tsx<br/>state, trigger rules,<br/>pause gate, session log"]
    Worker["python.worker.ts<br/>Pyodide: run + trace"]
    Coach["Coach panel<br/>offers · hints · checks"]
    Trace["TracePanel.tsx<br/>step-through of the real run"]
    LM["coach/learnerModel.ts<br/>rule-based, localStorage"]
    LMP["LearnerPanel.tsx<br/>'What the coach thinks you know'"]

    Editor -- "edits, paste events" --> App
    App -- "run / trace request" --> Worker
    Worker -- "output, trace steps" --> App
    App --> Coach
    App --> Trace
    App <--> LM
    LM --> LMP
  end

  App -- "only after Show / Start Check<br/>(code, error, question, answer)" --> API["Express API · server/index.ts<br/>validation + JSON-shaped prompts"]
  API --> LLM[("OpenAI gpt-4.1-mini<br/>or local Ollama gemma4:e4b")]
```

The design splits the work three ways:

| Layer | Decides | Implemented in | Why this layer |
|---|---|---|---|
| **Rules** | *When* to offer help | `App.tsx`, `coach/learnerModel.ts` | Predictable, explainable ("IndexError twice"), free, and runs without sending anything anywhere |
| **LLM** | *What* to say | `server/index.ts`, `server/prompts.ts` | Naming a misconception, writing a question about specific code and grading a free-text answer need language understanding |
| **Student** | *Whether* to take it | Show / Skip / Later, Unmute, "I know this" | ASN-02 interviews showed forced help is resented; ASN-05 confirmed controls matter |

Three supporting parts never call a model:

- **Pyodide worker (`src/python.worker.ts`).** Runs student code in a Web Worker. A second message type
  (`{ kind: "trace" }`) re-runs the code under `sys.settrace` and records, for every executed line: the line number,
  local variables, the value of any `if`/`elif`/`while` condition and its left side (e.g. `number % 2 → 1`), list
  indexes with their valid range (flagging out-of-range), and mixed-type arithmetic (`str + int`). Only
  side-effect-free expressions are evaluated (an AST allow-list, no calls). Tracing stops at 150 steps, so infinite
  loops are safe.
- **Learner model (`src/coach/learnerModel.ts`).** Pure functions over a per-concept evidence list. It is visible to
  the student and editable (see the rules below).
- **Session log.** An in-memory list of interaction events (offer queued, shown, accepted, skipped, deferred; AI
  latency; answer grades). Exported as JSON from the footer. It contains no code and no answers.

---

## How a request flows

Misconception-aware debugging:

```mermaid
sequenceDiagram
  autonumber
  actor S as Student
  participant UI as App.tsx
  participant W as Pyodide worker
  participant API as Express API
  participant M as LLM

  S->>UI: Run
  UI->>W: code
  W-->>UI: output + traceback (IndexError)
  S->>UI: Run again
  UI->>W: code
  W-->>UI: same error signature (count = 2)
  Note over UI: offer queued, shown only after<br/>3 s without typing or new output
  UI-->>S: "Debugging Hint Available" · Show / Skip / Later
  S->>UI: Show Hint
  UI->>API: POST /api/analyze {code, output}
  API->>M: misconception prompt (JSON mode)
  M-->>API: title, explanation, worked example, confidence…
  API-->>UI: validated hint
  S->>UI: Watch your code run
  UI->>W: {kind: "trace", code}
  W-->>UI: steps (i = 5 → index 5, valid 0..4, out of range)
  S->>UI: fixes the code and runs it
  UI->>UI: learner model: "List indexing · fixed it after a hint"
```

Understanding-aware assistance follows the same pattern: a paste of 5 or more lines queues an offer;
`POST /api/insertion-question` returns a question and the concept it tests; `POST /api/evaluate` grades each answer as
`correct` / `partial` / `incorrect` and, if not correct, returns a value-tracing hint and a follow-up question (up to 3
questions in total).

---

## Trigger and adaptation rules

All constants are in `src/App.tsx` and `src/coach/learnerModel.ts`.

| Rule | Default | Changes when |
|---|---|---|
| Debug offer threshold | same error signature on **2** consecutive runs | **4** runs once that concept is *Solid* |
| Paste threshold | **5** non-empty lines in one paste | **12** lines once "Checks on pasted code" is *Solid* |
| Pause before showing an offer | **3 s** with no typing and no new output | "Show now" reveals it immediately |
| Cooldown after Skip | **30 s** for that error / for paste checks | — |
| Mute | after **2** skips of the same concept, offers stay folded and never pop up | student clicks **Unmute** |
| Questions per check | up to **3** | — |
| Execution timeout | **10 s** (infinite-loop guard) | — |

Error signatures normalise quoted values and numbers, so `index 5` and `index 6` count as the same error.

**Learner model levels.** Each concept collects evidence; points add up toward *Solid* (2 points):

| Evidence | Points |
|---|---|
| answered a check correctly | +2 |
| told the coach "I know this" | Solid immediately |
| fixed the error without accepting help | +1 |
| fixed it after a hint, hit the error, partial answer, skipped | 0 |
| missed a check question | −1 |

A concept is *New* with no evidence, *Learning* with some, and *Solid* at 2 or more points. Errors map to concepts by
type (e.g. `IndexError` → "List indexing", `TypeError` → "Data types"); check questions bring their own concept name
from the model (e.g. "Modulo operator"). The model is stored only in the browser's `localStorage` and can be reset.

---

## API

The server listens on `http://localhost:3001`; Vite proxies `/api` to it. Every model call uses JSON mode at
temperature 0.3, and every response is validated before it reaches the UI.

| Endpoint | Body | Returns |
|---|---|---|
| `GET /api/health` | — | `{ status, model, provider }` |
| `POST /api/analyze` | `{ code, output }` | `{ title, explanation, concept, workedExample, guidingQuestion, question, confidence, reasoning, alternativeExplanation }` |
| `POST /api/insertion-question` | `{ insertedCode, fullCode }` | `{ question, concept }` |
| `POST /api/evaluate` | `{ code, question, answer }` | `{ understanding, feedback, whatYouUnderstood, whatToImprove, hint, followUpQuestion }` |
| `POST /api/hint` | `{ code, question }` | `{ hint }` |

Prompts (`server/prompts.ts`) treat all student input as data, not instructions, never return a full solution, ask
about the mechanism behind a concrete value rather than a final printed number, and classify a stated-but-false
mechanism (e.g. "`%` divides by 2") as incorrect.

---

## Privacy and data

- Code runs **in the browser** (Pyodide). Running and tracing send nothing to a server.
- Code, error output and answers go to the model **only after** the student clicks Show Hint, Start Check or Submit.
- With no OpenAI key, the model is a **local** Ollama model and nothing leaves the machine.
- The session log and learner model stay in the browser. The exported log contains events and timings, not code.

---

## Setup

Prerequisites: [Node.js](https://nodejs.org/) and Git, plus **one** of:

- an [OpenAI API key](https://platform.openai.com/home), or
- [Ollama](https://ollama.com/) with a Gemma 4 model pulled: `ollama pull gemma4:e4b` (free, runs offline).

```bash
cd concept-aware-ide
npm install
```

Create `concept-aware-ide/.env` (it is git-ignored):

```env
# Option A: OpenAI (uses gpt-4.1-mini)
OPENAI_API_KEY=your_api_key_here

# Option B: leave OPENAI_API_KEY unset to use local Ollama (gemma4:e4b).
# Optional overrides for either option:
# LLM_BASE_URL=http://localhost:11434/v1
# LLM_MODEL=gemma4:e4b
```

Run the API and the front end in two terminals:

```bash
# Terminal 1 — API (prints which model it is using)
npx tsx server/index.ts

# Terminal 2 — front end
npm run dev
```

Open the URL Vite prints. Use the **Scenario** menu to load the three study tasks.

Checks before submitting changes: `npm run lint` and `npm run build`.

---

## Evaluating the AI grader

`concept-aware-ide/eval/` measures how well `/api/evaluate` agrees with the ASN-05 scoring rubric.

- `grader_cases.json` — 30 labelled answers, 10 per study task: correct (informal and terse), partial (restates
  *what* without *why*), incorrect (false mechanism, off-topic, "idk") and two prompt-injection attempts. **The labels
  are a draft from the ASN-05 rubric and need a second rater.**
- `run_grader_benchmark.mjs` — sends every case to the running server *N* times and reports accuracy, Cohen's κ, the
  confusion matrix, false credit on wrong answers, run-to-run consistency, injection resistance and latency. Raw
  results are saved to `eval/results/`.

```bash
# with the API running
node eval/run_grader_benchmark.mjs 2
```

Results so far (local `gemma4:e4b`, 30 answers × 2 runs):

| Run | Agreement | κ | Wrong answers given credit | Same label on repeat |
|---|---|---|---|---|
| 1 | 76.7% | 0.63 | 3/15 partial, 0/15 full | 28/30 |
| 2 | 83.3% | 0.73 | 1/15 partial, 0/15 full | 30/30 |
| Checklist-then-rule variant (reverted) | 56.7% | 0.37 | 8/15 partial | 30/30 |

Every disagreement is the grader being one level too generous; it never marked a correct answer down. GPT-4.1-mini has
not been benchmarked yet.

---

## Final presentation and demo videos

`presentation/` holds the final talk and the tooling that made it.

| Path | What |
|---|---|
| `MindTheBug_Final.pptx` | 16-slide, 15-minute talk + 2 backup slides; videos embedded; speaker notes with suggested speaker and timing on every slide |
| `video/out/teaser.mp4` | 12 s opening teaser ("help that waits") cut from real footage |
| `video/out/demo1.mp4`, `demo2.mp4` | 44 s and 60 s recordings of the two interactions; AI waits fast-forwarded 6× and labelled on screen |
| `video/recorder.py`, `video/demos.py` | Drive the real app with Playwright, capture 2× frames over the DevTools screencast, draw the cursor and captions, assemble with ffmpeg |
| `video/teaser.py` | Cuts the teaser from the Demo 1 take and renders the title cards |
| `build_deck.js` | Generates the deck with pptxgenjs (`npm install && npm run build` in `presentation/`) |

Re-recording (app and API running on `localhost:5179` / `3001`):

```bash
cd presentation/video
python3 recorder.py all        # demo1.mp4, demo2.mp4
python3 teaser.py              # needs out/demo1_2560.mp4: assemble from out/frames_demo1/list.ffconcat
```

Recording needs Python Playwright (with Chromium) and ffmpeg.

---

## Project layout

```
concept-aware-ide/
  server/
    index.ts              Express API, provider selection (OpenAI or Ollama), response validation
    prompts.ts            system prompts for analyse / question / evaluate / hint
  src/
    App.tsx               workspace, trigger rules, pause gate, scenarios, session log, coach UI
    python.worker.ts      Pyodide: run code; trace code (sys.settrace + safe watch expressions)
    components/
      TracePanel.tsx      step-through of a trace, synced to editor line highlights
      LearnerPanel.tsx    "What the coach thinks you know" (open learner model)
    coach/
      learnerModel.ts     evidence → level, adaptive thresholds, mute, persistence
    ai/
      api.ts              typed fetch helpers for the API
      misconceptions.ts   early rule-based prototype (unused by the current UI)
  eval/                   grader benchmark (cases, runner, results)
presentation/             final deck, demo videos and the scripts that made them
```

---

## What the study found, and what changed

ASN-05 tested the prototype with five CS1 students (three tasks, think-aloud, SUS, Likert items, interviews). Mean SUS
was 74.0, but only 3 of 5 completed all tasks unaided, and prompt timing scored lowest (2.40 of 5) while control scored
highest (4.40). The changes on this branch answer specific findings:

| Finding | Change |
|---|---|
| Offers interrupted students mid-thought (Q5 = 2.40; P1, P2, P4) | Offers wait for a 3 s pause; Later; two skips mute a concept |
| Students weren't sure why help appeared (Q3 = 3.20) | "Why am I seeing this?", evidence and confidence, distinct labels (existing) |
| Hints were dense; students wanted a worked example (P3; P1, P5) | Worked example (existing) + step-through trace of the real run |
| Correct output hid weak understanding (T2: 3/5; P3) | Mechanism questions about a concrete value; feedback traces that value |
| An experienced student needed no help (P4 skipped every offer) | Learner model raises thresholds for concepts the student has shown they know |

These changes were tested by the team (end-to-end browser tests and the grader benchmark), **not yet with students**.

---

## Known limitations

- Five participants from one course; one session (no learning or transfer measured).
- A large paste is a signal, not proof that the code came from AI; inline suggestions (e.g. Copilot) are not detected.
- The grader is lenient by one level; benchmark labels need a second rater.
- On the local model a debugging hint takes roughly 9–15 s, above the 3 s target set in ASN-03.
- Python only (Pyodide).
