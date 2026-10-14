namespace Zoo.Collector.Core;

public sealed record LogPacketObservation(string Category, string Operation, string Summary,
    IReadOnlyList<ReplayBlock> Context, IReadOnlyList<string> RawLines, object Details);
public sealed record PowerEntityReference(int? EntityId, string? CardId, string? Name, int? PlayerId,
    string RawReference, int? Index = null);
public sealed record PowerMetadataObservation(string Category, string Meta, string Value, int InfoCount,
    IReadOnlyList<PowerEntityReference> Entities, IReadOnlyList<ReplayBlock> Context,
    string RawText, bool Complete);
public sealed record PowerSpellObservation(string Prefab, PowerEntityReference? Source, int TargetCount,
    IReadOnlyList<PowerEntityReference> Targets, IReadOnlyList<ReplayBlock> Context,
    string RawText, bool Complete);
public sealed record PowerOptionObservation(string Kind, int Index, string? Type,
    PowerEntityReference? Entity, string? Error, string? ErrorParameter, int? ParentOption,
    int? ParentSubOption);
public sealed record PowerOptionsObservation(int PacketId, IReadOnlyList<PowerOptionObservation> Entries,
    string Semantics, string RawText);
public sealed record PowerTaskQueueObservation(string Operation, int TaskId, int? ParentId,
    int? PreviousId, int? TaskCount, string RawText);

public sealed partial class CollectorEngine
{
    private sealed class MetadataPacket(string meta, string value, int count, IReadOnlyList<ReplayBlock> context, string raw)
    {
        public string Meta = meta, Value = value;
        public int Count = count;
        public IReadOnlyList<ReplayBlock> Context = context;
        public readonly List<PowerEntityReference> Entities = [];
        public readonly List<string> Raw = [raw];
    }
    private sealed class SpellPacket(string prefab, PowerEntityReference? source, int count, IReadOnlyList<ReplayBlock> context, string raw)
    {
        public string Prefab = prefab;
        public PowerEntityReference? Source = source;
        public int Count = count;
        public IReadOnlyList<ReplayBlock> Context = context;
        public readonly List<PowerEntityReference> Targets = [];
        public readonly List<string> Raw = [raw];
    }
    private sealed class OptionsPacket(int id, string raw)
    {
        public int Id = id;
        public int? Option, SubOption;
        public readonly List<PowerOptionObservation> Entries = [];
        public readonly List<string> Raw = [raw];
    }
    private MetadataPacket? metadataPacket;
    private OptionsPacket? optionsPacket;
    private readonly Stack<SpellPacket> spellPackets = [];

