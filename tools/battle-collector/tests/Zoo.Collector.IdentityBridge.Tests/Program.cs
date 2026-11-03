using Zoo.Collector.IdentityBridge;

var passed = 0;
void Check(bool ok, string name)
{
    if (!ok) throw new InvalidOperationException(name);
    passed++;
}
var reader = new CacheReader();
var known = new Account { Hi = 10, Lo = 11 };
var errors = new List<string>();
Check(ParticipantIdentityFallback.Resolve(reader, known, "", errors) == "缓存昵称#1234", "missing lobby name");
Check(ParticipantIdentityFallback.Resolve(reader, known, "缓存昵称", errors) == "缓存昵称#1234", "nickname supplements tag");
Check(ParticipantIdentityFallback.Resolve(reader, known, "日志昵称#4321", errors) == "日志昵称#4321", "preserve already complete tag");
Check(reader.Calls.Count == 2 && reader.Calls.All(x => ReferenceEquals(x, known)), "exact observed account only");
Check(ParticipantIdentityFallback.Resolve(reader, new Account { Hi = 10, Lo = 12 }, "原昵称", errors) == "原昵称", "unknown cache preserves observed nickname");
Check(ParticipantIdentityFallback.Resolve(reader, new Account { Hi = 11, Lo = 11 }, "", errors) == "", "high and low must match");
Check(ParticipantIdentityFallback.Resolve(reader, null, "", errors) == "", "no account does not lookup");
Check(ParticipantIdentityFallback.Resolve(new object(), known, "原昵称", errors) == "原昵称", "unsupported reader");
Check(ParticipantIdentityFallback.Resolve(new BrokenReader(), known, "原昵称", errors) == "原昵称", "optional cache failure does not remove name");
Check(errors.Count == 1 && errors[0] == "lobby_battle_tag_cache:InvalidOperationException", "bounded failure diagnostic");
Check(ParticipantIdentityFallback.Resolve(new InvalidTagReader(), known, "原昵称", errors) == "原昵称", "zero suffix is not identity");
var owner = Id(20, 21);
var game = Cell(("m_id", Id(10, 11)), ("m_ownerId", owner));
var friend = Cell(("m_accountId", owner), ("m_account", Cell(("m_id", owner), ("m_battleTag", TagNode("好友", "5678")))));
var manager = Cell(("m_gameAccounts", Map((Id(10, 11), game))), ("m_players", Map((owner, friend))));
var presence = new PresenceIdentityReader(new PresenceReader(manager));
Check(presence.Resolve(known, out var source) == "好友#5678" && source == "presence_player_account", "friend account supplies missing game-account tag");
Check(presence.Resolve(new Account { Hi = 11, Lo = 11 }, out _) == null, "game account high must match");
Check(presence.Resolve(new Account { Hi = 10, Lo = 12 }, out _) == null, "game account low must match");
Check(presence.Resolve(new Account(), out _) == null, "zero account cannot read presence");
var wrongOwner = Cell(("m_gameAccounts", Map((Id(10, 11), game))), ("m_players", Map((Id(22, 21), friend))));
Check(new PresenceIdentityReader(new PresenceReader(wrongOwner)).Resolve(known, out _) == null, "owner high must match");
var conflictingPlayer = Cell(("m_accountId", Id(20, 22)), ("m_account", friend["m_account"]));
var conflictingManager = Cell(("m_gameAccounts", Map((Id(10, 11), game))), ("m_players", Map((owner, conflictingPlayer))));
Check(new PresenceIdentityReader(new PresenceReader(conflictingManager)).Resolve(known, out _) == null, "inconsistent player owner is rejected");
var conflictingAccount = Cell(("m_accountId", owner), ("m_account", Cell(("m_id", Id(20, 22)), ("m_battleTag", TagNode("错误", "1234")))));
conflictingManager = Cell(("m_gameAccounts", Map((Id(10, 11), game))), ("m_players", Map((owner, conflictingAccount))));
Check(new PresenceIdentityReader(new PresenceReader(conflictingManager)).Resolve(known, out _) == null, "inconsistent account owner is rejected");
var gameTagManager = Cell(("m_gameAccounts", Map((Id(10, 11), Cell(("m_id", Id(10, 11)), ("m_battleTag", TagNode("对手", "8888")))))));
Check(new PresenceIdentityReader(new PresenceReader(gameTagManager)).Resolve(known, out source) == "对手#8888" && source == "presence_game_account", "nonfriend game-account tag remains usable");
var attachedPlayer = Cell(("m_accountId", owner), ("m_gameAccounts", Map((Id(10, 12), Cell(("m_id", Id(10, 12)), ("m_ownerId", owner), ("m_battleTag", TagNode("其他", "1111")))),
    (Id(10, 11), Cell(("m_id", Id(10, 11)), ("m_ownerId", owner), ("m_battleTag", TagNode("精确", "2222")))))));
