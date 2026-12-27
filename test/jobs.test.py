"""python3 test/jobs.test.py"""
import itertools
import json
import random
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "fabric"))
import engine  # noqa: E402

OPT, SIM = ROOT / "fabric/jobs/optimize.py", ROOT / "fabric/jobs/simulate.py"


def solve(job, size, **p):
    return engine.solve(job, engine.Plan(job, size, 1, p))["answer"]


def pairs(rng, n, k):
    return [rng.sample(range(n), 2) for _ in range(k)] if n > 1 else []


class Optimize(unittest.TestCase):
    def test_select_matches_brute_force(self):
        rng = random.Random(1)
        for _ in range(120):
            n = rng.randint(1, 10)
            v, c = [rng.randint(0, 30) for _ in range(n)], [rng.randint(0, 20) for _ in range(n)]
            budget, clash = rng.randint(0, 60), pairs(rng, n, rng.randint(0, 4))
            best = max(sum(v[i] for i in s) for r in range(n + 1) for s in itertools.combinations(range(n), r)
                       if sum(c[i] for i in s) <= budget and not any(a in s and b in s for a, b in clash))
            a = solve(OPT, 1, mode="select", value=v, cost=c, budget=budget, conflicts=clash)
            self.assertTrue(a["ok"] and a["proven"])
            self.assertEqual(a["best"], best)

    def test_assign_matches_brute_force(self):
        rng = random.Random(2)
        for _ in range(120):
            n, k = rng.randint(1, 7), rng.randint(1, 3)
            c, clash = [rng.randint(0, 20) for _ in range(n)], pairs(rng, n, rng.randint(0, 4))
            ways = [max(sum(x for x, o in zip(c, w) if o == p) for p in range(k))
                    for w in itertools.product(range(k), repeat=n) if not any(w[a] == w[b] for a, b in clash)]
            a = solve(OPT, 1, mode="assign", cost=c, people=k, conflicts=clash)
            self.assertTrue(a["ok"] and a["proven"])
            self.assertEqual(a["possible"], bool(ways))
            if ways:
                self.assertEqual(a["best"], min(ways))

    def test_unfinished_search_says_so_and_still_bounds_the_best(self):
        rng = random.Random(3)
        c = [rng.randint(10**6, 2 * 10**6) for _ in range(50)]
        a = solve(OPT, 1, mode="select", value=c, cost=c, budget=sum(c) // 2 + 1, conflicts=[[i, i + 1] for i in range(0, 48, 2)])
        self.assertTrue(a["ok"])
        self.assertGreaterEqual(a["limit"], a["best"])
        self.assertEqual(a["proven"], a["limit"] == a["best"])

    def test_lowest_spin_energy_is_the_best_answer(self):
        cases = [dict(mode="select", value=[5, 4, 3], cost=[4, 6, 2], budget=8, conflicts=[]),
                 dict(mode="select", value=[5, 4, 3], cost=[2, 3, 1], budget=6, conflicts=[[0, 1]]),
                 dict(mode="assign", cost=[5, 3, 2, 2], people=2, conflicts=[]),
                 dict(mode="assign", cost=[5, 3, 2, 2], people=2, conflicts=[[1, 2]])]
        for p in cases:
            a = solve(OPT, 1, **p)
            m = a["ising"]
            energy, spins = min((m["offset"] + sum(h * x for h, x in zip(m["h"], s)) + sum(w * s[i] * s[j] for i, j, w in m["J"]), s)
                                for s in itertools.product((-1, 1), repeat=len(m["h"])))
            if p["mode"] == "select":
                self.assertAlmostEqual(-energy, a["best"])
                self.assertEqual(sum(v for v, x in zip(p["value"], spins) if x == 1), a["best"])
            else:
                self.assertAlmostEqual(energy, (2 * a["best"] - sum(p["cost"])) ** 2)

    def test_bad_input_is_refused(self):
        good = dict(mode="select", value=[1], cost=[1], budget=1, conflicts=[])
        for bad in [{}, {"mode": "x"}, {**good, "cost": [-1]}, {**good, "cost": [1.5]}, {**good, "value": []},
                    {**good, "conflicts": [[0, 0]]}, {**good, "conflicts": [[0, 5]]}, {**good, "extra": 1},
                    dict(mode="assign", cost=[1], people=0, conflicts=[]), dict(mode="assign", cost=[1], people=10, conflicts=[])]:
            with self.assertRaises((ValueError, KeyError)):
                solve(OPT, 1, **bad)


class Simulate(unittest.TestCase):
    def test_no_risk_equals_the_formula(self):
        a = solve(SIM, 1, start=100000, monthly=30000, years=10, mean=3, vol=0, target=4000000)
        self.assertTrue(a["ok"])
        self.assertEqual(a["paid"], 3700000)
        for k in ("low", "middle", "high"):
            self.assertLess(abs(a[k] / a["average"] - 1), .003)
        self.assertEqual((a["loss"], a["hit"]), (0, 1))

    def test_risk_spreads_and_blocks_are_independent(self):
        a = solve(SIM, 5, vol=15, years=10)
        self.assertTrue(a["ok"])
        self.assertLess(a["low"], a["middle"])
        self.assertLess(a["middle"], a["high"])
        self.assertIsNone(a["hit"])

    def test_a_single_payment_has_the_known_median(self):
        a = solve(SIM, 10, start=1000000, monthly=0, years=5, mean=5, vol=20)
        self.assertLess(abs(a["middle"] / (1000000 * 1.05**5 * 2.718281828 ** (-.04 * 5 / 2)) - 1), .03)

    def test_a_tilted_result_is_refused(self):
        plan = engine.Plan(SIM, 2, 1, {"years": 10})
        r = {u: plan.job.run(u, 2, None) for u in plan.cost}
        r["1"]["log"] += 300
        self.assertFalse(plan.job.merge(r, 2)["ok"])


class Params(unittest.TestCase):
    def test_input_changes_the_plan_and_reaches_every_worker(self):
        import tempfile
        a, b = (engine.Plan(SIM, 3, 2, {"years": 1, "monthly": m}) for m in (10000, 20000))
        self.assertNotEqual(a.digest, b.digest)
        with tempfile.TemporaryDirectory() as d:
            for i in range(2):
                engine.run(SIM, a, i, d)
            report = engine.merge(SIM, a, d)
            self.assertEqual((report["ok"], report["params"], report["answer"]["paid"]), (True, a.params, 120000))
            self.assertEqual(report["answer"], json.loads(json.dumps(engine.solve(SIM, a)["answer"])))
            with self.assertRaisesRegex(ValueError, "different plan"):
                engine.merge(SIM, b, d)

    def test_a_job_without_input_refuses_params(self):
        with self.assertRaises(ValueError):
            engine.Plan(ROOT / "fabric/jobs/polygon.py", 8, 1, {"x": 1})


if __name__ == "__main__":
    unittest.main()