    // Metadata and visual task packets supplement replay evidence. They never mutate
    // authoritative entity tags and do not establish that an offered option was used.
    private bool ObservePowerObservation(string line)
    {
        var info = Match(line, @"\bInfo\[(\d+)\]\s*=\s*(.*)$");
        if (metadataPacket != null && !info.Success) FlushMetadataPacket();
        if (optionsPacket != null && !line.Contains("GameState.DebugPrintOptions()", StringComparison.Ordinal)) FlushOptionsPacket();
        var m = Match(line, @"META_DATA - Meta=(\w+) Data=(\S+) InfoCount=(\d+)");
        if (m.Success)
        {
            metadataPacket = new(m.Groups[1].Value, m.Groups[2].Value, int.Parse(m.Groups[3].Value),
                blockContexts.Reverse().ToArray(), line);
            if (metadataPacket.Count == 0) FlushMetadataPacket();
            return true;
        }
        if (info.Success && metadataPacket != null)
        {
            metadataPacket.Entities.Add(ReadPowerReference(info.Groups[2].Value, int.Parse(info.Groups[1].Value)));
            metadataPacket.Raw.Add(line);
            if (metadataPacket.Entities.Count >= metadataPacket.Count) FlushMetadataPacket();
            return true;
        }
        m = Match(line, @"SUB_SPELL_START - SpellPrefabGUID=(\S+) Source=(.*?) TargetCount=(\d+)");
        if (m.Success)
        {
            spellPackets.Push(new(m.Groups[1].Value, ReadPowerReference(m.Groups[2].Value),
                int.Parse(m.Groups[3].Value), blockContexts.Reverse().ToArray(), line));
            return true;
        }
        if (line.Contains("SUB_SPELL_END", StringComparison.Ordinal) && spellPackets.Count > 0)
        {
            var packet = spellPackets.Pop(); packet.Raw.Add(line); EmitSpellPacket(packet, true); return true;
        }
        m = Match(line, @"\b(Source|Targets\[(\d+)\])\s*=\s*(.*)$");
        if (m.Success && spellPackets.TryPeek(out var spell))
        {
            var reference = ReadPowerReference(m.Groups[3].Value,
                m.Groups[2].Success ? int.Parse(m.Groups[2].Value) : null);
            if (m.Groups[1].Value == "Source") spell.Source = reference; else spell.Targets.Add(reference);
            spell.Raw.Add(line); return true;
        }
        if (!line.Contains("GameState.DebugPrintOptions()", StringComparison.Ordinal)) return false;
        m = Match(line, @"\(\) -\s*id=(\d+)\s*$");
        if (m.Success)
        { FlushOptionsPacket(); optionsPacket = new(int.Parse(m.Groups[1].Value), line); return true; }
        m = Match(line, @"\(\) -\s*(option|subOption|target) (\d+)\s+(.*)$");
        if (!m.Success || optionsPacket == null) return false;
        var kind = m.Groups[1].Value; var index = int.Parse(m.Groups[2].Value); var body = m.Groups[3].Value;
        var type = Match(body, @"\btype=(\w+)"); var referenceMatch = Match(body, @"(?:mainEntity|entity)=(.*?)\s+error=");
        var error = Match(body, @"\berror=(\S+)"); var errorParameter = Match(body, @"\berrorParam=(.*)$");
        var parent = kind == "option" ? null : optionsPacket.Option;
        var subparent = kind == "target" ? optionsPacket.SubOption : null;
        optionsPacket.Entries.Add(new(kind, index, type.Success ? type.Groups[1].Value : null,
            referenceMatch.Success && !string.IsNullOrWhiteSpace(referenceMatch.Groups[1].Value)
                ? ReadPowerReference(referenceMatch.Groups[1].Value) : null,
            error.Success ? error.Groups[1].Value : null,
            errorParameter.Success ? errorParameter.Groups[1].Value : null, parent, subparent));
        if (kind == "option") { optionsPacket.Option = index; optionsPacket.SubOption = null; }
        else if (kind == "subOption") optionsPacket.SubOption = index;
        optionsPacket.Raw.Add(line); return true;
    }
    private PowerEntityReference ReadPowerReference(string raw, int? index = null)
    {
        raw = raw.Trim();
        var idMatch = Match(raw, @"\bid=(\d+)");
        int? id = idMatch.Success ? int.Parse(idMatch.Groups[1].Value)
            : int.TryParse(raw, out var number) && number > 0 ? number : null;
        Entity? known = id is int entityId && entities.TryGetValue(entityId, out var entity) ? entity : null;
        var card = Match(raw, @"\bcardId=(\w+)"); var player = Match(raw, @"\bplayer=(\d+)");
        var rawName = Match(raw, @"entityName=(.*?)\s+id=");
        var cardId = card.Success ? card.Groups[1].Value : known?.CardId;
        return new(id, cardId, CardNameCatalog.Resolve(cardId) ?? known?.Name
            ?? (rawName.Success && rawName.Groups[1].Value.Length > 0 ? rawName.Groups[1].Value : null),
            player.Success ? int.Parse(player.Groups[1].Value) : known?.PlayerId ?? known?.Number("CONTROLLER"), raw, index);
    }
    private static string MetadataCategory(string meta) => meta switch
    {
        "DAMAGE" or "HEALING" or "TARGET" or "EFFECT_TIMING" => "combat_effect",
        "CONTROLLER_AND_ZONE_CHANGE" => "entity_transition",
        "SLUSH_TIME" or "ARTIFICIAL_PAUSE" => "animation_timing",
        _ => "history_presentation"
    };
    private void FlushMetadataPacket()
    {
        if (metadataPacket is not { } packet) return;
        metadataPacket = null;
        var complete = packet.Entities.Count == packet.Count
            && packet.Entities.Select(entity => entity.Index).Order().SequenceEqual(Enumerable.Range(0, packet.Count).Select(index => (int?)index));
        var category = MetadataCategory(packet.Meta);
        var names = string.Join("、", packet.Entities.Select(entity => entity.Name ?? (entity.EntityId is int id ? $"实体 {id}" : entity.RawReference)));
        var label = packet.Meta switch { "DAMAGE" => "伤害数值", "HEALING" => "治疗数值", "TARGET" => "效果目标",
            "EFFECT_TIMING" => "效果时机", "CONTROLLER_AND_ZONE_CHANGE" => "实体区域 / 控制权", "SLUSH_TIME" => "动画时长",
            "ARTIFICIAL_PAUSE" => "动画暂停", _ => packet.Meta };
        Emit("log_packet", new LogPacketObservation(category, packet.Meta,
            $"{label}：{packet.Value}" + (names.Length > 0 ? $"；{names}" : ""), packet.Context, packet.Raw.ToArray(),
            new PowerMetadataObservation(category, packet.Meta, packet.Value, packet.Count, packet.Entities.ToArray(), packet.Context,
                string.Join("\n", packet.Raw), complete)));
    }
    private void EmitSpellPacket(SpellPacket packet, bool ended) => Emit("log_packet",
        new LogPacketObservation("animation_timing", "SUB_SPELL", $"效果动画：{packet.Source?.Name ?? packet.Prefab}；{packet.Targets.Count} 个目标",
        packet.Context, packet.Raw.ToArray(), new PowerSpellObservation(packet.Prefab, packet.Source, packet.Count, packet.Targets.ToArray(),
            packet.Context, string.Join("\n", packet.Raw), ended && packet.Targets.Count == packet.Count
                && packet.Targets.Select(target => target.Index).Order().SequenceEqual(Enumerable.Range(0, packet.Count).Select(index => (int?)index)))));
    private void FlushOptionsPacket()
    {
        if (optionsPacket is not { } packet) return;
        optionsPacket = null;
        var options = packet.Entries.Count(entry => entry.Kind == "option");
        var valid = packet.Entries.Count(entry => entry.Kind == "option" && entry.Error == "NONE");
        Emit("log_packet", new LogPacketObservation("action_candidates", "OPTIONS",
            $"可操作选项 #{packet.Id}：{options} 项（{valid} 项可用），{packet.Entries.Count(entry => entry.Kind == "target")} 个目标候选",
            [], packet.Raw.ToArray(), new PowerOptionsObservation(packet.Id, packet.Entries.ToArray(),
                "available_options_not_actions", string.Join("\n", packet.Raw))));
    }
    private bool ObservePowerTaskQueueLine(string line)
    {
        var m = Match(line, @"PowerTaskList\.DebugDump\(\) - ID=(\d+) ParentID=(\d+) PreviousID=(\d+) TaskCount=(\d+)");
        if (m.Success)
        {
            Emit("log_packet", new LogPacketObservation("client_queue", "queued",
                $"客户端任务队列 #{m.Groups[1].Value}：{m.Groups[4].Value} 项", [], [line],
                new PowerTaskQueueObservation("queued", int.Parse(m.Groups[1].Value),
                    int.Parse(m.Groups[2].Value), int.Parse(m.Groups[3].Value), int.Parse(m.Groups[4].Value), line)));
            return true;
        }
        m = Match(line, @"PowerProcessor\.PrepareHistoryForCurrentTaskList\(\) - m_currentTaskList=(\d+)");
        if (!m.Success) return false;
        Emit("log_packet", new LogPacketObservation("client_queue", "prepare_history", $"准备客户端历史 #{m.Groups[1].Value}",
            [], [line], new PowerTaskQueueObservation("prepare_history", int.Parse(m.Groups[1].Value), null, null, null, line)));
        return true;
    }
    private void FlushPowerObservations()
    {
        FlushMetadataPacket(); FlushOptionsPacket();
        while (spellPackets.TryPop(out var packet)) EmitSpellPacket(packet, false);
    }
    private void ResetPowerObservations()
    { metadataPacket = null; optionsPacket = null; spellPackets.Clear(); }
}
