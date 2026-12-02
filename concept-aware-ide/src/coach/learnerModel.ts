// ==================================================
// Open learner model
//
// A small, rule-based estimate of what the student
// already understands, built only from what they did in
// this browser. The student can see every rule's effect
// and override it. It decides how readily the coach
// offers help, never whether the student may get help.
// ==================================================

export type ConceptLevel = "new" | "learning" | "solid";

export type EvidenceKind =
  | "error"
  | "fixed-alone"
  | "fixed-with-help"
  | "check-correct"
  | "check-partial"
  | "check-incorrect"
  | "skipped"
  | "self-report";

export type Evidence = {
  at: number;
  kind: EvidenceKind;
};

export type ConceptState = {
  id: string;
  label: string;
  evidence: Evidence[];
  skips: number;
  quiet: boolean;
  selfReported: boolean;
};

export type LearnerModel = Record<string, ConceptState>;

// Points each kind of evidence adds toward "solid".
const EVIDENCE_POINTS: Record<EvidenceKind, number> = {
  error: 0,
  "fixed-alone": 1,
  "fixed-with-help": 0,
  "check-correct": 2,
  "check-partial": 0,
  "check-incorrect": -1,
  skipped: 0,
  "self-report": 2,
};

export const SOLID_AT = 2;
export const QUIET_AFTER_SKIPS = 2;

export const DEFAULT_REPEAT_THRESHOLD = 2;
export const SOLID_REPEAT_THRESHOLD = 4;

export const DEFAULT_PASTE_LINES = 5;
export const SOLID_PASTE_LINES = 12;

export const PASTE_CONCEPT = {
  id: "pasted-code",
  label: "Checks on pasted code",
};

// --------------------------------------------------
// Concepts behind common Python errors
// --------------------------------------------------

const ERROR_CONCEPTS: Record<string, string> = {
  IndexError: "List indexing",
  KeyError: "Dictionary keys",
  TypeError: "Data types",
  ValueError: "Type conversion",
  NameError: "Variable names",
  UnboundLocalError: "Variable scope",
  ZeroDivisionError: "Division by zero",
  AttributeError: "Methods and attributes",
  RecursionError: "Recursion",
  SyntaxError: "Python syntax",
  IndentationError: "Indentation",
};

export function conceptForError(errorType: string) {
  const label = ERROR_CONCEPTS[errorType] ?? errorType;

  return { id: `error:${errorType}`, label };
}

// --------------------------------------------------
// Derived values
// --------------------------------------------------

export function scoreOf(state: ConceptState) {
  return state.evidence.reduce(
    (sum, item) => sum + EVIDENCE_POINTS[item.kind],
    0
  );
}

export function levelOf(
  state: ConceptState | undefined
): ConceptLevel {
  if (!state) {
    return "new";
  }

  if (state.selfReported || scoreOf(state) >= SOLID_AT) {
    return "solid";
  }

  return state.evidence.length > 0 ? "learning" : "new";
}

export function repeatThresholdFor(
  state: ConceptState | undefined
) {
  return levelOf(state) === "solid"
    ? SOLID_REPEAT_THRESHOLD
    : DEFAULT_REPEAT_THRESHOLD;
}

export function pasteLinesFor(
  state: ConceptState | undefined
) {
  return levelOf(state) === "solid"
    ? SOLID_PASTE_LINES
    : DEFAULT_PASTE_LINES;
}

const EVIDENCE_TEXT: Record<EvidenceKind, [string, string]> = {
  error: ["hit this error", "hit this error"],
  "fixed-alone": ["fixed it on your own", "fixed it on your own"],
  "fixed-with-help": ["fixed it after a hint", "fixed it after hints"],
  "check-correct": ["answered a check correctly", "answered checks correctly"],
  "check-partial": ["gave a partly right answer", "gave partly right answers"],
  "check-incorrect": ["missed a check question", "missed check questions"],
  skipped: ["skipped help", "skipped help"],
  "self-report": ["told the coach you know this", "told the coach you know this"],
};

export function describeEvidence(state: ConceptState) {
  const counts = new Map<EvidenceKind, number>();

  for (const item of state.evidence) {
    counts.set(item.kind, (counts.get(item.kind) ?? 0) + 1);
  }

  return [...counts.entries()].map(([kind, count]) => {
    const [one, many] = EVIDENCE_TEXT[kind];

    return count > 1 && kind !== "self-report"
      ? `${many} ×${count}`
      : one;
  });
}

// --------------------------------------------------
// Updates (pure: each returns a new model)
// --------------------------------------------------

function ensure(
  model: LearnerModel,
  id: string,
  label: string
): ConceptState {
  return (
    model[id] ?? {
      id,
      label,
      evidence: [],
      skips: 0,
      quiet: false,
      selfReported: false,
    }
  );
}

export function addEvidence(
  model: LearnerModel,
  concept: { id: string; label: string },
  kind: EvidenceKind
): LearnerModel {
  const current = ensure(model, concept.id, concept.label);

  const skips =
    kind === "skipped" ? current.skips + 1 : current.skips;

  const next: ConceptState = {
    ...current,
    evidence: [
      ...current.evidence,
      { at: Date.now(), kind },
    ].slice(-30),
    skips,
    quiet: current.quiet || skips >= QUIET_AFTER_SKIPS,
    selfReported:
      current.selfReported || kind === "self-report",
  };

  return { ...model, [concept.id]: next };
}

export function setQuiet(
  model: LearnerModel,
  id: string,
  quiet: boolean
): LearnerModel {
  const current = model[id];

  if (!current) {
    return model;
  }

  return {
    ...model,
    [id]: {
      ...current,
      quiet,
      skips: quiet ? current.skips : 0,
    },
  };
}

export function forgetConcept(
  model: LearnerModel,
  id: string
): LearnerModel {
  const next = { ...model };

  delete next[id];

  return next;
}

// --------------------------------------------------
// Persistence (this browser only; failures are ignored)
// --------------------------------------------------

const STORAGE_KEY = "mindthebug.learnerModel.v1";

export function loadModel(): LearnerModel {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : {};

    return parsed && typeof parsed === "object"
      ? (parsed as LearnerModel)
      : {};
  } catch {
    return {};
  }
}

export function saveModel(model: LearnerModel) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(model));
  } catch {
    // Storage can be unavailable (private mode). The model
    // still works for this session.
  }
}
