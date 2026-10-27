using Zoo.Collector.IdentityBridge;

/// <summary>Battlegrounds party roster mapping and memory traversal, without the game.</summary>
internal static class PartyRosterChecks
{
    private const ulong Hi = 144115211015832391;

    internal static void Run(Action<bool, string> check)
    {
        check(PartyRosterMapping.MapStatus(3) == "leader" && PartyRosterMapping.MapStatus(2) == "joined"
            && PartyRosterMapping.MapStatus(5) == "joined" && PartyRosterMapping.MapStatus(1) == "joining"
            && PartyRosterMapping.MapStatus(6) == "spectating", "party status mapping");
        check(new int?[] { null, 0, 4, 7, 8, 9, -1 }.All(s => PartyRosterMapping.MapStatus(s) == null), "inactive/leave/vacant statuses are not members");

        var self = new PartySelfInput { Hi = Hi, Lo = 100, Name = "本机", Number = "5929" };
        var slots = new List<PartySlotInput>
        {
            new() { Index = 2, Status = 2, Hi = Hi, Lo = 300 },
            new() { Index = 0, Status = 3, Hi = Hi, Lo = 100 },
            new() { Index = 1, Status = 5, Readied = true, Hi = Hi, Lo = 200 },
            new() { Index = 3, Status = 0 },
            new() { Index = 4, Status = 1, Hi = Hi, Lo = 400 },
            new() { Index = 5, Status = 6, Hi = Hi, Lo = 500 },
            new() { Index = 6, Status = 2 },
        };
        var planner = new List<PartyPlannerInput>
        {
            new() { Hi = Hi, Lo = 200, DisplayName = "规划好友", Rating = 6071 },
            new() { Hi = Hi, Lo = 300, DisplayName = " 陌生人 ", Rating = 8455 },
            new() { Hi = Hi, Lo = 400, DisplayName = "加入中", Rating = 25000 },
        };
        var lookups = new List<(ulong, ulong)>();
        string? Friend(ulong hi, ulong lo) { lookups.Add((hi, lo)); return lo == 200 ? "好友#1234" : null; }
        var members = PartyRosterMapping.Map(slots, planner, self, Friend);
        check(members.Select(m => m.Slot).SequenceEqual(new[] { 0, 1, 2, 4, 5 }), "only occupied member slots, slot ascending");
        var own = members[0];
        check(own.Self && own.Status == "leader" && own.Name == "本机" && own.BattleTag == "本机#5929" && own.DuosRating == null,
            "self uses GetBattleTag and has no planner rating");
        check(own.AccountHi == "144115211015832391" && own.AccountLo == "100", "accounts are exact decimal strings");
        check(members[1].Status == "joined" && members[1].Readied && members[1].BattleTag == "好友#1234"
            && members[1].Name == "好友" && members[1].DuosRating == 6071 && !members[1].Self, "friend gains full tag; tag owns the name part");
        check(members[2].Name == "陌生人" && members[2].BattleTag == null && members[2].DuosRating == 8455, "non-friend keeps planner name and rating without suffix");
        check(members[3].Status == "joining" && members[3].Name == "加入中" && members[3].DuosRating == null, "out-of-range rating dropped");
        check(members[4].Status == "spectating" && members[4].Name == null, "missing planner model leaves name unknown");
        check(!lookups.Contains((Hi, 100)) && lookups.All(l => l.Item1 == Hi), "self never queries friend cache; exact accounts only");

        var noSelf = PartyRosterMapping.Map(slots, planner, null, null);
        check(noSelf.All(m => !m.Self) && noSelf[0].Name == null && noSelf[1].BattleTag == null, "unknown local account never guessed by name");
        var wrongHi = PartyRosterMapping.Map(slots, planner, new PartySelfInput { Hi = Hi + 1, Lo = 100, Name = "本机", Number = "5929" }, null);
        check(!wrongHi[0].Self, "self requires both account words");
        var ambiguous = PartyRosterMapping.Map(new[] { new PartySlotInput { Index = 1, Status = 2, Hi = Hi, Lo = 200 } },
            new[] { new PartyPlannerInput { Lo = 200, DisplayName = "甲" }, new PartyPlannerInput { Lo = 200, DisplayName = "乙" } }, null, null);
        check(ambiguous.Single().Name == null, "ambiguous planner account is not resolved");
        var otherHi = PartyRosterMapping.Map(new[] { new PartySlotInput { Index = 1, Status = 2, Hi = Hi, Lo = 200 } },
            new[] { new PartyPlannerInput { Hi = 7, Lo = 200, DisplayName = "错配" } }, null, null);
        check(otherHi.Single().Name == null, "planner high word must match when present");
        var badTags = PartyRosterMapping.Map(new[] { new PartySlotInput { Index = 1, Status = 2, Hi = Hi, Lo = 200 },
                new PartySlotInput { Index = 0, Status = 3, Hi = Hi, Lo = 100 } },
            new[] { new PartyPlannerInput { Lo = 200, DisplayName = "名字" } },
            new PartySelfInput { Hi = Hi, Lo = 100, Name = "坏 名", Number = "1234" }, (_, _) => "名字#12");
        check(badTags[0].BattleTag == null && badTags[0].Name == "坏 名" && badTags[1].BattleTag == null && badTags[1].Name == "名字",
            "tags outside the website contract are dropped, names kept");
        var longName = PartyRosterMapping.Map(new[] { new PartySlotInput { Index = 1, Status = 2, Hi = Hi, Lo = 200 } },
            new[] { new PartyPlannerInput { Lo = 200, DisplayName = new string('长', 70) + "\u0001" } }, null, null);
        check(longName.Single().Name!.Length == 64, "names bounded to 64 characters");
        var duplicate = PartyRosterMapping.Map(new[] { new PartySlotInput { Index = 1, Status = 2, Hi = Hi, Lo = 200 },
            new PartySlotInput { Index = 1, Status = 2, Hi = Hi, Lo = 300 }, new PartySlotInput { Index = 8, Status = 2, Hi = Hi, Lo = 400 } }, [], null, null);
        check(duplicate.Count == 1 && duplicate[0].AccountLo == "200", "duplicate and out-of-range slots are dropped");

        // Memory traversal over Scry-like objects.
        var errors = new List<string>();
        var fixture = new PartyReader(Root(Instance(
            Members(Member(3, false, Hi, 100), Member(2, false, Hi, 200), Member(2, true, Hi, 300), Member(0, false, null, null)),
            Planner(Model(200, "好友名", 6071), null, Model(300, "陌生人", 8455)))));
        var read = PartyRosterReader.Read(fixture, self, errors);
        check(!read.Failed && errors.Count == 0 && read.Members.Count == 3, "reader copies occupied slots");
        check(read.Members[0].Self && read.Members[1].BattleTag == "好友#5678" && read.Members[2].BattleTag == null
            && read.Members[2].Name == "陌生人" && read.Members[2].DuosRating == 8455 && read.Members[2].Readied, "reader uses planner and private friend lookup");
        check(fixture.Calls.Count == 2 && fixture.Calls.All(a => a.Hi == Hi) && fixture.Calls.Any(a => a.Lo == 300), "friend lookup uses exact slot accounts");

        errors.Clear();
        var none = PartyRosterReader.Read(new PartyReader(Cell(("BaconParty", Cell(("s_instance", null))))), self, errors);
        check(!none.Failed && none.Members.Count == 0 && errors.Count == 0, "no party UI is empty without diagnostic");
        errors.Clear();
        var missingClass = PartyRosterReader.Read(new PartyReader(Cell()), self, errors);
        check(missingClass.Failed && missingClass.Members.Count == 0 && errors.SequenceEqual(new[] { "party_class_unavailable" }), "missing class is a diagnostic");
        errors.Clear();
        var oversized = PartyRosterReader.Read(new PartyReader(Root(Instance(Cell(("_items", new MemorySlots([])), ("_size", 9)), null))), self, errors);
        check(oversized.Failed && oversized.Members.Count == 0 && errors.SequenceEqual(new[] { "party_members:party_member_list_size_invalid" }), "oversized member list fails closed");
        errors.Clear();
        var brokenPlanner = PartyRosterReader.Read(new PartyReader(Root(Instance(Members(Member(3, false, Hi, 100), Member(2, false, Hi, 300)),
            Cell(("m_dataModels", new MemorySlots([], 17)))))), self, errors);
        check(!brokenPlanner.Failed && brokenPlanner.Members.Count == 2 && brokenPlanner.Members[1].Name == null
            && errors.SequenceEqual(new[] { "party_planner:party_planner_size_invalid" }), "planner failure keeps roster with diagnostic");
        errors.Clear();
        var brokenTags = PartyRosterReader.Read(new BrokenPartyReader(Root(Instance(Members(Member(3, false, Hi, 100), Member(2, false, Hi, 200), Member(2, false, Hi, 300)), null))), self, errors);
        check(!brokenTags.Failed && brokenTags.Members.Count == 3 && brokenTags.Members.All(m => m.Self || m.BattleTag == null)
            && errors.SequenceEqual(new[] { "party_battle_tag_cache:InvalidOperationException" }), "friend cache failure reported once");
        errors.Clear();
        var unsupported = PartyRosterReader.Read(new object(), self, errors);
        check(unsupported.Failed && errors.SequenceEqual(new[] { "party_root_unavailable" }), "reader without mirror is a diagnostic");
    }

