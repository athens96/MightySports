"""The replay ledger must keep result bytes exact even if inventory key order changes."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase

import repeat_check as repeat


class RepeatTest(TestCase):
    def setUp(self):
        self.tmp=TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.original=Path(self.tmp.name)/"a"
        self.copy=Path(self.tmp.name)/"b"
        for root in (self.original,self.copy):
            root.mkdir()
            (root/"stats.json").write_text('{"a":1,"b":2}')
            (root/"run-implementation.json").write_text('{"study":"test"}')
        (self.original/"run-inputs.json").write_text('{"q":1,"r":2}')
        (self.copy/"run-inputs.json").write_text('{"r":2,"q":1}')

    def test_inventory_order_and_unique_keys(self):
        d=repeat.build(self.original,{"first":self.copy})
        self.assertEqual(d["comparisons"]["first"]["normalized"],["run-inputs.json"])
        self.assertEqual(repeat.compare(self.copy,d,"first"),dict(input=1,result=1,implementation=1))
        d["comparisons"]["first"]["records"].append("stats.json")
        with self.assertRaises(ValueError):
            repeat.validate(d)

    def test_different_output_even_if_equivalent_object(self):
        d=repeat.build(self.original,{"first":self.copy})
        (self.copy/"stats.json").write_text('{"b":2,"a":1}')
        with self.assertRaises(ValueError):
            repeat.compare(self.copy,d,None)
        with self.assertRaises(ValueError):
            repeat.build(self.original,{"other":self.copy})

    def test_equivalent_runs_count_once(self):
        d=repeat.build(self.original,{"first":self.copy,"second":self.copy})
        self.assertEqual(repeat.validate(d)["unique"]["result"],1)
        with self.assertRaises(ValueError):
            repeat.build(self.copy,{"same":self.copy})
        with self.assertRaises(ValueError):
            repeat.compare(self.original,d,"missing")

    def test_changed_input_is_never_normalized(self):
        (self.copy/"run-inputs.json").write_text('{"r":3,"q":1}')
        with self.assertRaises(ValueError):
            repeat.build(self.original,{"trial":self.copy})
        (self.copy/"run-inputs.json").write_text('{"q":1,"r":3,"r":2}')
        with self.assertRaises(ValueError):
            repeat.build(self.original,{"trial":self.copy})

