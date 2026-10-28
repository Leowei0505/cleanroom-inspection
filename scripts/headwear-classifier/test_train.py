import importlib.util
import unittest
from pathlib import Path


MODULE_PATH = Path(__file__).with_name("train.py")
SPEC = importlib.util.spec_from_file_location("headwear_train", MODULE_PATH)
TRAIN = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(TRAIN)


class HeadwearLabelTests(unittest.TestCase):
    def test_ordinary_cap_is_ng_even_when_only_sideburns_are_visible(self):
        sample = {"relativePath": "hat-01.jpg", "humanReview": {"status": "ACCEPTED", "basicEquipment": {"hood": "PRESENT"}, "wearCorrectness": {"hood": ["UNAPPROVED_HEADWEAR_TYPE"]}}}
        self.assertEqual(TRAIN.confirmed_label(sample), "NG")

    def test_approved_hood_allows_sideburn_only_and_rejects_other_visible_hair(self):
        base = {"relativePath": "hat-13.jpg", "humanReview": {"status": "ACCEPTED", "basicEquipment": {"hood": "PRESENT"}, "wearCorrectness": {"hood": []}}}
        self.assertEqual(TRAIN.confirmed_label(base), "PASS")
        exposed = {**base, "humanReview": {**base["humanReview"], "wearCorrectness": {"hood": ["HAIR_EXPOSED"]}}}
        self.assertEqual(TRAIN.confirmed_label(exposed), "NG")

    def test_missing_headwear_presence_cannot_be_assigned_a_provisional_label(self):
        with self.assertRaisesRegex(ValueError, "review is missing"):
            TRAIN.confirmed_label({"relativePath": "unreviewed.jpg"})
        uncertain = {"relativePath": "uncertain.jpg", "humanReview": {"status": "MODIFIED", "basicEquipment": {"hood": "UNABLE_TO_CONFIRM"}, "wearCorrectness": {"hood": []}}}
        with self.assertRaisesRegex(ValueError, "uncertain"):
            TRAIN.confirmed_label(uncertain)


if __name__ == "__main__":
    unittest.main()