    private static MemoryCell Cell(params (string Key, object? Value)[] fields) => new(fields.ToDictionary(x => x.Key, x => x.Value));
    private static MemoryCell Root(MemoryCell instance) => Cell(("BaconParty", Cell(("s_instance", instance))));
    private static MemoryCell Instance(MemoryCell members, MemoryCell? planner) => Cell(("m_memberInfo", members), ("m_partyPlanner", planner));
    private static MemoryCell Members(params MemoryCell[] items) => Cell(("_items", new MemorySlots(items.Concat(Enumerable.Repeat<object>(Cell(), 8 - items.Length)).ToArray())), ("_size", items.Length));
    private static MemoryCell Member(int status, bool readied, ulong? hi, ulong? lo) => Cell(("status", status), ("readied", readied), ("slotId", 0),
        ("playerGameAccountId", lo == null ? null : Cell(("EntityId", Cell(("high_", hi), ("low_", lo))))));
    private static MemoryCell Planner(params MemoryCell?[] models) => Cell(("m_dataModels", new MemorySlots(models.Concat(Enumerable.Repeat<MemoryCell?>(null, 7 - models.Length)).ToArray()!)));
    // Mono stores the planner's high word as a signed long.
    private static MemoryCell Model(ulong lo, string name, int rating) => Cell(("m_DisplayName", name), ("m_BattlegroundsDuosRating", rating),
        ("m_GameAccountId", Cell(("m_High", (long)Hi), ("m_Low", (long)lo))));
}

public sealed class PartyAccount { public ulong Hi { get; set; } public ulong Lo { get; set; } }
public sealed class PartyTag { public string Name { get; set; } = ""; public int Number { get; set; } }
public sealed class PartyMirror(MemoryCell root) { public MemoryCell Root { get; } = root; }
public sealed class PartyReader(MemoryCell root)
{
    public List<PartyAccount> Calls { get; } = [];
    private PartyMirror Mirror { get; } = new(root);
    private PartyTag? GetBattleTag(PartyAccount account)
    {
        Calls.Add(account);
        return account.Lo == 200 ? new PartyTag { Name = "好友", Number = 5678 } : null;
    }
}
public sealed class BrokenPartyReader(MemoryCell root)
{
    private PartyMirror Mirror { get; } = new(root);
    private PartyTag? GetBattleTag(PartyAccount account) => throw new InvalidOperationException("secret name");
}
