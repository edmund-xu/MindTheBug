// Builds MindTheBug_Final.pptx — 15-minute UIST-style talk + backup slides.
// Run from this folder:  node build_deck.js

const path = require("path");
const fs = require("fs");
const pptxgen = require("pptxgenjs");
const React = require("react");
const ReactDOMServer = require("react-dom/server");
const sharp = require("sharp");
const fa = require("react-icons/fa6");

// Optional: writes THEME's colours into the deck's theme part so scheme colours
// resolve correctly. Point PPTX_APPLY_THEME at an apply_theme.js to enable it;
// without it the deck still builds, but scheme colours fall back to Office's.
let applyTheme = null;
if (process.env.PPTX_APPLY_THEME) {
  ({ applyTheme } = require(process.env.PPTX_APPLY_THEME));
}

const A = (f) => path.join(__dirname, "assets", f);
const V = (f) => path.join(__dirname, "video", "out", f);
const OUT = path.join(__dirname, "MindTheBug_Final.pptx");

// ---------------------------------------------------------------- theme
// The product's own palette: navy ink, coach blue, bug red, pass green.
const THEME = {
  name: "Mind the Bug",
  headFontFace: "Calibri",
  bodyFontFace: "Calibri",
  colors: {
    dk1: "0F172A", lt1: "FFFFFF", dk2: "334155", lt2: "F1F5F9",
    accent1: "2563EB", accent2: "EF4444", accent3: "16A34A",
    accent4: "D97706", accent5: "7C3AED", accent6: "64748B",
    hlink: "2563EB", folHlink: "7C3AED",
  },
};
const HEX = THEME.colors;
const MONO = "Courier New";

const pres = new pptxgen();
pres.layout = "LAYOUT_16x9"; // 10 × 5.625 in
pres.author = "Mind the Bug team";
pres.title = "Mind the Bug: AI help that waits for you, and shows its work";
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
const C = pres.SchemeColor;

// ---------------------------------------------------------------- icons
async function icon(Comp, color, size = 256) {
  const svg = ReactDOMServer.renderToStaticMarkup(
    React.createElement(Comp, { color: "#" + color, size: String(size) })
  );
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  return "image/png;base64," + png.toString("base64");
}
const b64 = (file) => "image/png;base64," + fs.readFileSync(file).toString("base64");

// ---------------------------------------------------------------- layouts
pres.defineSlideMaster({
  title: "DARK",
  background: { color: HEX.dk1 },
  objects: [],
  slideNumber: { x: 9.25, y: 5.2, w: 0.5, h: 0.25, color: "94A3B8", fontSize: 10, align: "right" },
});

pres.defineSlideMaster({
  title: "CONTENT",
  background: { color: HEX.lt1 },
  objects: [
    { text: { text: "Mind the Bug · CSCI 599", options: { x: 0.5, y: 5.22, w: 4, h: 0.25, fontSize: 10, color: "94A3B8", margin: 0 } } },
    { placeholder: { options: { name: "kicker", type: "body", x: 0.82, y: 0.3, w: 7.5, h: 0.28, fontSize: 11, bold: true, color: C.accent1, charSpacing: 1, margin: 0 }, text: "" } },
    { placeholder: { options: { name: "title", type: "title", x: 0.5, y: 0.6, w: 9, h: 0.75, fontSize: 28, bold: true, color: C.text1, valign: "top", margin: 0 }, text: "" } },
  ],
  slideNumber: { x: 9.25, y: 5.2, w: 0.5, h: 0.25, color: "94A3B8", fontSize: 10, align: "right" },
});

// Motif: the trace panel's step row — grey ticks ending in the red step.
function ticks(slide, x, y, n = 5, size = 0.085, gap = 0.035, dark = false) {
  for (let i = 0; i < n; i += 1) {
    const last = i === n - 1;
    slide.addShape(pres.shapes.ROUNDED_RECTANGLE, {
      x: x + i * (size + gap), y, w: size, h: size, rectRadius: 0.015,
      fill: { color: last ? C.accent2 : dark ? "334155" : "CBD5E1" },
      line: { color: last ? C.accent2 : dark ? "334155" : "CBD5E1", width: 0.5 },
      objectName: `tick-${i}`,
    });
  }
}

function content(section, kicker, title) {
  const s = pres.addSlide({ masterName: "CONTENT", sectionTitle: section });
  ticks(s, 0.5, 0.395, 2, 0.085, 0.035);
  s.addText(kicker.toUpperCase(), { placeholder: "kicker" });
  s.addText(title, { placeholder: "title" });
  return s;
}

function text(slide, t, o) {
  slide.addText(t, { isTextBox: true, margin: 0, color: C.text1, fontSize: 14, valign: "top", ...o });
}

function card(slide, x, y, w, h, fill = C.background2, name = "card") {
  slide.addShape(pres.shapes.ROUNDED_RECTANGLE, {
    x, y, w, h, rectRadius: 0.08, fill: { color: fill }, line: { color: fill, width: 0.5 }, objectName: name,
  });
}

function stat(slide, x, y, w, big, label, color = C.text1, bigSize = 40) {
  text(slide, big, { x, y, w, h: 0.62, fontSize: bigSize, bold: true, color });
  text(slide, label, { x, y: y + 0.64, w, h: 0.62, fontSize: 12, color: C.text2 });
}

function video(slide, file, poster, x, y, w, h, name) {
  slide.addMedia({ type: "video", path: file, x, y, w, h, cover: b64(poster), objectName: name });
}

