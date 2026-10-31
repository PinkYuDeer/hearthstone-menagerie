namespace Zoo.Collector.Core;

public sealed partial class CollectorEngine
{
    private const string LesserTrinketTag = "BACON_FIRST_TRINKET_DATABASE_ID";
    private const string GreaterTrinketTag = "BACON_SECOND_TRINKET_DATABASE_ID";
    // Verified against the 254477 card definition: "Cast Ice Block. Gain 5 Gold."
    // Ice Block Magnet (BG30_MagicItem_545 / 112397) grants Magnetic minions.
    private const int SafetyBadgeDbId = 130838;
    private const string SafetyBadgeCardId = "BG35_MagicItem_820";
    private static readonly string[] AdditionalPowerTags = Enumerable.Range(1, 8).Select(i => $"ADDITIONAL_HERO_POWER_ENTITY_{i}").ToArray();
    private static readonly string[] QuestRewardTags = ["BACON_HERO_QUEST_REWARD_DATABASE_ID", "BACON_HERO_QUEST_REWARD_COMPLETED",
        "BACON_HERO_HEROPOWER_QUEST_REWARD_DATABASE_ID", "BACON_HERO_HEROPOWER_QUEST_REWARD_COMPLETED"];
    private static readonly string[] LoadoutTags = ["HERO_POWER", "HERO_POWER_ENTITY", LesserTrinketTag, GreaterTrinketTag, .. AdditionalPowerTags, .. QuestRewardTags];
    private readonly HashSet<int> loadoutZeroDefaults = [];
    private readonly Dictionary<int, HashSet<string>> loadoutAfterGap = [];
    private readonly Dictionary<(int EntityId, string Tag), long> loadoutTagLines = [];
    private readonly Dictionary<int, long> loadoutCardLines = [];
    private readonly Dictionary<int, IReadOnlyList<HeroPowerSnapshot>> playerPowerLists = [];
    private readonly Dictionary<int, bool> observedIceBlock = [];
    private readonly HashSet<int> pendingSafetyBadgeGrants = [];
    private readonly Dictionary<int, int> iceBlockGrantBlocks = [];
    private readonly Dictionary<int, int> iceBlockSecretOwners = [];
    private readonly HashSet<int> consumedIceBlockEntities = [];
    private readonly HashSet<int> freshIceBlockEntities = [];
    private bool iceBlockObservationGap;

