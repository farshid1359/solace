"""SOLACE computation backend.

Reads one JSON request per line on stdin: {"id": ..., "cmd": ..., "params": {...}}
Writes JSON lines on stdout: {"id": ..., "type": "progress"|"result"|"error", "data": ...}
All computations reuse the code of the two research papers:
  Certified_Multiple_PDE_Solutions/code   (certificates, discretizations)
  Multi_Solution_Equilibrium_Operator/code (trained solution-set operators)
"""
import json
import os
import sys
import time
import traceback
import warnings

warnings.filterwarnings("ignore")
os.environ.setdefault("OMP_NUM_THREADS", "2")

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.environ.get("SOLACE_PAPERS_ROOT", os.path.abspath(os.path.join(HERE, "..", "..")))
CERT_CODE = os.path.join(ROOT, "Certified_Multiple_PDE_Solutions", "code")
OPER_CODE = os.path.join(ROOT, "Multi_Solution_Equilibrium_Operator", "code")
sys.path.insert(0, CERT_CODE)
sys.path.insert(0, OPER_CODE)

import numpy as np                      # noqa: E402
import problems as PR                   # noqa: E402
from pdecert import newton, certify     # noqa: E402

_OUT = sys.stdout


def send(msg):
    _OUT.write(json.dumps(msg, default=_default) + "\n")
    _OUT.flush()


def _default(o):
    if isinstance(o, (np.floating,)):
        return float(o)
    if isinstance(o, (np.integer,)):
        return int(o)
    if isinstance(o, np.ndarray):
        return o.tolist()
    return str(o)


def fnum(x):
    x = float(x)
    return x if np.isfinite(x) else None


# ----------------------------------------------------------------------------
# Module 1: certified discovery of multiple solutions
# ----------------------------------------------------------------------------
PROBLEMS = {
    "bratu": dict(
        title="Bratu problem", dim=1,
        equation="u'' + λ e^u = 0 on (0,1),  u(0) = u(1) = 0",
        about="The classical Gelfand–Bratu problem: two solutions for λ below the fold λ* ≈ 3.5138 (one stable, one unstable), none above it.",
        params=[dict(key="lam", label="λ", min=0.1, max=3.6, step=0.01, value=1.0),
                dict(key="n", label="Grid points", min=63, max=511, step=64, value=255, integer=True)]),
    "reaction": dict(
        title="Reaction–diffusion", dim=1,
        equation="D u'' + κ tanh(u) = f(x) on (-1,1),  f manufactured from u* = sin³(w x)",
        about="Benchmark of Zou, Wang & Karniadakis (2025) with many coexisting solutions; D = 0.01, κ = 0.7.",
        params=[dict(key="w", label="Frequency w", min=2, max=8, step=0.5, value=6.0),
                dict(key="n", label="Grid points", min=199, max=799, step=100, value=399, integer=True)]),
    "blayer": dict(
        title="Boundary layer", dim=1,
        equation="ε u'' − u u' + u = 0 on (−½,½),  u(−½) = 1, u(½) = −1",
        about="A singularly perturbed problem with interior and boundary layers; three solutions for ε = 0.06.",
        params=[dict(key="eps", label="ε", min=0.03, max=0.2, step=0.01, value=0.06),
                dict(key="n", label="Grid points", min=199, max=599, step=100, value=399, integer=True)]),
    "square2d": dict(
        title="Quadratic nonlinearity (2D)", dim=2,
        equation="Δu + u² = s sin(πx) sin(πy) on (0,1)²,  u = 0 on the boundary",
        about="Breuer, McKenna & Plum (2003); the number of solutions grows with s (s = 800 is the classical case).",
        params=[dict(key="s", label="s", min=0, max=1000, step=10, value=800),
                dict(key="N", label="Grid (N × N)", min=15, max=39, step=8, value=23, integer=True)]),
    "allen": dict(
        title="Allen–Cahn (2D)", dim=2,
        equation="−ε Δu + u³ − u = 0 on (0,1)²,  u = 1 on x = 0,1;  u = −1 on y = 0,1",
        about="Phase-separation problem; for ε = 0.01 two stable and one unstable solution.",
        params=[dict(key="eps", label="ε", min=0.005, max=0.05, step=0.001, value=0.01),
                dict(key="N", label="Grid (N × N)", min=15, max=39, step=8, value=23, integer=True)]),
}


