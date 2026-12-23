def qualifies(gate):
    """Require a net gain over champion with no cap losing solves or duels."""
    margin = 0
    for cap in ("30", "80"):
        match = gate[cap]["champion"]
        pure = gate[cap]["pure"]
        delta = match["wins"] - match["losses"]
        if delta < 0 or match["candidate"] < max(match["baseline"], pure["baseline"]):
            return False
        margin += delta
    return margin > 0


def screen_pass(gate):
    matches = [gate[c]["champion"] for c in ("30","80")]
    return (all(m["candidate"] >= m["baseline"] for m in matches)
            and sum(m["wins"] - m["losses"] for m in matches) > 0)


def qualifies_timed(gate):
    """At each cap protect solves, free-target combos and same-combo moves."""
    gain = 0
    for cap in ("30", "80"):
        for name in ("champion", "v51" if "v51" in gate[cap] else "pure"):
            match = gate[cap][name]
            if (match["wins"] < match["losses"] or match["candidate"] < match["baseline"]
                    or match["comboDelta"] < 0 or match["saved"] < 0):
                return False
            if name == "champion":
                gain += match["wins"] - match["losses"]
    return gain > 0
