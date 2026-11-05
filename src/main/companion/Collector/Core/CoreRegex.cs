using System.Text.RegularExpressions;

namespace Zoo.Collector.Core;

// One generated singleton per fixed pattern; filters only use literal text required by that pattern.
internal static partial class CoreRegex
{
    [GeneratedRegex("^[1-9][0-9]{0,11}$", RegexOptions.None)]
    internal static partial Regex CardBuildPattern();
    internal static Match CardBuild(string text) => CardBuildPattern().Match(text);

    [GeneratedRegex("^[a-f0-9]{64}$", RegexOptions.None)]
    internal static partial Regex Sha256Pattern();
    internal static Match Sha256(string text) => Sha256Pattern().Match(text);

    [GeneratedRegex(@"^[A-Z]\s+(\d{2}:\d{2}:\d{2}\.\d+)", RegexOptions.None)]
    internal static partial Regex TimePattern();
    internal static Match Time(string text) => TimePattern().Match(text);

    [GeneratedRegex(@"entityName=(.*?)\s+id=(\d+)", RegexOptions.CultureInvariant)]
    internal static partial Regex NamedEntityIdPattern();
    internal static Match NamedEntityId(string text) => text.Contains("entityName=", StringComparison.Ordinal) ? NamedEntityIdPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"DebugPrintPower\(\)\s+-\s+tag=\w+\s+value=", RegexOptions.CultureInvariant)]
    internal static partial Regex DefinitionTagPattern();
    internal static Match DefinitionTag(string text) => text.Contains("DebugPrintPower()", StringComparison.Ordinal) ? DefinitionTagPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"(?:^|\s)GameState\.DebugPrintGame\(\)\s*-\s*BuildNumber=([1-9]\d*)\s*$", RegexOptions.CultureInvariant)]
    internal static partial Regex BuildHeaderPattern();
    internal static Match BuildHeader(string text) => text.Contains("GameState.DebugPrintGame()", StringComparison.Ordinal) ? BuildHeaderPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"GameEntity EntityID=(\d+)", RegexOptions.CultureInvariant)]
    internal static partial Regex GameEntityPattern();
    internal static Match GameEntity(string text) => text.Contains("GameEntity EntityID=", StringComparison.Ordinal) ? GameEntityPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"Player EntityID=(\d+) PlayerID=(\d+) GameAccountId=\[hi=(\d+) lo=(\d+)\]", RegexOptions.CultureInvariant)]
    internal static partial Regex PlayerRegistrationPattern();
    internal static Match PlayerRegistration(string text) => text.Contains("Player EntityID=", StringComparison.Ordinal) ? PlayerRegistrationPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"^\s*(?:[A-Z]\s+\d{2}:\d{2}:\d{2}(?:\.\d+)?\s+)?GameState\.DebugPrintGame\(\)\s*-\s*PlayerID=(\d+), PlayerName=(.+)$", RegexOptions.CultureInvariant)]
    internal static partial Regex PowerPlayerNamePattern();
    internal static Match PowerPlayerName(string text) => text.Contains("GameState.DebugPrintGame()", StringComparison.Ordinal)
        ? PowerPlayerNamePattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"FULL_ENTITY - (?:Creating ID=(\d+)|Updating (\[.*?\]|\d+)).*?CardID=(\S*)", RegexOptions.CultureInvariant)]
    internal static partial Regex FullEntityPattern();
    internal static Match FullEntity(string text) => text.Contains("FULL_ENTITY - ", StringComparison.Ordinal) ? FullEntityPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"(?:SHOW_ENTITY|CHANGE_ENTITY) - Updating Entity=(.+?) CardID=(\S*)", RegexOptions.CultureInvariant)]
    internal static partial Regex ShownEntityPattern();
    internal static Match ShownEntity(string text) => text.Contains("ENTITY - Updating Entity=", StringComparison.Ordinal) ? ShownEntityPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"HIDE_ENTITY - Entity=(.+?)(?: tag=|$)", RegexOptions.CultureInvariant)]
    internal static partial Regex HiddenEntityPattern();
    internal static Match HiddenEntity(string text) => text.Contains("HIDE_ENTITY - Entity=", StringComparison.Ordinal) ? HiddenEntityPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"tag=(\w+) value=(\S+)", RegexOptions.CultureInvariant)]
    internal static partial Regex HiddenTagPattern();
    internal static Match HiddenTag(string text) => text.Contains("tag=", StringComparison.Ordinal) ? HiddenTagPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"TAG_CHANGE Entity=(.+) tag=(\w+) value=(\S+)", RegexOptions.CultureInvariant)]
    internal static partial Regex TagChangePattern();
    internal static Match TagChange(string text) => text.Contains("TAG_CHANGE Entity=", StringComparison.Ordinal) ? TagChangePattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"BLOCK_START BlockType=(\w+) Entity=(.+?) EffectCardId=.*?Target=(.+?)(?: SubOption=|$)", RegexOptions.CultureInvariant)]
    internal static partial Regex BlockStartPattern();
    internal static Match BlockStart(string text) => text.Contains("BLOCK_START BlockType=", StringComparison.Ordinal) ? BlockStartPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\bTriggerKeyword=(\w+)", RegexOptions.CultureInvariant)]
    internal static partial Regex TriggerKeywordPattern();
    internal static Match TriggerKeyword(string text) => text.Contains("TriggerKeyword=", StringComparison.Ordinal) ? TriggerKeywordPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"(?:^|\s)tag=(\w+) value=(\S+)", RegexOptions.CultureInvariant)]
    internal static partial Regex EntityTagPattern();
    internal static Match EntityTag(string text) => text.Contains("tag=", StringComparison.Ordinal) ? EntityTagPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\bid=(\d+)", RegexOptions.CultureInvariant)]
    internal static partial Regex EntityIdPattern();
    internal static Match EntityId(string text) => text.Contains("id=", StringComparison.Ordinal) ? EntityIdPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\bcardId=(\w+)", RegexOptions.CultureInvariant)]
    internal static partial Regex CardIdPattern();
    internal static Match CardId(string text) => text.Contains("cardId=", StringComparison.Ordinal) ? CardIdPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"entityName=(.*?)\s+id=", RegexOptions.CultureInvariant)]
    internal static partial Regex EntityNamePattern();
    internal static Match EntityName(string text) => text.Contains("entityName=", StringComparison.Ordinal) ? EntityNamePattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\bplayer=(\d+)", RegexOptions.CultureInvariant)]
    internal static partial Regex PlayerIdPattern();
    internal static Match PlayerId(string text) => text.Contains("player=", StringComparison.Ordinal) ? PlayerIdPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\bInfo\[\d+\]", RegexOptions.None)]
    internal static partial Regex MetadataInfoMarkerPattern();
    internal static Match MetadataInfoMarker(string text) => text.Contains("Info[", StringComparison.Ordinal) ? MetadataInfoMarkerPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"^.+#\d+$", RegexOptions.None)]
    internal static partial Regex BattleTagPattern();
    internal static Match BattleTag(string text) => text.Contains("#", StringComparison.Ordinal) ? BattleTagPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\bInfo\[(\d+)\]\s*=\s*(.*)$", RegexOptions.CultureInvariant)]
    internal static partial Regex MetadataInfoPattern();
    internal static Match MetadataInfo(string text) => text.Contains("Info[", StringComparison.Ordinal) ? MetadataInfoPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"META_DATA - Meta=(\w+) Data=(\S+) InfoCount=(\d+)", RegexOptions.CultureInvariant)]
    internal static partial Regex MetadataHeaderPattern();
    internal static Match MetadataHeader(string text) => text.Contains("META_DATA - Meta=", StringComparison.Ordinal) ? MetadataHeaderPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"SUB_SPELL_START - SpellPrefabGUID=(\S+) Source=(.*?) TargetCount=(\d+)", RegexOptions.CultureInvariant)]
    internal static partial Regex SpellStartPattern();
    internal static Match SpellStart(string text) => text.Contains("SUB_SPELL_START - SpellPrefabGUID=", StringComparison.Ordinal) ? SpellStartPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\b(Source|Targets\[(\d+)\])\s*=\s*(.*)$", RegexOptions.CultureInvariant)]
    internal static partial Regex SpellEntityPattern();
    internal static Match SpellEntity(string text) => SpellEntityPattern().Match(text);

    [GeneratedRegex(@"\(\) -\s*id=(\d+)\s*$", RegexOptions.CultureInvariant)]
    internal static partial Regex OptionsHeaderPattern();
    internal static Match OptionsHeader(string text) => text.Contains("() -", StringComparison.Ordinal) ? OptionsHeaderPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\(\) -\s*(option|subOption|target) (\d+)\s+(.*)$", RegexOptions.CultureInvariant)]
    internal static partial Regex OptionsEntryPattern();
    internal static Match OptionsEntry(string text) => text.Contains("() -", StringComparison.Ordinal) ? OptionsEntryPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\btype=(\w+)", RegexOptions.CultureInvariant)]
    internal static partial Regex OptionTypePattern();
    internal static Match OptionType(string text) => text.Contains("type=", StringComparison.Ordinal) ? OptionTypePattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"(?:mainEntity|entity)=(.*?)\s+error=", RegexOptions.CultureInvariant)]
    internal static partial Regex OptionEntityPattern();
    internal static Match OptionEntity(string text) => text.Contains("error=", StringComparison.Ordinal) ? OptionEntityPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\berror=(\S+)", RegexOptions.CultureInvariant)]
    internal static partial Regex OptionErrorPattern();
    internal static Match OptionError(string text) => text.Contains("error=", StringComparison.Ordinal) ? OptionErrorPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\berrorParam=(.*)$", RegexOptions.CultureInvariant)]
    internal static partial Regex OptionErrorParameterPattern();
    internal static Match OptionErrorParameter(string text) => text.Contains("errorParam=", StringComparison.Ordinal) ? OptionErrorParameterPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"PowerTaskList\.DebugDump\(\) - ID=(\d+) ParentID=(\d+) PreviousID=(\d+) TaskCount=(\d+)", RegexOptions.CultureInvariant)]
    internal static partial Regex TaskQueuePattern();
    internal static Match TaskQueue(string text) => text.Contains("PowerTaskList.DebugDump() - ID=", StringComparison.Ordinal) ? TaskQueuePattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"PowerProcessor\.PrepareHistoryForCurrentTaskList\(\) - m_currentTaskList=(\d+)", RegexOptions.CultureInvariant)]
    internal static partial Regex PrepareTaskQueuePattern();
    internal static Match PrepareTaskQueue(string text) => text.Contains("PowerProcessor.PrepareHistoryForCurrentTaskList()", StringComparison.Ordinal) ? PrepareTaskQueuePattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"BLOCK_START BlockType=PLAY Entity=(.+?) EffectCardId=", RegexOptions.CultureInvariant)]
    internal static partial Regex PlayActorPattern();
    internal static Match PlayActor(string text) => text.Contains("BLOCK_START BlockType=PLAY Entity=", StringComparison.Ordinal) ? PlayActorPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"^id=(\d+) Player=(.*?) TaskList=(.*?) ChoiceType=(\S+) CountMin=(\d+) CountMax=(\d+)\s*$", RegexOptions.CultureInvariant)]
    internal static partial Regex SelectionOfferedHeaderPattern();
    internal static Match SelectionOfferedHeader(string text) => SelectionOfferedHeaderPattern().Match(text);

    [GeneratedRegex(@"^id=(\d+) Player=(.*?) EntitiesCount=(\d+)\s*$", RegexOptions.CultureInvariant)]
    internal static partial Regex SelectionChosenHeaderPattern();
    internal static Match SelectionChosenHeader(string text) => SelectionChosenHeaderPattern().Match(text);

    [GeneratedRegex(@"^Source=(.+?)\s*$", RegexOptions.CultureInvariant)]
    internal static partial Regex SelectionSourcePattern();
    internal static Match SelectionSource(string text) => SelectionSourcePattern().Match(text);

    [GeneratedRegex(@"^Entities\[(\d+)\]=(.+?)\s*$", RegexOptions.CultureInvariant)]
    internal static partial Regex SelectionEntryPattern();
    internal static Match SelectionEntry(string text) => SelectionEntryPattern().Match(text);

    [GeneratedRegex(@"\bid=(\d+)\b", RegexOptions.CultureInvariant)]
    internal static partial Regex SelectionIdPattern();
    internal static Match SelectionId(string text) => SelectionIdPattern().Match(text);

    [GeneratedRegex(@"\bentityName=(.*?)\s+id=\d+\b", RegexOptions.CultureInvariant)]
    internal static partial Regex SelectionNamePattern();
    internal static Match SelectionName(string text) => SelectionNamePattern().Match(text);

    [GeneratedRegex(@"\bcardId=([^\s\]]*)", RegexOptions.CultureInvariant)]
    internal static partial Regex SelectionCardPattern();
    internal static Match SelectionCard(string text) => SelectionCardPattern().Match(text);

    [GeneratedRegex(@"\bplayer=(\d+)\b", RegexOptions.CultureInvariant)]
    internal static partial Regex SelectionControllerPattern();
    internal static Match SelectionController(string text) => SelectionControllerPattern().Match(text);

    [GeneratedRegex(@"\bzone=(\w+)", RegexOptions.CultureInvariant)]
    internal static partial Regex ZonePattern();
    internal static Match Zone(string text) => text.Contains("zone=", StringComparison.Ordinal) ? ZonePattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"\bzonePos=(\d+)", RegexOptions.CultureInvariant)]
    internal static partial Regex ZonePositionPattern();
    internal static Match ZonePosition(string text) => text.Contains("zonePos=", StringComparison.Ordinal) ? ZonePositionPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"TAG_CHANGE Entity=.+ tag=PLAYER_LEADERBOARD_PLACE value=\S+", RegexOptions.CultureInvariant)]
    internal static partial Regex LeaderboardTagPattern();
    internal static Match LeaderboardTag(string text) => text.Contains("tag=PLAYER_LEADERBOARD_PLACE value=", StringComparison.Ordinal) ? LeaderboardTagPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"BLOCK_START BlockType=PLAY Entity=(.+?) EffectCardId=.*? Target=(.+?)(?: SubOption=|$)", RegexOptions.CultureInvariant)]
    internal static partial Regex ShopPlayPattern();
    internal static Match ShopPlay(string text) => ShopPlayPattern().Match(text);

    [GeneratedRegex(@"^TB_BaconShopTechUp0([2-7])_Button$", RegexOptions.CultureInvariant)]
    internal static partial Regex ShopUpgradePattern();
    internal static Match ShopUpgrade(string text) => ShopUpgradePattern().Match(text);

    [GeneratedRegex(@"\bcardId=(\S+)", RegexOptions.CultureInvariant)]
    internal static partial Regex ShopCardPattern();
    internal static Match ShopCard(string text) => text.Contains("cardId=", StringComparison.Ordinal) ? ShopCardPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"^TB_BaconShopTechUp0[2-7]_Button$", RegexOptions.None)]
    internal static partial Regex UpgradeButtonPattern();
    internal static Match UpgradeButton(string text) => text.Contains("TB_BaconShopTechUp0", StringComparison.Ordinal) ? UpgradeButtonPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"^([A-Za-z_][A-Za-z_0-9]*)", RegexOptions.CultureInvariant)]
    internal static partial Regex UnusedOperationPattern();
    internal static Match UnusedOperation(string text) => UnusedOperationPattern().Match(text);

    [GeneratedRegex(@"([\w.]+)\(\)", RegexOptions.CultureInvariant)]
    internal static partial Regex UnusedMethodPattern();
    internal static Match UnusedMethod(string text) => text.Contains("()", StringComparison.Ordinal) ? UnusedMethodPattern().Match(text) : Match.Empty;

    [GeneratedRegex(@"^[A-Z]\s+\d{2}:\d{2}:\d{2}\.\d+ ZoneMgr\.AddServerZoneChanges\(\) - AddChange\(\) ", RegexOptions.None)]
    internal static partial Regex ZonePacketHeaderPattern();
    internal static Match ZonePacketHeader(string text) => ZonePacketHeaderPattern().Match(text);

    [GeneratedRegex(@"\] complete=False\] entity=GameEntity srcZoneTag=\w+ srcPos=\S* dstZoneTag=\w+ dstPos=\S*\s*$", RegexOptions.None)]
    internal static partial Regex ZonePacketTrailerPattern();
    internal static Match ZonePacketTrailer(string text) => ZonePacketTrailerPattern().Match(text);

    [GeneratedRegex(@"^game=id=([1-9]\d*) cardId=\S* tags=\d+ ", RegexOptions.None)]
    internal static partial Regex ZoneGameHeaderPattern();
    internal static Match ZoneGameHeader(string text) => ZoneGameHeaderPattern().Match(text);

    [GeneratedRegex(@"^ID=([1-9]\d*) AccountId=\[hi=(\d+) lo=(\d+)\] GameAccountId=\[hi=(\d+) lo=(\d+)\]$", RegexOptions.None)]
    internal static partial Regex ZoneParticipantPattern();
    internal static Match ZoneParticipant(string text) => ZoneParticipantPattern().Match(text);

    [GeneratedRegex(@"^ID=[1-9]\d* AccountId= GameAccountId=\[hi=0 lo=0\] Player=id=[1-9]\d* cardId=\S* tags=\d+ CardBackID=\d+$", RegexOptions.None)]
    internal static partial Regex ZoneEmptyControllerPattern();
    internal static Match ZoneEmptyController(string text) => ZoneEmptyControllerPattern().Match(text);

    [GeneratedRegex(@"^ID=([1-9]\d*) AccountId=\[hi=(\d+) lo=(\d+)\] GameAccountId=\[hi=(\d+) lo=(\d+)\] Player=id=[1-9]\d* cardId=\S* tags=\d+ CardBackID=\d+$", RegexOptions.None)]
    internal static partial Regex ZoneControllerPattern();
    internal static Match ZoneController(string text) => ZoneControllerPattern().Match(text);

    [GeneratedRegex(@"(?:^| )players\[(\d+)\]=\[", RegexOptions.None)]
    internal static partial Regex ZonePlayersPattern();
    internal static Match ZonePlayers(string text) => ZonePlayersPattern().Match(text);

    [GeneratedRegex(@"(?:^| )playerInfos\[(\d+)\]=\[", RegexOptions.None)]
    internal static partial Regex ZonePlayerInfosPattern();
    internal static Match ZonePlayerInfos(string text) => ZonePlayerInfosPattern().Match(text);

    [GeneratedRegex(@"\bplayers\[", RegexOptions.None)]
    internal static partial Regex ZonePlayersMarkerPattern();
    internal static Match ZonePlayersMarker(string text) => ZonePlayersMarkerPattern().Match(text);

    [GeneratedRegex(@"\bplayerInfos\[", RegexOptions.None)]
    internal static partial Regex ZonePlayerInfosMarkerPattern();
    internal static Match ZonePlayerInfosMarker(string text) => ZonePlayerInfosMarkerPattern().Match(text);

}
