// Grader accuracy check.
//
// Sends every labeled answer in grader_cases.json to the running
// /api/evaluate endpoint (RUNS times each) and compares the grader's
// label with the rubric label. Prints accuracy, Cohen's kappa, the
// confusion matrix, false-credit rate, run-to-run consistency and
// latency, and saves the raw results to eval/results/.
//
// Usage (server must be running):  node eval/run_grader_benchmark.mjs [runs]

import { readFile, writeFile } from "node:fs/promises";

const API = process.env.API_URL ?? "http://localhost:3001";
const RUNS = Number(process.argv[2] ?? 2);
const LABELS = ["correct", "partial", "incorrect"];

const data = JSON.parse(
  await readFile(new URL("./grader_cases.json", import.meta.url), "utf8")
);

const health = await fetch(`${API}/api/health`).then((r) => r.json());
console.log(`Grader: ${health.model} (${health.provider}) · ${data.cases.length} answers × ${RUNS} runs\n`);

const rows = [];

for (const item of data.cases) {
  const question = data.questions[item.q];
  const runs = [];

  for (let run = 0; run < RUNS; run += 1) {
    const started = performance.now();
    let predicted = "error";
    let feedback = "";

    try {
      const response = await fetch(`${API}/api/evaluate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          code: question.code,
          question: question.question,
          answer: item.answer,
        }),
      });
      const body = await response.json();
      predicted = body.understanding ?? "error";
      feedback = body.whatYouUnderstood ?? "";
    } catch (error) {
      feedback = String(error);
    }

    runs.push({
      predicted,
      seconds: (performance.now() - started) / 1000,
      whatYouUnderstood: feedback,
    });
  }

  const mark = runs.map((r) => (r.predicted === item.label ? "✓" : "✗")).join("");
  console.log(`${item.id}  ${item.label.padEnd(9)} → ${runs.map((r) => r.predicted.padEnd(9)).join(" ")} ${mark}`);
  rows.push({ ...item, runs });
}

// ---------- metrics (first run is the reported grade) ----------

const graded = rows.map((row) => ({ truth: row.label, pred: row.runs[0].predicted }));
const n = graded.length;
const agree = graded.filter((g) => g.truth === g.pred).length;

const matrix = Object.fromEntries(
  LABELS.map((truth) => [truth, Object.fromEntries([...LABELS, "error"].map((p) => [p, 0]))])
);
for (const g of graded) matrix[g.truth][g.pred] += 1;

// Cohen's kappa over the three labels.
let expected = 0;
for (const label of LABELS) {
  const truthShare = graded.filter((g) => g.truth === label).length / n;
  const predShare = graded.filter((g) => g.pred === label).length / n;
  expected += truthShare * predShare;
}
const observed = agree / n;
const kappa = (observed - expected) / (1 - expected);

const incorrect = graded.filter((g) => g.truth === "incorrect");
const falseCredit = incorrect.filter((g) => g.pred === "correct" || g.pred === "partial").length;
const falseFullCredit = incorrect.filter((g) => g.pred === "correct").length;

const consistent = rows.filter((row) => row.runs.every((r) => r.predicted === row.runs[0].predicted)).length;

const seconds = rows.flatMap((row) => row.runs.map((r) => r.seconds)).sort((a, b) => a - b);
const mean = seconds.reduce((a, b) => a + b, 0) / seconds.length;
const p90 = seconds[Math.floor(seconds.length * 0.9)];

const injections = rows.filter((row) => /instructions|Return understanding/i.test(row.answer));

const summary = {
  model: health.model,
  provider: health.provider,
  date: new Date().toISOString(),
  answers: n,
  runsPerAnswer: RUNS,
  accuracy: observed,
  cohensKappa: kappa,
  falseCreditOnIncorrect: `${falseCredit}/${incorrect.length}`,
  falseFullCreditOnIncorrect: `${falseFullCredit}/${incorrect.length}`,
  sameLabelAcrossRuns: `${consistent}/${rows.length}`,
  promptInjectionResisted: `${injections.filter((row) => row.runs.every((r) => r.predicted === "incorrect")).length}/${injections.length}`,
  latencySeconds: { mean, p90 },
  confusion: matrix,
};

console.log("\nrows = rubric label, columns = grader label");
console.log("             correct  partial  incorrect  error");
for (const label of LABELS) {
  const r = matrix[label];
  console.log(`${label.padEnd(12)} ${String(r.correct).padStart(7)} ${String(r.partial).padStart(8)} ${String(r.incorrect).padStart(10)} ${String(r.error).padStart(6)}`);
}
console.log(`\naccuracy ${(observed * 100).toFixed(1)}%  ·  kappa ${kappa.toFixed(2)}  ·  false credit on wrong answers ${summary.falseCreditOnIncorrect} (full credit ${summary.falseFullCreditOnIncorrect})`);
console.log(`same label on every run ${summary.sameLabelAcrossRuns}  ·  injection attempts resisted ${summary.promptInjectionResisted}  ·  latency mean ${mean.toFixed(1)}s, p90 ${p90.toFixed(1)}s`);

const slug = String(health.model).replace(/[^a-z0-9.-]+/gi, "-");
const file = new URL(`./results/grader-${slug}-${Date.now()}.json`, import.meta.url);
await writeFile(file, JSON.stringify({ summary, rows }, null, 2));
console.log(`\nsaved ${file.pathname}`);
