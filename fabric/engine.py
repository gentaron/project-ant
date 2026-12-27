"""RELAY fabric: split one job over many machines and accept only a complete, checked result.

    python fabric/engine.py plan  JOB.py --size N --shards S
    python fabric/engine.py run   JOB.py --size N --shards S --shard I --out DIR
    python fabric/engine.py merge JOB.py --size N --shards S --out DIR
    python fabric/engine.py solve JOB.py --size N --shards 1     (small jobs: one process, no files)

A job is one Python file with units(n), run(unit, n, workdir), merge(results, n)
and, if it needs a build step, prepare(workdir). run must be deterministic and
return JSON. Standard library only, so any machine with Python 3.10+ can be a
worker. A job that takes input also has configure(params), called with the JSON
object given as --params before anything else. Machines never talk to each other: each derives the same assignment.
"""

import argparse
import faulthandler
import hashlib
import importlib.util
import json
import multiprocessing
import os
import platform
import random
import sys
import tempfile
import time
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

MAX_SHARDS = 20
MAX_UNITS = 100_000
AUDIT = 8  # units recomputed on the merging machine

sys.dont_write_bytecode = True


def canonical(value):
    return json.dumps(value, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()


def load(path, params=None):
    spec = importlib.util.spec_from_file_location("relay_job", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    if hasattr(module, "configure"):
        module.configure(params or {})
    elif params:
        raise ValueError("this job takes no params")
    return module


class Plan:
    """Same inputs give the same plan and the same digest on every machine."""

    def __init__(self, path, size, shards, params=None):
        if type(shards) is not int or not 1 <= shards <= MAX_SHARDS:
            raise ValueError(f"shards must be 1..{MAX_SHARDS}")
        path = Path(path).resolve()
        self.params = params or {}
        self.job, self.size = load(path, self.params), size
        units = self.job.units(size)
        self.cost = {u["id"]: float(u["cost"]) for u in units}
        if not 1 <= len(units) <= MAX_UNITS or len(self.cost) != len(units):
            raise ValueError("no units, too many units or repeated unit ids")
        # The job file and its siblings with the same stem (polygon.py, polygon.c) define the work.
        code = {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                for p in [*path.parent.glob(path.stem + ".*"), Path(__file__)] if p.is_file()}
        self.shards = min(shards, len(units))
        self.digest = hashlib.sha256(canonical([code, size, self.shards, self.cost, self.params])).hexdigest()
        # Longest first onto the least loaded shard; ties by id, never by chance.
        load_, self.groups = [0.0] * self.shards, [[] for _ in range(self.shards)]
        for unit in sorted(self.cost, key=lambda u: (-self.cost[u], u)):
            i = load_.index(min(load_))
            load_[i] += self.cost[unit]
            self.groups[i].append(unit)


def _execute(task):
    unit, size, workdir = task
    start = time.process_time()
    result = _execute.job.run(unit, size, workdir)
    return unit, result, time.process_time() - start


_execute.job = None


def _start(path, params):
    faulthandler.enable()
    _execute.job = load(path, params)


def execute(path, plan, units):
    """Run units on every core of this machine."""
    with tempfile.TemporaryDirectory() as workdir:
        if hasattr(plan.job, "prepare"):
            plan.job.prepare(workdir)
        tasks = [(u, plan.size, workdir) for u in units]
        out, cpu = {}, 0.0
        # An executor, not Pool: Pool waits forever when a worker process is killed.
        with ProcessPoolExecutor(os.cpu_count(), multiprocessing.get_context("spawn"), _start,
                                 (str(path), plan.params)) as pool:
            for unit, result, seconds in pool.map(_execute, tasks):
                out[unit] = result
                cpu += seconds
    return out, cpu


def run(path, plan, shard, out):
    if type(shard) is not int or not 0 <= shard < plan.shards:
        raise ValueError("no such shard")
    start = time.time()
    results, cpu = execute(path, plan, plan.groups[shard])
    record = {"digest": plan.digest, "shard": shard, "results": results,
              "results_sha256": hashlib.sha256(canonical(results)).hexdigest(),
              "machine": {"cpus": os.cpu_count(), "arch": platform.machine()},
              "started": start, "ended": time.time(), "cpu_seconds": round(cpu, 3)}
    Path(out).mkdir(parents=True, exist_ok=True)
    (Path(out) / f"shard-{shard}.json").write_bytes(canonical(record))
    return record


def merge(path, plan, folder):
    """Every shard once, every unit once, same plan, matching hashes, then a recomputed sample."""
    records = {}
    for file in sorted(Path(folder).rglob("shard-*.json")):
        r = json.loads(file.read_bytes())
        if r["digest"] != plan.digest:
            raise ValueError(f"{file.name}: made by a different plan")
        if r["shard"] in records or not 0 <= r["shard"] < plan.shards:
            raise ValueError(f"{file.name}: repeated or unknown shard")
        if hashlib.sha256(canonical(r["results"])).hexdigest() != r["results_sha256"]:
            raise ValueError(f"{file.name}: damaged")
        if set(r["results"]) != set(plan.groups[r["shard"]]):
            raise ValueError(f"{file.name}: wrong units")
        records[r["shard"]] = r
    missing = sorted(set(range(plan.shards)) - set(records))
    if missing:
        raise ValueError(f"missing shards: {missing}")
    results = {u: v for r in records.values() for u, v in r["results"].items()}
    # Cheap units drawn at random here, after every worker has finished, so none can know which.
    cheap = sorted(plan.cost, key=lambda u: (plan.cost[u], u))[:max(1, len(plan.cost) // 2)]
    sample = random.SystemRandom().sample(cheap, min(AUDIT, len(cheap)))
    again, _ = execute(path, plan, sample)
    differ = [u for u in sample if canonical(again[u]) != canonical(results[u])]
    if differ:
        raise ValueError(f"recomputed units differ: {differ}")
    answer = plan.job.merge(results, plan.size)
    wall = max(r["ended"] for r in records.values()) - min(r["started"] for r in records.values())
    cpu = sum(r["cpu_seconds"] for r in records.values())
    return {"schema": "relay.fabric/1", "job": Path(path).name, "size": plan.size,
            "params": plan.params, "digest": plan.digest,
            "ok": answer.get("ok") is True, "answer": answer, "units": len(results), "shards": plan.shards,
            "audited": len(sample), "cpus": sum(r["machine"]["cpus"] for r in records.values()),
            "cpu_seconds": round(cpu, 1), "wall_seconds": round(wall, 1),
            "speedup": round(cpu / wall, 1) if wall > 0 else None}


def solve(path, plan):
    """The whole job in this process, for small problems and hosts without worker processes."""
    start, cpu = time.time(), time.process_time()
    with tempfile.TemporaryDirectory() as workdir:
        if hasattr(plan.job, "prepare"):
            plan.job.prepare(workdir)
        results = {u: plan.job.run(u, plan.size, workdir) for u in plan.cost}
    answer = plan.job.merge(json.loads(canonical(results)), plan.size)
    return {"schema": "relay.fabric/1", "job": Path(path).name, "size": plan.size, "params": plan.params,
            "digest": plan.digest, "ok": answer.get("ok") is True, "answer": answer, "units": len(results),
            "shards": 1, "audited": 0, "cpus": 1, "cpu_seconds": round(time.process_time() - cpu, 1),
            "wall_seconds": round(time.time() - start, 1)}


def main(argv=None):
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("action", choices=["plan", "run", "merge", "solve"])
    p.add_argument("job", type=Path)
    p.add_argument("--size", type=int, required=True)
    p.add_argument("--shards", type=int, required=True)
    p.add_argument("--shard", type=int)
    p.add_argument("--out", type=Path, default=Path("fabric-out"))
    p.add_argument("--params", type=json.loads, default={})
    a = p.parse_args(argv)
    if type(a.params) is not dict:
        raise ValueError("params must be a JSON object")
    plan = Plan(a.job, a.size, a.shards, a.params)
    if a.action == "solve":
        report = solve(a.job, plan)
        print(json.dumps(report))
        return 0 if report["ok"] else 1
    if a.action == "plan":
        print(json.dumps({"digest": plan.digest, "units": len(plan.cost), "matrix": list(range(plan.shards))}))
        return 0
    if a.action == "run":
        r = run(a.job, plan, a.shard, a.out)
        print(f"shard {a.shard}: {len(r['results'])} units, {r['cpu_seconds']} CPU s")
        return 0
    report = merge(a.job, plan, a.out)
    (a.out / "report.json").write_text(json.dumps(report, indent=1))
    print(json.dumps(report, indent=1))
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
