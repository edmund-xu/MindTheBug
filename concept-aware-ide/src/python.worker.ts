import { loadPyodide } from "pyodide";

// Initialize Python runtime
const pyodidePromise = loadPyodide({
  indexURL: "https://cdn.jsdelivr.net/pyodide/v0.29.3/full/",
});

// Records every executed line of the student's program,
// with variable values and the values of the expressions
// that usually hide the misconception: conditions
// (if/elif/while) and list indexes. The trace comes from
// real execution, so it cannot be hallucinated.
const TRACE_SCRIPT = `
import sys, io, json, ast, contextlib, re

MAX_STEPS = 150
steps = []
out = io.StringIO()
src_lines = student_code.splitlines()

def short(value):
    text = repr(value)
    return text if len(text) <= 48 else text[:45] + "..."

SAFE_NODES = (
    ast.Expression, ast.Name, ast.Load, ast.Constant, ast.BinOp,
    ast.UnaryOp, ast.Compare, ast.BoolOp, ast.Subscript, ast.Attribute,
    ast.Add, ast.Sub, ast.Mult, ast.Div, ast.FloorDiv, ast.Mod, ast.Pow,
    ast.USub, ast.Not, ast.And, ast.Or, ast.Eq, ast.NotEq, ast.Lt,
    ast.LtE, ast.Gt, ast.GtE, ast.In, ast.NotIn, ast.Is, ast.IsNot,
    ast.Slice, ast.Tuple,
)

def safe_eval(expr, frame):
    # Only side-effect-free expressions: names, numbers,
    # operators, comparisons. No calls.
    try:
        tree = ast.parse(expr.strip(), mode="eval")
    except SyntaxError:
        return None
    if not all(isinstance(n, SAFE_NODES) for n in ast.walk(tree)):
        return None
    try:
        return ("ok", eval(compile(tree, "<watch>", "eval"),
                           frame.f_globals, frame.f_locals))
    except Exception as error:
        return ("error", type(error).__name__)

OP_SYMBOLS = {"Add": "+", "Sub": "-", "Mult": "*", "Div": "/",
              "FloorDiv": "//", "Mod": "%", "Pow": "**"}

COND = re.compile(r"^\\s*(?:if|elif|while)\\s+(.+?):\\s*(?:#.*)?$")
SUBSCRIPT = re.compile(r"([A-Za-z_][A-Za-z_0-9]*)\\[([^\\[\\]:]+)\\]")

def watches_for(line_text, frame):
    watches = []
    match = COND.match(line_text)
    if match:
        expr = match.group(1)
        result = safe_eval(expr, frame)
        if result and result[0] == "ok":
            watches.append({"kind": "condition", "expr": expr.strip(),
                            "value": short(result[1])})
        # Also show each side of a comparison, e.g. number % 2.
        try:
            node = ast.parse(expr.strip(), mode="eval").body
            if isinstance(node, ast.Compare):
                left = ast.get_source_segment(expr.strip(), node.left)
                if left and not isinstance(node.left, (ast.Name, ast.Constant)):
                    sub = safe_eval(left, frame)
                    if sub and sub[0] == "ok":
                        watches.insert(0, {"kind": "expr", "expr": left,
                                           "value": short(sub[1])})
        except Exception:
            pass
    # Mixed-type arithmetic, e.g. "20" + 1 -> str + int.
    try:
        statement = ast.parse(line_text.strip())
        for node in ast.walk(statement):
            if not isinstance(node, ast.BinOp):
                continue
            left_src = ast.get_source_segment(line_text.strip(), node.left)
            right_src = ast.get_source_segment(line_text.strip(), node.right)
            left = safe_eval(left_src or "", frame)
            right = safe_eval(right_src or "", frame)
            if not left or not right or left[0] != "ok" or right[0] != "ok":
                continue
            left_type = type(left[1]).__name__
            right_type = type(right[1]).__name__
            numeric = {"int", "float", "bool"}
            if left_type != right_type and not (
                left_type in numeric and right_type in numeric
            ):
                symbol = OP_SYMBOLS.get(type(node.op).__name__, "?")
                repeat = symbol == "*" and "int" in (left_type, right_type)
                if repeat:
                    continue
                op = ast.get_source_segment(line_text.strip(), node) or ""
                watches.append({
                    "kind": "types",
                    "expr": op,
                    "value": f"{left_type} {symbol} {right_type}",
                    "mismatch": True,
                })
    except SyntaxError:
        pass
    for name, index_expr in SUBSCRIPT.findall(line_text):
        container = safe_eval(name, frame)
        index = safe_eval(index_expr, frame)
        if not container or container[0] != "ok" or not index or index[0] != "ok":
            continue
        try:
            size = len(container[1])
        except Exception:
            continue
        if isinstance(index[1], int) and isinstance(container[1], (list, tuple, str)):
            valid = f"0..{size - 1}" if size else "none (empty)"
            watches.append({
                "kind": "index",
                "expr": f"{name}[{index_expr.strip()}]",
                "value": f"index {index[1]}, valid {valid}",
                "outOfRange": not (-size <= index[1] < size),
            })
    return watches

def snapshot(frame):
    values = {}
    for key, value in frame.f_locals.items():
        if key.startswith("__") or callable(value) or isinstance(value, type(sys)):
            continue
        values[key] = short(value)
    return values

class TraceLimit(Exception):
    pass

def tracer(frame, event, arg):
    if frame.f_code.co_filename != "<student>":
        return tracer
    if event == "line":
        if len(steps) >= MAX_STEPS:
            raise TraceLimit()
        line_no = frame.f_lineno
        text = src_lines[line_no - 1] if 0 < line_no <= len(src_lines) else ""
        steps.append({
            "line": line_no,
            "vars": snapshot(frame),
            "watches": watches_for(text, frame),
            "output": out.getvalue(),
        })
    return tracer

error = None
truncated = False
namespace = {"__name__": "__main__"}

with contextlib.redirect_stdout(out):
    try:
        code_obj = compile(student_code, "<student>", "exec")
        sys.settrace(tracer)
        exec(code_obj, namespace)
    except TraceLimit:
        truncated = True
    except SyntaxError as syntax_error:
        error = {"type": "SyntaxError", "message": str(syntax_error.msg),
                 "line": syntax_error.lineno}
    except BaseException as runtime_error:
        line = None
        tb = runtime_error.__traceback__
        while tb is not None:
            if tb.tb_frame.f_code.co_filename == "<student>":
                line = tb.tb_lineno
            tb = tb.tb_next
        error = {"type": type(runtime_error).__name__,
                 "message": str(runtime_error), "line": line}
    finally:
        sys.settrace(None)

json.dumps({"steps": steps, "error": error, "truncated": truncated,
            "output": out.getvalue()})
`;