def build_problem(name, p):
    if name == "bratu":
        return PR.bratu(float(p["lam"]), int(p["n"]))
    if name == "reaction":
        return PR.reaction(float(p["w"]), int(p["n"]))
    if name == "blayer":
        return PR.boundary_layer(float(p["eps"]), int(p["n"]))
    if name == "square2d":
        return PR.square2d(float(p["s"]), int(p["N"]))
    if name == "allen":
        return PR.allen_cahn2d(float(p["eps"]), int(p["N"]))
    raise ValueError(f"unknown problem {name}")


def initial_guess(name, P, rng):
    if name == "bratu":
        return PR.grf_init(P.n, rng, scale=rng.uniform(0.5, 12), power=rng.choice([1.5, 2, 3]))
    if name == "reaction":
        lin = np.interp(P.meta["x"], [-1, 1], P.meta["bc"])
        return lin + PR.grf_init(P.n, rng, scale=rng.uniform(0.5, 3), power=rng.choice([0.5, 1, 1.5, 2]))
    if name == "blayer":
        lin = np.interp(P.meta["x"], [-0.5, 0.5], [1, -1])
        return lin + PR.grf_init(P.n, rng, scale=rng.uniform(0.5, 4), power=1.5)
    if name == "square2d":
        return PR.grf_init(P.meta["N"], rng, dim=2, scale=rng.uniform(5, 30) * (1 + float(P.meta["s"]) / 200),
                           power=rng.choice([1, 1.5, 2, 3]))
    if name == "allen":
        return PR.grf_init(P.meta["N"], rng, dim=2, scale=rng.uniform(0.5, 2), power=rng.choice([1, 2]))
    raise ValueError(name)


def grid_info(P, dim):
    if dim == 1:
        return dict(x=P.meta["x"].tolist())
    return dict(N=int(P.meta["N"]))


def cmd_problems(params, emit):
    return {k: {kk: vv for kk, vv in v.items()} for k, v in PROBLEMS.items()}


def cmd_discover(params, emit):
    name = params["problem"]
    spec = PROBLEMS[name]
    P = build_problem(name, params["values"])
    starts = int(params.get("starts", 40))
    deflate = bool(params.get("deflation", True))
    rng = np.random.default_rng(int(params.get("seed", 0)))
    sols, t0 = [], time.time()
    conv = 0
    for t in range(starts):
        u0 = initial_guess(name, P, rng)
        known = [s["u"] for s in sols] if deflate else ()
        u, res, it, ok = newton(P, u0, tol=1e-9, maxit=60, deflate=known)
        if ok:
            conv += 1
            u, *_ = newton(P, u, tol=1e-13, maxit=5)
            if not any(np.max(np.abs(u - s["u"])) <= s["Rmax"] for s in sols):
                c = certify(P, u)
                if c["ok"]:
                    sols.append(dict(u=u, bound=c["bound"], Rmax=c["Rmax"], morse=c.get("morse"),
                                     res=c["res"], time=c["time"]))
        emit(dict(done=t + 1, total=starts, found=len(sols), converged=conv))
    sols.sort(key=lambda s: float(np.mean(s["u"])))
    out = [dict(u=s["u"].tolist(), bound=fnum(s["bound"]), Rmax=fnum(s["Rmax"]), morse=s["morse"],
                res=fnum(s["res"]), time=fnum(s["time"]), umax=fnum(np.max(s["u"])), umin=fnum(np.min(s["u"])),
                mean=fnum(np.mean(s["u"]))) for s in sols]
    min_sep = None
    if len(sols) > 1:
        min_sep = fnum(min(np.max(np.abs(a["u"] - b["u"])) for i, a in enumerate(sols) for b in sols[i + 1:]))
    return dict(problem=name, dim=spec["dim"], grid=grid_info(P, spec["dim"]), solutions=out,
                starts=starts, converged=conv, elapsed=time.time() - t0, min_sep=min_sep, n=P.n,
                symmetric=all(s["morse"] is not None for s in sols) if sols else None)


