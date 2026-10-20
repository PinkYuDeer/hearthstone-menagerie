"""Offline data integrity checks; optionally regenerate from a pinned full source.

python tools/battle-collector/tests/test_card_metadata_catalog.py --source work/card-catalog/cards-zhCN.json
"""

import argparse
import hashlib
import importlib.util
import json
import pathlib
import sys
import unittest


ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location("card_metadata_generator", ROOT / "update-card-metadata.py")
generator = importlib.util.module_from_spec(spec)
spec.loader.exec_module(generator)
SOURCE = None
BUILD = "253932"


class MetadataCatalogChecks(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.path = ROOT / f"src/Zoo.Collector.Core/Data/CardMetadata.{BUILD}.json"
        cls.catalog = json.loads(cls.path.read_bytes())
        cls.definitions = {}
        for group in cls.catalog["groups"]:
            profile = (group["race"], group["races"], group["tavernTier"], group["rarity"])
            for card_id in group["cardIds"]:
                if card_id in cls.definitions:
                    raise AssertionError("Duplicate generated card ID")
                cls.definitions[card_id] = profile

    def test_complete_pinned_identity(self):
        self.assertEqual(self.catalog["build"], BUILD)
        self.assertEqual(self.catalog["schemaVersion"], 2)
        self.assertEqual(self.catalog["sourceSha256"], generator.PINNED_SOURCES[BUILD])
        self.assertEqual(len(self.definitions), self.catalog["sourceCardCount"])
        self.assertEqual(len(self.definitions), {"253932": 36022, "254477": 36390}[BUILD])
        if BUILD == "253932":
            for name in ["CardNames.zhCN.json", "CardDefinitions.zhCN.json"]:
                other = json.loads((self.path.parent / name).read_bytes())
                self.assertEqual(self.catalog["sourceSha256"], other["sourceSha256"])
                self.assertEqual(self.catalog["build"], other["build"])

    def test_tribes_and_golden_tiers_preserve_source_semantics(self):
        self.assertEqual(self.definitions["BG20_HERO_103_Buddy"][:3], ("QUILBOAR", ["UNDEAD", "QUILBOAR"], 3))
        self.assertEqual(self.definitions["BG24_017"][:3], ("ALL", ["ALL"], 4))
        self.assertEqual(self.definitions["AT_121"][:3], (None, [], 3))
        self.assertEqual(self.definitions["BG24_020"][2], 2)
        self.assertEqual(self.definitions["BG24_020_G"][2], 6)
        self.assertIsNone(self.definitions["BG_BT_258_G"][2])
        self.assertNotIn("unknown", self.definitions)

    def test_rarity_is_source_data_and_absence_stays_unknown(self):
        self.assertEqual(self.definitions["EX1_116"][3], "LEGENDARY")
        self.assertEqual(self.definitions["BG_BT_258_G"][3], "COMMON")
        self.assertIsNone(self.definitions["BG24_017"][3])
        self.assertIsNone(self.definitions["BG20_HERO_103_Buddy"][3])

    def test_generator_rejects_unknown_or_malformed_rarity(self):
        cards = [{"id": f"card-{i}"} for i in range(30000)]
        for rarity in ["MYTHIC", "5", 5, [], ""]:
            cards[0]["rarity"] = rarity
            raw = json.dumps(cards).encode()
            with self.assertRaisesRegex(ValueError, "Invalid rarity"):
                generator.create_catalog(raw, BUILD, hashlib.sha256(raw).hexdigest())

    def test_generator_rejects_unverified_source_and_partial_catalog(self):
        raw = b"[]"
        with self.assertRaisesRegex(ValueError, "SHA-256"):
            generator.create_catalog(raw, "253932", "0" * 64)
        with self.assertRaisesRegex(ValueError, "full cards.json"):
            generator.create_catalog(raw, "253932", hashlib.sha256(raw).hexdigest())
        with self.assertRaisesRegex(ValueError, "numeric build"):
            generator.create_catalog(raw, "latest", hashlib.sha256(raw).hexdigest())

    def test_full_source_roundtrip(self):
        if SOURCE is None:
            self.skipTest("Pass --source to verify all card IDs against the fixed upstream input")
        raw = SOURCE.read_bytes()
        rebuilt = generator.create_catalog(raw, BUILD, generator.PINNED_SOURCES[BUILD])
        self.assertEqual(rebuilt, self.catalog)
        self.assertEqual(json.dumps(rebuilt, ensure_ascii=False, separators=(",", ":")) + "\n", self.path.read_text(encoding="utf-8"))
        for card in json.loads(raw):
            self.assertEqual(self.definitions[card["id"]], (card.get("race"), card.get("races", []), card.get("techLevel"), card.get("rarity")))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=pathlib.Path)
    parser.add_argument("--build", choices=sorted(generator.PINNED_SOURCES), default="253932")
    args, remaining = parser.parse_known_args()
    SOURCE = args.source
    BUILD = args.build
    unittest.main(argv=[__file__, *remaining])
