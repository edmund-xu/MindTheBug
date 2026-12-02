export type WorkedExample = {
  code: string;
  steps: string[];
  takeaway: string;
};

export type AIAnalysis = {
  title: string;
  explanation: string;
  concept: string;
  workedExample: WorkedExample | null;
  guidingQuestion: string;
  question: string;
  confidence: "high" | "medium" | "low";
  reasoning: string;
  alternativeExplanation: string | null;
};

export type AIEvaluation = {
  understanding:
    | "correct"
    | "partial"
    | "incorrect";

  feedback: string;

  whatYouUnderstood: string | null;

  whatToImprove: string | null;

  hint: string;

  followUpQuestion: string | null;
};

// --------------------------------------------------
// Shared API request helper
// --------------------------------------------------

async function postJSON<T>(
  endpoint: string,
  payload: unknown
): Promise<T> {
  const response = await fetch(endpoint, {
    method: "POST",

    headers: {
      "Content-Type": "application/json",
    },

    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    let message =
      `Request failed (${response.status})`;

    try {
      const data: { error?: string } =
        await response.json();

      if (data.error) {
        message = data.error;
      }
    } catch {
      // Preserve the default error message.
    }

    throw new Error(message);
  }

  return (await response.json()) as T;
}

// --------------------------------------------------
// Analyze Python errors
// --------------------------------------------------

export async function analyzeCode(
  code: string,
  output: string
): Promise<AIAnalysis> {
  return postJSON<AIAnalysis>(
    "/api/analyze",
    {
      code,
      output,
    }
  );
}

// --------------------------------------------------
// Evaluate student understanding
// --------------------------------------------------

export async function evaluateAnswer(
  code: string,
  question: string,
  answer: string
): Promise<AIEvaluation> {
  return postJSON<AIEvaluation>(
    "/api/evaluate",
    {
      code,
      question,
      answer,
    }
  );
}

// --------------------------------------------------
// Generate code insertion question
// --------------------------------------------------

export async function generateInsertionQuestion(
  insertedCode: string,
  fullCode: string
): Promise<{ question: string; concept: string | null }> {
  const result = await postJSON<{
    question: string;
    concept?: string | null;
  }>(
    "/api/insertion-question",
    {
      insertedCode,
      fullCode,
    }
  );

  if (
    typeof result.question !== "string" ||
    !result.question.trim()
  ) {
    throw new Error(
      "Invalid question response"
    );
  }

  return {
    question: result.question,
    concept:
      typeof result.concept === "string" &&
      result.concept.trim()
        ? result.concept.trim().slice(0, 40)
        : null,
  };
}

// --------------------------------------------------
// Request optional conceptual hint
// --------------------------------------------------

export async function requestHint(
  code: string,
  question: string
): Promise<string> {
  const result = await postJSON<{
    hint: string;
  }>(
    "/api/hint",
    {
      code,
      question,
    }
  );

  if (
    typeof result.hint !== "string" ||
    !result.hint.trim()
  ) {
    throw new Error("Invalid hint response");
  }

  return result.hint;
}