type TraceRequest = {
  kind: "trace";
  code: string;
};

// Listen for Python code from React
self.onmessage = async (
  event: MessageEvent<string | TraceRequest>
) => {
  const data = event.data;

  if (typeof data === "object" && data.kind === "trace") {
    try {
      const pyodide = await pyodidePromise;

      pyodide.globals.set("student_code", data.code);

      const result = await pyodide.runPythonAsync(TRACE_SCRIPT);

      self.postMessage({
        kind: "trace",
        success: true,
        trace: JSON.parse(String(result)),
      });
    } catch (error) {
      self.postMessage({
        kind: "trace",
        success: false,
        message: String(error),
      });
    }

    return;
  }

  try {
    // Wait until Python is ready
    const pyodide = await pyodidePromise;

    // Send student's code into Python
    pyodide.globals.set("student_code", data);

    // Execute Python and capture output
    const result = await pyodide.runPythonAsync(`
import io
import contextlib
import traceback

output = io.StringIO()

with contextlib.redirect_stdout(output):
    with contextlib.redirect_stderr(output):
        try:
            exec(student_code, {"__name__": "__main__"})
        except BaseException:
            traceback.print_exc()

output.getvalue()
`);

    // Send output back to React
    self.postMessage({
      success: true,
      output: String(result),
    });

  } catch (error) {
    // Handle execution or initialization errors
    self.postMessage({
      success: false,
      output: String(error),
    });
  }
};
