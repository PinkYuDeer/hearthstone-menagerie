namespace Zoo.Collector.Core;

// Shared participant name and account predicates kept out of the state-machine core.
public static class NameResolution
{
    public static bool HasDisplayName(string? name) => !string.IsNullOrWhiteSpace(name)
        && !name.Equals("UNKNOWN ENTITY", StringComparison.OrdinalIgnoreCase)
        && !name.Equals("UNKNOWN", StringComparison.OrdinalIgnoreCase);

    public static bool IsFullBattleTag(string? name) => HasDisplayName(name) && CoreRegex.BattleTag(name!).Success;

    public static bool IsRealAccount(AccountKey? account) => account != null
        && !(account.Hi.All(c => c == '0') && account.Lo.All(c => c == '0'));
}
