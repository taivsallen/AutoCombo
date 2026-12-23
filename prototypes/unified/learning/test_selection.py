import unittest
from selection import qualifies, qualifies_timed


def match(wins, losses, solved, old=20, pure=20):
    return dict(champion=dict(wins=wins, losses=losses, candidate=solved, baseline=old),
                pure=dict(candidate=solved, baseline=pure))


class PromotionTests(unittest.TestCase):
    def test_v6_checks_frozen_baseline_and_incumbent(self):
        gate={cap:{op:dict(wins=2,losses=1,baseline=6,candidate=6,comboDelta=0,saved=2)
                   for op in ("v51","champion")} for cap in ("30","80")}
        self.assertTrue(qualifies_timed(gate))
        gate["80"]["v51"]["saved"]=-1
        self.assertFalse(qualifies_timed(gate))
    def test_paired_gate_requires_real_gain_without_regression(self):
        def scores():
            return {cap:{op:dict(wins=2,losses=1,baseline=7,candidate=7,comboDelta=0,saved=0)
                         for op in ("pure","champion")} for cap in ("30","80")}
        self.assertTrue(qualifies_timed(scores()))
        for cap in ("30","80"):
            for op in ("pure","champion"):
                for key,bad in (("wins",0),("saved",-1),("comboDelta",-1),("candidate",6)):
                    gate=scores()
                    gate[cap][op][key]=bad
                    self.assertFalse(qualifies_timed(gate))
        gate=scores()
        for bucket in gate.values():
            bucket["champion"]["wins"]=1
        self.assertFalse(qualifies_timed(gate))
    def test_both_caps_must_hold(self):
        for bad in (match(9, 2, 19), match(1, 2, 21), match(5, 2, 21, pure=22)):
            self.assertFalse(qualifies({"30": bad, "80": match(10, 0, 29)}))

    def test_ties_do_not_replace(self):
        draw = match(0, 0, 20)
        self.assertFalse(qualifies({"30": draw, "80": draw}))
        self.assertTrue(qualifies({"30": draw, "80": match(4, 2, 21)}))


if __name__ == "__main__":
    unittest.main()