    private void ResetPlayerLoadouts()
    {
        loadoutZeroDefaults.Clear(); loadoutAfterGap.Clear(); loadoutTagLines.Clear(); loadoutCardLines.Clear();
        playerPowerLists.Clear();
        observedIceBlock.Clear(); freshIceBlockEntities.Clear(); iceBlockObservationGap = false;
        pendingSafetyBadgeGrants.Clear(); iceBlockGrantBlocks.Clear(); iceBlockSecretOwners.Clear(); consumedIceBlockEntities.Clear();
    }
    private void InvalidatePlayerLoadouts()
    {
        loadoutZeroDefaults.Clear();
        foreach (var entity in entities.Values) loadoutAfterGap[entity.Id] = new(StringComparer.Ordinal);
        observedIceBlock.Clear(); freshIceBlockEntities.Clear(); iceBlockObservationGap = true;
        pendingSafetyBadgeGrants.Clear(); iceBlockGrantBlocks.Clear(); iceBlockSecretOwners.Clear(); consumedIceBlockEntities.Clear();
        pendingPlayerHistoryObservation = true;
    }
    private void BeginPlayerLoadoutDefinition(Entity entity)
    {
        loadoutZeroDefaults.Remove(entity.Id);
        foreach (var tag in LoadoutTags) entity.Tags.Remove(tag);
        if (loadoutAfterGap.TryGetValue(entity.Id, out var tags)) tags.Clear();
    }
    private void ObserveLoadoutCard(Entity entity)
    {
        loadoutCardLines[entity.Id] = lines;
        if (entity.Hero || entity.Tag("CARDTYPE") is "HERO_POWER" or "10") pendingPlayerHistoryObservation = true;
    }
    private void ObservePlayerLoadoutTag(Entity entity, string tag, string value, string? previous)
    {
        if (entity.Tag("CARDTYPE") is "HERO_POWER" or "10" && tag is "ZONE" or "CONTROLLER" or "CARDTYPE" or "TRANSIENT_ENTITY" or "BACON_COMBAT_PHASE_HERO")
        {
            loadoutTagLines[(entity.Id, tag)] = lines;
            pendingPlayerHistoryObservation = true;
        }
        if (!LoadoutTags.Contains(tag, StringComparer.Ordinal)) return;
        loadoutTagLines[(entity.Id, tag)] = lines;
        if (loadoutAfterGap.TryGetValue(entity.Id, out var fresh)) fresh.Add(tag);
        if (tag is LesserTrinketTag or GreaterTrinketTag && previous != value && current == null
            && PersistentHistoryHero(entity) && entity.PlayerId is int player)
        {
            // A restored FULL_ENTITY describes ownership, not a new cast.
            // Even a fresh selection remains unknown until its effect resolves.
            if (value == SafetyBadgeDbId.ToString() && !coverageGap)
            { pendingSafetyBadgeGrants.Add(player); observedIceBlock.Remove(player); }
            else if (previous == SafetyBadgeDbId.ToString()) pendingSafetyBadgeGrants.Remove(player);
        }
        pendingPlayerHistoryObservation = true;
    }
    private void ConfirmPlayerLoadoutDefinition(Entity entity, bool boundaryConfirmed)
    {
        if (!boundaryConfirmed) return;
        if (PersistentHistoryHero(entity))
        {
            // A fully observed fresh definition establishes omitted slots as zero.
            // Restored games and coverage gaps cannot establish absent selections.
            if (!coverageGap) loadoutZeroDefaults.Add(entity.Id);
            loadoutAfterGap.Remove(entity.Id);
            pendingPlayerHistoryObservation = true;
        }
        if (entity.Tag("CARDTYPE") is "HERO_POWER" or "10") pendingPlayerHistoryObservation = true;
        ObserveIceBlock(entity, null, null);
    }
    private int? LoadoutNumber(Entity? hero, string tag, bool defaultZero = false)
    {
        if (hero == null || loadoutAfterGap.TryGetValue(hero.Id, out var fresh) && !fresh.Contains(tag)) return null;
        if (hero.Number(tag) is >= 0 and var value) return value;
        return defaultZero && loadoutZeroDefaults.Contains(hero.Id) && !coverageGap ? 0 : null;
    }
    private PlayerSnapshot WithPlayerLoadout(PlayerSnapshot player, Entity? hero)
    {
        var powerDbId = LoadoutNumber(hero, "HERO_POWER");
        string? powerCardId = null;
        if (hero != null && LoadoutNumber(hero, "HERO_POWER_ENTITY") is > 0 and var powerId
            && entities.TryGetValue(powerId, out var power) && power.DefinitionComplete
            && LinkedPower(hero, power)
            && power.Tag("ZONE") is not ("REMOVEDFROMGAME" or "5" or "GRAVEYARD" or "4")
            && !string.IsNullOrEmpty(power.CardId))
        {
            var cardLine = Math.Max(loadoutCardLines.GetValueOrDefault(power.Id), loadoutTagLines.GetValueOrDefault((hero.Id, "HERO_POWER_ENTITY")));
            // A transformed skill beats an older hero tag. A newer hero tag wins
            // until the skill entity pointer catches up; no static hero mapping.
            if (powerDbId == null || cardLine > loadoutTagLines.GetValueOrDefault((hero.Id, "HERO_POWER")))
            {
                powerDbId = CardNameCatalog.ResolveCardIdDbId(power.CardId);
                if (powerDbId == null) powerCardId = power.CardId;
            }
        }
        // A removed primary entity is an observed removal, not permission to
        // resurrect the older HERO_POWER DBF tag while its pointer catches up.
        if (hero != null && hero.Number("HERO_POWER_ENTITY") is > 0 and var removedId
            && entities.TryGetValue(removedId, out var removed)
            && removed.Tag("ZONE") is "REMOVEDFROMGAME" or "5" or "GRAVEYARD" or "4"
            && loadoutTagLines.GetValueOrDefault((removed.Id, "ZONE")) > loadoutTagLines.GetValueOrDefault((hero.Id, "HERO_POWER")))
        { powerDbId = 0; powerCardId = null; }
        if (hero != null && LoadoutNumber(hero, "HERO_POWER_ENTITY") == 0
            && loadoutTagLines.GetValueOrDefault((hero.Id, "HERO_POWER_ENTITY")) > loadoutTagLines.GetValueOrDefault((hero.Id, "HERO_POWER")))
        { powerDbId = 0; powerCardId = null; }
        return player with { HeroPowerDbId = powerDbId, HeroPowerCardId = powerCardId,
            HeroPowers = CurrentHeroPowers(hero, powerDbId, powerCardId),
            LesserTrinketDbId = LoadoutNumber(hero, LesserTrinketTag, defaultZero: true),
            GreaterTrinketDbId = LoadoutNumber(hero, GreaterTrinketTag, defaultZero: true),
            QuestReward = QuestReward(hero, QuestRewardTags[0], QuestRewardTags[1]),
            HeroPowerQuestReward = QuestReward(hero, QuestRewardTags[2], QuestRewardTags[3]) };
    }
    // The leaderboard shows every hero's quest reward and whether it is earned.
    private static QuestRewardSnapshot? QuestReward(Entity? hero, string rewardTag, string completedTag)
        => hero?.Number(rewardTag) is > 0 and var dbId
            ? new(dbId, CardNameCatalog.ResolveDbId(dbId)?.CardId, hero.Number(completedTag) == 1) : null;
    private static bool LinkedPower(Entity hero, Entity power) => power.Tag("CARDTYPE") is "HERO_POWER" or "10"
        && power.Tag("TRANSIENT_ENTITY") != "1" && power.Tag("BACON_COMBAT_PHASE_HERO") != "1"
        && (power.Number("CONTROLLER") is not int controller || hero.Number("CONTROLLER") is not int owner || controller == owner);

