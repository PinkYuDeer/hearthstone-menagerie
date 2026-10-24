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
PublicCombatCacheChecks.Run(Check);
Console.WriteLine($"{passed} identity cache checks passed.");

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
