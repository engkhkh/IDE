# Nova IDE - a small Python kernel for notebooks (.ipynb) without Jupyter: one process per notebook keeps the variables
# between cells. Requests come as JSON lines on stdin ({"id", "code"}); answers go as JSON lines on stdout:
#   {"id", "type": "stream", "name": "stdout"|"stderr", "text"}
#   {"id", "type": "display", "data": {"text/plain", "text/html", "image/png", ...}}   (the value of the last line, figures)
#   {"id", "type": "error", "ename", "evalue", "traceback": [...]}
#   {"id", "type": "done", "count"}
# Ctrl+C (SIGINT) interrupts the running cell. matplotlib uses the Agg backend; open figures are sent as PNG after a cell.
import ast, base64, io, json, os, sys, traceback

_out = sys.stdout
_cur = {"id": None}
_count = [0]


def send(msg):
    _out.write(json.dumps(msg) + "\n")
    _out.flush()


class Stream(io.TextIOBase):
    def __init__(self, name):
        self.name = name

    def writable(self):
        return True

    def write(self, s):
        if s:
            send({"id": _cur["id"], "type": "stream", "name": self.name, "text": s})
        return len(s)

    def flush(self):
        pass


os.environ.setdefault("MPLBACKEND", "Agg")
sys.stdout = Stream("stdout")
sys.stderr = Stream("stderr")
ns = {"__name__": "__main__", "__builtins__": __builtins__}


def display_data(value):
    data = {"text/plain": repr(value)}
    for meth, mime in (("_repr_html_", "text/html"), ("_repr_markdown_", "text/markdown"), ("_repr_svg_", "image/svg+xml"), ("_repr_png_", "image/png")):
        f = getattr(value, meth, None)
        if callable(f):
            try:
                r = f()
                if r is not None:
                    data[mime] = base64.b64encode(r).decode() if isinstance(r, bytes) else r
            except Exception:
                pass
    return data


def display(*objs):
    for o in objs:
        send({"id": _cur["id"], "type": "display", "data": display_data(o)})


ns["display"] = display


def flush_figures():
    plt = sys.modules.get("matplotlib.pyplot")
    if not plt:
        return
    for num in plt.get_fignums():
        fig = plt.figure(num)
        buf = io.BytesIO()
        fig.savefig(buf, format="png", bbox_inches="tight")
        send({"id": _cur["id"], "type": "display", "data": {"image/png": base64.b64encode(buf.getvalue()).decode(), "text/plain": "<Figure>"}})
    plt.close("all")


def run_cell(code):
    _count[0] += 1
    ns["_i"] = code
    # shell lines: !command
    lines = []
    for line in code.split("\n"):
        s = line.lstrip()
        ind = line[: len(line) - len(s)]
        if s.startswith("!"):
            lines.append(ind + "__import__('subprocess').run(" + repr(s[1:]) + ", shell=True)")
        elif s.startswith("%"):
            lines.append(ind + "pass  # magic " + s)
        else:
            lines.append(line)
    code = "\n".join(lines)
    try:
        tree = ast.parse(code, "<cell>", "exec")
        last = None
        if tree.body and isinstance(tree.body[-1], ast.Expr):
            last = ast.Expression(tree.body.pop().value)
        exec(compile(tree, "<cell>", "exec"), ns)
        if last is not None:
            value = eval(compile(last, "<cell>", "eval"), ns)
            if value is not None:
                ns["_"] = value
                send({"id": _cur["id"], "type": "display", "data": display_data(value), "result": True})
        flush_figures()
    except KeyboardInterrupt:
        send({"id": _cur["id"], "type": "error", "ename": "KeyboardInterrupt", "evalue": "interrupted", "traceback": ["KeyboardInterrupt: the cell was interrupted"]})
    except BaseException as e:  # noqa: B902 (SystemExit too: the kernel keeps running)
        tb = traceback.format_exception(type(e), e, e.__traceback__)
        # drop this file's frames
        tb = [t for t in tb if "nova_kernel.py" not in t]
        send({"id": _cur["id"], "type": "error", "ename": type(e).__name__, "evalue": str(e), "traceback": tb})
    send({"id": _cur["id"], "type": "done", "count": _count[0]})


send({"id": None, "type": "ready", "python": sys.version.split()[0], "executable": sys.executable})
for raw in sys.stdin:
    try:
        req = json.loads(raw)
    except ValueError:
        continue
    _cur["id"] = req.get("id")
    try:
        run_cell(req.get("code", ""))
    except KeyboardInterrupt:
        send({"id": _cur["id"], "type": "done", "count": _count[0]})
