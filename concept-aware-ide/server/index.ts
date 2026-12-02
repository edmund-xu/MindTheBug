import "dotenv/config";
import express from "express";
import cors from "cors";
import OpenAI from "openai";

import {
  misconceptionPrompt,
  evaluationPrompt,
  insertionUnderstandingPrompt,
  hintPrompt,
} from "./prompts";

const app = express();
const PORT = 3001;

// Provider selection. With OPENAI_API_KEY set, OpenAI is
// used. Without it, the server falls back to a free local
// model served by Ollama's OpenAI-compatible endpoint.
// LLM_BASE_URL / LLM_MODEL override either default.

const usingOpenAI = Boolean(process.env.OPENAI_API_KEY);

const LLM_BASE_URL =
  process.env.LLM_BASE_URL ??
  (usingOpenAI ? undefined : "http://localhost:11434/v1");

const LLM_MODEL =
  process.env.LLM_MODEL ??
  (usingOpenAI ? "gpt-4.1-mini" : "gemma4:e4b");

const client = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY ?? "ollama",
  baseURL: LLM_BASE_URL,
});

app.use(cors());
app.use(express.json({ limit: "100kb" }));

type Confidence = "high" | "medium" | "low";

// --------------------------------------------------
// Validation helpers
// --------------------------------------------------

function isNonEmptyString(
  value: unknown
): value is string {
  return (
    typeof value === "string" &&
    value.trim().length > 0
  );
}

function isValidString(
  value: unknown,
  maxLength: number
): value is string {
  return (
    isNonEmptyString(value) &&
    value.length <= maxLength
  );
}

// --------------------------------------------------
// OpenAI helper
// --------------------------------------------------

async function askAI(
  systemPrompt: string,
  payload: unknown
): Promise<Record<string, unknown>> {
  const response =
    await client.chat.completions.create({
      model: LLM_MODEL,

      messages: [
        {
          role: "system",
          content: systemPrompt,
        },
        {
          role: "user",
          content: JSON.stringify(payload),
        },
      ],

      response_format: {
        type: "json_object",
      },

      temperature: 0.3,

      // Local Gemma otherwise spends ~2-20 s on hidden
      // reasoning before answering; the tutor's tasks
      // are short, so latency matters more (ASN-03
      // target: a hint within 3 s).
      ...(usingOpenAI
        ? {}
        : ({ reasoning_effort: "none" } as Record<
            string,
            unknown
          >)),
    });

  const content =
    response.choices[0]?.message?.content;

  if (!content) {
    throw new Error("Empty AI response");
  }

  const parsed: unknown = JSON.parse(content);

  if (
    typeof parsed !== "object" ||
    parsed === null ||
    Array.isArray(parsed)
  ) {
    throw new Error("Invalid AI JSON response");
  }

  return parsed as Record<string, unknown>;
}

function sendServerError(
  res: express.Response,
  error: unknown,
  message: string
) {
  console.error(message, error);

  res.status(500).json({
    error: message,
  });
}

// --------------------------------------------------
// Health check
// --------------------------------------------------

app.get("/api/health", (_req, res) => {
  res.json({
    status: "ok",
    service: "Concept-Aware Programming Support",
    model: LLM_MODEL,
    provider: usingOpenAI ? "openai" : "local",
  });
});

// --------------------------------------------------
// Debugging analysis
// --------------------------------------------------

app.post("/api/analyze", async (req, res) => {
  try {
    const { code, output } = req.body ?? {};

    if (
      !isValidString(code, 20000) ||
      !isValidString(output, 20000)
    ) {
      res.status(400).json({
        error:
          "Valid code and execution output are required",
      });

      return;
    }

    const result = await askAI(
      misconceptionPrompt,
      {
        code,
        output,
      }
    );

    if (
      !isNonEmptyString(result.title) ||
      !isNonEmptyString(result.explanation) ||
      !isNonEmptyString(result.concept) ||
      !isNonEmptyString(result.guidingQuestion) ||
      !isNonEmptyString(result.question)
    ) {
      throw new Error(
        "Invalid misconception response"
      );
    }

    const confidence: Confidence =
      result.confidence === "high" ||
      result.confidence === "medium" ||
      result.confidence === "low"
        ? result.confidence
        : "low";

    const reasoning =
      typeof result.reasoning === "string"
        ? result.reasoning
        : "The suggestion is based on the code and execution error.";

    const alternativeExplanation =
      typeof result.alternativeExplanation === "string"
        ? result.alternativeExplanation
        : null;

    let workedExample: {
      code: string;
      steps: string[];
      takeaway: string;
    } | null = null;

    if (
      typeof result.workedExample === "object" &&
      result.workedExample !== null &&
      !Array.isArray(result.workedExample)
    ) {
      const example =
        result.workedExample as Record<
          string,
          unknown
        >;

      const steps = Array.isArray(example.steps)
        ? example.steps
            .filter(isNonEmptyString)
            .slice(0, 5)
        : [];

      if (
        isNonEmptyString(example.code) &&
        steps.length >= 2 &&
        isNonEmptyString(example.takeaway)
      ) {
        workedExample = {
          code: example.code,
          steps,
          takeaway: example.takeaway,
        };
      }
    }

    res.json({
      title: result.title,
      explanation: result.explanation,
      concept: result.concept,
      workedExample,
      guidingQuestion: result.guidingQuestion,
      question: result.question,
      confidence,
      reasoning,
      alternativeExplanation,
    });
  } catch (error) {
    sendServerError(
      res,
      error,
      "Failed to analyze Python code"
    );
  }
});

