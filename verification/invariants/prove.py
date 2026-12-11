"""Run with Python 3 and z3 on PATH (or libz3 installed). No network/services."""
from pathlib import Path
import ctypes as C
import ctypes.util
import json
import re
import shutil
import subprocess

ROOT = Path(__file__).resolve().parents[2]
def source(path):
    return (ROOT / path).read_text()

def solver(smt):
    if z3 := shutil.which("z3"):
        return subprocess.run([z3, "-in"], input=smt, text=True,
                              capture_output=True, check=True, timeout=30).stdout.strip()
    lib = C.CDLL(ctypes.util.find_library("z3") or "libz3.so.4")
    def bind(name, restype, argtypes):
        f = getattr(lib, name)
        f.restype, f.argtypes = restype, argtypes
        return f
    ptr = C.c_void_p
    cfg = bind("Z3_mk_config", ptr, [])()
    ctx = bind("Z3_mk_context", ptr, [ptr])(cfg)
    try:
        return bind("Z3_eval_smtlib2_string", C.c_char_p, [ptr, C.c_char_p])(
            ctx, smt.encode()).decode().strip()
    finally:
        bind("Z3_del_context", None, [ptr])(ctx)
        bind("Z3_del_config", None, [ptr])(cfg)

def single(pattern, text):
    hits = re.findall(pattern, text)
    if len(hits) != 1:
        raise ValueError(f"Expected one match, got {len(hits)}: {pattern}")
    return hits[0]

# Translate the small SQL arithmetic fragment actually stored in these source files.
# Unknown syntax, multiple statements at a call site, or new operators fail closed.
def expr(raw):
    raw = raw.strip()
    for op in (">=", "+", "-"):
        if op in raw:
            a, b = raw.split(op, 1)
            return f"({op} {expr(a)} {expr(b)})"
    return {"$2":"q", "$3":"c", "0":"0", "balance":"b", "held":"h"}[raw]

def wallet(path):
    raw = single(r'"(UPDATE wallets SET [^"]+ RETURNING balance,\s*held)"',
                 source("packages/platform/src/" + path))
    return wallet_from_literal(raw)

cases = []
def obligation(name, assumptions, claim, expect="unsat"):
    # Check assumptions are satisfiable first; an impossible precondition is not a proof.
    cases.append((name, assumptions, claim, expect))

def wallet_case(name, transition, extra, claim):
    b, h, guard = transition
    obligation(name, f"(and (<= 0 h) (<= h b) {guard} {extra})",
               f"(let ((newB {b}) (newH {h})) {claim})")

safe = "(and (<= 0 newH) (<= newH newB))"
# platform.ts contains two updates; isolate by the defining SQL literal, not arbitrary
# textual statements elsewhere. Each occurrence is independently checked.
p = "packages/platform/src/"
def platform_mutation(prefix):
    raw = single(r'("UPDATE wallets SET '+prefix+r'[^"]+ RETURNING balance,held")',source(p+"platform.ts"))
    # Reuse the same parser without substituting a model in lieu of the source.
    return wallet_from_literal(raw)

def wallet_from_literal(raw):
    raw = re.sub(r"\s+", "", raw.strip('"').lower())
    columns, rest = raw.removeprefix("updatewalletsset").split("whereworkspace_id=$1")
    after = {"held": "h", "balance": "b"}
    for assignment in columns.split(","):
        col, value = assignment.split("=")
        if col not in after:
            raise ValueError(col)
        after[col] = expr(value)
    guard = rest.split("returning")[0]
    if guard and not guard.startswith("and"):
        raise ValueError(guard)
    return after["balance"], after["held"], expr(guard[3:]) if guard else "true"

hold = wallet("accept.ts")
release = wallet("executor.ts")
moderation_release = wallet("moderation-rewrite.ts")
adjust = platform_mutation("balance=balance")
settle = platform_mutation("held=held")
wallet_case("wallet/hold", hold, "(<= 0 q)", safe)
wallet_case("wallet/executor-release", release, "(<= 0 q)", safe)
wallet_case("wallet/moderation-release", moderation_release, "(<= 0 q)", safe)
wallet_case("wallet/signed-adjustment", adjust, "true", safe)
wallet_case("wallet/settle", settle, "(and (<= 0 c) (<= c q) (<= q h))", safe)
wallet_case("wallet/settle increases free balance by reserved minus charged",
            settle, "(and (<= 0 c) (<= c q) (<= q h))",
            "(= (- newB newH) (+ (- b h) (- q c)))")