    private IReadOnlyList<HeroPowerSnapshot>? CurrentHeroPowers(Entity? hero, int? primaryDbId, string? primaryCardId)
    {
        if (hero == null || loadoutAfterGap.ContainsKey(hero.Id)) return null;
        var powers = new List<HeroPowerSnapshot>();
        if (primaryDbId is > 0 || primaryCardId != null) powers.Add(new(primaryDbId, primaryCardId));
        else if (primaryDbId != 0) return null;
        foreach (var tag in AdditionalPowerTags)
        {
            if (LoadoutNumber(hero, tag) is not int powerId || powerId <= 0) continue;
            if (!entities.TryGetValue(powerId, out var power) || !power.DefinitionComplete) return null;
            if (!LinkedPower(hero, power) || power.Tag("ZONE") is not ("PLAY" or "1" or "SETASIDE" or "6")) continue;
            if (string.IsNullOrEmpty(power.CardId)) return null;
            int? dbId = CardNameCatalog.ResolveCardIdDbId(power.CardId);
            var item = new HeroPowerSnapshot(dbId, dbId == null ? power.CardId : null);
            if (!powers.Contains(item) && powers.Count < 9) powers.Add(item);
        }
        if (playerPowerLists.TryGetValue(hero.Id, out var previous) && previous.SequenceEqual(powers)) return previous;
        return playerPowerLists[hero.Id] = powers.ToArray();
    }
    private void ObserveIceBlock(Entity entity, string? tag, string? previous)
    {
        if (tag != null && tag is not ("ZONE" or "CONTROLLER" or "PLAYER_ID")) return;
        if (entity.Tag("TRANSIENT_ENTITY") == "1") return;
        var isSecret = entity.Tag("ZONE") is "SECRET" or "7";
        var knownCard = IceBlockCards.Contains(entity.CardId ?? "");
        if (Owner(entity) is not int owner || owner <= 0) return;
        // Hidden secrets are identified only inside the observed grant's own
        // effect scope, never by an unrelated hidden SECRET or a display name.
        if (!knownCard && !iceBlockSecretOwners.ContainsKey(entity.Id)
            && (!isSecret || !string.IsNullOrEmpty(entity.CardId) || !iceBlockGrantBlocks.Values.Contains(owner))) return;
        if (knownCard || isSecret) iceBlockSecretOwners[entity.Id] = owner;
        else owner = iceBlockSecretOwners[entity.Id];
        freshIceBlockEntities.Add(entity.Id);
        if (isSecret)
        {
            if (tag == null || previous is not ("SECRET" or "7")) consumedIceBlockEntities.Remove(entity.Id);
            if (!consumedIceBlockEntities.Contains(entity.Id)) observedIceBlock[owner] = true;
        }
        else if (tag == "ZONE" && previous is "SECRET" or "7")
        { consumedIceBlockEntities.Add(entity.Id); observedIceBlock[owner] = false; }
    }
    private void ObserveIceBlockBlockStart(string type, Entity? actor)
    {
        if (actor == null || Owner(actor) is not int player || player <= 0) return;
        if (type == "TRIGGER" && (IceBlockCards.Contains(actor.CardId ?? "") || iceBlockSecretOwners.ContainsKey(actor.Id)))
        {
            consumedIceBlockEntities.Add(actor.Id); freshIceBlockEntities.Add(actor.Id);
            observedIceBlock[iceBlockSecretOwners.GetValueOrDefault(actor.Id, player)] = false;
            return;
        }
        bool spellCast = type is "PLAY" or "POWER" && IceBlockCards.Contains(actor.CardId ?? "");
        bool badgeCast = type is "PLAY" or "POWER" or "TRIGGER" && actor.CardId == SafetyBadgeCardId
            && pendingSafetyBadgeGrants.Contains(player);
        if (spellCast || badgeCast) iceBlockGrantBlocks[blocks.Count] = player;
    }
    private void CompleteIceBlockGrant(int depth)
    {
        if (!iceBlockGrantBlocks.Remove(depth, out var player)) return;
        pendingSafetyBadgeGrants.Remove(player);
        observedIceBlock[player] = true;
    }
    private bool? IceBlockState(PlayerSnapshot player, int[] activeSecrets, List<string> evidence)
    {
        if (activeSecrets.Length > 0) { evidence.Add("revealed_ice_block_in_secret_zone"); return true; }
        if (observedIceBlock.TryGetValue(player.PlayerId, out var observed))
        { evidence.Add(observed ? "observed_ice_block_grant" : "revealed_ice_block_consumed"); return observed; }
        // Mere ownership of Safety Badge does not establish whether its one-shot
        // secret remains active. Consumption stays false until a new observed
        // cast/secret or a gap invalidates it; round changes never recast it.
        if (!coverageGap && player.LesserTrinketDbId != null && player.GreaterTrinketDbId != null
            && player.LesserTrinketDbId != SafetyBadgeDbId && player.GreaterTrinketDbId != SafetyBadgeDbId)
        { evidence.Add("no_ice_block_granting_trinket"); return false; }
        evidence.Add("ice_block_unobserved"); return null;
    }
}
