"""Build the compact, complete offline race/tavern-tier/rarity catalog from full cards.json.

The input is pinned by SHA-256. This development tool never downloads data, and
the collector never accesses the network. Game costs are deliberately excluded.
"""

import argparse
import hashlib
import json
import pathlib
from repository_paths import repository_path
import re


PINNED_SOURCES = {
    "253932": "41d3047f6c8b43c36b21a4bc76a34eeeb5c949cd27d088cf7709356fe4db6b6e",
    "254477": "7ff9627035798920ce2a842cf9d882b092190f001dd3b956cf4048e9ddfc3838",
}


def create_catalog(raw: bytes, build: str, expected_sha256: str) -> dict:
    if not re.fullmatch(r"[1-9][0-9]*", build):
        raise ValueError("Expected a fixed numeric build")
    digest = hashlib.sha256(raw).hexdigest()
    if not re.fullmatch(r"[0-9a-f]{64}", expected_sha256) or digest != expected_sha256:
        raise ValueError("Input does not match the pinned source SHA-256")
    cards = json.loads(raw)
    if not isinstance(cards, list) or len(cards) < 30000:
        raise ValueError("Expected full cards.json, including noncollectible and golden cards")
    groups = {}
    seen = set()
    for card in cards:
        card_id = card.get("id")
        if not isinstance(card_id, str) or not card_id or card_id in seen:
            raise ValueError(f"Absent or duplicate card ID: {card_id!r}")
        seen.add(card_id)
        race, races, tier = card.get("race"), card.get("races", []), card.get("techLevel")
        rarity = card.get("rarity")
        if race is not None and (not isinstance(race, str) or not race):
            raise ValueError(f"Invalid primary race: {card_id}")
        if not isinstance(races, list) or any(not isinstance(r, str) or not r for r in races):
            raise ValueError(f"Invalid race list: {card_id}")
        if len(set(races)) != len(races) or (race is not None and race not in races):
            raise ValueError(f"Inconsistent race list: {card_id}")
        if tier is not None and (type(tier) is not int or tier <= 0):
            raise ValueError(f"Invalid tavern tier: {card_id}")
        if rarity is not None and (not isinstance(rarity, str) or rarity not in {"COMMON", "FREE", "RARE", "EPIC", "LEGENDARY"}):
            raise ValueError(f"Invalid rarity: {card_id}")
        # Keep each card's own techLevel, including golden variants whose data
        # differs from the normal card. Do not infer from IDs, names, or pairs.
        key = (race, tuple(races), tier, rarity)
        groups.setdefault(key, []).append(card_id)
    profiles = [
        {"race": race, "races": list(races), "tavernTier": tier, "rarity": rarity, "cardIds": sorted(ids)}
        for (race, races, tier, rarity), ids in groups.items()
    ]
    profiles.sort(key=lambda group: group["cardIds"][0])
    return {
        "schemaVersion": 2,
        "build": build,
        "locale": "zhCN",
        "sourceUrl": f"https://api.hearthstonejson.com/v1/{build}/zhCN/cards.json",
        "sourceSha256": digest,
        "sourceCardCount": len(cards),
        "scope": "all_card_ids_static_races_own_tech_level_and_rarity",
        "groups": profiles,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", required=True)
    parser.add_argument("--input", required=True, type=pathlib.Path)
    parser.add_argument("--source-sha256", help="Required for a build not in PINNED_SOURCES")
    parser.add_argument("--output", type=pathlib.Path, help="Default: Data/CardMetadata.<build>.json")
    args = parser.parse_args()
    expected = args.source_sha256 or PINNED_SOURCES.get(args.build)
    if expected is None:
        parser.error("Provide --source-sha256 for this build after verifying its fixed source")
    catalog = create_catalog(args.input.read_bytes(), args.build, expected)
    target = args.output or repository_path("companionRoot") / f"Zoo.Collector.Core/Data/CardMetadata.{args.build}.json"
    target.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Embedded {catalog['sourceCardCount']} card IDs in {len(catalog['groups'])} shared metadata profiles: {target}")


if __name__ == "__main__":
    main()
