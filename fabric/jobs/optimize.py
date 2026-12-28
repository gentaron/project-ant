"""Best choice under limits, searched exactly.

select: pick items for the most value within a budget.
assign: share items among people so that the busiest person has the least to do.
Pairs in "conflicts" never go together. size is the search allowance per unit in
thousands of steps. The answer says whether it is proven best or only the best found.
Numbers are integers and items have no names: a run on GitHub Actions is public.
"""

from math import gcd

MAX_ITEMS, MAX_PEOPLE, MAX_NUMBER = 60, 9, 10**12
FRONTIER = 600   # stop splitting once there are this many independent pieces
MAX_SPINS = 40

problem = None


def whole(x, low=0):
    if type(x) is not int or not low <= x <= MAX_NUMBER:
        raise ValueError("numbers must be whole, not negative and not huge")
    return x


class Problem:
    """A state is (depth, path, ...); path holds one digit per decision and names the state."""

    def __init__(self, p, order):
        self.n = len(p["cost"])
        self.order = order
        place = {item: i for i, item in enumerate(order)}
        self.cost = [p["cost"][i] for i in order]
        self.clash = [0] * self.n
        for a, b in p["conflicts"]:
            self.clash[place[a]] |= 1 << place[b]
            self.clash[place[b]] |= 1 << place[a]

    def replay(self, path):
        state = self.root()
        for i in range(len(path)):
            state = next(s for s in self.children(state) if s[1] == path[:i + 1])
        return state


class Select(Problem):
    worst = -1

    def __init__(self, p):
        value, cost = p["value"], p["cost"]
        super().__init__(p, sorted(range(len(cost)), key=lambda i: (-(value[i] / cost[i]) if cost[i] else float("-inf"), i)))
        self.value = [value[i] for i in self.order]
        self.budget = p["budget"]

    def root(self):
        return (0, "", 0, self.budget, 0)

    def children(self, s):
        i, path, value, room, barred = s
        out = []
        if self.cost[i] <= room and not barred >> i & 1:
            out.append((i + 1, path + "1", value + self.value[i], room - self.cost[i], barred | self.clash[i]))
        out.append((i + 1, path + "0", value, room, barred))
        return out

    def bound(self, s):
        """No completion can beat filling the room in order of value per cost, the last item in part."""
        i, _, value, room, barred = s
        for j in range(i, self.n):
            if barred >> j & 1:
                continue
            c = self.cost[j]
            if c > room:
                return value + self.value[j] * room // c
            value += self.value[j]
            room -= c
        return value

    def score(self, path, p):
        """Recomputed from the original input, sharing nothing with the search."""
        chosen = sorted(self.order[i] for i, x in enumerate(path) if x == "1")
        fits = sum(p["cost"][i] for i in chosen) <= p["budget"] and not any(
            a in chosen and b in chosen for a, b in p["conflicts"])
        return (sum(p["value"][i] for i in chosen) if fits else None), {"chosen": chosen}


