"""Development-time update of the embedded HearthstoneJSON zhCN name catalog.

Usage: python update-card-names.py --build 253932
The collector itself does not access the network.
"""

import argparse
import hashlib
import json
import pathlib
import urllib.request
from repository_paths import repository_path


def create_catalog(raw: bytes, build: str, source_url: str) -> dict:
    cards = json.loads(raw)
    if not isinstance(cards, list) or len(cards) < 30000:
        raise ValueError("Expected the full cards.json dataset, not collectible-only data")
    names = {}
    for card in cards:
        card_id, name = card.get("id"), card.get("name")
        if not isinstance(card_id, str) or not isinstance(name, str) or not name.strip():
            continue
        if card_id in names and names[card_id] != name:
            raise ValueError(f"Conflicting card name for {card_id}")
        names[card_id] = name
    return {
        "build": build,
        "locale": "zhCN",
        "sourceUrl": source_url,
        "sourceSha256": hashlib.sha256(raw).hexdigest(),
        "sourceCardCount": len(cards),
        "names": dict(sorted(names.items())),
        "dbIds": {str(card["dbfId"]): [card["id"], card.get("type")]
                  for card in cards if isinstance(card.get("dbfId"), int) and isinstance(card.get("id"), str)},
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--build", required=True, help="Fixed Hearthstone build number")
    parser.add_argument("--input", type=pathlib.Path, help="Optional previously downloaded cards.json")
    args = parser.parse_args()
    if not args.build.isdecimal():
        parser.error("--build must be a numeric fixed build")
    url = f"https://api.hearthstonejson.com/v1/{args.build}/zhCN/cards.json"
    if args.input:
        raw = args.input.read_bytes()
    else:
        request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0 ZooBattleCollectorCatalogUpdate"})
        with urllib.request.urlopen(request, timeout=60) as response:
            raw = response.read()
    catalog = create_catalog(raw, args.build, url)
    target = repository_path("companionRoot") / "Zoo.Collector.Core/Data/CardNames.zhCN.json"
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    print(f"Embedded {len(catalog['names'])} card names for build {args.build}: {target}")


if __name__ == "__main__":
    main()
