"""Generate compact offline Dark Gift definitions from an existing full zhCN cards.json."""

import argparse
import hashlib
import html
import json
import pathlib
import re
from repository_paths import repository_path


def create_catalog(raw: bytes, build: str) -> dict:
    cards = json.loads(raw)
    if not isinstance(cards, list) or len(cards) < 30000:
        raise ValueError("Expected the full cards.json dataset")
    definitions = {}
    for card in cards:
        card_id = card.get("id", "")
        if not (card.get("isBattlegroundsDarkGift") or card_id.startswith("BG36_MidGameEffect_")
                or card_id == "BG36_Button_DarkGift"):
            continue
        text = card.get("text")
        if text:
            text = html.unescape(re.sub(r"<[^>]+>", "", text)).strip()
        # Referenced tags describe terms mentioned by a card, not necessarily keywords granted.
        definitions[card_id] = {
            "name": card.get("name"),
            "text": text,
            "mechanics": card.get("mechanics", []),
            "referencedTags": card.get("referencedTags", []),
            "isDarkGift": bool(card.get("isBattlegroundsDarkGift") or card_id.startswith("BG36_MidGameEffect_000")),
        }
    if not definitions:
        raise ValueError("No Dark Gift definitions in input")
    return {
        "build": build,
        "locale": "zhCN",
        "sourceUrl": f"https://api.hearthstonejson.com/v1/{build}/zhCN/cards.json",
        "sourceSha256": hashlib.sha256(raw).hexdigest(),
        "sourceCardCount": len(cards),
        "scope": "dark_gift_definitions_and_related_effects",
        "definitions": dict(sorted(definitions.items())),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", required=True)
    parser.add_argument("--input", required=True, type=pathlib.Path)
    args = parser.parse_args()
    if not args.build.isdecimal():
        parser.error("--build must be numeric")
    catalog = create_catalog(args.input.read_bytes(), args.build)
    target = repository_path("companionRoot") / "Zoo.Collector.Core/Data/CardDefinitions.zhCN.json"
    target.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Embedded {len(catalog['definitions'])} card definitions: {target}")


if __name__ == "__main__":
    main()