# ----------------------------------------------------------------------------
# Module 2: learned solution-set operator
# ----------------------------------------------------------------------------
_MODELS = {}


def models():
    if not _MODELS:
        import torch
        import msdata as M
        from msop import SetOperator
        torch.set_num_threads(2)
        for name in ("rd_full", "sq_full"):
            path = os.path.join(OPER_CODE, "results", f"{name}.pt")
            ck = torch.load(path, weights_only=False)
            net = SetOperator(ck["kind"], ck["K"], ck["n_out"])
            net.load_state_dict(ck["state"]); net.eval()
            _MODELS[name] = net
        _MODELS["M"] = M
    return _MODELS


def run_operator(kind, inst, kmax=8):
    import torch
    from msop import rd_inputs, sq_inputs, SQ_SCALE
    mm = models()
    M = mm["M"]
    net = mm["rd_full" if kind == "rd" else "sq_full"]
    t0 = time.perf_counter()
    with torch.no_grad():
        if kind == "rd":
            X, L = rd_inputs([inst]); U, Pl, Mo = net(X); U = (U + L[:, None])[0].numpy().astype(float)
        else:
            X, _ = sq_inputs([inst]); U, Pl, Mo = net(X); U = U[0].numpy().astype(float) * SQ_SCALE
        p = torch.sigmoid(Pl)[0].numpy(); mcls = Mo[0].argmax(-1).numpy()
    t_net = time.perf_counter() - t0
    keep = [int(k) for k in np.where(p > 0.5)[0]]
    P = M.rd_problem(inst) if kind == "rd" else PR.square2d(inst["s"], M.N2)
    sols, its = [], 0
    for k in keep:
        if kind == "rd":
            u, ok, it = M.rd_newton(U[k].copy(), inst["f"], inst["bc"], maxit=kmax)
        else:
            u, ok, it = M.sq_newton(U[k].copy(), inst["s"], maxit=kmax, tol=1e-9)
        its += it
        if not ok or any(np.max(np.abs(u - s["u"])) <= max(s["Rmax"], 1e-6) for s in sols):
            continue
        c = certify(P, u)
        if c["ok"]:
            sols.append(dict(u=u, bound=c["bound"], Rmax=c["Rmax"], morse=c.get("morse"), pred_morse=int(mcls[k]),
                             slot=k))
    t_total = time.perf_counter() - t0
    sols.sort(key=lambda s: float(np.mean(s["u"])))
    return dict(slots=[U[k].tolist() for k in keep], slot_p=[float(p[k]) for k in keep],
                solutions=[dict(u=s["u"].tolist(), bound=fnum(s["bound"]), Rmax=fnum(s["Rmax"]), morse=s["morse"],
                                pred_morse=s["pred_morse"], mean=fnum(np.mean(s["u"])), umax=fnum(np.max(s["u"])))
                           for s in sols],
                t_net=t_net, t_total=t_total, newton_its=its)