var attachedManager = Cell(("m_gameAccounts", Map((Id(10, 11), game))), ("m_players", Map((owner, attachedPlayer))));
Check(new PresenceIdentityReader(new PresenceReader(attachedManager)).Resolve(known, out source) == "精确#2222" && source == "presence_player_game_account", "attached fallback never picks first game account");
var duplicateManager = Cell(("m_gameAccounts", Map((Id(10, 11), game), (Id(10, 11), game))), ("m_players", Map((owner, friend))));
Check(new PresenceIdentityReader(new PresenceReader(duplicateManager)).Resolve(known, out _) == null, "ambiguous game-account keys rejected");
Check(new PresenceIdentityReader(new object()).Resolve(known, out _) == null, "unsupported mirror remains optional");
var fallbackErrors = new List<string>();
Check(ParticipantIdentityFallback.Resolve(new object(), known, "好友昵称", fallbackErrors, presence, out source) == "好友#5678" && source == "presence_player_account", "owner path integrates after unsupported private API");
Check(ParticipantIdentityFallback.Resolve(reader, known, "日志#4321", fallbackErrors, presence, out source) == "日志#4321" && source == "lobby_name_full_tag", "full raw name is never replaced by presence");
var invalidManager = Cell(("m_gameAccounts", Map((Id(10, 11), Cell(("m_id", Id(10, 11)), ("m_battleTag", TagNode("错误", "0")))))));
Check(new PresenceIdentityReader(new PresenceReader(invalidManager)).Resolve(known, out _) == null, "invalid tag never becomes complete identity");
Check(ParticipantIdentityFallback.FullTag("坏#昵称", "1234") == null, "embedded separator not accepted");
var missingOwner = Cell(("m_gameAccounts", Map((Id(10, 11), game))), ("m_players", Map((owner, Cell(("m_account", friend["m_account"]))))));
Check(new PresenceIdentityReader(new PresenceReader(missingOwner)).Resolve(known, out _) == null, "missing embedded owner does not confirm a cached player");
var recycledGame = Cell(("m_gameAccounts", Map((Id(10, 11), Cell(("m_id", Id(10, 12)), ("m_battleTag", TagNode("错配", "1234")))))));
Check(new PresenceIdentityReader(new PresenceReader(recycledGame)).Resolve(known, out _) == null, "recycled map slot with mismatched value ID cannot donate tag");
var oversizedMap = Cell(("keySlots", new MemorySlots([], 8193)), ("valueSlots", new MemorySlots([])));
var oversizedReader = new PresenceIdentityReader(new PresenceReader(Cell(("m_gameAccounts", oversizedMap))));
Check(ParticipantIdentityFallback.Resolve(new object(), known, "原昵称", fallbackErrors, oversizedReader, out _) == "原昵称", "invalid map preserves observed name");
Check(fallbackErrors.SequenceEqual(new[] { "lobby_presence_cache:InvalidOperationException" }), "presence failure diagnostic contains no names or accounts");
var gameMapReads = 0;
var playerMapReads = 0;
var freshWrapperManager = Cell(("m_gameAccounts", (Func<object?>)(() => { gameMapReads++; return Map((Id(10, 11), game), (Id(10, 12), Cell(("m_id", Id(10, 12)), ("m_ownerId", owner)))); })),
    ("m_players", (Func<object?>)(() => { playerMapReads++; return Map((owner, friend)); })));
var freshWrapperReader = new PresenceIdentityReader(new PresenceReader(freshWrapperManager));
Check(freshWrapperReader.Resolve(known, out _) == "好友#5678"
    && freshWrapperReader.Resolve(new Account { Hi = 10, Lo = 12 }, out _) == "好友#5678", "fresh memory wrappers retain exact-account lookup");
Check(gameMapReads == 1 && playerMapReads == 1, "global presence maps are captured once per observation despite fresh Scry wrappers");
PublicCombatCacheChecks.Run(Check);
NativeWarbandSummaryChecks.Run(Check);
PartyRosterChecks.Run(Check);
PartyWatchChecks.Run(Check);
Console.WriteLine($"{passed} identity cache checks passed.");

static MemoryCell Cell(params (string Key, object? Value)[] fields) => new(fields.ToDictionary(x => x.Key, x => x.Value));
static MemoryCell Id(ulong hi, ulong lo) => Cell(("EntityId", Cell(("high_", hi), ("low_", lo))));
static MemoryCell TagNode(string name, string number) => Cell(("m_name", name), ("m_number", number));
static MemoryCell Map(params (object Key, object Value)[] pairs) => Cell(("keySlots", new MemorySlots(pairs.Select(x => x.Key).ToArray())),
    ("valueSlots", new MemorySlots(pairs.Select(x => x.Value).ToArray())));

internal sealed class Account { public ulong Hi { get; set; } public ulong Lo { get; set; } }
internal sealed class Tag { public string Name { get; set; } = ""; public int Number { get; set; } }
internal sealed class CacheReader
{
    public List<Account> Calls { get; } = [];
    private Tag? GetBattleTag(Account account)
    {
        Calls.Add(account);
        return account.Hi == 10 && account.Lo == 11 ? new Tag { Name = "缓存昵称", Number = 1234 } : null;
    }
}
internal sealed class BrokenReader { private Tag? GetBattleTag(Account account) => throw new InvalidOperationException(); }
internal sealed class InvalidTagReader { private Tag? GetBattleTag(Account account) => new Tag { Name = "缓存昵称", Number = 0 }; }

public sealed class PresenceReader
{
    private MemoryMirror Mirror { get; }
    public PresenceReader(MemoryCell manager) => Mirror = new MemoryMirror(manager);
}
public sealed class MemoryMirror
{
    public MemoryCell Root { get; }
    public MemoryMirror(MemoryCell manager) => Root = new MemoryCell(new() { ["BnetPresenceMgr"] = new MemoryCell(new() { ["s_instance"] = manager }) });
}
public sealed class MemoryCell(Dictionary<string, object?> fields)
{
    public object? this[string key]
    {
        get { var value = fields.GetValueOrDefault(key); return value is Func<object?> read ? read() : value; }
    }
}
public sealed class MemorySlots(object[] items, uint? count = null)
{
    public object? this[uint index] => items[index];
    public uint size() => count ?? (uint)items.Length;
}