# Mutation/sensitivity check: a settlement lacking the reserved<=held assumption can fail.
bnext, hnext, g = settle
obligation("wallet/missing-reservation precondition", f"(and (<= 0 h) (<= h b) (<= 0 c) (<= c q) {g})",
           f"(and (<= 0 {hnext}) (<= {hnext} {bnext}))", "sat")

credit = source("packages/plugin-sdk/src/credit-amount.ts")
scale = int(single(r'const SCALE = ([\d_]+)n;', credit).replace("_",""))
if scale != 10**12:
    raise ValueError("Revisit decimal scale and fixed-point model")
obligation("credits/magnitude integer quotient and remainder reconstruct units", "true",
           f"(let ((m (ite (< b 0) (- b) b))) (= b (* (ite (< b 0) (- 1) 1) (+ (* (div m {scale}) {scale}) (mod m {scale})))))")
price = source("packages/platform/src/credit-amount.ts")
if "tokens * (creditUnits(perMillion) / 1_000_000n)" not in price or r"\d{1,6}" not in price:
    raise ValueError("Revisit token pricing model")
# q denotes a rate in millionths of one credit per million tokens. Its fixed-point
# representation is q*10^6. No truncation can occur for this price grammar.
obligation("credits/token rate division is exact", "(and (<= 0 q) (<= 0 c))",
           "(= (* c q) (* c (div (* q 1000000) 1000000)))")

bill = source(p + "model-access/media-billing.ts")
for marker in ['(unit * BigInt(count)) / ("images" in delivered ? 1n : 1000n)',
               "const charge = total < limit ? total : limit;",
               "waived: formatCredits(total - charge)"]:
    if marker not in bill:
        raise ValueError("Revisit delivery billing model: " + marker)
for meter, divisor in [("images", 1), ("milliseconds", 1000)]:
    obligation("media/" + meter + " no overcharge and no unaccounted units",
               "(and (<= 0 q) (<= 0 c) (<= c 9007199254740991) (<= 0 h))",
               f"(let ((total (div (* q c) {divisor}))) (let ((charged (ite (< total h) total h))) (let ((waived (- total charged))) (and (<= 0 charged) (<= charged h) (<= 0 waived) (= (+ charged waived) total)))))")

axis = int(single(r'maxCanvasGridAxis = (\d+);',source("packages/plugin-sdk/src/canvas-grid.ts")))
grid = source("packages/platform/src/grid-crop.ts")
for marker in ["Math.floor(info.width / cols)", "const left = col * cellWidth;",
               "col === cols - 1 ? info.width - left : cellWidth",
               "Math.floor(info.height / rows)", "const top = row * cellHeight;",
               "row === rows - 1 ? info.height - top : cellHeight",
               "info.width >= cols * minimumCellPixels", "info.height >= rows * minimumCellPixels"]:
    if marker not in grid:
        raise ValueError("Revisit grid model: "+marker)
for count in range(1, axis + 1):
    bounds = [f"(* {i} (div b {count}))" for i in range(count)]
    end = lambda i: f"(+ {bounds[i]} "+(f"(- b {bounds[i]})" if i==count-1 else f"(div b {count})")+")"
    props = [f"(= {bounds[0]} 0)", f"(= {end(count-1)} b)"]
    for i in range(count):
        props.append(f"(< {bounds[i]} {end(i)})")
        if i+1<count:
            props.append(f"(= {end(i)} {bounds[i+1]})")
    obligation(f"grid/{count} contiguous positive cells exhaust dimension",
               f"(>= b {count})", "(and "+" ".join(props)+")")

def check(name, smt, *expected):
    result = solver("(set-option :timeout 10000)\n" + smt)
    verdict = "/".join(expected)
    if result.split() != list(expected):
        raise RuntimeError(f"{name}: expected {verdict}, got {result!r}")
    print(f"{verdict}  {name}")

preamble = "\n".join(f"(declare-const {v} Int)" for v in ["b","h","q","c"])
for name, assumptions, claim, expected in cases:
    check(name, preamble + f"\n(assert {assumptions})\n(check-sat)\n(assert (not {claim}))\n(check-sat)", "sat", expected)

scope = json.loads(source("verification/invariants/scope.json"))
for path in scope["studioModels"]["files"]:
    check(path, source(path), "sat", "unsat")
canvas_saves = scope["canvasSaves"]
check(canvas_saves["model"], source(canvas_saves["model"]), *canvas_saves["expected"])
