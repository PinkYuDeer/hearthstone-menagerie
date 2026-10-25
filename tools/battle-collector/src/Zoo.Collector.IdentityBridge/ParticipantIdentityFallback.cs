using System;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;

namespace Zoo.Collector.IdentityBridge;

/// <summary>Resolve only accounts already observed in the current lobby from the reader's local cache.</summary>
internal static class ParticipantIdentityFallback
{
    public static string? Resolve(object reader, object? account, string? observedName, List<string> errors)
        => Resolve(reader, account, observedName, errors, null, out _);

    public static string? Resolve(object reader, object? account, string? observedName, List<string> errors,
        PresenceIdentityReader? presence, out string source)
    {
        source = IsFullBattleTag(observedName) ? "lobby_name_full_tag" : "lobby_name_partial";
        // Keep an already complete tag. A missing/nickname-only lobby m_name can be
        // supplemented by HearthMirror's account-specific presence-cache reader.
        if (IsFullBattleTag(observedName) || account == null) return observedName;
        var method = reader.GetType().GetMethod("GetBattleTag",
            BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic,
            null, new[] { account.GetType() }, null);
        try
        {
            var tag = method?.Invoke(reader, new[] { account });
            var name = tag?.GetType().GetProperty("Name")?.GetValue(tag, null)?.ToString();
            var number = tag?.GetType().GetProperty("Number")?.GetValue(tag, null)?.ToString();
            var full = FullTag(name, number);
            if (full != null) { source = "hearthmirror_game_account"; return full; }
        }
        catch (Exception ex)
        {
            while (ex is TargetInvocationException && ex.InnerException != null) ex = ex.InnerException;
            // Preserve valid lobby names and contain failures of this optional cache lookup.
            errors.Add("lobby_battle_tag_cache:" + ex.GetType().Name);
        }
        if (presence != null)
        {
            try
            {
                var full = presence.Resolve(account, out var presenceSource);
                if (full != null) { source = presenceSource; return full; }
            }
            catch (Exception ex)
            {
                while (ex is TargetInvocationException && ex.InnerException != null) ex = ex.InnerException;
                errors.Add("lobby_presence_cache:" + ex.GetType().Name);
            }
        }
        return observedName;
    }

    internal static string? FullTag(string? name, string? number) =>
        !string.IsNullOrWhiteSpace(name) && name!.IndexOf('#') < 0 && long.TryParse(number,
            NumberStyles.None, CultureInfo.InvariantCulture, out var suffix) && suffix > 0
                ? name + "#" + number : null;

    internal static bool IsFullBattleTag(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return false;
        var hash = name!.LastIndexOf('#');
        return hash > 0 && long.TryParse(name.Substring(hash + 1), NumberStyles.None,
            CultureInfo.InvariantCulture, out var suffix) && suffix > 0;
    }
}
