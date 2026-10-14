using System;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;

namespace Zoo.Collector.IdentityBridge;

/// <summary>Resolve only accounts already observed in the current lobby from the reader's local cache.</summary>
internal static class ParticipantIdentityFallback
{
    public static string? Resolve(object reader, object? account, string? observedName, List<string> errors)
    {
        // Keep an already complete tag. A missing/nickname-only lobby m_name can be
        // supplemented by HearthMirror's account-specific presence-cache reader.
        if (IsFullBattleTag(observedName) || account == null) return observedName;
        var method = reader.GetType().GetMethod("GetBattleTag",
            BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic,
            null, new[] { account.GetType() }, null);
        if (method == null) return observedName;
        try
        {
            var tag = method.Invoke(reader, new[] { account });
            if (tag == null) return observedName;
            var name = tag.GetType().GetProperty("Name")?.GetValue(tag, null)?.ToString();
            var number = tag.GetType().GetProperty("Number")?.GetValue(tag, null)?.ToString();
            if (string.IsNullOrWhiteSpace(name) || !long.TryParse(number,
                NumberStyles.None, CultureInfo.InvariantCulture, out var suffix) || suffix <= 0)
                return observedName;
            return name + "#" + number;
        }
        catch (Exception ex)
        {
            while (ex is TargetInvocationException && ex.InnerException != null) ex = ex.InnerException;
            // Preserve valid lobby names and contain failures of this optional cache lookup.
            errors.Add("lobby_battle_tag_cache:" + ex.GetType().Name);
            return observedName;
        }
    }

    private static bool IsFullBattleTag(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return false;
        var hash = name!.LastIndexOf('#');
        return hash > 0 && long.TryParse(name.Substring(hash + 1), NumberStyles.None,
            CultureInfo.InvariantCulture, out var suffix) && suffix > 0;
    }
}