// --------------------------------------------------
// Understanding evaluation
// --------------------------------------------------

app.post("/api/evaluate", async (req, res) => {
  try {
    const { code, question, answer } =
      req.body ?? {};

    if (
      !isValidString(code, 50000) ||
      !isValidString(question, 5000) ||
      !isValidString(answer, 10000)
    ) {
      res.status(400).json({
        error:
          "Valid code, question, and answer are required",
      });

      return;
    }

    const result = await askAI(
      evaluationPrompt,
      {
        code,
        question,
        answer,
      }
    );

    const understanding = result.understanding;

    if (
      understanding !== "correct" &&
      understanding !== "partial" &&
      understanding !== "incorrect"
    ) {
      throw new Error(
        "Invalid understanding classification"
      );
    }

    if (!isNonEmptyString(result.feedback)) {
      throw new Error(
        "Invalid evaluation feedback"
      );
    }

    const whatYouUnderstood =
      isNonEmptyString(result.whatYouUnderstood)
        ? result.whatYouUnderstood
        : null;

    const whatToImprove =
      isNonEmptyString(result.whatToImprove)
        ? result.whatToImprove
        : null;

    const hint =
      typeof result.hint === "string"
        ? result.hint
        : "";

    const followUpQuestion =
      isNonEmptyString(result.followUpQuestion)
        ? result.followUpQuestion
        : null;

    if (understanding === "correct") {
      res.json({
        understanding,
        feedback: result.feedback,
        whatYouUnderstood:
          whatYouUnderstood ?? result.feedback,
        whatToImprove: null,
        hint: "",
        followUpQuestion: null,
      });

      return;
    }

    if (
      !whatToImprove ||
      !hint.trim() ||
      !followUpQuestion
    ) {
      throw new Error(
        "Incomplete adaptive evaluation response"
      );
    }

    res.json({
      understanding,
      feedback: result.feedback,
      whatYouUnderstood,
      whatToImprove,
      hint,
      followUpQuestion,
    });
  } catch (error) {
    sendServerError(
      res,
      error,
      "Failed to evaluate student understanding"
    );
  }
});

// --------------------------------------------------
// Code insertion understanding question
// --------------------------------------------------

app.post(
  "/api/insertion-question",
  async (req, res) => {
    try {
      const { insertedCode, fullCode } =
        req.body ?? {};

      if (
        !isValidString(insertedCode, 20000) ||
        !isValidString(fullCode, 50000)
      ) {
        res.status(400).json({
          error:
            "Valid inserted code and full code are required",
        });

        return;
      }

      const result = await askAI(
        insertionUnderstandingPrompt,
        {
          insertedCode,
          fullCode,
        }
      );

      if (!isNonEmptyString(result.question)) {
        throw new Error(
          "Invalid insertion question response"
        );
      }

      res.json({
        question: result.question,
        concept: isNonEmptyString(result.concept)
          ? result.concept.slice(0, 40)
          : null,
      });
    } catch (error) {
      sendServerError(
        res,
        error,
        "Failed to generate insertion understanding question"
      );
    }
  }
);

// --------------------------------------------------
// Optional conceptual hint
// --------------------------------------------------

app.post("/api/hint", async (req, res) => {
  try {
    const { code, question } = req.body ?? {};

    if (
      !isValidString(code, 20000) ||
      !isValidString(question, 2000)
    ) {
      res.status(400).json({
        error:
          "Valid code and question are required",
      });

      return;
    }

    const result = await askAI(
      hintPrompt,
      {
        code,
        question,
      }
    );

    if (!isNonEmptyString(result.hint)) {
      throw new Error("Invalid hint response");
    }

    res.json({
      hint: result.hint,
    });
  } catch (error) {
    sendServerError(
      res,
      error,
      "Failed to generate conceptual hint"
    );
  }
});

// --------------------------------------------------
// Start server
// --------------------------------------------------

app.listen(PORT, () => {
  console.log(
    `Concept-Aware IDE API running at http://localhost:${PORT}` +
      ` (model: ${LLM_MODEL}, ${usingOpenAI ? "OpenAI" : "local via Ollama"})`
  );
});
