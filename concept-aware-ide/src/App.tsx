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

// ==================================================
// Configuration
// ==================================================

const starterCode = `numbers = [10, 20, 30]

for i in range(3):
    print(numbers[i + 1])
`;

const MAX_QUESTIONS = 3;
const MIN_INSERTED_LINES = 5;
const REPEATED_ERROR_THRESHOLD = 2;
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

      updatePendingDebug(null);

      if (
        activeDebugSignatureRef.current &&
        activeDebugSignatureRef.current !== signature
      ) {
        clearActiveDebugAssistance();
      }
    }

    const history = errorHistoryRef.current;

    if (
      history.count < REPEATED_ERROR_THRESHOLD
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

  // ==================================================
  // Part 12: Assistance timing and user control
  // ==================================================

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

        if (
          Date.now() < insertionCooldownRef.current
        ) {
          return;
        }

        const fullCode = model.getValue();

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
      </footer>

    </div>
  );
}

export default App;
