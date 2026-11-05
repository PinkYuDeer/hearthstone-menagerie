namespace Zoo.Collector.Core;

// Shared participant name and account predicates kept out of the state-machine core.
internal static class NameResolution
{
    internal static bool HasDisplayName(string? name) => !string.IsNullOrWhiteSpace(name)
        && !name.Equals("UNKNOWN ENTITY", StringComparison.OrdinalIgnoreCase)
        && !name.Equals("UNKNOWN", StringComparison.OrdinalIgnoreCase);

    internal static bool IsFullBattleTag(string? name) => HasDisplayName(name) && CoreRegex.BattleTag(name!).Success;

    internal static bool IsRealAccount(AccountKey? account) => account != null
        && !(account.Hi.All(c => c == '0') && account.Lo.All(c => c == '0'));
}
