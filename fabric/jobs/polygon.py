"""Acceptance workload with a known answer: every dissection of an n-gon.

The walk really visits each dissection (300,159,426,962 at n = 20), so it loads
every core. The number of dissections per cell shape also has a closed form,
(n+k-2)! / ((n-1)! * prod m_i!) for k cells, so a lost, repeated or corrupted
unit cannot pass. It proves that the fabric works; it is not a new result. The
face counts it yields are the Cosmohedron ones of mathematical-physics-records.
"""

import ctypes
import subprocess
from functools import lru_cache
from math import factorial
from pathlib import Path

LOW, HIGH, DEFAULT = 5, 20, 14
SIDE = 21  # MAXN + 1 in polygon.c


def check(n):
    if type(n) is not int or not LOW <= n <= HIGH:
        raise ValueError(f"size must be {LOW}..{HIGH}")


def prepare(workdir):
    subprocess.run(["cc", "-O3", "-march=native", "-shared", "-fPIC", "-o", str(Path(workdir) / "polygon.so"),
                    str(Path(__file__).with_suffix(".c"))], check=True, timeout=120)


@lru_cache(maxsize=None)
def shapes(n):
    """Cell shapes as partitions of n-2 (a cell with s sides counts s-2); index 0 is undivided."""
    def parts(total, top):
        if not total:
            yield ()
        for first in range(min(total, top), 0, -1):
            for rest in parts(total - first, first):
                yield (first, *rest)
    return tuple(parts(n - 2, n - 2))


@lru_cache(maxsize=None)
def table(n):
    kinds = shapes(n)
    index = {k: i for i, k in enumerate(kinds)}
    out = (ctypes.c_int16 * (len(kinds) * SIDE * SIDE))(*[-1] * (len(kinds) * SIDE * SIDE))
    for i, kind in enumerate(kinds):
        for size in set(kind):
            for part in range(1, size):
                rest = list(kind)
                rest.remove(size)
                new = tuple(sorted([*rest, part, size - part], reverse=True))
                out[(i * SIDE + size + 2) * SIDE + part + 2] = index[new]
    return out


def chords(n):
    return [(a, b) for a in range(n) for b in range(a + 2, n) if a or b != n - 1]


def units(n):
    """Subtrees of the walk, split until none is estimated above 1/600 of the whole.

    "3.17" is every set that starts with chords 3 and 17; "3.17=" is that set alone.
    """
    check(n)
    c = chords(n)

    def clear(p, q):
        (a, b), (x, y) = p, q
        return not (a < x < b < y or x < a < y < b)

    later = [[j for j in range(i + 1, len(c)) if clear(c[i], c[j])] for i in range(len(c))]
    todo = [((i,), tuple(later[i])) for i in range(len(c))]
    cut = sum(1.14 ** len(left) for _, left in todo) / 600
    out = [{"id": "=", "cost": 1.0}]
    while todo:
        prefix, left = todo.pop()
        name, cost = ".".join(map(str, prefix)), 1.14 ** len(left)
        if cost <= cut or not left:
            out.append({"id": name, "cost": round(cost, 3)})
            continue
        out.append({"id": name + "=", "cost": 1.0})
        todo += [((*prefix, j), tuple(k for k in left if k > j and clear(c[j], c[k]))) for j in left]
    return out


def run(unit, n, workdir):
    lib = ctypes.CDLL(str(Path(workdir) / "polygon.so"))
    count = (ctypes.c_uint64 * len(shapes(n)))()
    prefix = [int(x) for x in unit.rstrip("=").split(".") if x]
    limit = len(prefix) if unit.endswith("=") else n - 3
    if lib.polygon_walk(n, (ctypes.c_int * max(1, len(prefix)))(*prefix), len(prefix), limit, table(n), count):
        raise RuntimeError(f"unit {unit} rejected")
    return {str(i): v for i, v in enumerate(count) if v}


def closed_form(n, kind):
    out = factorial(n + len(kind) - 2) // factorial(n - 1)
    for size in set(kind):
        out //= factorial(kind.count(size))
    return out


def merge(results, n):
    kinds = shapes(n)
    total = [0] * len(kinds)
    for r in results.values():
        for i, v in r.items():
            total[int(i)] += v
    wrong = [i for i, k in enumerate(kinds) if total[i] != closed_form(n, k)]
    return {"ok": not wrong, "polygon": n, "shapes": len(kinds), "wrong_shapes": len(wrong),
            "dissections": sum(total) - 1}