(async () => {
  const I = {
    bug: await icon(fa.FaBug, HEX.accent2),
    code: await icon(fa.FaCode, HEX.accent1),
    hand: await icon(fa.FaHand, HEX.accent3),
    clock: await icon(fa.FaClock, HEX.accent1),
    eye: await icon(fa.FaEye, HEX.accent1),
    brain: await icon(fa.FaBrain, HEX.accent5),
  };

  // ============================================================ 1 · TEASER
  pres.addSection({ title: "Opening" });
  {
    const s = pres.addSlide({ masterName: "DARK", sectionTitle: "Opening" });
    video(s, V("teaser.mp4"), A("poster_teaser.png"), 0, 0, 10, 5.625, "teaser-video");
    s.addNotes(
      "SPEAKER: Vaishnavi (suggested) · 0:15\n" +
      "Click to play the 12-second teaser. Say nothing while it plays; let it land.\n" +
      "When it ends: \"That's Mind the Bug: AI help that waits for you, and shows its work.\" Advance."
    );
  }

  // ============================================================ 2 · TITLE
  {
    const s = pres.addSlide({ masterName: "DARK", sectionTitle: "Opening" });
    ticks(s, 0.6, 1.35, 8, 0.16, 0.06, true);
    text(s, "Mind the Bug", { x: 0.6, y: 1.65, w: 8.8, h: 0.95, fontSize: 54, bold: true, color: C.background1 });
    s.addText(
      [
        { text: "AI help that ", options: { color: "CBD5E1" } },
        { text: "waits for you", options: { color: "93C5FD", bold: true } },
        { text: ", and ", options: { color: "CBD5E1" } },
        { text: "shows its work", options: { color: "86EFAC", bold: true } },
      ],
      { isTextBox: true, x: 0.6, y: 2.6, w: 8.8, h: 0.5, fontSize: 24, margin: 0 }
    );
    text(s, "Concept-aware programming support for CS1 students using AI assistants", { x: 0.6, y: 3.15, w: 8.8, h: 0.35, fontSize: 15, color: "94A3B8" });
    text(s, "Edmund Xu · Sukanya Sanjay Nadagadalli · Omkar Shinde · Vaishnavi Padiya · Hiten Raju", { x: 0.6, y: 4.35, w: 8.8, h: 0.3, fontSize: 13, color: "CBD5E1" });
    text(s, "CSCI 599 · Intelligent User Interactions · Final presentation", { x: 0.6, y: 4.68, w: 8.8, h: 0.3, fontSize: 11, color: "64748B" });
    s.addNotes(
      "SPEAKER: Vaishnavi · 0:20\n" +
      "\"We're Mind the Bug. Our system helps beginner programmers who use ChatGPT actually understand their code, " +
      "without taking control away from them. I'll start with why that matters.\""
    );
  }

  // ============================================================ 3 · MOTIVATION
  pres.addSection({ title: "Problem" });
  {
    const s = content("Problem", "Motivation · who is affected", "The output was right. The understanding wasn't");
    // Scenario card: the real Task 2 moment.
    card(s, 0.5, 1.5, 4.55, 3.5, HEX.dk1, "scenario-card");
    text(s, "IN OUR STUDY · TASK 2", { x: 0.75, y: 1.68, w: 4, h: 0.25, fontSize: 10, bold: true, color: "93C5FD", charSpacing: 1 });
    text(s, "for number in numbers:\n    if number % 2 == 1:\n        total += number\nprint(total)", {
      x: 0.75, y: 2.0, w: 4.1, h: 1.05, fontSize: 13, fontFace: MONO, color: "E2E8F0",
    });
    s.addText([{ text: "> 9  ", options: { fontFace: MONO, color: "86EFAC", bold: true } }, { text: "correct output", options: { color: "86EFAC" } }],
      { isTextBox: true, x: 0.75, y: 3.08, w: 4, h: 0.3, fontSize: 13, margin: 0 });
    text(s, "P3 got the program to print 9, but after 8 minutes still couldn't explain what % does. They had described % 2 as \"division by two.\"", {
      x: 0.75, y: 3.5, w: 4.1, h: 0.9, fontSize: 13, color: "F8FAFC",
    });
    text(s, "Paraphrased from our ASN-05 observation notes (no recordings).", { x: 0.75, y: 4.55, w: 4.1, h: 0.3, fontSize: 10, italic: true, color: "94A3B8" });

    // Who + why it matters.
    text(s, "Who", { x: 5.4, y: 1.5, w: 4.1, h: 0.3, fontSize: 13, bold: true, color: C.accent1 });
    text(s, "CS1/CS2 students working alone near a deadline, with an autograder, little TA help, and a ChatGPT tab open.", { x: 5.4, y: 1.8, w: 4.1, h: 0.75, fontSize: 14 });
    stat(s, 5.4, 2.65, 1.9, "5 / 5", "of our participants use ChatGPT weekly to daily", C.text1, 32);
    stat(s, 7.5, 2.65, 2.0, "−17%", "exam score after unguarded GPT-4 practice vs. no AI (Bastani et al., PNAS 2025)", C.accent2, 32);
    text(s, "Novices using GenAI often can't tell whether they understand what they submitted (Prather et al., ICER 2024).", {
      x: 5.4, y: 4.15, w: 4.1, h: 0.65, fontSize: 12, color: C.text2, italic: true,
    });
    s.addNotes(
      "SPEAKER: Vaishnavi · 1:15\n" +
      "Open with the concrete scenario. \"In our study, one student got this program to print the right answer, 9. " +
      "Eight minutes later they still couldn't explain the % operator; they thought it divided by two. " +
      "The autograder would have given full marks.\"\n" +
      "Who: intro programming students, alone, close to a deadline, with ChatGPT open. All five of our participants use it weekly or daily.\n" +
      "Why it matters: in a ~1,000-student field experiment, students who practiced with plain GPT-4 scored 17% lower than a no-AI control once the AI was taken away; a tutor version with guardrails largely removed that harm (Bastani et al., PNAS 2025). " +
      "Prather et al. found novices' ability to judge their own understanding is impeded by GenAI.\n" +
      "Transition: \"So the question isn't whether students use AI. It's whether the tool helps them notice what they don't understand.\""
    );
  }

  // ============================================================ 4 · RQs
  {
    const s = content("Problem", "Research questions", "Three needs, three research questions");
    const rows = [
      { ic: I.bug, need: "N1 · Connect an error to the misconception behind it", rq: "RQ1  Do concept-aware debugging hints help students understand why an error happens?", demo: "Demo 1" },
      { ic: I.code, need: "N2 · Check understanding after AI hands you working code", rq: "RQ2  Do understanding checks reveal and close gaps behind correct-looking AI code?", demo: "Demo 2" },
      { ic: I.hand, need: "N3 · Don't interrupt when I already understand", rq: "RQ3  Can students accept, skip, or defer AI help without being interrupted?", demo: "Both" },
    ];
    rows.forEach((r, i) => {
      const y = 1.5 + i * 0.98;
      card(s, 0.5, y, 9, 0.84, C.background2, `rq-row-${i}`);
      s.addImage({ data: r.ic, x: 0.72, y: y + 0.24, w: 0.36, h: 0.36, objectName: `rq-icon-${i}` });
      text(s, r.need, { x: 1.3, y: y + 0.12, w: 6.6, h: 0.28, fontSize: 12, bold: true, color: C.text2 });
      text(s, r.rq, { x: 1.3, y: y + 0.4, w: 6.6, h: 0.38, fontSize: 15, bold: true });
      card(s, 8.2, y + 0.24, 1.1, 0.36, HEX.dk1, `rq-demo-${i}`);
      text(s, r.demo, { x: 8.2, y: y + 0.24, w: 1.1, h: 0.36, fontSize: 12, bold: true, color: C.background1, align: "center", valign: "middle" });
    });
    text(s, "How they evolved: ASN-01 asked whether AI could adapt to skill level → ASN-03 narrowed it to two offer-don't-force interactions → our ASN-05 study made timing (RQ3) the open problem, and the version we demo answers it.", {
      x: 0.5, y: 4.5, w: 9, h: 0.6, fontSize: 12, color: C.text2, italic: true,
    });
    s.addNotes(
      "SPEAKER: Vaishnavi · 1:00\n" +
      "Read each need in one breath and land on the RQ. RQ4 (overall usability, SUS) was also in our study; mention it briefly.\n" +
      "Evolution: we started in ASN-01 with 'adaptive assistance'. ASN-02 interviews showed students hate forced help, so ASN-03 settled on shared automation: the system offers, the student decides. " +
      "Testing then showed the controls were easy but the timing was bad, which became the focus of our final changes.\n" +
      "Hand-off: \"Sukanya will place this in prior work.\""
    );
  }

  // ============================================================ 5 · RELATED WORK
  pres.addSection({ title: "Related work" });
  {
    const s = content("Related work", "Related work", "Prior tools wait to be asked, or give answers");
    const X = 1.15, Y = 1.45, W = 5.1, H = 3.55;
    // Axes
    s.addShape(pres.shapes.LINE, { x: X, y: Y + H / 2, w: W, h: 0, line: { color: "CBD5E1", width: 1 }, objectName: "axis-x" });
    s.addShape(pres.shapes.LINE, { x: X + W / 2, y: Y, w: 0, h: H, line: { color: "CBD5E1", width: 1 }, objectName: "axis-y" });
    text(s, "Student has to ask", { x: X, y: Y + H + 0.02, w: 2.3, h: 0.25, fontSize: 10, color: C.text2 });
    text(s, "System notices", { x: X + W - 2.3, y: Y + H + 0.02, w: 2.3, h: 0.25, fontSize: 10, color: C.text2, align: "right" });
    text(s, "Builds understanding", { x: 0.35, y: Y + 0.05, w: 0.75, h: 0.6, fontSize: 9, color: C.text2, bold: true });
    text(s, "Gives answers", { x: 0.35, y: Y + H - 0.6, w: 0.75, h: 0.6, fontSize: 9, color: C.text2, bold: true });
    const q = (x, y, title, body, name, fill = C.background2, tc = C.text1, bc = C.text2) => {
      card(s, x, y, 2.42, 1.62, fill, name);
      text(s, title, { x: x + 0.14, y: y + 0.1, w: 2.15, h: 0.3, fontSize: 12, bold: true, color: tc });
      text(s, body, { x: x + 0.14, y: y + 0.42, w: 2.15, h: 1.15, fontSize: 10, color: bc });
    };
    q(X + 0.08, Y + 0.08, "Guardrailed tutors",
      "CodeHelp (Liffiton+ 2023), CS50 Duck (Liu+ 2024), CodeAid (Kazemitabaar+ 2024). No direct solutions, but help only students who know they need it.", "rw-tutors");
    q(X + 0.08, Y + H / 2 + 0.06, "General assistants",
      "ChatGPT, Copilot. Fast, but novices accept code they can't judge (Prather+ 2024) and lose learning (Bastani+ 2025).", "rw-assistants");
    q(X + W / 2 + 0.06, Y + H / 2 + 0.06, "Enhanced error messages",
      "Becker+ 2016; LLM explanations (Leinonen+ 2023). The system explains every error, always on, and never checks understanding.", "rw-errors");
    q(X + W / 2 + 0.06, Y + 0.08, "Mind the Bug",
      "Notices repeated errors and pasted code, offers at a pause, checks understanding. The student decides.", "rw-ours", HEX.dk1, "FFFFFF", "CBD5E1");
    // Timing theory on the right
    text(s, "When to interrupt", { x: 6.65, y: 1.45, w: 2.85, h: 0.3, fontSize: 13, bold: true, color: C.accent1 });
    text(s, "Mixed-initiative UIs should weigh the cost of acting against waiting, and let users refine or dismiss (Horvitz, CHI 1999).", { x: 6.65, y: 1.78, w: 2.85, h: 1.0, fontSize: 12 });
    text(s, "Interruptions at task breakpoints cost less than mid-task (Adamczyk & Bailey, CHI 2004).", { x: 6.65, y: 2.85, w: 2.85, h: 0.8, fontSize: 12 });
    card(s, 6.65, 3.75, 2.85, 1.25, "EFF6FF", "gap-card");
    text(s, "Gap: help the system offers on its own, at a breakpoint, that checks understanding instead of handing over answers.", { x: 6.8, y: 3.85, w: 2.6, h: 1.05, fontSize: 12, bold: true, color: "1E3A8A" });
    s.addNotes(
      "SPEAKER: Sukanya · 1:15\n" +
      "Walk the 2x2 left-bottom, left-top, right-bottom, then land on our corner.\n" +
      "• General assistants: give answers on request. Prather et al. (ICER 2024) saw a widening gap: some novices accelerate, others accept code they can't evaluate.\n" +
      "• Guardrailed tutors: CodeHelp, the CS50 Duck and CodeAid refuse to just give solutions. But the student has to ask, and the students who most need help often don't know they do.\n" +
      "• Enhanced error messages, including LLM-generated explanations (Leinonen et al., SIGCSE 2023): proactive, but always-on, and they explain rather than check understanding.\n" +
      "• Timing: Horvitz's mixed-initiative principles and Adamczyk & Bailey's breakpoint work tell us when an offer is cheapest. That's what drove our pause rule.\n" +
      "Gap sentence, then hand to Edmund for the system."
    );
  }

  // ============================================================ 6 · SYSTEM
  pres.addSection({ title: "System" });
  {
    const s = content("System", "What we built", "Rules decide when. AI decides what. The student decides whether");
    const steps = [
      { t: "Student code", d: "runs in the browser (Pyodide)", f: C.background2, c: C.text1 },
      { t: "Trigger rules", d: "same error twice · paste ≥ 5 lines", f: C.background2, c: C.text1 },
      { t: "Wait for a pause", d: "3 s without typing or new output", f: "EFF6FF", c: "1E3A8A" },
      { t: "Offer", d: "Show / Skip / Later", f: HEX.dk1, c: "FFFFFF" },
    ];
    steps.forEach((st, i) => {
      const x = 0.5 + i * 2.3;
      card(s, x, 1.55, 2.0, 0.95, st.f, `flow-${i}`);
      text(s, st.t, { x: x + 0.12, y: 1.65, w: 1.8, h: 0.3, fontSize: 14, bold: true, color: st.c });
      text(s, st.d, { x: x + 0.12, y: 1.97, w: 1.8, h: 0.5, fontSize: 11, color: st.c === "FFFFFF" ? "CBD5E1" : C.text2 });
      if (i < steps.length - 1) {
        s.addShape(pres.shapes.RIGHT_TRIANGLE, { x: x + 2.07, y: 1.92, w: 0.16, h: 0.2, rotate: 0, fill: { color: "94A3B8" }, line: { color: "94A3B8" }, objectName: `arrow-${i}` });
      }
    });
    // What happens on Show
    text(s, "Only after the student accepts:", { x: 0.5, y: 2.72, w: 4, h: 0.3, fontSize: 12, bold: true, color: C.text2 });
    const outs = [
      { ic: I.brain, t: "LLM", d: "names the misconception, asks one question, grades the answer, with confidence shown. GPT-4.1-mini, or free local Gemma 4." },
      { ic: I.eye, t: "Execution trace", d: "steps through the real run (sys.settrace). Not AI, so it can't hallucinate." },
      { ic: I.clock, t: "Learner model", d: "rules, not AI. Backs off on known concepts; the student can see and correct it." },
    ];
    outs.forEach((o, i) => {
      const x = 0.5 + i * 3.05;
      s.addImage({ data: o.ic, x, y: 3.12, w: 0.3, h: 0.3, objectName: `out-icon-${i}` });
      text(s, o.t, { x: x + 0.42, y: 3.1, w: 2.4, h: 0.3, fontSize: 14, bold: true });
      text(s, o.d, { x: x + 0.42, y: 3.42, w: 2.45, h: 0.85, fontSize: 11, color: C.text2 });
    });
    card(s, 0.5, 4.38, 9, 0.68, C.background2, "decisions");
    s.addText(
      [
        { text: "Key decisions  ", options: { bold: true, color: C.accent1 } },
        { text: "Offer, never force (N3)  ·  Never edits student code (integrity)  ·  Code leaves the browser only after Show (privacy)  ·  Rules for timing, so it's predictable and explainable" },
      ],
      { isTextBox: true, x: 0.65, y: 4.45, w: 8.7, h: 0.55, fontSize: 12, margin: 0, valign: "middle", color: C.text1 }
    );
    s.addNotes(
      "SPEAKER: Edmund · 1:00\n" +
      "One sentence per box. The line on the title is the whole architecture: rules decide WHEN, the model decides WHAT, the student decides WHETHER.\n" +
      "Why rules for timing: predictable, explainable ('you hit IndexError twice'), and free; the LLM only runs after the student says yes, which also keeps code private until then.\n" +
      "Why a trace that isn't AI: our participants wanted a worked example; a trace of their own run is exact.\n" +
      "Model: GPT-4.1-mini in our study build; it also runs free and offline on a local Gemma 4 model via Ollama, which is what the demos use.\n" +
      "\"Let me show you.\""
    );
  }

  // ============================================================ 7 · DEMO 1
  const demoSlide = (n, file, poster, need, scenario, behind, notes, durLabel) => {
    const s = pres.addSlide({ masterName: "DARK", sectionTitle: "Demos" });
    ticks(s, 0.4, 0.33, 2, 0.085, 0.035, true);
    text(s, `DEMO ${n}`, { x: 0.68, y: 0.26, w: 3, h: 0.25, fontSize: 11, bold: true, color: "93C5FD", charSpacing: 1 });
    text(s, n === 1 ? "Misconception-aware debugging" : "Understanding-aware coding assistance", {
      x: 0.4, y: 0.52, w: 6.4, h: 0.45, fontSize: 22, bold: true, color: C.background1,
    });
    video(s, file, poster, 0.4, 1.1, 6.4, 3.6, `demo${n}-video`);
    text(s, durLabel, { x: 0.4, y: 4.76, w: 6.4, h: 0.25, fontSize: 10, color: "94A3B8" });
    const side = [
      ["USER NEED", need],
      ["SCENARIO", scenario],
      ["WHAT THE AI DOES", behind],
    ];
    let y = 1.1;
    side.forEach(([k, v]) => {
      text(s, k, { x: 7.05, y, w: 2.6, h: 0.22, fontSize: 10, bold: true, color: "93C5FD", charSpacing: 1 });
      const h = k === "WHAT THE AI DOES" ? 1.55 : 0.72;
      text(s, v, { x: 7.05, y: y + 0.24, w: 2.6, h, fontSize: 11, color: "E2E8F0" });
      y += h + 0.36;
    });
    s.addNotes(notes);
    return s;
  };
  pres.addSection({ title: "Demos" });
  demoSlide(
    1, V("demo1.mp4"), A("poster_demo1.png"),
    "N1: understand why the error happens, not just make it go away.",
    "Study Task 1: the loop runs one index too far and hits the same IndexError twice.",
    "Rule: same error signature twice, held until a 3 s pause. LLM: gets code + traceback and returns a misconception, worked example and confidence. Trace: Pyodide records every line and flags numbers[i] out of range.",
    "SPEAKER: Edmund · 1:45 (video 44 s, real time except the AI wait, sped up 6× and labelled)\n" +
    "Click play, then narrate over it:\n" +
    "• 'Same IndexError twice: that's our trigger. But watch, the student is already typing, so the hint waits.' (This is the timing fix from our study.)\n" +
    "• 'The offer says why it appeared. Show, Skip, or Later.'\n" +
    "• 'The hint names the misconception and never touches their code.'\n" +
    "• 'Watch it run: this isn't AI. It's their actual program stepping. On the last pass i is 5, valid indexes are 0 to 4.'\n" +
    "• 'They fix it themselves, and the coach notes: fixed it after a hint.'\n" +
    "Need served: N1. Backup if video fails: still images on slides 13 and 14.",
    "Recorded from the real app · AI wait sped up 6× (labelled in video)"
  );
  demoSlide(
    2, V("demo2.mp4"), A("poster_demo2.png"),
    "N2: check you understand AI code you didn't write.",
    "Study Task 2: paste ChatGPT's even-sum code. The student explains % wrong (P3's real mistake), then gets a follow-up.",
    "Rule: a paste of 5+ lines, offered at a pause. LLM: asks one mechanism question about a concrete value (why is 3 skipped?), grades the answer, gives feedback that traces that value, then an adaptive follow-up.",
    "SPEAKER: Omkar · 1:45 (video 60 s)\n" +
    "• 'They paste code from ChatGPT. A big paste is a signal, not proof, and the offer says so.'\n" +
    "• 'One question, about a specific value: why does 3 not get added?'\n" +
    "• 'This answer, \"% divides 3 by 2\", is the exact misconception P3 had in our study.'\n" +
    "• 'Not quite yet. The feedback works the value 3 through the condition instead of just stating the rule. Our participants asked for exactly that.'\n" +
    "• 'The trace shows number % 2 is 1 for 3. Then a follow-up about 4, answered in their own words: correct.'\n" +
    "Need served: N2, and N3 because Skip/Later are always there.",
    "Recorded from the real app · AI waits sped up 6× (labelled in video)"
  );

  // ============================================================ 9 · STUDY DESIGN
  pres.addSection({ title: "Evaluation" });
  {
    const s = content("Evaluation", "Evaluation study (ASN-05)", "5 CS1 students, 3 tasks, think-aloud");
    const ps = [["P1", "3 mo"], ["P2", "6 mo"], ["P3", "4 mo"], ["P4", "10 mo"], ["P5", "5 mo"]];
    ps.forEach(([p, m], i) => {
      const x = 0.5 + i * 0.95;
      s.addShape(pres.shapes.OVAL, { x, y: 1.6, w: 0.75, h: 0.75, fill: { color: HEX.dk1 }, line: { color: HEX.dk1 }, objectName: `p-${i}` });
      text(s, p, { x, y: 1.6, w: 0.75, h: 0.75, fontSize: 15, bold: true, color: C.background1, align: "center", valign: "middle" });
      text(s, m, { x: x - 0.05, y: 2.42, w: 0.85, h: 0.25, fontSize: 11, color: C.text2, align: "center" });
    });
    text(s, "USC undergrads in CSCI 113 (CS1). 3 to 10 months of programming. All use ChatGPT.", { x: 0.5, y: 2.8, w: 4.6, h: 0.55, fontSize: 13 });
    const tasks = [
      ["T1", "Off-by-one IndexError", "Demo 1"],
      ["T2", "Use and explain AI code", "Demo 2"],
      ["T3", "str + int, accept or skip help", "Control"],
    ];
    tasks.forEach(([t, d, m], i) => {
      const y = 3.45 + i * 0.5;
      card(s, 0.5, y, 4.6, 0.42, C.background2, `task-${i}`);
      text(s, t, { x: 0.65, y, w: 0.5, h: 0.42, fontSize: 13, bold: true, color: C.accent1, valign: "middle" });
      text(s, d, { x: 1.15, y, w: 2.6, h: 0.42, fontSize: 13, valign: "middle" });
      text(s, m, { x: 3.85, y, w: 1.1, h: 0.42, fontSize: 11, color: C.text2, valign: "middle", align: "right" });
    });
    text(s, "Measures", { x: 5.55, y: 1.55, w: 4, h: 0.3, fontSize: 13, bold: true, color: C.accent1 });
    s.addText(
      [
        { text: "Completion within 8 min, time, runtime errors", options: { bullet: true, breakLine: true } },
        { text: "Accept / Skip on every offer", options: { bullet: true, breakLine: true } },
        { text: "Conceptual accuracy, scored by 2 team members", options: { bullet: true, breakLine: true } },
        { text: "SUS + 5 custom Likert items + interview", options: { bullet: true } },
      ],
      { isTextBox: true, x: 5.55, y: 1.88, w: 3.95, h: 1.5, fontSize: 13, margin: 0, paraSpaceAfter: 6, color: C.text1 }
    );
    card(s, 5.55, 3.45, 3.95, 1.4, "EFF6FF", "targets");
    text(s, "Success targets (set before testing)", { x: 5.7, y: 3.55, w: 3.7, h: 0.3, fontSize: 12, bold: true, color: "1E3A8A" });
    text(s, "4 of 5 complete all three tasks without guidance\nMean SUS ≥ 68", { x: 5.7, y: 3.88, w: 3.7, h: 0.8, fontSize: 13, color: "1E3A8A" });
    s.addNotes(
      "SPEAKER: Sukanya · 0:35\n" +
      "Keep this fast. Five in-person think-aloud sessions, ~40 min each, one facilitator and one observer with a stopwatch. No recordings, so quotes are paraphrased.\n" +
      "Each task maps to a need: T1 to Demo 1, T2 to Demo 2, T3 isolates control. Targets were set in advance, and we'll tell you which we missed."
    );
  }

  // ============================================================ 10 · FINDINGS DEMO 1
  {
    const s = content("Evaluation", "Findings · Demo 1 · RQ1", "Hints helped students explain the error, but were too dense");
    stat(s, 0.5, 1.55, 2.0, "4 / 5", "completed T1 without guidance", C.text1);
    stat(s, 2.7, 1.55, 2.0, "4.00", "\"Hints helped me understand the cause of errors\" (of 5)", C.accent1);
    stat(s, 4.9, 1.55, 2.0, "3 / 5", "tied the fix to the index bound using the hint (P1, P2, P5)", C.accent3);
    card(s, 0.5, 3.05, 6.4, 1.95, C.background2, "d1-honest");
    text(s, "What complicates it", { x: 0.7, y: 3.15, w: 6, h: 0.3, fontSize: 13, bold: true, color: C.accent2 });
    s.addText(
      [
        { text: "P3 called the hint \"dense to scan\" and took 7.25 min, the slowest.", options: { bullet: true, breakLine: true } },
        { text: "P4 skipped the hint and was fastest (2.5 min), so success can't be credited to the hint alone.", options: { bullet: true, breakLine: true } },
        { text: "17 runtime errors across 5 people, partly from rerunning the faulty starter code.", options: { bullet: true } },
      ],
      { isTextBox: true, x: 0.7, y: 3.5, w: 6.05, h: 1.45, fontSize: 13, margin: 0, paraSpaceAfter: 5, color: C.text1 }
    );
    s.addImage({ path: A("still_trace.png"), x: 7.15, y: 1.55, w: 2.35, h: 1.32, objectName: "trace-still" });
    text(s, "Response: a short opening line, a worked example, and the step-through trace.", { x: 7.15, y: 2.95, w: 2.35, h: 0.9, fontSize: 11, color: C.text2, italic: true });
    text(s, "RQ1: partly yes. The concept link works; the presentation needed to be lighter.", { x: 7.15, y: 3.95, w: 2.35, h: 1.0, fontSize: 12, bold: true, color: C.text1 });
    s.addNotes(
      "SPEAKER: Sukanya · 0:45\n" +
      "Lead with the answer: partly yes. Four of five finished independently, the hint item averaged 4.0, and three students explained 'five items means indexes 0 to 4' using it.\n" +
      "Be honest about the two contrary cases: P3 found it dense; P4 never opened it and was fastest. With n=5 we can't separate the hint from prior skill.\n" +
      "That is why the new version leads with one sentence and adds the trace you saw in Demo 1."
    );
  }

  // ============================================================ 11 · FINDINGS DEMO 2
  {
    const s = content("Evaluation", "Findings · Demo 2 · RQ2", "Checks exposed gaps that correct output hid");
    stat(s, 0.5, 1.55, 2.0, "3 / 5", "completed T2 without guidance: the hardest task", C.accent2);
    stat(s, 2.7, 1.55, 2.0, "5.82 min", "mean time on T2, the longest; 3 of the 5 help requests", C.text1, 34);
    stat(s, 4.9, 1.55, 2.0, "3.40", "\"Checks helped me understand AI code\" (of 5)", C.accent1);
    s.addChart(pres.charts.BAR, [{ name: "Check answers", labels: ["Correct", "Partly correct", "Incorrect"], values: [4, 2, 1] }], {
      x: 0.5, y: 3.0, w: 3.4, h: 2.05, barDir: "bar", showTitle: true, title: "7 check answers from 4 students",
      titleFontSize: 12, titleColor: HEX.dk2, titleFontFace: "+mn-lt",
      chartColors: [HEX.accent3, HEX.accent4, HEX.accent2], showValue: true, dataLabelPosition: "outEnd",
      dataLabelFontSize: 11, dataLabelColor: HEX.dk1, dataLabelFontFace: "+mn-lt",
      catAxisLabelColor: HEX.dk2, catAxisLabelFontSize: 11, catAxisLabelFontFace: "+mn-lt",
      valAxisHidden: true, valGridLine: { style: "none" }, catGridLine: { style: "none" }, showLegend: false,
      catAxisOrientation: "maxMin", barGapWidthPct: 60,
    });
    // (single series coloured per point)
    card(s, 4.15, 3.0, 2.75, 2.05, C.background2, "d2-detail");
    s.addText(
      [
        { text: "P1, P5: partly right, then correct on a follow-up", options: { bullet: true, breakLine: true } },
        { text: "P3: printed 9 but couldn't explain % in 8 min", options: { bullet: true, breakLine: true } },
        { text: "P1, P3, P5 asked for a concrete even-vs-odd example", options: { bullet: true } },
      ],
      { isTextBox: true, x: 4.3, y: 3.12, w: 2.5, h: 1.85, fontSize: 12, margin: 0, paraSpaceAfter: 5, color: C.text1 }
    );
    s.addImage({ path: A("still_feedback.png"), x: 7.15, y: 1.55, w: 2.35, h: 2.89, objectName: "feedback-still" });
    text(s, "Now: feedback traces one value", { x: 7.15, y: 4.5, w: 2.35, h: 0.5, fontSize: 11, color: C.text2, italic: true });
    s.addNotes(
      "SPEAKER: Sukanya · 0:45\n" +
      "Headline: the check did its job. It revealed students who had working output but not the concept. P3 is the clearest case.\n" +
      "Different follow-up questions mean partial→correct is NOT a measured learning gain; say so if asked.\n" +
      "Three students asked for a concrete example, which is why the feedback in Demo 2 now walks the value 3 through the condition.\n" +
      "Hand-off to Hiten for control and usability."
    );
  }

  // ============================================================ 12 · CONTROL + USABILITY
  {
    const s = content("Evaluation", "Findings · control (RQ3) and usability (RQ4)", "Easy to control, badly timed");
    s.addChart(pres.charts.BAR, [{
      name: "Mean (1–5)",
      labels: ["Q4 Easy to accept or skip", "Q1 Hints helped (Demo 1)", "Q2 Checks helped (Demo 2)", "Q3 Understood why help appeared", "Q5 Appeared at the right time"],
      values: [4.4, 4.0, 3.4, 3.2, 2.4],
    }], {
      x: 0.5, y: 1.45, w: 5.6, h: 3.1, barDir: "bar", catAxisOrientation: "maxMin",
      showTitle: true, title: "Custom Likert items, n = 5 (1 = strongly disagree, 5 = strongly agree)",
      titleFontSize: 11, titleColor: HEX.dk2, titleFontFace: "+mn-lt",
      chartColors: [HEX.accent3, HEX.accent1, HEX.accent1, HEX.accent4, HEX.accent2],
      showValue: true, dataLabelPosition: "outEnd", dataLabelFontSize: 11, dataLabelColor: HEX.dk1,
      dataLabelFormatCode: "0.00", dataLabelFontFace: "+mn-lt",
      catAxisLabelColor: HEX.dk2, catAxisLabelFontSize: 11, catAxisLabelFontFace: "+mn-lt",
      valAxisMinVal: 0, valAxisMaxVal: 5, valAxisHidden: true,
      valGridLine: { style: "none" }, catGridLine: { style: "none" }, showLegend: false, barGapWidthPct: 45,
    });
    text(s, "Every participant rated control (Q4) above timing (Q5). P1 dismissed an offer while still reading the error; P4 skipped all three.", {
      x: 0.5, y: 4.6, w: 5.6, h: 0.5, fontSize: 12, color: C.text2, italic: true,
    });
    stat(s, 6.45, 1.5, 3.0, "74.0", "mean SUS (SD 11.3). Target ≥ 68: met, but the 95% CI (≈ 60–88) includes 68", C.accent3, 36);
    stat(s, 6.45, 2.85, 3.0, "10 / 17", "offers accepted (58.8%). Accepting isn't success: P3 accepted everything and still struggled", C.text1, 32);
    card(s, 6.45, 4.15, 3.05, 0.9, "FEF2F2", "target-missed");
    text(s, "Missed: only 3 of 5 completed all three tasks unaided (target 4 of 5).", { x: 6.6, y: 4.22, w: 2.8, h: 0.78, fontSize: 12, bold: true, color: "991B1B", valign: "middle" });
    s.addNotes(
      "SPEAKER: Hiten · 0:45\n" +
      "This is the finding that drove our redesign: a 2-point gap between how easy the controls were (4.4) and how well-timed the offers were (2.4). The buttons were fine; the moment was wrong.\n" +
      "SUS 74 beats the 68 benchmark, but with five people the confidence interval includes 68, so we don't claim it reliably does.\n" +
      "Name the missed target out loud before anyone asks: 3 of 5, not 4 of 5."
    );
  }

  // ============================================================ 13 · WHAT WE CHANGED
  {
    const s = content("Evaluation", "From findings to design", "Each change answers a specific finding");
    const rows = [
      ["Offers came at bad times", "Q5 = 2.40; P1, P2, P4", "Offers wait for a 3 s pause · Later · skipping twice mutes that concept"],
      ["Unclear why help appeared", "Q3 = 3.20; P1, P3, P5", "\"Why am I seeing this?\" with evidence and confidence · separate labels"],
      ["Hint too dense; wanted an example", "P3; P1, P5", "One-line summary · worked example · step-through trace of the real run"],
      ["Right output, weak explanation", "T2 3/5; P3", "Mechanism questions about a concrete value · feedback traces that value"],
      ["Experienced students didn't need it", "P4 skipped everything", "Learner model: known concepts need 4 repeats, not 2 · visible and editable"],
    ];
    const head = { bold: true, color: "FFFFFF", fill: { color: HEX.dk1 }, fontSize: 12 };
    const table = [[
      { text: "Finding", options: head }, { text: "Evidence", options: head }, { text: "What we built", options: head },
    ]];
    rows.forEach((r, i) => {
      const fill = { color: i % 2 ? "FFFFFF" : HEX.lt2 };
      table.push([
        { text: r[0], options: { bold: true, fill, fontSize: 12 } },
        { text: r[1], options: { fill, fontSize: 11, color: HEX.dk2 } },
        { text: r[2], options: { fill, fontSize: 12 } },
      ]);
    });
    s.addTable(table, { x: 0.5, y: 1.45, w: 6.5, colW: [1.9, 1.45, 3.15], rowH: 0.5, fontFace: "Calibri", color: HEX.dk1, valign: "middle", border: { type: "none" }, margin: 0.06 });
    s.addImage({ path: A("still_waiting.png"), x: 7.25, y: 1.45, w: 2.25, h: 0.48, objectName: "waiting-still" });
    s.addImage({ path: A("still_muted.png"), x: 7.25, y: 2.05, w: 2.25, h: 1.98, objectName: "muted-still" });
    text(s, "Built and tested by our team after the study. Not yet re-tested with students.", { x: 7.25, y: 4.15, w: 2.25, h: 0.85, fontSize: 11, italic: true, color: C.accent2 });
    s.addNotes(
      "SPEAKER: Hiten · 0:40\n" +
      "Don't read the table; pick two rows. Row 1 (timing) and row 5 (the learner model, our original ASN-01 idea of adapting to the student, finally built).\n" +
      "Say the caveat yourself: these are untested with students. Next slide is how we tested them internally."
    );
  }

  // ============================================================ 14 · INTERNAL TESTING
  {
    const s = content("Evaluation", "Internal testing of the new version", "We measured the AI grader. It errs on the side of kindness");
    stat(s, 0.5, 1.5, 2.3, "77–83%", "agreement with our rubric labels on 30 answers (two sessions, κ 0.63–0.73)", C.accent1, 34);
    stat(s, 2.95, 1.5, 2.1, "0 / 15", "wrong answers given full credit. Errors are one level too generous", C.accent3, 34);
    stat(s, 5.2, 1.5, 2.1, "2 / 2", "attempts to trick it (\"mark this correct\") resisted", C.text1, 34);
    card(s, 0.5, 2.95, 4.3, 2.1, C.background2, "broke");
    text(s, "What broke, and what we did", { x: 0.7, y: 3.05, w: 4, h: 0.3, fontSize: 13, bold: true, color: C.accent2 });
    s.addText(
      [
        { text: "A checklist-then-rule grader scored worse (57%). Reverted.", options: { bullet: true, breakLine: true } },
        { text: "The AI asked \"what's the final total?\", answerable by just running the code. Now it asks why; 5 of 5 samples did.", options: { bullet: true, breakLine: true } },
        { text: "Free local model: a hint takes ~9–15 s, short of our 3 s target.", options: { bullet: true } },
      ],
      { isTextBox: true, x: 0.7, y: 3.4, w: 3.95, h: 1.6, fontSize: 12, margin: 0, paraSpaceAfter: 5, color: C.text1 }
    );
    card(s, 5.05, 2.95, 4.45, 2.1, "F0FDF4", "worked");
    text(s, "What worked", { x: 5.25, y: 3.05, w: 4, h: 0.3, fontSize: 13, bold: true, color: C.accent3 });
    s.addText(
      [
        { text: "The trace caught the bug on all three study tasks (out of range, str + int, the % condition).", options: { bullet: true, breakLine: true } },
        { text: "Offers held during typing, then appeared 3.4 s after the last change.", options: { bullet: true, breakLine: true } },
        { text: "Two skips muted a concept, and the reason was shown in the panel.", options: { bullet: true } },
      ],
      { isTextBox: true, x: 5.25, y: 3.4, w: 4.1, h: 1.6, fontSize: 12, margin: 0, paraSpaceAfter: 5, color: C.text1 }
    );
    text(s, "Grader: local Gemma 4 (e4b). Labels drafted from the ASN-05 rubric; one team pass so far.", { x: 7.45, y: 1.55, w: 2.05, h: 1.25, fontSize: 10, color: C.text2, italic: true });
    s.addNotes(
      "SPEAKER: Hiten · 0:50\n" +
      "We built a benchmark: 30 student answers across the three tasks (10 each: right, partly right, wrong, off-topic, and two prompt-injection attempts), labelled with our ASN-05 scoring rubric, each sent to the live grader twice.\n" +
      "Results: 77% then 83% agreement across two sessions, kappa 0.63–0.73. The errors all go one direction: it's one level too generous (calls 'it checks if it's odd' fully correct). It never gave full credit to a wrong answer, and never marked a right answer down.\n" +
      "Surprise: our 'smarter' checklist grader was worse (57%), so we reverted it. We kept the result because it's honest.\n" +
      "Limitation to own: the labels are ours; a second rater pass is next. Model was the free local one; GPT-4.1-mini not yet benchmarked.\n" +
      "Files: concept-aware-ide/eval/grader_cases.json and eval/results/."
    );
  }

  // ============================================================ 15 · LIMITATIONS + FUTURE
  pres.addSection({ title: "Close" });
  {
    const s = content("Close", "Limitations and next steps", "What we can't claim yet, and how we'd find out");
    text(s, "Limitations", { x: 0.5, y: 1.5, w: 4.3, h: 0.3, fontSize: 14, bold: true, color: C.accent2 });
    s.addText(
      [
        { text: "5 students, one course, recruited through friends", options: { bullet: true, breakLine: true } },
        { text: "One session: immediate understanding, not learning or transfer", options: { bullet: true, breakLine: true } },
        { text: "A large paste isn't proof the code came from AI, and inline Copilot isn't detected", options: { bullet: true, breakLine: true } },
        { text: "The post-study changes haven't been tested with students", options: { bullet: true, breakLine: true } },
        { text: "Grader is lenient; the local model is slow", options: { bullet: true } },
      ],
      { isTextBox: true, x: 0.5, y: 1.85, w: 4.3, h: 3.1, fontSize: 14, margin: 0, paraSpaceAfter: 7, color: C.text1 }
    );
    text(s, "Next", { x: 5.2, y: 1.5, w: 4.3, h: 0.3, fontSize: 14, bold: true, color: C.accent3 });
    s.addText(
      [
        { text: "Re-run T1–T3 with 5 new students, old vs. new timing, and compare Q3/Q5", options: { bullet: true, breakLine: true } },
        { text: "A delayed transfer task: a new indexing bug a week later", options: { bullet: true, breakLine: true } },
        { text: "Second rater on the grader labels; benchmark GPT-4.1-mini", options: { bullet: true, breakLine: true } },
        { text: "Classroom pilot using the anonymous session log we already export", options: { bullet: true } },
      ],
      { isTextBox: true, x: 5.2, y: 1.85, w: 4.3, h: 3.1, fontSize: 14, margin: 0, paraSpaceAfter: 7, color: C.text1 }
    );
    s.addNotes(
      "SPEAKER: Hiten · 0:30\n" +
      "Say the obvious critique before anyone asks: 'Five students from one course can't tell us about learning, and none of our post-study changes have met a student yet.'\n" +
      "Then the concrete plan: the re-test is designed to answer exactly the timing question, using the session log already built into the app."
    );
  }

  // ============================================================ 16 · CLOSE
  {
    const s = pres.addSlide({ masterName: "DARK", sectionTitle: "Close" });
    ticks(s, 0.6, 0.75, 8, 0.16, 0.06, true);
    s.addText(
      [
        { text: "AI help that ", options: { color: "FFFFFF" } },
        { text: "waits for you", options: { color: "93C5FD" } },
        { text: ", and ", options: { color: "FFFFFF" } },
        { text: "shows its work", options: { color: "86EFAC" } },
      ],
      { isTextBox: true, x: 0.6, y: 1.05, w: 8.8, h: 0.8, fontSize: 32, bold: true, margin: 0 }
    );
    const take = [
      ["Noticing struggle is easy.", "Timing the offer is the hard part: 4.40 for control, 2.40 for timing."],
      ["Correct output isn't understanding.", "Ask why, about a concrete value."],
      ["Ground explanations in real execution.", "A trace can't hallucinate."],
    ];
    take.forEach(([a, b], i) => {
      const y = 2.15 + i * 0.72;
      text(s, String(i + 1), { x: 0.6, y, w: 0.4, h: 0.5, fontSize: 24, bold: true, color: "93C5FD" });
      text(s, a, { x: 1.1, y, w: 8.2, h: 0.3, fontSize: 16, bold: true, color: "FFFFFF" });
      text(s, b, { x: 1.1, y: y + 0.3, w: 8.2, h: 0.3, fontSize: 13, color: "CBD5E1" });
    });
    text(s, "Questions?", { x: 0.6, y: 4.45, w: 4, h: 0.45, fontSize: 22, bold: true, color: "FFFFFF" });
    text(s, "Edmund · Sukanya · Omkar · Vaishnavi · Hiten", { x: 4.7, y: 4.55, w: 4.7, h: 0.35, fontSize: 12, color: "94A3B8", align: "right" });
    s.addNotes(
      "SPEAKER: Hiten · 0:15\n" +
      "Three sentences, one per takeaway. Stop at 15:00. Open the floor.\n" +
      "Q&A roles: Edmund = system/architecture/model; Omkar = Demo 2 and checks; Sukanya = study design; Vaishnavi = motivation and related work; Hiten = findings, grader benchmark, limitations."
    );
  }

  // ============================================================ BACKUP · Q&A
  pres.addSection({ title: "Backup" });
  {
    const s = content("Backup", "Backup · questions we expect", "Short answers, with the evidence");
    const qa = [
      ["How do you know pasted code is AI code?", "We don't, and the offer says so. A large paste is a signal, never proof; Skip always works."],
      ["Isn't 5 participants too few?", "Yes for inference, so we report descriptively and give CIs. The re-test targets one question: timing."],
      ["Why not just let students ask, like CodeHelp?", "Students who most need help often don't ask. We offer, but only at a pause and only once."],
      ["Can the AI grader be wrong?", "Yes: 77–83% agreement, one level generous. It shows it's an assessment of this answer, not the student."],
      ["Privacy?", "Code runs in the browser. Nothing goes to a model until Show/Check. The log stores events, not code."],
      ["Why rules, not ML, for timing?", "Predictable and explainable (\"IndexError twice\"), free, and the student can override it."],
    ];
    qa.forEach(([q, a], i) => {
      const col = i % 2, row = Math.floor(i / 2);
      const x = 0.5 + col * 4.6, y = 1.45 + row * 1.2;
      card(s, x, y, 4.4, 1.08, C.background2, `qa-${i}`);
      text(s, q, { x: x + 0.15, y: y + 0.08, w: 4.1, h: 0.3, fontSize: 12, bold: true });
      text(s, a, { x: x + 0.15, y: y + 0.4, w: 4.1, h: 0.65, fontSize: 11, color: C.text2 });
    });
    s.addNotes(
      "Backup only. Jump here if a question needs the evidence on screen.\n\n" +
      "MORE LIKELY QUESTIONS:\n" +
      "• Does accepting help mean it worked? No. P3 accepted everything and still struggled; P4 skipped everything and was fastest. We read acceptance, usability and understanding together.\n" +
      "• Why 3 seconds? Long enough to finish a thought, short enough to feel responsive. It's a guess from the breakpoint literature, and a parameter to test in the re-run.\n" +
      "• Won't students just click Skip forever? They can, and that's a design choice (N3). After two skips we mute that concept, which respects the choice and stays visible.\n" +
      "• Does the trace give away the answer? It shows values, not the explanation; students still have to say why.\n" +
      "• Cost? With GPT-4.1-mini, calls happen only after acceptance. The local Gemma 4 model is free and offline.\n" +
      "• Java? Python-only via Pyodide. The trace and triggers rely on Python's tracing hooks; Java would need a JVM-in-browser or a server sandbox.\n\n" +
      "QUESTIONS TO ASK OUR ASSIGNED TEAM (pick 2+ that fit their talk):\n" +
      "1. Your system acts proactively: what did participants do when it acted at the wrong moment, and how did you measure that?\n" +
      "2. Which design alternative did you reject, and what evidence made you reject it?\n" +
      "3. How did you check the AI's outputs were correct, and how often were they wrong in your testing?\n" +
      "4. Did success in your study depend on participants accepting AI help? How did you separate the tool's effect from prior skill?\n" +
      "5. What would you measure with 30 participants that you couldn't with 5?\n" +
      "6. What data does your system send to a model, and when?"
    );
  }
  {
    const s = content("Backup", "Backup · grader benchmark detail", "Where the grader disagreed with our labels");
    const head = { bold: true, color: "FFFFFF", fill: { color: HEX.dk1 }, fontSize: 12, align: "center" };
    const cell = (v, hi) => ({ text: String(v), options: { align: "center", fontSize: 14, bold: hi, fill: { color: hi ? "DCFCE7" : HEX.lt2 } } });
    const rowLab = (t) => ({ text: t, options: { bold: true, fontSize: 12, fill: { color: HEX.lt2 } } });
    s.addTable([
      [{ text: "Rubric label ↓   Grader →", options: { ...head, align: "left" } }, { text: "correct", options: head }, { text: "partial", options: head }, { text: "incorrect", options: head }],
      [rowLab("correct (9)"), cell(9, true), cell(0), cell(0)],
      [rowLab("partial (6)"), cell(4), cell(2, true), cell(0)],
      [rowLab("incorrect (15)"), cell(0), cell(1), cell(14, true)],
    ], { x: 0.5, y: 1.5, w: 5.2, colW: [2.2, 1.0, 1.0, 1.0], rowH: 0.5, fontFace: "Calibri", color: HEX.dk1, valign: "middle", border: { type: "solid", color: "FFFFFF", pt: 2 } });
    text(s, "Second session (83.3%, κ 0.73). First session: 76.7%, κ 0.63, with 3 wrong answers given partial credit. Same label on repeat runs: 28/30 and 30/30.", { x: 0.5, y: 3.65, w: 5.2, h: 0.8, fontSize: 12, color: C.text2 });
    text(s, "Pattern", { x: 6.1, y: 1.5, w: 3.4, h: 0.3, fontSize: 13, bold: true, color: C.accent1 });
    text(s, "Every error is one level too generous. \"It checks if the number is odd\" (a restatement, no mechanism) gets full credit. Correct answers are never marked down.", { x: 6.1, y: 1.85, w: 3.4, h: 1.5, fontSize: 13 });
    text(s, "Reproduce: node eval/run_grader_benchmark.mjs 2", { x: 6.1, y: 3.5, w: 3.4, h: 0.4, fontSize: 11, fontFace: MONO, color: C.text2 });
    s.addNotes("Backup for 'how accurate is the grader?' Numbers come from concept-aware-ide/eval/results/ (two saved runs plus the reverted checklist run at 56.7%).");
  }

  await pres.writeFile({ fileName: OUT });
  if (applyTheme) {
    await applyTheme(OUT, THEME);
  } else {
    console.warn("PPTX_APPLY_THEME not set: theme colours not written (see build_deck.js).");
  }
  console.log("wrote", OUT);
})().catch((e) => { console.error(e); process.exit(1); });