def run_baseline(kind, inst, M_starts, seed=0):
    mm = models(); M = mm["M"]
    rng = np.random.default_rng(seed)
    P = M.rd_problem(inst) if kind == "rd" else PR.square2d(inst["s"], M.N2)
    t0 = time.perf_counter(); cands, its = [], 0
    for _ in range(M_starts):
        if kind == "rd":
            u, ok, it = M.rd_newton(M.rd_init(rng, inst), inst["f"], inst["bc"], maxit=30)
        else:
            u, ok, it = M.sq_newton(M.sq_init(rng, inst["s"]), inst["s"], maxit=30, tol=1e-9)
        its += it
        if ok and all(np.max(np.abs(u - c)) > 1e-6 for c in cands):
            cands.append(u)
    n_cert = 0
    certified = []
    for u in cands:
        if any(np.max(np.abs(u - v)) <= r for v, r in certified):
            continue
        c = certify(P, u, morse=False)
        if c["ok"]:
            certified.append((u, c["Rmax"])); n_cert += 1
    return dict(found=n_cert, newton_its=its, t_total=time.perf_counter() - t0,
                solutions=[u.tolist() for u, _ in certified])


def rd_instance(A, w, phi):
    M = models()["M"]
    us = lambda t: A * np.sin(w * t + phi) ** 3
    s, c = np.sin(w * M.X1 + phi), np.cos(w * M.X1 + phi)
    upp = A * (6 * w ** 2 * s * c ** 2 - 3 * w ** 2 * s ** 3)
    f = M.D * upp + M.KAP * np.tanh(us(M.X1))
    return dict(f=f, bc=(float(us(-1.0)), float(us(1.0))))


def cmd_rd_predict(params, emit):
    M = models()["M"]
    inst = rd_instance(float(params["A"]), float(params["w"]), float(params["phi"]))
    emit(dict(stage="Running the solution-set operator…"))
    r = run_operator("rd", inst)
    out = dict(x=M.X1.tolist(), f=inst["f"].tolist(), bc=inst["bc"], operator=r)
    if int(params.get("compare", 0)) > 0:
        emit(dict(stage=f"Running random-start Newton with {int(params['compare'])} starts…"))
        out["baseline"] = run_baseline("rd", inst, int(params["compare"]))
    return out


def cmd_sq_predict(params, emit):
    M = models()["M"]
    inst = dict(s=float(params["s"]))
    emit(dict(stage="Running the solution-set operator…"))
    r = run_operator("sq", inst)
    out = dict(N=M.N2, s=inst["s"], operator=r)
    if int(params.get("compare", 0)) > 0:
        emit(dict(stage=f"Running random-start Newton with {int(params['compare'])} starts…"))
        out["baseline"] = run_baseline("sq", inst, int(params["compare"]))
    return out


def cmd_sq_diagram(params, emit):
    path = os.path.join(OPER_CODE, "results", "eval_sq.json")
    if not os.path.exists(path):
        return dict(sweep=[], ref=[])
    E = json.load(open(path))
    return dict(sweep=E.get("sweep", []), ref=E.get("ref_sweep", []))


def cmd_ping(params, emit):
    import scipy
    return dict(python=sys.version.split()[0], numpy=np.__version__, scipy=scipy.__version__, root=ROOT,
                models=all(os.path.exists(os.path.join(OPER_CODE, "results", f"{n}.pt")) for n in ("rd_full", "sq_full")))


def cmd_warmup(params, emit):
    models()
    return dict(ok=True)


COMMANDS = dict(ping=cmd_ping, problems=cmd_problems, discover=cmd_discover, rd_predict=cmd_rd_predict,
                sq_predict=cmd_sq_predict, sq_diagram=cmd_sq_diagram, warmup=cmd_warmup)


def main():
    send(dict(id=None, type="ready", data=dict(root=ROOT)))
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        rid = req.get("id")
        try:
            fn = COMMANDS[req["cmd"]]
            res = fn(req.get("params", {}), lambda d: send(dict(id=rid, type="progress", data=d)))
            send(dict(id=rid, type="result", data=res))
        except Exception as e:  # report errors to the UI
            send(dict(id=rid, type="error", data=dict(message=str(e), trace=traceback.format_exc())))


if __name__ == "__main__":
    main()