class Assign(Problem):
    def __init__(self, p):
        cost = p["cost"]
        super().__init__(p, sorted(range(len(cost)), key=lambda i: (-cost[i], i)))
        self.people = p["people"]
        total, k = sum(cost), self.people
        self.floor = max([-(-total // k), *self.cost[:1], *([self.cost[k - 1] + self.cost[k]] if self.n > k else [])])
        self.worst = -total - 1
        self.free = not p["conflicts"]

    def root(self):
        return (0, "", (0,) * self.people, (0,) * self.people)

    def children(self, s):
        i, path, loads, held = s
        out, seen = [], set()
        for w in sorted(range(self.people), key=lambda w: (loads[w], w)):
            alike = loads[w] if self.free else (loads[w], held[w])
            if held[w] & self.clash[i] or alike in seen:
                continue
            seen.add(alike)
            out.append((i + 1, path + str(w), (*loads[:w], loads[w] + self.cost[i], *loads[w + 1:]),
                        (*held[:w], held[w] | 1 << i, *held[w + 1:])))
        return out

    def bound(self, s):
        return -max(self.floor, max(s[2]))

    def score(self, path, p):
        owner = [0] * self.n
        for i, w in enumerate(path):
            owner[self.order[i]] = int(w)
        loads = [sum(c for c, o in zip(p["cost"], owner) if o == w) for w in range(self.people)]
        fits = not any(owner[a] == owner[b] for a, b in p["conflicts"])
        return (-max(loads) if fits else None), {"owner": owner, "loads": loads}


def configure(p):
    global problem
    if p.get("mode") not in ("select", "assign") or set(p) != {"mode", "cost", "conflicts"} | (
            {"value", "budget"} if p["mode"] == "select" else {"people"}):
        raise ValueError("bad input")
    n = len(p["cost"])
    if not 1 <= n <= MAX_ITEMS:
        raise ValueError(f"1 to {MAX_ITEMS} items")
    for x in p["cost"]:
        whole(x)
    for a, b in p["conflicts"]:
        if not 0 <= whole(a) < n or not 0 <= whole(b) < n or a == b:
            raise ValueError("bad pair")
    if p["mode"] == "select":
        if len(p["value"]) != n:
            raise ValueError("one value per item")
        for x in [*p["value"], p["budget"]]:
            whole(x)
    elif whole(p["people"], 1) > MAX_PEOPLE:
        raise ValueError(f"1 to {MAX_PEOPLE} people")
    problem = (Select if p["mode"] == "select" else Assign)(p)
    problem.input = p
    problem.first = dive()


def dive():
    """A first answer: always take the most promising child. None if that runs into a wall."""
    s = problem.root()
    while s[0] < problem.n:
        options = problem.children(s)
        if not options:
            return None
        s = options[0]
    return s


def search(stack, best, limit):
    """Depth first. Returns the best end state found and the highest bound left unexplored."""
    top, steps = problem.bound(best) if best else problem.worst, 0
    while stack:
        s = stack.pop()
        if problem.bound(s) <= top:
            continue
        if s[0] == problem.n:
            best, top = s, problem.bound(s)
            continue
        if steps == limit:
            stack.append(s)
            break
        steps += 1
        stack.extend(reversed(problem.children(s)))
    left = [b for b in map(problem.bound, stack) if b > top]
    return best, max(left, default=None)


def units(size):
    if type(size) is not int or not 1 <= size <= 100_000:
        raise ValueError("size must be 1..100000")
    top = problem.bound(problem.first) if problem.first else problem.worst
    layer = [problem.root()]
    while layer and layer[0][0] < problem.n and len(layer) < FRONTIER:
        layer = [c for s in layer for c in problem.children(s) if problem.bound(c) > top]
    # "first" carries the first answer, so there is work even when nothing can beat it.
    return [{"id": "first", "cost": 0.1}, *({"id": s[1], "cost": 1.0} for s in layer)]


def run(unit, size, workdir):
    if unit == "first":
        return {"path": problem.first and problem.first[1], "open": None}
    best, left = search([problem.replay(unit)], problem.first, size * 1000)
    return {"path": best and best[1], "open": left}


def ising():
    """The same problem as spins for a quantum annealer or QAOA; None when too large."""
    p, n = problem.input, problem.n
    linear, pair, constant = {}, {}, 0

    def add(i, j, w):
        if i == j:
            linear[i] = linear.get(i, 0) + w
        else:
            pair[min(i, j), max(i, j)] = pair.get((min(i, j), max(i, j)), 0) + w

    if p["mode"] == "select":
        g = gcd(*p["cost"]) or 1
        cost, budget = [c // g for c in p["cost"]], min(p["budget"], sum(p["cost"])) // g
        slack, rest = [], budget
        while rest:
            slack.append(min(1 << len(slack), rest))
            rest -= slack[-1]
        weight, fine = cost + slack, sum(p["value"]) + 1
        if len(weight) > MAX_SPINS:
            return None
        for i, v in enumerate(p["value"]):
            add(i, i, -v)
        # fine * (used + slack - budget)^2
        constant += fine * budget * budget
        for i, a in enumerate(weight):
            add(i, i, fine * (a * a - 2 * budget * a))
            for j in range(i):
                add(i, j, 2 * fine * a * weight[j])
    elif p["people"] == 2 and n <= MAX_SPINS:
        weight, fine = p["cost"], sum(p["cost"]) ** 2 + 1
        # (load of person 1 - load of person 0)^2 = (sum of cost * (2x - 1))^2
        total = sum(weight)
        constant += total * total
        for i, a in enumerate(weight):
            add(i, i, 4 * a * a - 4 * total * a)
            for j in range(i):
                add(i, j, 8 * a * weight[j])
        for a, b in p["conflicts"]:
            constant += fine
            add(a, a, -fine)
            add(b, b, -fine)
            add(a, b, 2 * fine)
    else:
        return None
    if p["mode"] == "select":
        for a, b in p["conflicts"]:
            add(a, b, fine)
    # x = (1 + s) / 2
    h, J = [0.0] * len(weight), []
    for i, w in linear.items():
        h[i] += w / 2
        constant += w / 2
    for (i, j), w in sorted(pair.items()):
        if w:
            J.append([i, j, w / 4])
            h[i] += w / 4
            h[j] += w / 4
            constant += w / 4
    return {"items": n, "offset": constant, "h": h, "J": J}


def merge(results, size):
    p = problem.input
    found = []
    for r in results.values():
        if r["path"] is not None:
            score, answer = problem.score(r["path"], p)
            if score is None or len(r["path"]) != problem.n:
                return {"ok": False, "mode": p["mode"], "reason": "an answer breaks the limits"}
            found.append((-score, r["path"], answer))
    left = [r["open"] for r in results.values() if r["open"] is not None]
    if not found:
        return {"ok": True, "mode": p["mode"], "possible": None if left else False, "proven": not left}
    cost, _, answer = min(found, key=lambda f: f[:2])
    limit = max([-cost, *left])
    return {"ok": True, "mode": p["mode"], "possible": True, "proven": limit == -cost,
            "best": abs(cost), "limit": abs(limit), **answer, "ising": ising()}
