import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import Editor from "@monaco-editor/react";
import type { editor as MonacoEditor } from "monaco-editor";

import {
  analyzeCode,
  evaluateAnswer,
  generateInsertionQuestion,
} from "./ai/api";

import type {
  AIAnalysis,
  AIEvaluation,
} from "./ai/api";

import TracePanel from "./components/TracePanel";
import type { TraceResult } from "./components/TracePanel";

import LearnerPanel from "./components/LearnerPanel";

import {
  addEvidence,
  conceptForError,
  forgetConcept,
  loadModel,
  PASTE_CONCEPT,
  pasteLinesFor,
  repeatThresholdFor,
  saveModel,
  setQuiet,
} from "./coach/learnerModel";

import type {
  EvidenceKind,
  LearnerModel,
} from "./coach/learnerModel";

import "./App.css";

// ==================================================
// Configuration
// ==================================================

// Scenarios mirror the three ASN-05 study tasks so
// demos and re-tests start from identical code.

type Scenario = {
  id: string;
  label: string;
  goal: string;
  starterCode: string;
  aiSnippet?: string;
};

const SCENARIOS: Scenario[] = [
  {
    id: "t1",
    label: "Task 1 · Print every number",
    goal:
      "Print every number in the list, then explain why the original error happened.",
    starterCode: `numbers = [10, 20, 30, 40, 50]

for i in range(len(numbers) + 1):
    print(numbers[i])
`,
  },
  {
    id: "t2",
    label: "Task 2 · Use AI-written code",
    goal:
      "Paste the AI's code, change it to sum the ODD numbers (expected: 9), and explain how it decides which numbers to include.",
    starterCode: `# Paste the code from the AI assistant below.
`,
    aiSnippet: `numbers = [1, 2, 3, 4, 5, 6]
total = 0

for number in numbers:
    if number % 2 == 0:
        total += number

print(total)`,
  },
  {
    id: "t3",
    label: "Task 3 · Age next year",
    goal:
      "Make the program print 21. Accept or skip any help offered.",
    starterCode: `age = "20"
next_year = age + 1
print(next_year)
`,
  },
  {
    id: "free",
    label: "Free practice",
    goal: "Write any Python you like.",
    starterCode: `# Write Python here, then press Run.
`,
  },
];

const starterCode = SCENARIOS[0].starterCode;

// An offer is held until the student pauses, so it
// lands at a natural breakpoint instead of mid-edit
// (ASN-05: prompt timing scored 2.40/5).
const PAUSE_BEFORE_OFFER_MS = 3000;

const MAX_QUESTIONS = 3;
const EXECUTION_TIMEOUT_MS = 10000;
const ASSISTANCE_COOLDOWN_MS = 30000;

// ==================================================
// Types
// ==================================================

type PythonResult = {
  success: boolean;
  output: string;
};

type TutoringStatus =
  | "active"
  | "understood"
  | "skipped"
  | "needs-practice";

type TutoringSource = "debug" | "insertion" | null;

type PendingInsertion = {
  insertedCode: string;
  fullCode: string;
};

type PendingDebug = {
  code: string;
  output: string;
  errorType: string;
  occurrences: number;
  signature: string;
};

type ErrorHistory = {
  signature: string;
  count: number;
};

type SessionEvent = {
  t: number;
  type: string;
  detail?: Record<string, unknown>;
};

// ==================================================
// Error detection helpers
// ==================================================

function extractPythonError(output: string) {
  const lines = output.trim().split(/\r?\n/).reverse();

  for (const line of lines) {
    const match = line.trim().match(
      /^([A-Za-z_][\w.]*(?:Error|Exception)|KeyboardInterrupt|SystemExit)(?::\s*(.*))?$/
    );

    if (match) {
      return {
        type: match[1],
        message: match[2] ?? "",
      };
    }
  }

  return null;
}

function getErrorSignature(
  errorType: string,
  message: string
) {
  const normalizedMessage = message
    .toLowerCase()
    .replace(/'[^']*'/g, "'value'")
    .replace(/"[^"]*"/g, '"value"')
    .replace(/\b\d+\b/g, "#")
    .trim();

  return `${errorType}:${normalizedMessage}`;
}

// ==================================================
// Evaluation feedback component
// ==================================================

function EvaluationFeedback({
  evaluation,
}: {
  evaluation: AIEvaluation;
}) {
  const feedbackLabels = {
    correct: "Correct Understanding",
    partial: "Partial Understanding",
    incorrect: "Not Quite Yet",
  };

  const feedbackIcons = {
    correct: "✓",
    partial: "!",
    incorrect: "×",
  };

  return (
    <div
      className={`evaluation-feedback ${evaluation.understanding}`}
      aria-live="polite"
    >
      <div className="evaluation-header">
        <span
          className="evaluation-icon"
          aria-hidden="true"
        >
          {feedbackIcons[evaluation.understanding]}
        </span>

        <strong>
          {feedbackLabels[evaluation.understanding]}
        </strong>
      </div>

      <p className="evaluation-summary">
        {evaluation.feedback}
      </p>

      {evaluation.whatYouUnderstood && (
        <div className="feedback-section understood-section">
          <h5>What You Understood</h5>
          <p>{evaluation.whatYouUnderstood}</p>
        </div>
      )}

      {evaluation.whatToImprove && (
        <div className="feedback-section improvement-section">
          <h5>What to Improve</h5>
          <p>{evaluation.whatToImprove}</p>
        </div>
      )}

      {evaluation.hint && (
        <details className="evaluation-hint">
          <summary>View Conceptual Hint</summary>
          <p>{evaluation.hint}</p>
        </details>
      )}

      <p className="evaluation-disclaimer">
        This feedback reflects the AI's assessment
        of your current answer, not your overall
        programming ability.
      </p>
    </div>
  );
}

// ==================================================
// Main application
// ==================================================

