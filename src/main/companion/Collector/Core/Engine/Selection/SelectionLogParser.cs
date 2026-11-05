using System.Text.RegularExpressions;

namespace Zoo.Collector.Core;

/// <summary>A reference exactly as disclosed by a choice packet's Power log.</summary>
public sealed record SelectionEntityReference(string Raw, int? EntityId, string? Name,
    string? CardId, int? ControllerId);

/// <summary>
/// Stateless line signal. Only header lines carry ChoiceId and ParticipantReference;
/// the engine must associate the following source/candidate/selected lines with that header.
/// Operations: offered_header, source, candidate, chosen_header, selected.
/// </summary>
public sealed record SelectionLogSignal(string Operation, int? ChoiceId = null,
    string? ParticipantReference = null, string? ChoiceType = null, int? TaskListId = null,
    int? CountMin = null, int? CountMax = null, int? EntitiesCount = null,
    int? Index = null, SelectionEntityReference? Entity = null);

/// <summary>
/// Reads only explicit server choice packets and their confirmed chosen packet.
/// Does not infer choices from PLAY/POWER/TRIGGER, CHANGE_ENTITY, or hidden entity creation.
/// </summary>
public static class SelectionLogParser
{
    private const string OfferedMarker = "GameState.DebugPrintEntityChoices() -";
    private const string ChosenMarker = "GameState.DebugPrintEntitiesChosen() -";
    private static Regex OfferedHeader => CoreRegex.SelectionOfferedHeaderPattern();
    private static Regex ChosenHeader => CoreRegex.SelectionChosenHeaderPattern();
    private static Regex Source => CoreRegex.SelectionSourcePattern();
    private static Regex Entry => CoreRegex.SelectionEntryPattern();
    private static Regex Id => CoreRegex.SelectionIdPattern();
    private static Regex Name => CoreRegex.SelectionNamePattern();
    private static Regex Card => CoreRegex.SelectionCardPattern();
    private static Regex Controller => CoreRegex.SelectionControllerPattern();

    public static SelectionLogSignal? Parse(string line)
    {
        var markerIndex = line.IndexOf(OfferedMarker, StringComparison.Ordinal);
        var offered = markerIndex >= 0;
        var marker = offered ? OfferedMarker : ChosenMarker;
        if (!offered) markerIndex = line.IndexOf(marker, StringComparison.Ordinal);
        if (markerIndex < 0) return null;
        var text = line[(markerIndex + marker.Length)..].Trim();
        var header = (offered ? OfferedHeader : ChosenHeader).Match(text);
        if (header.Success)
        {
            if (offered)
                return new("offered_header", Number(header.Groups[1].Value),
                    header.Groups[2].Value, header.Groups[4].Value, Number(header.Groups[3].Value),
                    Number(header.Groups[5].Value), Number(header.Groups[6].Value));
            return new("chosen_header", Number(header.Groups[1].Value),
                header.Groups[2].Value, EntitiesCount: Number(header.Groups[3].Value));
        }
        var source = Source.Match(text);
        if (offered && source.Success)
            return new("source", Entity: ParseReference(source.Groups[1].Value));
        var entry = Entry.Match(text);
        return entry.Success
            ? new(offered ? "candidate" : "selected", Index: Number(entry.Groups[1].Value),
                Entity: ParseReference(entry.Groups[2].Value))
            : null;
    }

    public static SelectionEntityReference ParseReference(string text)
    {
        var raw = text.Trim();
        var numericId = Number(raw);
        var entityId = numericId ?? Number(Field(Id, raw));
        return new(raw, entityId is > 0 ? entityId : null,
            Field(Name, raw), Field(Card, raw), Number(Field(Controller, raw)));
    }

    private static int? Number(string? text) => int.TryParse(text, out var value) ? value : null;
    private static string? Field(Regex pattern, string text)
    {
        var match = pattern.Match(text);
        return match.Success && match.Groups[1].Value.Length > 0 ? match.Groups[1].Value : null;
    }
}
