"""Savings and investment outlook: many random futures, split into blocks of 1,000.

Money goes in at the start of each month and grows by a random monthly factor
whose average is exactly the given yearly return. size is thousands of futures.
"""

import math
import random

BLOCK = 1000
FINE = 200  # histogram bins per e-fold: 0.5% wide
given = None


def configure(p):
    global given
    given = {"start": 0, "monthly": 30000, "years": 20, "mean": 5, "vol": 15, "target": 0, **p}
    limits = {"start": (0, 1e12), "monthly": (0, 1e10), "years": (1, 60), "mean": (-20, 30), "vol": (0, 100), "target": (0, 1e13)}
    if set(given) != set(limits) or type(given["years"]) is not int:
        raise ValueError("bad input")
    for k, (low, high) in limits.items():
        if type(given[k]) not in (int, float) or not low <= given[k] <= high:
            raise ValueError(f"{k} is out of range")
    if not given["start"] + given["monthly"]:
        raise ValueError("nothing is invested")


def shape():
    vol = given["vol"] / 100 / math.sqrt(12)
    return math.log1p(given["mean"] / 100) / 12 - vol * vol / 2, vol


def paid():
    return given["start"] + given["monthly"] * 12 * given["years"]


def units(size):
    if type(size) is not int or not 1 <= size <= 5000:
        raise ValueError("size must be 1..5000")
    return [{"id": str(i), "cost": 1.0} for i in range(size)]


def run(unit, size, workdir):
    rng = random.Random("relay-simulate-" + unit)
    drift, vol = shape()
    months, monthly, invested, target = given["years"] * 12, given["monthly"], paid(), given["target"]
    gauss, exp = rng.gauss, math.exp
    bins, loss, hit, logs = {}, 0, 0, []
    for _ in range(BLOCK):
        money, log = given["start"], 0.0
        for _ in range(months):
            step = gauss(drift, vol)
            log += step
            money = (money + monthly) * exp(step)
        logs.append(log)
        loss += money < invested * (1 - 1e-9)
        hit += money >= target * (1 - 1e-9)
        b = str(math.floor(math.log(money) * FINE)) if money > 0 else "0"
        bins[b] = bins.get(b, 0) + 1
    # Rounded: processors may differ in the last digit of exp and log.
    return {"bins": bins, "loss": loss, "hit": hit, "log": round(math.fsum(logs), 5)}


def merge(results, size):
    count = BLOCK * len(results)
    total = {}
    for r in results.values():
        for b, c in r["bins"].items():
            total[int(b)] = total.get(int(b), 0) + c
    drift, vol = shape()
    months = given["years"] * 12
    # The summed monthly steps are exactly normal, so the sample mean has a known spread.
    mean = math.fsum(r["log"] for r in results.values()) / count
    near = abs(mean - drift * months) <= 5 * vol * math.sqrt(months / count) + 1e-6
    ok = near and sum(total.values()) == count

    def at(share):
        seen = 0
        for b in sorted(total):
            seen += total[b]
            if seen >= share * count:
                return round(math.exp((b + 0.5) / FINE))

    grow = (1 + given["mean"] / 100) ** (1 / 12)
    average = given["start"] * grow ** months + given["monthly"] * math.fsum(grow ** t for t in range(1, months + 1))
    return {"ok": ok, "futures": count, "paid": round(paid()), "average": round(average),
            "low": at(.05), "quarter": at(.25), "middle": at(.5), "upper": at(.75), "high": at(.95),
            "loss": sum(r["loss"] for r in results.values()) / count,
            "hit": sum(r["hit"] for r in results.values()) / count if given["target"] else None}
