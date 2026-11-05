#!/usr/bin/env python3
"""Count identity evidence in one explicitly supplied Power.log, without exporting it.

Usage:
    python audit-power-identities.py PATH_TO_POWER_LOG [--output SUMMARY.json]

The input is read one line at a time. CREATE_GAME starts a separate game; a
BuildNumber header is allowed before or after it. PlayerName is accepted only
from GameState.DebugPrintGame. Names are associated only by that game's PlayerID,
including when an account declaration follows the name. Zero accounts and any
explicit BACON_DUMMY_PLAYER=1 entity exclude that PlayerID from verified counts.

Each name count is a distinct (PlayerID, raw PlayerName) observation, not a count
of people: one player can have both a full tag and a later bare-name observation.
nonvirtualNames/fullBattleTags/bareNames count only IDs with exactly one declared
nonzero, non-dummy account. Unknown or conflicting account mappings are reported
separately in unknownAccountNames; they are never counted as verified players.
A full tag ends in ASCII digits with a positive numeric value; leading zeroes
are allowed and never rewritten. Names containing an invalid # suffix and log
placeholders are separate from bare names. Account components are compared as
decimal strings, never floating point. No names, account values, name hashes,
source paths, or raw log text are emitted. --output writes only the summary.

firstNameLine is an absolute, one-based line number (including virtual names);
linesFromCreateToFirstName is its zero-based distance from the CREATE_GAME line.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import sys
from typing import Iterable


LOG_ROW = re.compile(
    r"^\s*(?:[A-Z]\s+[0-9]{2}:[0-9]{2}:[0-9]{2}(?:\.[0-9]+)?\s+)?"
    r"GameState\.(DebugPrintPower|DebugPrintGame)\(\)\s*-\s*(.*)$"
)
PLAYER = re.compile(
    r"Player EntityID=([0-9]+) PlayerID=([0-9]+) "
    r"GameAccountId=\[hi=([0-9]+) lo=([0-9]+)\]\s*"
)
NAME = re.compile(r"PlayerID=([0-9]+),\s*PlayerName=(.*)")
BUILD = re.compile(r"BuildNumber=([1-9][0-9]*)\s*")
GAME_TYPE = re.compile(r"GameType=(GT_[A-Z0-9_]+)\s*")
ENTITY_TAG = re.compile(r"tag=([A-Z0-9_]+) value=(\S+)\s*")
DUMMY_CHANGE = re.compile(r"TAG_CHANGE Entity=(.+) tag=BACON_DUMMY_PLAYER value=1\s*")
REFERENCE_ID = re.compile(r"(?:^|\s)id=([0-9]+)(?=\s|\])")


def decimal_key(value: str) -> str:
    """Canonical decimal equality without integer-size or precision limits."""
    return value.lstrip("0") or "0"


def name_kind(value: str) -> str:
    if value.strip().upper() in {"UNKNOWN", "UNKNOWN ENTITY"}:
        return "placeholderNames"
    if "#" not in value:
        return "bareNames"
    label, _, suffix = value.rpartition("#")
    if label.strip() and re.fullmatch(r"[0-9]+", suffix) and suffix.strip("0"):
        return "fullBattleTags"
    return "incompleteTaggedNames"


def name_counts(rows: Iterable[dict[bytes, str]]) -> dict[str, int]:
    result = {"distinctRawNames": 0, "fullBattleTags": 0, "bareNames": 0,
              "incompleteTaggedNames": 0, "placeholderNames": 0}
    for names in rows:
        for kind in names.values():
            result["distinctRawNames"] += 1
            result[kind] += 1
    return result


class Game:
    def __init__(self, index: int, start_line: int, build: str | None):
        self.index = index
        self.start_line = start_line
        self.build = build
        self.game_types: set[str] = set()
        # Keep all declarations so repeated entities do not inflate counts and
        # contradictory mappings cannot silently turn into verified identities.
        self.declarations: set[tuple[str, str, str, str]] = set()
        self.dummy_entities: set[str] = set()
        self.current_player_entity: str | None = None
        self.names: dict[str, dict[bytes, str]] = {}
        self.first_name_line: int | None = None

    def observe_name(self, player_id: str, value: str, line_number: int) -> None:
        if player_id == "0" or not value.strip():
            return
        if self.first_name_line is None:
            self.first_name_line = line_number
        # Actual names need not remain in memory after classification. Hashes
        # exist only for per-game duplicate suppression and are never exported.
        digest = hashlib.sha256(value.encode("utf-8")).digest()
        self.names.setdefault(player_id, {})[digest] = name_kind(value)

    def observe_power(self, body: str) -> None:
        if match := ENTITY_TAG.fullmatch(body):
            if (self.current_player_entity is not None
                    and match.group(1) == "BACON_DUMMY_PLAYER" and match.group(2) == "1"):
                self.dummy_entities.add(self.current_player_entity)
            return
        self.current_player_entity = None
        if match := PLAYER.fullmatch(body):
            entity_id, player_id, hi, lo = map(decimal_key, match.groups())
            self.declarations.add((entity_id, player_id, hi, lo))
            self.current_player_entity = entity_id
        elif match := DUMMY_CHANGE.fullmatch(body):
            reference = match.group(1)
            if re.fullmatch(r"[0-9]+", reference):
                self.dummy_entities.add(decimal_key(reference))
            elif reference.startswith("[") and (entity := REFERENCE_ID.search(reference)):
                self.dummy_entities.add(decimal_key(entity.group(1)))
            # Bare entity names are deliberately not used as identity keys.

    def summary(self) -> dict:
        virtual_ids = {player for entity, player, hi, lo in self.declarations
                       if (hi, lo) == ("0", "0") or entity in self.dummy_entities}
        accounts: dict[str, set[tuple[str, str]]] = {}
        for _, player, hi, lo in self.declarations:
            if player != "0" and player not in virtual_ids:
                accounts.setdefault(player, set()).add((hi, lo))
        verified_ids = {player for player, values in accounts.items() if len(values) == 1}
        verified = name_counts(rows for player, rows in self.names.items() if player in verified_ids)
        unknown = name_counts(rows for player, rows in self.names.items()
                              if player not in verified_ids and player not in virtual_ids)
        excluded = name_counts(rows for player, rows in self.names.items() if player in virtual_ids)
        return {
            "index": self.index,
            "build": self.build,
            "gameTypes": sorted(self.game_types),
            "startLine": self.start_line,
            "firstNameLine": self.first_name_line,
            "linesFromCreateToFirstName": None if self.first_name_line is None
                else self.first_name_line - self.start_line,
            "declaredPlayerEntities": len({row[0] for row in self.declarations}),
            "nonzeroAccounts": len({(hi, lo) for _, _, hi, lo in self.declarations
                                    if (hi, lo) != ("0", "0")}),
            "nonvirtualAccounts": len({account for values in accounts.values() for account in values}),
            "verifiedPlayerIds": len(verified_ids),
            "virtualPlayers": len(virtual_ids),
            "dummyPlayerEntities": len({entity for entity, _, _, _ in self.declarations
                                        if entity in self.dummy_entities}),
            "nameRowsDistinct": sum(len(rows) for rows in self.names.values()),
            "nonvirtualNames": verified["distinctRawNames"],
            "fullBattleTags": verified["fullBattleTags"],
            "bareNames": verified["bareNames"],
            "incompleteTaggedNames": verified["incompleteTaggedNames"],
            "placeholderNames": verified["placeholderNames"],
            "unknownAccountNames": unknown,
            "excludedVirtualNames": excluded,
        }


def audit_lines(lines: Iterable[str]) -> dict:
    """Consume a single stream without keeping raw lines or prior-game identities."""
    games: list[dict] = []
    game: Game | None = None
    build: str | None = None
    names_before_first_create = 0
    line_count = 0
    for line_count, raw in enumerate(lines, start=1):
        match = LOG_ROW.fullmatch(raw.rstrip("\r\n"))
        if not match:
            continue
        method, body = match.groups()
        if method == "DebugPrintPower" and body.strip() == "CREATE_GAME":
            if game is not None:
                games.append(game.summary())
            game = Game(len(games) + 1, line_count, build)
            continue
        if method == "DebugPrintGame":
            if game is not None:
                game.current_player_entity = None
            if observed := BUILD.fullmatch(body):
                build = observed.group(1)
                if game is not None:
                    game.build = build
            elif observed := NAME.fullmatch(body):
                player_id, value = observed.groups()
                if decimal_key(player_id) != "0" and value.strip():
                    if game is None:
                        names_before_first_create += 1
                    else:
                        game.observe_name(decimal_key(player_id), value, line_count)
            elif game is not None and (observed := GAME_TYPE.fullmatch(body)):
                game.game_types.add(observed.group(1))
        elif game is not None:
            game.observe_power(body)
    if game is not None:
        games.append(game.summary())
    return {"schemaVersion": 1, "rawLogsWritten": False, "lineCount": line_count,
            "namesBeforeFirstCreateGame": names_before_first_create, "games": games}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("power_log", type=Path, help="Explicit path to one local Power.log or Power_old.log")
    parser.add_argument("--output", type=Path, help="Explicit destination for the aggregate JSON summary")
    args = parser.parse_args(argv)
    try:
        if args.output is not None and (args.output.resolve() == args.power_log.resolve()
                or args.output.exists() and args.power_log.exists() and os.path.samefile(args.output, args.power_log)):
            parser.error("The summary output must not replace the input log.")
        with args.power_log.open("r", encoding="utf-8-sig", errors="replace") as stream:
            result = audit_lines(stream)
        payload = json.dumps(result, ensure_ascii=True, indent=2) + "\n"
        if args.output is not None:
            args.output.parent.mkdir(parents=True, exist_ok=True)
            args.output.write_text(payload, encoding="utf-8")
        sys.stdout.write(payload)
        return 0
    except OSError as error:
        # Exception strings can contain a source path. Report only a safe class.
        parser.error(f"Could not read the log or write the summary ({type(error).__name__}).")
    return 2


if __name__ == "__main__":
    raise SystemExit(main())
