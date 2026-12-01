
import { useEffect, useRef, useState } from "react";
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

import "./App.css";

// --------------------------------------------------
// Configuration
// --------------------------------------------------

const starterCode = `numbers = [10, 20, 30]

for i in range(3):
    print(numbers[i + 1])
`;

const MAX_QUESTIONS = 3;
const MIN_INSERTED_LINES = 5;
const REPEATED_ERROR_THRESHOLD = 2;
const EXECUTION_TIMEOUT_MS = 10000;
const ASSISTANCE_COOLDOWN_MS = 30000;

// --------------------------------------------------
// Types
// --------------------------------------------------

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

// --------------------------------------------------
// Error detection helpers
// --------------------------------------------------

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

// --------------------------------------------------
// App
// --------------------------------------------------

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

  // Refs

  const workerRef = useRef<Worker | null>(null);

  const timeoutRef =
    useRef<ReturnType<typeof setTimeout> | null>(null);

  const executionIdRef = useRef(0);
  const requestVersionRef = useRef(0);

  const executionCodeRef = useRef<string | null>(null);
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

  // --------------------------------------------------
  // Assistance helpers
  // --------------------------------------------------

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

    setAnalysis(null);
    resetTutoring();
    setError("");
  }

  // --------------------------------------------------
  // Repeated error detection
  // --------------------------------------------------

  function handlePythonResult(
    result: PythonResult,
    executedCode: string
  ) {
    const pythonError =
      extractPythonError(result.output);

    // Ignore outdated execution results for assistance.

    if (executedCode !== latestCodeRef.current) {
      return;
    }

    // Successful execution clears outdated debugging
    // assistance but preserves insertion checks.

    if (result.success && !pythonError) {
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

    // Track consecutive related errors.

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

      updatePendingDebug(null);

      if (
        activeDebugSignatureRef.current &&
        activeDebugSignatureRef.current !== signature
      ) {
        clearActiveDebugAssistance();
      }
    }

    const history = errorHistoryRef.current;

    // First occurrence: no assistance offer.

    if (
      history.count < REPEATED_ERROR_THRESHOLD
    ) {
      return;
    }

    // Respect the student's previous Skip decision.

    if (isDebugCoolingDown(signature)) {
      return;
    }

    // Do not offer the same hint while it is active.

    if (
      activeDebugSignatureRef.current === signature
    ) {
      return;
    }

    // Preserve deferred state for the same error.

    if (
      pendingDebugRef.current?.signature !== signature
    ) {
      setDebugDeferred(false);
    }

    updatePendingDebug({
      code: executedCode,
      output: result.output,
      errorType: pythonError.type,
      occurrences: history.count,
      signature,
    });
  }

  // --------------------------------------------------
  // Python worker
  // --------------------------------------------------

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

  // --------------------------------------------------
  // Run Python
  // --------------------------------------------------

  function runCode() {
    // Python execution is independent of AI assistance.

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

  // --------------------------------------------------
  // Accept debugging assistance
  // --------------------------------------------------

  async function acceptDebugAssistance() {
    if (
      !pendingDebug ||
      assistanceBusyRef.current
    ) {
      return;
    }

    const debugRequest = pendingDebug;

    invalidateAIRequests();

    const version = requestVersionRef.current;

    assistanceBusyRef.current = true;

    activeDebugSignatureRef.current =
      debugRequest.signature;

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

  // --------------------------------------------------
  // Skip or defer debugging assistance
  // --------------------------------------------------

  function declineDebugAssistance() {
    if (pendingDebug) {
      startDebugCooldown(
        pendingDebug.signature
      );
    }

    updatePendingDebug(null);
  }

  function deferDebugAssistance() {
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

  // --------------------------------------------------
  // Optional debugging understanding check
  // --------------------------------------------------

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

  // --------------------------------------------------
  // Code insertion detection
  // --------------------------------------------------

  function handleEditorMount(
    editor: MonacoEditor.IStandaloneCodeEditor
  ) {
    pasteListenerRef.current?.dispose();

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
          MIN_INSERTED_LINES
        ) {
          return;
        }

        // Respect the insertion assistance cooldown.

        if (
          Date.now() < insertionCooldownRef.current
        ) {
          return;
        }

        const fullCode = model.getValue();

        // Preserve existing tutoring and debugging.

        setPendingInsertion({
          insertedCode,
          fullCode,
        });

        setInsertionDeferred(false);
      }
    );
  }

  // --------------------------------------------------
  // Accept insertion check
  // --------------------------------------------------

  async function acceptInsertionCheck() {
    if (
      !pendingInsertion ||
      assistanceBusyRef.current
    ) {
      return;
    }

    const insertion = pendingInsertion;

    invalidateAIRequests();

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

    try {
      const question =
        await generateInsertionQuestion(
          insertion.insertedCode,
          insertion.fullCode
        );

      if (
        version !== requestVersionRef.current
      ) {
        return;
      }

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

  // --------------------------------------------------
  // Skip or defer insertion check
  // --------------------------------------------------

  function declineInsertionCheck() {
    startInsertionCooldown();

    setPendingInsertion(null);
    setInsertionDeferred(false);
  }

  function deferInsertionCheck() {
    setInsertionDeferred(true);
  }

  function restoreInsertionCheck() {
    setInsertionDeferred(false);
  }

  // --------------------------------------------------
  // Evaluate student understanding
  // --------------------------------------------------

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

  // --------------------------------------------------
  // Continue tutoring
  // --------------------------------------------------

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

  // --------------------------------------------------
  // Skip, defer, and resume tutoring
  // --------------------------------------------------

  function skipTutoring() {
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

  // --------------------------------------------------
  // Derived UI state
  // --------------------------------------------------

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

  // --------------------------------------------------
  // UI
  // --------------------------------------------------

  return (
    <div className="app">
      <header>
        <h2>Concept-Aware Programming Support</h2>
      </header>

      <main>
        {/* Python editor */}

        <section className="editor-panel">
          <h3>main.py</h3>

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
            }}
            options={{
              minimap: { enabled: false },
              fontSize: 14,
              automaticLayout: true,
            }}
          />

          <div className="execution-controls">
            <button
              onClick={runCode}
              disabled={isRunning}
            >
              {isRunning
                ? "Running..."
                : "Run Code"}
            </button>

            <button
              className="stop-button"
              onClick={stopCode}
              disabled={!isRunning}
            >
              Stop Code
            </button>
          </div>

          <h3>Output</h3>

          <pre>{output}</pre>
        </section>

        {/* AI Concept Coach */}

        <section className="ai-panel">
          <h3>AI Concept Coach</h3>

          <div className="coach-status">
            <span className="coach-status-dot" />

            <span>
              You can continue coding at any time.
            </span>
          </div>

          {/* Idle state */}

          {!hasAssistance && (
            <p>
              Continue working on your Python code.
              Optional assistance will appear when
              repeated errors or substantial code
              insertions are detected.
            </p>
          )}

          {/* Pending debugging assistance */}

          {pendingDebug && !debugDeferred && (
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
                <strong>
                  Saved Debugging Hint
                </strong>

                <p>
                  {pendingDebug.errorType}
                </p>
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
            <div className="nonblocking-loading">
              <p>
                Preparing your debugging hint...
              </p>

              <small>
                You can continue editing and
                running your code.
              </small>
            </div>
          )}

          {/* --------------------------------------
              Part 13: Improved debugging hints
          -------------------------------------- */}

          {analysis && (
            <div className="coach-content debugging-hint">

              {/* Header and confidence */}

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

              {/* Concise explanation */}

              <p className="debugging-explanation">
                {analysis.explanation}
              </p>

              {/* Underlying programming concept */}

              <div className="concept-tag">
                <span>Concept:</span>

                <strong>
                  {analysis.concept}
                </strong>
              </div>

              {/* Earlier code snapshot */}

              {tutoringCodeRef.current !== code && (
                <p className="snapshot-note">
                  This hint refers to an earlier
                  version of your code.
                </p>
              )}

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
                      <strong>
                        Key takeaway
                      </strong>

                      <p>
                        {
                          analysis.workedExample
                            .takeaway
                        }
                      </p>
                    </div>
                  </div>
                </details>
              )}

              {/* Guiding question */}

              <div className="guiding-question">
                <strong>
                  Think About This
                </strong>

                <p>
                  {analysis.guidingQuestion}
                </p>
              </div>

              {/* AI transparency */}

              <details className="debugging-transparency">
                <summary>
                  Why was this hint suggested?
                </summary>

                <div className="transparency-content">

                  <h5>
                    Why assistance appeared
                  </h5>

                  <p>
                    The system detected repeated
                    related Python errors, and
                    you chose to view a
                    debugging hint.
                  </p>

                  <h5>
                    Evidence from your code
                  </h5>

                  <p>
                    {analysis.reasoning}
                  </p>

                  <h5>
                    AI confidence
                  </h5>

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
                      <h5>
                        Alternative explanation
                      </h5>

                      <p>
                        {
                          analysis
                            .alternativeExplanation
                        }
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

              {/* Optional understanding check */}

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

          {pendingInsertion &&
            !insertionDeferred && (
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
                    {MIN_INSERTED_LINES} nonempty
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
            <div className="nonblocking-loading">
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
                    Question {questionCount} of{" "}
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

          {/* Active tutoring session */}

          {tutoringSource &&
            !tutoringDeferred && (
              <div className="coach-content">
                {tutoringStatus === "active" && (
                  <>
                    <p className="question-progress">
                      Question {questionCount} of{" "}
                      {MAX_QUESTIONS}
                    </p>

                    {tutoringCodeRef.current !== code && (
                      <p className="snapshot-note">
                        This question refers to
                        the earlier code used
                        to start this check.
                      </p>
                    )}

                    <div className="coach-question">
                      <strong>
                        Understanding Check:
                      </strong>

                      <p>
                        {currentQuestion}
                      </p>
                    </div>

                    <textarea
                      rows={4}
                      placeholder="Explain your understanding..."
                      value={studentAnswer}
                      onChange={(e) =>
                        setStudentAnswer(
                          e.target.value
                        )
                      }
                      disabled={
                        isEvaluating ||
                        evaluation !== null
                      }
                    />

                    <div className="insertion-actions">
                      <button
                        onClick={checkUnderstanding}
                        disabled={
                          isEvaluating ||
                          !studentAnswer.trim() ||
                          evaluation !== null
                        }
                      >
                        {isEvaluating
                          ? "Evaluating..."
                          : "Check Understanding"}
                      </button>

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

                    {evaluation && (
                      <div
                        className={`coach-hint ${evaluation.understanding}`}
                      >
                        <strong>
                          Understanding:{" "}
                          {evaluation.understanding}
                        </strong>

                        <p>
                          {evaluation.feedback}
                        </p>

                        {evaluation.hint && (
                          <>
                            <strong>
                              Hint:
                            </strong>

                            <p>
                              {evaluation.hint}
                            </p>
                          </>
                        )}

                        {evaluation.followUpQuestion &&
                          questionCount <
                            MAX_QUESTIONS && (
                            <button
                              onClick={continueTutoring}
                            >
                              Try Another Question
                            </button>
                        )}
                      </div>
                    )}
                  </>
                )}

                {/* Correct understanding */}

                {tutoringStatus === "understood" && (
                  <div className="tutoring-complete">
                    <h4>
                      Understanding Demonstrated!
                    </h4>

                    <p>
                      You've demonstrated
                      understanding of this concept.
                    </p>

                    {evaluation && (
                      <p>
                        {evaluation.feedback}
                      </p>
                    )}

                    <button
                      onClick={closeTutoring}
                    >
                      Continue Coding
                    </button>
                  </div>
                )}

                {/* Skipped tutoring */}

                {tutoringStatus === "skipped" && (
                  <div className="tutoring-complete">
                    <h4>
                      Tutoring Skipped
                    </h4>

                    <p>
                      You can continue coding.
                      This understanding check
                      was not completed.
                    </p>

                    <button
                      onClick={closeTutoring}
                    >
                      Continue Coding
                    </button>
                  </div>
                )}

                {/* Additional practice */}

                {tutoringStatus === "needs-practice" && (
                  <div className="tutoring-needs-practice">
                    <h4>
                      Let's Keep Practicing!
                    </h4>

                    <p>
                      You've reached the end
                      of this understanding check.
                      You can revisit this concept
                      later.
                    </p>

                    {evaluation && (
                      <>
                        <strong>
                          Final Feedback:
                        </strong>

                        <p>
                          {evaluation.feedback}
                        </p>

                        {evaluation.hint && (
                          <>
                            <strong>
                              Conceptual Hint:
                            </strong>

                            <p>
                              {evaluation.hint}
                            </p>
                          </>
                        )}
                      </>
                    )}

                    <button
                      onClick={closeTutoring}
                    >
                      Continue Coding
                    </button>
                  </div>
                )}
              </div>
            )}

          {/* Error messages */}

          {error && (
            <div className="assistance-error">
              <p role="alert">
                {error}
              </p>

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
    </div>
  );
}

export default App;