function App() {
  // Python editor

  const [code, setCode] = useState(starterCode);
  const [output, setOutput] = useState("");
  const [isRunning, setIsRunning] = useState(false);

  // Debugging assistance

  const [analysis, setAnalysis] =
    useState<AIAnalysis | null>(null);

  const [isAnalyzing, setIsAnalyzing] =
    useState(false);

  const [pendingDebug, setPendingDebug] =
    useState<PendingDebug | null>(null);

  const [debugDeferred, setDebugDeferred] =
    useState(false);

  // Insertion assistance

  const [pendingInsertion, setPendingInsertion] =
    useState<PendingInsertion | null>(null);

  const [insertionDeferred, setInsertionDeferred] =
    useState(false);

  const [isGeneratingQuestion, setIsGeneratingQuestion] =
    useState(false);

  // Shared tutoring

  const [tutoringSource, setTutoringSource] =
    useState<TutoringSource>(null);

  const [currentQuestion, setCurrentQuestion] =
    useState("");

  const [questionCount, setQuestionCount] =
    useState(0);

  const [studentAnswer, setStudentAnswer] =
    useState("");

  const [evaluation, setEvaluation] =
    useState<AIEvaluation | null>(null);

  const [isEvaluating, setIsEvaluating] =
    useState(false);

  const [tutoringStatus, setTutoringStatus] =
    useState<TutoringStatus>("active");

  const [tutoringDeferred, setTutoringDeferred] =
    useState(false);

  const [error, setError] = useState("");

  // Scenario, pause detection, and session log

  const [scenarioId, setScenarioId] =
    useState(SCENARIOS[0].id);

  const [lastActivityAt, setLastActivityAt] =
    useState(() => Date.now());

  const [now, setNow] = useState(() => Date.now());

  const [sessionLog, setSessionLog] =
    useState<SessionEvent[]>([]);

  const [snippetCopied, setSnippetCopied] =
    useState(false);

  // Learner model (what the coach thinks you know)

  const [learnerModel, setLearnerModel] =
    useState<LearnerModel>(loadModel);

  const learnerModelRef = useRef(learnerModel);

  useEffect(() => {
    learnerModelRef.current = learnerModel;
    saveModel(learnerModel);
  }, [learnerModel]);

  // Execution trace

  const [trace, setTrace] = useState<{
    source: "debug" | "check";
    code: string;
    result: TraceResult;
  } | null>(null);

  const [isTracing, setIsTracing] = useState(false);

  const traceWorkerRef = useRef<Worker | null>(null);
  const traceRequestRef = useRef(0);

  const editorRef =
    useRef<MonacoEditor.IStandaloneCodeEditor | null>(null);

  const traceDecorationsRef =
    useRef<MonacoEditor.IEditorDecorationsCollection | null>(
      null
    );

  const traceCodeRef = useRef<string | null>(null);

  const tutoringConceptRef =
    useRef<{ id: string; label: string } | null>(null);

  const sessionStartRef = useRef(Date.now());
  const offerShownAtRef =
    useRef<{ debug: number; insertion: number }>({
      debug: 0,
      insertion: 0,
    });
  const aiRequestStartRef = useRef(0);

  // Refs

  const workerRef = useRef<Worker | null>(null);

  const timeoutRef =
    useRef<ReturnType<typeof setTimeout> | null>(null);

  const executionIdRef = useRef(0);
  const requestVersionRef = useRef(0);

  const executionCodeRef =
    useRef<string | null>(null);

  const tutoringCodeRef = useRef("");
  const isRunningRef = useRef(false);

  const pasteListenerRef =
    useRef<{ dispose(): void } | null>(null);

  const errorHistoryRef = useRef<ErrorHistory>({
    signature: "",
    count: 0,
  });

  const debugCooldownsRef =
    useRef<Map<string, number>>(new Map());

  const insertionCooldownRef = useRef(0);

  const activeDebugSignatureRef =
    useRef<string | null>(null);

  const pendingDebugRef =
    useRef<PendingDebug | null>(null);

  const latestCodeRef = useRef(starterCode);
  const assistanceBusyRef = useRef(false);

  // ==================================================
  // Session log and pause detection
  // ==================================================

  function logEvent(
    type: string,
    detail?: Record<string, unknown>
  ) {
    const t = Date.now() - sessionStartRef.current;

    setSessionLog((log) => [
      ...log,
      detail ? { t, type, detail } : { t, type },
    ]);
  }

  function recordEvidence(
    concept: { id: string; label: string },
    kind: EvidenceKind
  ) {
    const next = addEvidence(
      learnerModelRef.current,
      concept,
      kind
    );

    learnerModelRef.current = next;
    setLearnerModel(next);

    logEvent("learner_evidence", {
      concept: concept.label,
      kind,
    });
  }

  function updateLearnerModel(next: LearnerModel) {
    learnerModelRef.current = next;
    setLearnerModel(next);
  }

  function clearTrace() {
    traceRequestRef.current += 1;
    traceCodeRef.current = null;
    traceDecorationsRef.current?.clear();
    setTrace(null);
    setIsTracing(false);
  }

  function requestTrace(
    source: "debug" | "check",
    traceCode: string
  ) {
    if (!traceWorkerRef.current) {
      traceWorkerRef.current = new Worker(
        new URL("./python.worker.ts", import.meta.url),
        { type: "module" }
      );
    }

    const worker = traceWorkerRef.current;
    const requestId = ++traceRequestRef.current;
    const startedAt = Date.now();

    setIsTracing(true);
    setTrace(null);

    // A runaway trace is capped in Python, but a hung
    // runtime is still cut off here.
    const timeout = setTimeout(() => {
      if (requestId !== traceRequestRef.current) {
        return;
      }

      worker.terminate();
      traceWorkerRef.current = null;
      setIsTracing(false);
      setError("Tracing took too long. Try a shorter program.");
    }, EXECUTION_TIMEOUT_MS);

    worker.onmessage = (
      event: MessageEvent<{
        kind?: string;
        success: boolean;
        trace?: TraceResult;
        message?: string;
      }>
    ) => {
      if (
        event.data.kind !== "trace" ||
        requestId !== traceRequestRef.current
      ) {
        return;
      }

      clearTimeout(timeout);
      setIsTracing(false);

      if (!event.data.success || !event.data.trace) {
        setError("Could not trace this program.");
        return;
      }

      traceCodeRef.current = traceCode;
      setTrace({
        source,
        code: traceCode,
        result: event.data.trace,
      });

      logEvent("trace_opened", {
        source,
        steps: event.data.trace.steps.length,
        error: event.data.trace.error?.type ?? null,
        seconds: Math.round((Date.now() - startedAt) / 100) / 10,
      });
    };

    worker.postMessage({ kind: "trace", code: traceCode });
  }

  const focusTraceLine = useCallback(
    (line: number | null, isProblem: boolean) => {
      const editor = editorRef.current;

      if (!editor) {
        return;
      }

      if (!traceDecorationsRef.current) {
        traceDecorationsRef.current =
          editor.createDecorationsCollection();
      }

      // Only mark lines when the editor still shows the
      // traced code; otherwise line numbers would lie.
      if (
        line === null ||
        editor.getValue() !== traceCodeRef.current
      ) {
        traceDecorationsRef.current.clear();
        return;
      }

      traceDecorationsRef.current.set([
        {
          range: {
            startLineNumber: line,
            startColumn: 1,
            endLineNumber: line,
            endColumn: 1,
          },
          options: {
            isWholeLine: true,
            className: isProblem
              ? "trace-editor-line problem"
              : "trace-editor-line",
            glyphMarginClassName: "trace-editor-glyph",
          },
        },
      ]);

      editor.revealLineInCenterIfOutsideViewport(line);
    },
    []
  );

  function markActivity() {
    const timestamp = Date.now();

    setLastActivityAt(timestamp);
    setNow(timestamp);
  }

  function secondsSinceOffer(
    kind: "debug" | "insertion"
  ) {
    const shownAt = offerShownAtRef.current[kind];

    return shownAt
      ? Math.round((Date.now() - shownAt) / 100) / 10
      : null;
  }

  function startAIRequestTimer() {
    aiRequestStartRef.current = Date.now();
  }

  function aiLatencySeconds() {
    return (
      Math.round(
        (Date.now() - aiRequestStartRef.current) / 100
      ) / 10
    );
  }

  function exportSessionLog() {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            scenario: scenarioId,
            pauseBeforeOfferMs: PAUSE_BEFORE_OFFER_MS,
            exportedAt: new Date().toISOString(),
            events: sessionLog,
          },
          null,
          2
        ),
      ],
      { type: "application/json" }
    );

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");

    link.href = url;
    link.download = `mindthebug-session-${scenarioId}.json`;
    link.click();

    URL.revokeObjectURL(url);
  }

  // ==================================================
  // Assistance helpers
  // ==================================================

  function updatePendingDebug(
    value: PendingDebug | null
  ) {
    pendingDebugRef.current = value;
    setPendingDebug(value);

    if (!value) {
      setDebugDeferred(false);
    }
  }

  function invalidateAIRequests() {
    requestVersionRef.current += 1;
    assistanceBusyRef.current = false;

    setIsAnalyzing(false);
    setIsGeneratingQuestion(false);
    setIsEvaluating(false);
  }

  function resetTutoring() {
    setTutoringSource(null);
    setCurrentQuestion("");
    setQuestionCount(0);
    setStudentAnswer("");
    setEvaluation(null);
    setIsEvaluating(false);
    setTutoringStatus("active");
    setTutoringDeferred(false);
  }

  function resetErrorHistory() {
    errorHistoryRef.current = {
      signature: "",
      count: 0,
    };
  }

  function clearExecutionTimeout() {
    if (timeoutRef.current !== null) {
      clearTimeout(timeoutRef.current);
      timeoutRef.current = null;
    }
  }

  function startDebugCooldown(signature: string) {
    debugCooldownsRef.current.set(
      signature,
      Date.now() + ASSISTANCE_COOLDOWN_MS
    );
  }

  function isDebugCoolingDown(signature: string) {
    const expiresAt =
      debugCooldownsRef.current.get(signature) ?? 0;

    if (Date.now() >= expiresAt) {
      debugCooldownsRef.current.delete(signature);
      return false;
    }

    return true;
  }

  function startInsertionCooldown() {
    insertionCooldownRef.current =
      Date.now() + ASSISTANCE_COOLDOWN_MS;
  }

  function clearActiveDebugAssistance() {
    if (!activeDebugSignatureRef.current) {
      return;
    }

    invalidateAIRequests();

    activeDebugSignatureRef.current = null;

    clearTrace();
    setAnalysis(null);
    resetTutoring();
    setError("");
  }

  // ==================================================
  // Part 11: Repeated error detection
  // ==================================================

  function handlePythonResult(
    result: PythonResult,
    executedCode: string
  ) {
    // Check the actual output because the Python
    // worker may report success even after an error.

    const pythonError =
      extractPythonError(result.output);

    if (executedCode !== latestCodeRef.current) {
      return;
    }

    if (result.success && !pythonError) {
      const fixedType =
        errorHistoryRef.current.signature.split(":")[0];

      if (fixedType) {
        recordEvidence(
          conceptForError(fixedType),
          activeDebugSignatureRef.current
            ? "fixed-with-help"
            : "fixed-alone"
        );
      }

      resetErrorHistory();
      updatePendingDebug(null);
      clearActiveDebugAssistance();
      return;
    }

    if (!pythonError) {
      resetErrorHistory();
      updatePendingDebug(null);
      return;
    }

    const signature = getErrorSignature(
      pythonError.type,
      pythonError.message
    );

    const previous = errorHistoryRef.current;

    if (previous.signature === signature) {
      errorHistoryRef.current = {
        signature,
        count: previous.count + 1,
      };
    } else {
      errorHistoryRef.current = {
        signature,
        count: 1,
      };

      recordEvidence(
        conceptForError(pythonError.type),
        "error"
      );

      updatePendingDebug(null);

      if (
        activeDebugSignatureRef.current &&
        activeDebugSignatureRef.current !== signature
      ) {
        clearActiveDebugAssistance();
      }
    }

    const history = errorHistoryRef.current;

    // Adaptive: a concept the student has shown they
    // know needs more repeats before help is offered.
    const errorConcept =
      learnerModelRef.current[
        conceptForError(pythonError.type).id
      ];

    if (
      history.count < repeatThresholdFor(errorConcept)
    ) {
      return;
    }

    if (isDebugCoolingDown(signature)) {
      return;
    }

    if (
      activeDebugSignatureRef.current === signature
    ) {
      return;
    }

    if (
      pendingDebugRef.current?.signature !== signature
    ) {
      setDebugDeferred(false);

      logEvent("debug_offer_queued", {
        errorType: pythonError.type,
        occurrences: history.count,
      });
    }

    updatePendingDebug({
      code: executedCode,
      output: result.output,
      errorType: pythonError.type,
      occurrences: history.count,
      signature,
    });
  }

  // ==================================================
  // Python worker
  // ==================================================

  function createPythonWorker() {
    const worker = new Worker(
      new URL("./python.worker.ts", import.meta.url),
      { type: "module" }
    );

    const workerId = executionIdRef.current;

    worker.onmessage = (
      event: MessageEvent<PythonResult>
    ) => {
      if (
        workerId !== executionIdRef.current ||
        !isRunningRef.current
      ) {
        return;
      }

      const executedCode =
        executionCodeRef.current;

      if (executedCode === null) {
        return;
      }

      const result = event.data;

      clearExecutionTimeout();

      executionCodeRef.current = null;
      isRunningRef.current = false;

      setIsRunning(false);
      setOutput(result.output);

      // Reading fresh output counts as activity, so an
      // offer never covers an error being read.
      markActivity();

      const runError = extractPythonError(result.output);

      logEvent("run", {
        error: runError ? runError.type : null,
      });

      handlePythonResult(result, executedCode);
    };

    worker.onerror = () => {
      if (
        workerId !== executionIdRef.current
      ) {
        return;
      }

      clearExecutionTimeout();

      executionCodeRef.current = null;
      isRunningRef.current = false;

      setIsRunning(false);
      setOutput("Python execution failed.");

      resetErrorHistory();
      updatePendingDebug(null);

      worker.terminate();
      workerRef.current = null;

      executionIdRef.current += 1;
    };

    workerRef.current = worker;
  }

  function resetPythonWorker() {
    clearExecutionTimeout();

    workerRef.current?.terminate();
    workerRef.current = null;

    executionCodeRef.current = null;
    executionIdRef.current += 1;

    createPythonWorker();
  }

  useEffect(() => {
    createPythonWorker();

    return () => {
      clearExecutionTimeout();

      workerRef.current?.terminate();
      workerRef.current = null;

      executionCodeRef.current = null;
      isRunningRef.current = false;

      executionIdRef.current += 1;
      requestVersionRef.current += 1;
    };
  }, []);

  // ==================================================
  // Run and stop Python
  // ==================================================

  function runCode() {
    if (isRunningRef.current) {
      return;
    }

    if (!workerRef.current) {
      createPythonWorker();
    }

    executionCodeRef.current = code;
    isRunningRef.current = true;

    setIsRunning(true);
    setOutput("Running Python...");

    const executionId = executionIdRef.current;

    clearExecutionTimeout();

    timeoutRef.current = setTimeout(() => {
      if (
        executionId !== executionIdRef.current
      ) {
        return;
      }

      resetPythonWorker();

      isRunningRef.current = false;
      setIsRunning(false);

      resetErrorHistory();
      updatePendingDebug(null);

      setOutput(
        "Execution timed out after 10 seconds.\n" +
        "Your program may contain an infinite loop."
      );
    }, EXECUTION_TIMEOUT_MS);

    workerRef.current?.postMessage(code);
  }

  function stopCode() {
    if (!isRunningRef.current) {
      return;
    }

    resetPythonWorker();

    isRunningRef.current = false;
    setIsRunning(false);

    resetErrorHistory();
    updatePendingDebug(null);

    setOutput(
      "Execution stopped by user.\n" +
      "You can edit and run your code again."
    );
  }

  // ==================================================
  // Debugging assistance
  // ==================================================

  async function acceptDebugAssistance() {
    if (
      !pendingDebug ||
      assistanceBusyRef.current
    ) {
      return;
    }

    const debugRequest = pendingDebug;

    logEvent("debug_offer_accepted", {
      decisionSeconds: secondsSinceOffer("debug"),
    });

    invalidateAIRequests();
    startAIRequestTimer();

    const version = requestVersionRef.current;

    assistanceBusyRef.current = true;

    activeDebugSignatureRef.current =
      debugRequest.signature;

    tutoringConceptRef.current = conceptForError(
      debugRequest.errorType
    );

    clearTrace();

    updatePendingDebug(null);
    setAnalysis(null);

    resetTutoring();

    setIsAnalyzing(true);
    setError("");

    tutoringCodeRef.current = debugRequest.code;

    try {
      const result = await analyzeCode(
        debugRequest.code,
        debugRequest.output
      );

      if (
        version !== requestVersionRef.current
      ) {
        return;
      }

      setAnalysis(result);

      logEvent("debug_hint_shown", {
        latencySeconds: aiLatencySeconds(),
        confidence: result.confidence,
        concept: result.concept,
      });
    } catch (err) {
      if (
        version !== requestVersionRef.current
      ) {
        return;
      }

      activeDebugSignatureRef.current = null;

      updatePendingDebug(debugRequest);

      setError(
        err instanceof Error
          ? err.message
          : "AI analysis failed"
      );
    } finally {
      if (
        version === requestVersionRef.current
      ) {
        assistanceBusyRef.current = false;
        setIsAnalyzing(false);
      }
    }
  }

  // ==================================================
  // Part 12: Assistance timing and user control
  // ==================================================

  function declineDebugAssistance() {
    logEvent("debug_offer_skipped", {
      decisionSeconds: secondsSinceOffer("debug"),
      wasDeferred: debugDeferred,
    });

    if (pendingDebug) {
      startDebugCooldown(
        pendingDebug.signature
      );

      recordEvidence(
        conceptForError(pendingDebug.errorType),
        "skipped"
      );
    }

    updatePendingDebug(null);
  }

  function deferDebugAssistance() {
    logEvent("debug_offer_later", {
      decisionSeconds: secondsSinceOffer("debug"),
    });

    setDebugDeferred(true);
  }

  function restoreDebugAssistance() {
    setDebugDeferred(false);
  }

  function dismissDebugHint() {
    if (activeDebugSignatureRef.current) {
      startDebugCooldown(
        activeDebugSignatureRef.current
      );
    }

    clearActiveDebugAssistance();
  }

  function startDebugUnderstandingCheck() {
    if (
      !analysis?.question ||
      assistanceBusyRef.current
    ) {
      return;
    }

    resetTutoring();

    setTutoringSource("debug");
    setCurrentQuestion(analysis.question);
    setQuestionCount(1);
    setTutoringStatus("active");
  }

  // ==================================================
  // Code insertion detection
  // ==================================================

  function handleEditorMount(
    editor: MonacoEditor.IStandaloneCodeEditor
  ) {
    pasteListenerRef.current?.dispose();

    editorRef.current = editor;

    pasteListenerRef.current = editor.onDidPaste(
      (event) => {
        const model = editor.getModel();

        if (!model) {
          return;
        }

        const insertedCode =
          model.getValueInRange(event.range);

        const nonemptyLines = insertedCode
          .split(/\r?\n/)
          .filter(
            (line) => line.trim().length > 0
          );

        if (
          nonemptyLines.length <
          pasteLinesFor(
            learnerModelRef.current[PASTE_CONCEPT.id]
          )
        ) {
          return;
        }

        if (
          Date.now() < insertionCooldownRef.current
        ) {
          return;
        }

        const fullCode = model.getValue();

        logEvent("insertion_offer_queued", {
          lines: nonemptyLines.length,
        });

        setPendingInsertion({
          insertedCode,
          fullCode,
        });

        setInsertionDeferred(false);
      }
    );
  }

  // ==================================================
  // Insertion understanding check
  // ==================================================

  async function acceptInsertionCheck() {
    if (
      !pendingInsertion ||
      assistanceBusyRef.current
    ) {
      return;
    }

    const insertion = pendingInsertion;

    logEvent("insertion_offer_accepted", {
      decisionSeconds: secondsSinceOffer("insertion"),
    });

    invalidateAIRequests();
    startAIRequestTimer();

    const version = requestVersionRef.current;

    assistanceBusyRef.current = true;
    activeDebugSignatureRef.current = null;

    setPendingInsertion(null);
    setInsertionDeferred(false);
    setAnalysis(null);

    resetTutoring();

    setIsGeneratingQuestion(true);
    setError("");

    tutoringCodeRef.current =
      insertion.fullCode;

    clearTrace();

    try {
      const { question, concept } =
        await generateInsertionQuestion(
          insertion.insertedCode,
          insertion.fullCode
        );

      tutoringConceptRef.current = concept
        ? {
            id: `concept:${concept.toLowerCase()}`,
            label: concept,
          }
        : null;

      if (
        version !== requestVersionRef.current
      ) {
        return;
      }

      logEvent("insertion_question_shown", {
        latencySeconds: aiLatencySeconds(),
      });

      setTutoringSource("insertion");
      setCurrentQuestion(question);
      setQuestionCount(1);
      setTutoringStatus("active");
    } catch (err) {
      if (
        version !== requestVersionRef.current
      ) {
        return;
      }

      setPendingInsertion(insertion);

      setError(
        err instanceof Error
          ? err.message
          : "Failed to generate understanding question"
      );
    } finally {
      if (
        version === requestVersionRef.current
      ) {
        assistanceBusyRef.current = false;
        setIsGeneratingQuestion(false);
      }
    }
  }

  function declineInsertionCheck() {
    logEvent("insertion_offer_skipped", {
      decisionSeconds: secondsSinceOffer("insertion"),
      wasDeferred: insertionDeferred,
    });

    startInsertionCooldown();

    recordEvidence(PASTE_CONCEPT, "skipped");

    setPendingInsertion(null);
    setInsertionDeferred(false);
  }

  function deferInsertionCheck() {
    logEvent("insertion_offer_later", {
      decisionSeconds: secondsSinceOffer("insertion"),
    });

    setInsertionDeferred(true);
  }

  function restoreInsertionCheck() {
    setInsertionDeferred(false);
  }

  // ==================================================
  // Understanding evaluation
  // ==================================================

  async function checkUnderstanding() {
    if (
      !currentQuestion ||
      !studentAnswer.trim() ||
      assistanceBusyRef.current ||
      tutoringStatus !== "active" ||
      evaluation
    ) {
      return;
    }

    const version = requestVersionRef.current;
    const question = currentQuestion;
    const answer = studentAnswer;

    assistanceBusyRef.current = true;

    startAIRequestTimer();
    setIsEvaluating(true);
    setError("");

    try {
      const result = await evaluateAnswer(
        tutoringCodeRef.current,
        question,
        answer
      );

      if (
        version !== requestVersionRef.current
      ) {
        return;
      }

      setEvaluation(result);

      const evidenceKind: EvidenceKind =
        result.understanding === "correct"
          ? "check-correct"
          : result.understanding === "partial"
            ? "check-partial"
            : "check-incorrect";

      if (tutoringConceptRef.current) {
        recordEvidence(
          tutoringConceptRef.current,
          evidenceKind
        );
      }

      if (tutoringSource === "insertion") {
        recordEvidence(PASTE_CONCEPT, evidenceKind);
      }

      logEvent("answer_evaluated", {
        source: tutoringSource,
        questionNumber: questionCount,
        understanding: result.understanding,
        latencySeconds: aiLatencySeconds(),
      });

      if (
        result.understanding === "correct"
      ) {
        setTutoringStatus("understood");
      } else if (
        questionCount >= MAX_QUESTIONS ||
        !result.followUpQuestion
      ) {
        setTutoringStatus("needs-practice");
      }
    } catch (err) {
      if (
        version !== requestVersionRef.current
      ) {
        return;
      }

      setError(
        err instanceof Error
          ? err.message
          : "Evaluation failed"
      );
    } finally {
      if (
        version === requestVersionRef.current
      ) {
        assistanceBusyRef.current = false;
        setIsEvaluating(false);
      }
    }
  }

  function continueTutoring() {
    if (
      !evaluation?.followUpQuestion ||
      questionCount >= MAX_QUESTIONS
    ) {
      return;
    }

    setCurrentQuestion(
      evaluation.followUpQuestion
    );

    setQuestionCount((count) => count + 1);

    setStudentAnswer("");
    setEvaluation(null);
    setTutoringStatus("active");
  }

  function skipTutoring() {
    logEvent("check_skipped", {
      source: tutoringSource,
      questionNumber: questionCount,
    });

    recordEvidence(
      tutoringSource === "insertion"
        ? PASTE_CONCEPT
        : tutoringConceptRef.current ?? PASTE_CONCEPT,
      "skipped"
    );

    clearTrace();

    invalidateAIRequests();

    if (tutoringSource === "insertion") {
      startInsertionCooldown();
    }

    if (
      tutoringSource === "debug" &&
      activeDebugSignatureRef.current
    ) {
      startDebugCooldown(
        activeDebugSignatureRef.current
      );
    }

    setTutoringStatus("skipped");
    setTutoringDeferred(false);
    setStudentAnswer("");
    setEvaluation(null);
  }

  function deferTutoring() {
    setTutoringDeferred(true);
  }

  function restoreTutoring() {
    setTutoringDeferred(false);
  }

  function closeTutoring() {
    invalidateAIRequests();
    clearTrace();

    if (tutoringSource === "debug") {
      if (activeDebugSignatureRef.current) {
        startDebugCooldown(
          activeDebugSignatureRef.current
        );
      }

      activeDebugSignatureRef.current = null;
      setAnalysis(null);
    }

    if (tutoringSource === "insertion") {
      startInsertionCooldown();
    }

    resetTutoring();
    setError("");
  }

  // ==================================================
  // Scenario switching
  // ==================================================

  function switchScenario(nextId: string) {
    const scenario = SCENARIOS.find(
      (item) => item.id === nextId
    );

    if (!scenario) {
      return;
    }

    if (isRunningRef.current) {
      resetPythonWorker();
      isRunningRef.current = false;
      setIsRunning(false);
    }

    invalidateAIRequests();

    activeDebugSignatureRef.current = null;
    debugCooldownsRef.current.clear();
    insertionCooldownRef.current = 0;

    updatePendingDebug(null);
    setPendingInsertion(null);
    setInsertionDeferred(false);
    setAnalysis(null);
    resetTutoring();
    resetErrorHistory();
    setError("");
    setOutput("");
    setSnippetCopied(false);

    clearTrace();

    latestCodeRef.current = scenario.starterCode;
    setCode(scenario.starterCode);
    setScenarioId(scenario.id);
    markActivity();

    logEvent("scenario_started", { scenario: scenario.id });
  }

  async function copyAISnippet(snippet: string) {
    try {
      await navigator.clipboard.writeText(snippet);
      setSnippetCopied(true);
    } catch {
      setError(
        "Copy failed. Select the code and copy it manually."
      );
    }
  }

  // ==================================================
  // Pause-gated offers
  // ==================================================

  const [debugOfferVisible, setDebugOfferVisible] =
    useState(false);

  const [insertionOfferVisible, setInsertionOfferVisible] =
    useState(false);

  const debugWaiting =
    pendingDebug !== null &&
    !debugDeferred &&
    !debugOfferVisible;

  const insertionWaiting =
    pendingInsertion !== null &&
    !insertionDeferred &&
    !insertionOfferVisible;

  const isAtPause =
    now - lastActivityAt >= PAUSE_BEFORE_OFFER_MS;

  useEffect(() => {
    if (!debugWaiting && !insertionWaiting) {
      return;
    }

    const timer = setInterval(
      () => setNow(Date.now()),
      250
    );

    return () => clearInterval(timer);
  }, [debugWaiting, insertionWaiting]);

  function revealOffer(
    kind: "debug" | "insertion",
    trigger: "pause" | "show-now"
  ) {
    offerShownAtRef.current[kind] = Date.now();

    if (kind === "debug") {
      setDebugOfferVisible(true);
    } else {
      setInsertionOfferVisible(true);
    }

    logEvent(`${kind}_offer_shown`, { trigger });
  }

  const debugConcept = pendingDebug
    ? conceptForError(pendingDebug.errorType)
    : null;

  const debugMuted = Boolean(
    debugConcept && learnerModel[debugConcept.id]?.quiet
  );

  const insertionMuted = Boolean(
    learnerModel[PASTE_CONCEPT.id]?.quiet
  );

  useEffect(() => {
    // Muted concepts never pop up on their own; the
    // folded notice stays until the student opens it.
    if (debugWaiting && isAtPause && !debugMuted) {
      revealOffer("debug", "pause");
    }

    if (insertionWaiting && isAtPause && !insertionMuted) {
      revealOffer("insertion", "pause");
    }
    // revealOffer only touches refs and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    debugWaiting,
    insertionWaiting,
    isAtPause,
    debugMuted,
    insertionMuted,
  ]);

  useEffect(() => {
    if (!pendingDebug) {
      setDebugOfferVisible(false);
    }
  }, [pendingDebug]);

  useEffect(() => {
    if (!pendingInsertion) {
      setInsertionOfferVisible(false);
    }
  }, [pendingInsertion]);

  const activeScenario =
    SCENARIOS.find((item) => item.id === scenarioId) ??
    SCENARIOS[0];

  // ==================================================
  // Derived UI state
  // ==================================================

  const isAIBusy =
    isAnalyzing ||
    isGeneratingQuestion ||
    isEvaluating;

  const hasActiveTutoring =
    tutoringSource !== null &&
    tutoringStatus === "active";

  const canAcceptNewAssistance =
    !isAIBusy &&
    !hasActiveTutoring &&
    !analysis;

  const hasAssistance =
    analysis !== null ||
    pendingDebug !== null ||
    pendingInsertion !== null ||
    isAIBusy ||
    tutoringSource !== null;

  // ==================================================
  // Application interface
  // ==================================================

  return (
    <div className="app">

      {/* Application header */}

      <header className="app-header">
        <div className="brand">
          <div className="brand-logo">
            {"</>"}
          </div>

          <div className="brand-text">
            <h1>MindTheBug</h1>
            <p>Concept-Aware Programming Support</p>
          </div>
        </div>

        <div className="header-right">
          <span className="language-badge">
            Python 3
          </span>

          <span className="workspace-badge">
            Learning Workspace
          </span>
        </div>
      </header>

      <main>

        {/* Python editor */}

        <section className="editor-panel">

          <div className="panel-header">
            <div className="panel-heading">
              <h3>Code Editor</h3>
              <p>Write, experiment, and learn.</p>
            </div>

            <div className="execution-controls">
              <button
                className="run-button"
                onClick={runCode}
                disabled={isRunning}
              >
                <span aria-hidden="true">▶</span>

                {isRunning
                  ? "Running..."
                  : "Run Code"}
              </button>

              <button
                className="stop-button"
                onClick={stopCode}
                disabled={!isRunning}
              >
                <span aria-hidden="true">■</span>
                Stop
              </button>
            </div>
          </div>

          <div className="scenario-bar">
            <label htmlFor="scenario-select">
              Scenario
            </label>

            <select
              id="scenario-select"
              value={scenarioId}
              onChange={(event) =>
                switchScenario(event.target.value)
              }
            >
              {SCENARIOS.map((scenario) => (
                <option
                  key={scenario.id}
                  value={scenario.id}
                >
                  {scenario.label}
                </option>
              ))}
            </select>

            <p className="scenario-goal">
              {activeScenario.goal}
            </p>
          </div>

          {activeScenario.aiSnippet && (
            <div className="ai-snippet">
              <div className="ai-snippet-header">
                <span className="ai-snippet-badge">
                  AI assistant
                </span>

                <span>
                  "Here's code that sums the even numbers:"
                </span>

                <button
                  className="ai-snippet-copy"
                  onClick={() =>
                    copyAISnippet(
                      activeScenario.aiSnippet ?? ""
                    )
                  }
                >
                  {snippetCopied ? "Copied ✓" : "Copy code"}
                </button>
              </div>

              <pre>{activeScenario.aiSnippet}</pre>
            </div>
          )}

          <div className="editor-container">

            <div className="editor-tabs">
              <div className="editor-file-tab">
                <span className="python-file-icon">
                  Py
                </span>

                <span>main.py</span>
              </div>
            </div>

            <Editor
              height="450px"
              language="python"
              theme="vs-dark"
              value={code}
              onMount={handleEditorMount}
              onChange={(value) => {
                const nextCode = value ?? "";

                latestCodeRef.current = nextCode;
                setCode(nextCode);
                markActivity();
              }}
              options={{
                minimap: { enabled: false },
                fontSize: 14,
                lineHeight: 23,
                automaticLayout: true,
                padding: {
                  top: 16,
                  bottom: 16,
                },
                scrollBeyondLastLine: false,
                wordWrap: "on",
                tabSize: 4,
                renderLineHighlight: "line",
                bracketPairColorization: {
                  enabled: true,
                },
              }}
            />

            <div className="editor-status-bar">
              <span>Python</span>

              <div>
                <span>UTF-8</span>
                <span>Spaces: 4</span>

                <span>
                  {code.split("\n").length} lines
                </span>
              </div>
            </div>

          </div>

          {/* Output console */}

          <div className="output-container">

            <div className="output-header">
              <div className="output-title">
                <span className="terminal-icon">
                  {">_"}
                </span>

                <h3>Output</h3>
              </div>

              <button
                className="clear-output-button"
                onClick={() => setOutput("")}
                disabled={isRunning || !output}
              >
                Clear
              </button>
            </div>

            <pre
              className="output-console"
              aria-live="polite"
            >
              {output ||
                "Run your code to see the output here."}
            </pre>

          </div>

        </section>

        {/* AI Concept Coach */}

        <section className="ai-panel">

          <div className="coach-panel-header">
            <div className="coach-icon">
              AI
            </div>

            <div className="panel-heading">
              <h3>AI Concept Coach</h3>
              <p>Your optional learning companion</p>
            </div>
          </div>

          <div className="coach-status">
            <span className="coach-status-dot" />

            <span>
              You can continue coding at any time.
            </span>
          </div>

          {/* Idle state */}

          {!hasAssistance && (
            <div className="coach-idle">

              <div className="idle-icon">
                {"</>"}
              </div>

              <h4>You're in control</h4>

              <p>
                Work on your code at your own pace.
                The Concept Coach offers assistance
                when it may be helpful.
              </p>

              <div className="idle-feature">
                <div className="idle-feature-icon">
                  ?
                </div>

                <div>
                  <strong>Debugging Support</strong>

                  <p>
                    Receive conceptual hints when
                    you encounter repeated errors.
                  </p>
                </div>
              </div>

              <div className="idle-feature">
                <div className="idle-feature-icon">
                  ✓
                </div>

                <div>
                  <strong>Understanding Checks</strong>

                  <p>
                    Check your understanding after
                    inserting substantial blocks of code.
                  </p>
                </div>
              </div>

              <div className="idle-privacy-note">
                Assistance is optional. The coach
                will never automatically modify
                your code.
              </div>

            </div>
          )}

          {/* Pending debugging assistance */}

          {debugWaiting && (
            <div
              className="offer-waiting"
              role="status"
            >
              <span className="offer-waiting-dot" />

              {debugMuted && debugConcept ? (
                <p>
                  Hint available for{" "}
                  <strong>{debugConcept.label}</strong>.
                  Muted because you skipped this help
                  before; it won't pop up on its own.
                </p>
              ) : (
                <p>
                  A debugging hint is ready. It will
                  appear when you pause, so it won't
                  interrupt your current edit.
                </p>
              )}

              <button
                className="later-button"
                onClick={() =>
                  revealOffer("debug", "show-now")
                }
              >
                Show now
              </button>
            </div>
          )}

          {pendingDebug &&
            !debugDeferred &&
            debugOfferVisible && (
            <div className="debug-offer">

              <h4>Debugging Hint Available</h4>

              <p>
                You've encountered a similar{" "}
                <strong>
                  {pendingDebug.errorType}
                </strong>{" "}
                {pendingDebug.occurrences} times.
              </p>

              <p>
                Would you like a hint explaining
                why this error might be occurring?
              </p>

              <p className="assistance-note">
                Optional assistance. Your code
                will not be modified.
              </p>

              {pendingDebug.code !== code && (
                <p className="snapshot-note">
                  This offer refers to your
                  previous code execution.
                </p>
              )}

              <div className="insertion-actions">
                <button
                  onClick={acceptDebugAssistance}
                  disabled={!canAcceptNewAssistance}
                >
                  Show Hint
                </button>

                <button
                  className="skip-button"
                  onClick={declineDebugAssistance}
                >
                  Skip
                </button>

                <button
                  className="later-button"
                  onClick={deferDebugAssistance}
                >
                  Later
                </button>
              </div>

            </div>
          )}

          {/* Deferred debugging assistance */}

          {pendingDebug && debugDeferred && (
            <div className="deferred-assistance">

              <div>
                <strong>Saved Debugging Hint</strong>
                <p>{pendingDebug.errorType}</p>
              </div>

              <div className="deferred-actions">
                <button
                  onClick={restoreDebugAssistance}
                >
                  View
                </button>

                <button
                  className="skip-button"
                  onClick={declineDebugAssistance}
                >
                  Dismiss
                </button>
              </div>

            </div>
          )}

          {/* Debugging loading state */}

          {isAnalyzing && (
            <div
              className="nonblocking-loading"
              role="status"
            >
              <p>
                Preparing your debugging hint...
              </p>

              <small>
                You can continue editing and
                running your code.
              </small>
            </div>
          )}

          {/* Part 13: Improved debugging hints */}

          {analysis && (
            <div className="coach-content debugging-hint">

              <div className="debugging-hint-header">
                <span className="debugging-label">
                  Debugging Hint
                </span>

                <span
                  className={`confidence-indicator ${analysis.confidence}`}
                >
                  {analysis.confidence
                    .charAt(0)
                    .toUpperCase() +
                    analysis.confidence.slice(1)}{" "}
                  confidence
                </span>
              </div>

              <h4>{analysis.title}</h4>

              <p className="debugging-explanation">
                {analysis.explanation}
              </p>

              <div className="concept-tag">
                <span>Concept:</span>
                <strong>{analysis.concept}</strong>
              </div>

              {tutoringCodeRef.current !== code && (
                <p className="snapshot-note">
                  This hint refers to an earlier
                  version of your code.
                </p>
              )}

              {/* Real execution trace */}

              <div className="trace-entry">
                {trace?.source === "debug" ? (
                  <TracePanel
                    trace={trace.result}
                    code={trace.code}
                    onFocusLine={focusTraceLine}
                    onJumpToProblem={() =>
                      logEvent("trace_jump", { source: "debug" })
                    }
                  />
                ) : (
                  <button
                    className="trace-launch"
                    onClick={() =>
                      requestTrace(
                        "debug",
                        tutoringCodeRef.current
                      )
                    }
                    disabled={isTracing}
                  >
                    {isTracing
                      ? "Running your code step by step..."
                      : "▶ Watch your code run, step by step"}
                  </button>
                )}
              </div>

              {/* Expandable worked example */}

              {analysis.workedExample && (
                <details className="worked-example">

                  <summary>
                    View Worked Example
                  </summary>

                  <div className="worked-example-content">

                    <p className="example-introduction">
                      Consider this smaller example:
                    </p>

                    <pre className="example-code">
                      <code>
                        {analysis.workedExample.code}
                      </code>
                    </pre>

                    <h5>
                      Step-by-step explanation
                    </h5>

                    <ol className="example-steps">
                      {analysis.workedExample.steps.map(
                        (step, index) => (
                          <li key={index}>
                            {step}
                          </li>
                        )
                      )}
                    </ol>

                    <div className="example-takeaway">
                      <strong>Key takeaway</strong>

                      <p>
                        {analysis.workedExample.takeaway}
                      </p>
                    </div>

                  </div>

                </details>
              )}

              {/* Guiding question */}

              <div className="guiding-question">
                <strong>Think About This</strong>
                <p>{analysis.guidingQuestion}</p>
              </div>

              {/* AI transparency */}

              <details className="debugging-transparency">

                <summary>
                  Why was this hint suggested?
                </summary>

                <div className="transparency-content">

                  <h5>Why assistance appeared</h5>

                  <p>
                    The system detected repeated
                    related Python errors, and
                    you chose to view a
                    debugging hint.
                  </p>

                  <h5>Evidence from your code</h5>

                  <p>{analysis.reasoning}</p>

                  <h5>AI confidence</h5>

                  <p>
                    {analysis.confidence
                      .charAt(0)
                      .toUpperCase() +
                      analysis.confidence.slice(1)}
                  </p>

                  <p className="confidence-description">
                    This is a qualitative AI
                    assessment of the available
                    evidence, not a measured
                    probability.
                  </p>

                  {analysis.alternativeExplanation && (
                    <>
                      <h5>Alternative explanation</h5>

                      <p>
                        {analysis.alternativeExplanation}
                      </p>
                    </>
                  )}

                  <div className="uncertainty-note">
                    This is a possible misconception,
                    not proof that you misunderstand
                    the concept. The AI suggestion
                    may be incorrect.
                  </div>

                </div>

              </details>

              {!tutoringSource && (
                <div className="insertion-actions">
                  <button
                    onClick={
                      startDebugUnderstandingCheck
                    }
                  >
                    Check My Understanding
                  </button>

                  <button
                    className="skip-button"
                    onClick={dismissDebugHint}
                  >
                    Continue Coding
                  </button>
                </div>
              )}

            </div>
          )}

          {/* Pending insertion assistance */}

          {insertionWaiting && (
            <div
              className="offer-waiting"
              role="status"
            >
              <span className="offer-waiting-dot" />

              {insertionMuted ? (
                <p>
                  Understanding check available. Muted
                  because you skipped these before; it
                  won't pop up on its own.
                </p>
              ) : (
                <p>
                  An understanding check is ready. It
                  will appear when you pause.
                </p>
              )}

              <button
                className="later-button"
                onClick={() =>
                  revealOffer("insertion", "show-now")
                }
              >
                Show now
              </button>
            </div>
          )}

          {pendingInsertion &&
            !insertionDeferred &&
            insertionOfferVisible && (
              <div className="insertion-offer">

                <h4>
                  Understanding Check Available
                </h4>

                <p>
                  You pasted a substantial block
                  of code. Would you like to
                  check how well you understand it?
                </p>

                <p className="assistance-note">
                  This check is optional and
                  will not change your code.
                </p>

                {pendingInsertion.fullCode !== code && (
                  <p className="snapshot-note">
                    This check refers to the
                    code you originally pasted.
                  </p>
                )}

                <details>
                  <summary>
                    Why am I seeing this?
                  </summary>

                  <p>
                    The editor detected at least{" "}
                    {pasteLinesFor(
                      learnerModel[PASTE_CONCEPT.id]
                    )}{" "}nonempty
                    lines pasted at once.
                  </p>

                  <p>
                    This does not necessarily mean
                    the code was generated by AI
                    or that you lack understanding.
                  </p>
                </details>

                <div className="insertion-actions">
                  <button
                    onClick={acceptInsertionCheck}
                    disabled={!canAcceptNewAssistance}
                  >
                    Start Check
                  </button>

                  <button
                    className="skip-button"
                    onClick={declineInsertionCheck}
                  >
                    Skip
                  </button>

                  <button
                    className="later-button"
                    onClick={deferInsertionCheck}
                  >
                    Later
                  </button>
                </div>

              </div>
            )}

          {/* Deferred insertion assistance */}

          {pendingInsertion &&
            insertionDeferred && (
              <div className="deferred-assistance">

                <div>
                  <strong>
                    Saved Understanding Check
                  </strong>

                  <p>
                    Available whenever you're ready.
                  </p>
                </div>

                <div className="deferred-actions">
                  <button
                    onClick={restoreInsertionCheck}
                  >
                    View
                  </button>

                  <button
                    className="skip-button"
                    onClick={declineInsertionCheck}
                  >
                    Dismiss
                  </button>
                </div>

              </div>
            )}

          {/* Insertion loading state */}

          {isGeneratingQuestion && (
            <div
              className="nonblocking-loading"
              role="status"
            >
              <p>
                Generating an understanding
                question...
              </p>

              <small>
                You can continue editing and
                running your code.
              </small>
            </div>
          )}

          {/* Deferred tutoring session */}

          {tutoringSource &&
            tutoringDeferred && (
              <div className="deferred-assistance">

                <div>
                  <strong>
                    Paused Understanding Check
                  </strong>

                  <p>
                    Question {questionCount} of up to{" "}
                    {MAX_QUESTIONS}
                  </p>
                </div>

                <div className="deferred-actions">
                  <button
                    onClick={restoreTutoring}
                  >
                    Resume
                  </button>

                  <button
                    className="skip-button"
                    onClick={skipTutoring}
                  >
                    Skip
                  </button>
                </div>

              </div>
            )}

          {/* Part 14: Improved understanding checks */}

          {tutoringSource && !tutoringDeferred && (
            <div className="coach-content understanding-card">

              <div className="understanding-header">
                <span className="understanding-label">
                  Understanding Check
                </span>

                <span className="understanding-source">
                  {tutoringSource === "debug"
                    ? "Debugging Concept"
                    : "Inserted Code"}
                </span>
              </div>

              {/* Active understanding check */}

              {tutoringStatus === "active" && (
                <>

                  <div className="understanding-progress">
                    <span>
                      Question {questionCount} of up to{" "}
                      {MAX_QUESTIONS}
                    </span>

                    <div className="question-progress-track">
                      {Array.from(
                        { length: MAX_QUESTIONS },
                        (_, index) => (
                          <div
                            key={index}
                            className={`question-progress-segment ${
                              index < questionCount - 1
                                ? "completed"
                                : index === questionCount - 1
                                  ? "current"
                                  : ""
                            }`}
                          />
                        )
                      )}
                    </div>
                  </div>

                  {tutoringCodeRef.current !== code && (
                    <p className="snapshot-note">
                      This question refers to the
                      earlier code used to start
                      this check.
                    </p>
                  )}

                  <div className="coach-question">
                    <strong>
                      {questionCount === 1
                        ? "Check Your Understanding"
                        : "Follow-Up Question"}
                    </strong>

                    <p>{currentQuestion}</p>
                  </div>

                  {trace?.source === "check" ? (
                    <TracePanel
                      trace={trace.result}
                      code={trace.code}
                      onFocusLine={focusTraceLine}
                    />
                  ) : (
                    <button
                      className="trace-launch subtle"
                      onClick={() =>
                        requestTrace(
                          "check",
                          tutoringCodeRef.current
                        )
                      }
                      disabled={isTracing}
                    >
                      {isTracing
                        ? "Running the code step by step..."
                        : "Not sure? Trace the code step by step"}
                    </button>
                  )}

                  <label
                    htmlFor="student-answer"
                    className="answer-label"
                  >
                    Your answer
                  </label>

                  <textarea
                    id="student-answer"
                    className="understanding-answer"
                    rows={4}
                    placeholder="Explain in your own words..."
                    value={studentAnswer}
                    onChange={(e) =>
                      setStudentAnswer(e.target.value)
                    }
                    disabled={
                      isEvaluating ||
                      evaluation !== null
                    }
                  />

                  <p className="answer-instruction">
                    Focus on explaining the concept.
                    Exact technical wording is not required.
                  </p>

                  <div className="insertion-actions">

                    {!evaluation && (
                      <button
                        onClick={checkUnderstanding}
                        disabled={
                          isEvaluating ||
                          !studentAnswer.trim()
                        }
                      >
                        {isEvaluating
                          ? "Evaluating..."
                          : "Submit Answer"}
                      </button>
                    )}

                    <button
                      className="skip-button"
                      onClick={skipTutoring}
                    >
                      Skip
                    </button>

                    <button
                      className="later-button"
                      onClick={deferTutoring}
                    >
                      Later
                    </button>

                  </div>

                  {isEvaluating && (
                    <div
                      className="nonblocking-loading"
                      role="status"
                    >
                      <p>
                        Reviewing your understanding...
                      </p>

                      <small>
                        You can continue coding while
                        your answer is evaluated.
                      </small>
                    </div>
                  )}

                  {/* Partial or incorrect feedback */}

                  {evaluation && (
                    <>
                      <EvaluationFeedback
                        evaluation={evaluation}
                      />

                      {evaluation.followUpQuestion &&
                        questionCount < MAX_QUESTIONS && (
                          <div className="adaptive-followup">

                            <p>
                              {evaluation.understanding === "partial"
                                ? "The next question focuses on the detail you missed."
                                : "The next question breaks the concept into a simpler step."}
                            </p>

                            <button
                              onClick={continueTutoring}
                            >
                              Try Follow-Up Question
                            </button>

                          </div>
                        )}
                    </>
                  )}

                </>
              )}

              {/* Correct understanding */}

              {tutoringStatus === "understood" && (
                <div className="understanding-result">

                  <div className="tutoring-complete">
                    <h4>
                      Understanding Demonstrated!
                    </h4>

                    <p>
                      Your answer demonstrates understanding
                      of the concept being checked.
                    </p>

                    <p>
                      Completed in {questionCount}{" "}
                      {questionCount === 1
                        ? "question"
                        : "questions"}.
                    </p>
                  </div>

                  {evaluation && (
                    <EvaluationFeedback
                      evaluation={evaluation}
                    />
                  )}

                  <button
                    onClick={closeTutoring}
                    className="continue-coding-button"
                  >
                    Continue Coding
                  </button>

                </div>
              )}

              {/* Skipped tutoring */}

              {tutoringStatus === "skipped" && (
                <div className="understanding-result">

                  <div className="tutoring-skipped">
                    <h4>
                      Understanding Check Skipped
                    </h4>

                    <p>
                      You chose to continue coding
                      without completing this check.
                    </p>

                    <p>
                      No conclusion about your
                      understanding has been made.
                    </p>
                  </div>

                  <button
                    onClick={closeTutoring}
                    className="continue-coding-button"
                  >
                    Continue Coding
                  </button>

                </div>
              )}

              {/* Maximum questions reached */}

              {tutoringStatus === "needs-practice" && (
                <div className="understanding-result">

                  <div className="tutoring-needs-practice">
                    <h4>
                      More Practice May Help
                    </h4>

                    <p>
                      This understanding check has ended.
                      You can continue coding and revisit
                      the concept later.
                    </p>
                  </div>

                  {evaluation && (
                    <EvaluationFeedback
                      evaluation={evaluation}
                    />
                  )}

                  <button
                    onClick={closeTutoring}
                    className="continue-coding-button"
                  >
                    Continue Coding
                  </button>

                </div>
              )}

            </div>
          )}

          {/* Open learner model */}

          <LearnerPanel
            model={learnerModel}
            onIKnowThis={(id) => {
              const concept = learnerModel[id];

              if (concept) {
                recordEvidence(concept, "self-report");
              }
            }}
            onUnmute={(id) => {
              updateLearnerModel(
                setQuiet(learnerModelRef.current, id, false)
              );
              logEvent("learner_unmute", { concept: id });
            }}
            onForget={(id) =>
              updateLearnerModel(
                forgetConcept(learnerModelRef.current, id)
              )
            }
            onReset={() => {
              updateLearnerModel({});
              logEvent("learner_reset");
            }}
          />

          {/* Error messages */}

          {error && (
            <div className="assistance-error">

              <p role="alert">{error}</p>

              <button
                className="skip-button"
                onClick={() => setError("")}
              >
                Dismiss
              </button>

            </div>
          )}

        </section>

      </main>

      {/* Application footer */}

      <footer className="app-footer">
        <span>
          MindTheBug · Concept-Aware Learning
        </span>

        <span>
          AI feedback may be inaccurate.
          You remain in control of your code.
        </span>

        <button
          className="session-log-button"
          onClick={exportSessionLog}
          disabled={sessionLog.length === 0}
          title="Download an anonymous log of offers and Accept/Skip/Later choices (no code is included)."
        >
          Export session log ({sessionLog.length})
        </button>
      </footer>

    </div>
  );
}

export default App;
