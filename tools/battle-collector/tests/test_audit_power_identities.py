import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "audit-power-identities.py"
SPEC = importlib.util.spec_from_file_location("audit_power_identities", SCRIPT)
audit = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(audit)


def row(body, method="DebugPrintPower"):
    return f"D 12:00:00.0000000 GameState.{method}() - {body}\n"


def name(player, value):
    return row(f"PlayerID={player}, PlayerName={value}", "DebugPrintGame")


def player(entity, number, hi="1", lo="1"):
    return row(f"Player EntityID={entity} PlayerID={number} GameAccountId=[hi={hi} lo={lo}]")


class PowerIdentityAuditTests(unittest.TestCase):
    def test_games_are_isolated_and_late_build_updates_first_game(self):
        lines = [name(1, "BeforeGame#8888"), row("CREATE_GAME"),
                 row("BuildNumber=254477", "DebugPrintGame"),
                 row("GameType=GT_BATTLEGROUNDS_FRIENDLY", "DebugPrintGame"),
                 player(2, 1), name(1, "FirstGame#1000"), row("CREATE_GAME"),
                 row("GameType=GT_BATTLEGROUNDS_DUO", "DebugPrintGame"), name(1, "SecondGame"),
                 row("BuildNumber=254478", "DebugPrintGame")]
        report = audit.audit_lines(iter(lines))
        first, second = report["games"]
        self.assertEqual(report["lineCount"], 10)
        self.assertEqual(report["namesBeforeFirstCreateGame"], 1)
        self.assertEqual((first["build"], second["build"]), ("254477", "254478"))
        self.assertEqual(first["gameTypes"], ["GT_BATTLEGROUNDS_FRIENDLY"])
        self.assertEqual(second["gameTypes"], ["GT_BATTLEGROUNDS_DUO"])
        self.assertEqual((first["startLine"], first["firstNameLine"], first["linesFromCreateToFirstName"]), (2, 6, 4))
        self.assertEqual((second["startLine"], second["firstNameLine"], second["linesFromCreateToFirstName"]), (7, 9, 2))
        self.assertEqual(second["declaredPlayerEntities"], 0)
        self.assertEqual(second["nonvirtualNames"], 0)
        self.assertEqual(second["unknownAccountNames"]["bareNames"], 1)

    def test_build_before_create_is_retained_but_names_are_not(self):
        report = audit.audit_lines([row("BuildNumber=254477", "DebugPrintGame"),
                                    name(1, "Earlier#1000"), row("CREATE_GAME"), player(2, 1)])
        game = report["games"][0]
        self.assertEqual(game["build"], "254477")
        self.assertEqual(game["nameRowsDistinct"], 0)
        self.assertIsNone(game["firstNameLine"])
        self.assertIsNone(game["linesFromCreateToFirstName"])

    def test_names_before_accounts_and_large_decimal_ids_are_exact(self):
        lines = [row("CREATE_GAME"), name(1, "SameLabel#00012345678901234567890"),
                 name(2, "SameLabel#2000"), player(2, 1, "18446744073709551615", "9007199254740992"),
                 player(3, 2, "18446744073709551615", "9007199254740993"),
                 player(3, 2, "18446744073709551615", "9007199254740993"),
                 name(1, "SameLabel#00012345678901234567890"), name(1, "SameLabel")]
        game = audit.audit_lines(lines)["games"][0]
        self.assertEqual(game["declaredPlayerEntities"], 2)
        self.assertEqual(game["nonzeroAccounts"], 2)
        self.assertEqual(game["verifiedPlayerIds"], 2)
        self.assertEqual(game["nameRowsDistinct"], 3)
        self.assertEqual((game["nonvirtualNames"], game["fullBattleTags"], game["bareNames"]), (3, 2, 1))
        self.assertEqual(game["unknownAccountNames"]["distinctRawNames"], 0)

    def test_zero_and_dummy_names_are_excluded_even_when_account_nonzero(self):
        lines = [row("CREATE_GAME"), name(1, "ZeroAccount#1000"), player(2, 1, "000", "0000"),
                 player(3, 2, "1", "2"), row("tag=BACON_DUMMY_PLAYER value=1"), name(2, "Dummy#2000"),
                 player(4, 3, "1", "3"), name(3, "LaterDummy#3000"),
                 row("TAG_CHANGE Entity=[entityName=DoNotMatchMe id=4 zone=PLAY] tag=BACON_DUMMY_PLAYER value=1"),
                 player(5, 4, "1", "4"), name(4, "NumericDummy#4000"),
                 row("TAG_CHANGE Entity=5 tag=BACON_DUMMY_PLAYER value=1"),
                 name(5, "Unknown#5000"), player(6, 6, "0", "6"), name(6, "Real#6000")]
        game = audit.audit_lines(lines)["games"][0]
        self.assertEqual(game["declaredPlayerEntities"], 5)
        self.assertEqual(game["nonzeroAccounts"], 4)
        self.assertEqual(game["nonvirtualAccounts"], 1)
        self.assertEqual((game["virtualPlayers"], game["dummyPlayerEntities"]), (4, 3))
        self.assertEqual((game["nonvirtualNames"], game["fullBattleTags"]), (1, 1))
        self.assertEqual(game["excludedVirtualNames"]["distinctRawNames"], 4)
        self.assertEqual(game["unknownAccountNames"]["fullBattleTags"], 1)

    def test_only_exact_debug_print_game_names_and_headers_are_accepted(self):
        lines = [row("CREATE_GAME"), player(2, 1), name(1, "Trusted#1000")]
        for method in ("DebugPrintPower", "DebugPrintEntityChoices", "DebugPrintOptions"):
            lines.extend([row("PlayerID=1, PlayerName=WrongMethod#2000", method),
                          row("PlayerID=2, PlayerName=WrongMethod#2002", method),
                          row("BuildNumber=999999", method)])
        lines.extend([row("GameState.DebugPrintGame() - PlayerID=3, PlayerName=Nested#3000"),
                      "D 12:00:00.0000000 PowerTaskList.DebugPrintGame() - PlayerID=4, PlayerName=Task#4000\n",
                      row("CREATE_GAME", "DebugPrintGame")])
        report = audit.audit_lines(lines)
        self.assertEqual(len(report["games"]), 1)
        game = report["games"][0]
        self.assertEqual((game["nonvirtualNames"], game["nameRowsDistinct"]), (1, 1))
        self.assertIsNone(game["build"])

    def test_unknown_conflicting_and_invalid_tags_are_never_verified(self):
        lines = [row("CREATE_GAME"), name(1, "Unknown#1000"), name(2, "Conflicting#2000"),
                 player(2, 2, "1", "2"), player(3, 2, "1", "3"), player(4, 3, "1", "4"),
                 name(3, "BareName"), name(3, "ZeroSuffix#0000"), name(3, "NonNumeric#abc"),
                 name(3, "UnicodeDigits#１２３４"), name(3, "UNKNOWN ENTITY"), name(3, "Valid#0001")]
        game = audit.audit_lines(lines)["games"][0]
        self.assertEqual(game["unknownAccountNames"]["distinctRawNames"], 2)
        self.assertEqual(game["verifiedPlayerIds"], 1)
        self.assertEqual((game["fullBattleTags"], game["bareNames"], game["incompleteTaggedNames"], game["placeholderNames"]), (1, 1, 3, 1))

    def test_empty_stream_and_iteration_without_bulk_read(self):
        self.assertEqual(audit.audit_lines(iter(()))["lineCount"], 0)

        class SinglePass:
            def __iter__(self):
                yield row("CREATE_GAME")
                yield name(1, "Unknown#1234")

            def read(self, *args):
                raise AssertionError("must not bulk-read the log")

        self.assertEqual(audit.audit_lines(SinglePass())["games"][0]["unknownAccountNames"]["fullBattleTags"], 1)

    def test_cli_writes_only_aggregate_json_and_never_modifies_input(self):
        private_name, private_hi, private_lo = "PrivateCanaryName#7654321", "18446744073709551615", "9007199254740993"
        with tempfile.TemporaryDirectory() as directory:
            source = Path(directory) / "PrivateCanarySource.log"
            output = Path(directory) / "summary.json"
            raw = "".join([row("CREATE_GAME"), name(1, private_name), player(2, 1, private_hi, private_lo)])
            source.write_text(raw, encoding="utf-8")
            completed = subprocess.run([sys.executable, str(SCRIPT), str(source), "--output", str(output)],
                                       capture_output=True, text=True, check=True)
            report = json.loads(completed.stdout)
            self.assertEqual(json.loads(output.read_text(encoding="utf-8")), report)
            self.assertFalse(report["rawLogsWritten"])
            for private in (private_name, private_hi, private_lo, str(source), source.name):
                self.assertNotIn(private, completed.stdout + completed.stderr + output.read_text(encoding="utf-8"))
            self.assertEqual(source.read_text(encoding="utf-8"), raw)
            rejected = subprocess.run([sys.executable, str(SCRIPT), str(source), "--output", str(source)],
                                      capture_output=True, text=True)
            self.assertNotEqual(rejected.returncode, 0)
            self.assertEqual(source.read_text(encoding="utf-8"), raw)
            self.assertNotIn(str(source), rejected.stderr)

    def test_cli_read_errors_do_not_echo_private_path(self):
        with tempfile.TemporaryDirectory() as directory:
            missing = Path(directory) / "PrivateCanaryMissing.log"
            completed = subprocess.run([sys.executable, str(SCRIPT), str(missing)], capture_output=True, text=True)
            self.assertNotEqual(completed.returncode, 0)
            self.assertNotIn(str(missing), completed.stderr)
            self.assertNotIn(missing.name, completed.stderr)


if __name__ == "__main__":
    unittest.main()
