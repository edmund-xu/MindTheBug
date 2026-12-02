import {
  describeEvidence,
  levelOf,
  QUIET_AFTER_SKIPS,
  SOLID_REPEAT_THRESHOLD,
} from "../coach/learnerModel";

import type { LearnerModel } from "../coach/learnerModel";

const LEVEL_LABELS = {
  new: "New",
  learning: "Learning",
  solid: "Solid",
};

// "What the coach thinks you know": every belief the
// coach holds is visible, explained, and correctable.

export default function LearnerPanel({
  model,
  onIKnowThis,
  onUnmute,
  onForget,
  onReset,
}: {
  model: LearnerModel;
  onIKnowThis: (id: string) => void;
  onUnmute: (id: string) => void;
  onForget: (id: string) => void;
  onReset: () => void;
}) {
  const concepts = Object.values(model).sort(
    (a, b) =>
      (b.evidence.at(-1)?.at ?? 0) - (a.evidence.at(-1)?.at ?? 0)
  );

  return (
    <details className="learner-panel" open>
      <summary>
        <span>What the coach thinks you know</span>
        <span className="learner-count">{concepts.length}</span>
      </summary>

      {concepts.length === 0 ? (
        <p className="learner-empty">
          Nothing yet. As you run code and answer checks,
          the coach notes what you seem to know, so it can
          step back where you don't need it.
        </p>
      ) : (
        <ul className="learner-list">
          {concepts.map((concept) => {
            const level = levelOf(concept);

            return (
              <li key={concept.id} className="learner-item">
                <div className="learner-row">
                  <strong>{concept.label}</strong>

                  <span className={`learner-level ${level}`}>
                    {LEVEL_LABELS[level]}
                  </span>

                  {concept.quiet && (
                    <span className="learner-quiet">
                      Muted
                    </span>
                  )}
                </div>

                <p className="learner-evidence">
                  You {describeEvidence(concept).join(" · ")}.
                </p>

                {level === "solid" && !concept.id.startsWith("pasted") && (
                  <p className="learner-effect">
                    Effect: hints wait for{" "}
                    {SOLID_REPEAT_THRESHOLD} repeats of this error
                    instead of 2.
                  </p>
                )}

                {concept.quiet && (
                  <p className="learner-effect">
                    Effect: you skipped this help{" "}
                    {concept.skips >= QUIET_AFTER_SKIPS
                      ? `${concept.skips} times`
                      : "before"}
                    , so offers stay folded until you open
                    them.
                  </p>
                )}

                <div className="learner-actions">
                  {level !== "solid" && (
                    <button
                      className="skip-button"
                      onClick={() => onIKnowThis(concept.id)}
                    >
                      I know this
                    </button>
                  )}

                  {concept.quiet && (
                    <button
                      className="skip-button"
                      onClick={() => onUnmute(concept.id)}
                    >
                      Unmute
                    </button>
                  )}

                  <button
                    className="skip-button"
                    onClick={() => onForget(concept.id)}
                  >
                    Forget
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="learner-footer">
        <span>
          Kept only in this browser. Rules, not AI.
        </span>

        {concepts.length > 0 && (
          <button className="skip-button" onClick={onReset}>
            Reset
          </button>
        )}
      </div>
    </details>
  );
}
