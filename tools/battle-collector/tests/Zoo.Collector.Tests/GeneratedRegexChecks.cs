using System.Reflection;
using System.Text.RegularExpressions;
using Zoo.Collector.Core;

internal static class GeneratedRegexChecks
{
    public static void Register(Action<string, Action> run) => run(
        "generated regex and literal dispatch preserve full captures for fixtures and unusual whitespace", Check);

    private static void Check()
    {
        var type = typeof(CollectorEngine).Assembly.GetType("Zoo.Collector.Core.CoreRegex")!;
        var lines = Directory.GetFiles(Path.Combine(AppContext.BaseDirectory, "fixtures"), "*.powerlog")
            .SelectMany(File.ReadLines).Distinct().ToList();
        // Unicode digits/word characters, prefix boundaries, tabs and missing packet fields
        // exercise filters that are deliberately broader than authoritative line prefixes.
        var fragments = new[] { "", "id=١٢", "cardId=中文_1", "entityName=中文 id=12", "Source = 12",
            "Targets[3]\t=\t[id=12]", "Info[0] = id=12", "TAG_CHANGE Entity=12 tag=HEALTH value=3",
            "DebugPrintPower()\t-\ttag=HEALTH\tvalue=3", "GameState.DebugPrintGame()\t-\tBuildNumber=123",
            "FULL_ENTITY - Creating ID=12 CardID=TEST", "SHOW_ENTITY - Updating Entity=12 CardID=TEST",
            "CHANGE_ENTITY - Updating Entity=12 CardID=TEST", "() -\tid=3", "BLOCK_START BlockType=PLAY Entity=12 EffectCardId= Target=0" };
        foreach (var fragment in fragments)
            foreach (var prefix in new[] { "", "D 12:00:00.0000000 ", "\t", "x", "中文 " })
                foreach (var suffix in new[] { "", "\r", "\n", "\t", " extra" }) lines.Add(prefix + fragment + suffix);
        foreach (var accessor in type.GetMethods(BindingFlags.NonPublic | BindingFlags.Static)
            .Where(method => method.GetCustomAttribute<GeneratedRegexAttribute>() != null))
        {
            var attribute = accessor.GetCustomAttribute<GeneratedRegexAttribute>()!;
            var generated = (Regex)accessor.Invoke(null, null)!;
            var reference = new Regex(attribute.Pattern, attribute.Options);
            var dispatch = type.GetMethod(accessor.Name[..^"Pattern".Length], BindingFlags.NonPublic | BindingFlags.Static);
            foreach (var line in lines)
            {
                var expected = reference.Match(line);
                Compare(accessor.Name, expected, generated.Match(line));
                if (dispatch != null) Compare(accessor.Name + " dispatch", expected, (Match)dispatch.Invoke(null, [line])!);
            }
        }
    }

    private static void Compare(string name, Match expected, Match actual)
    {
        if (expected.Success != actual.Success) throw new Exception(name + " changed success");
        if (!expected.Success) return;
        if (expected.Index != actual.Index || expected.Length != actual.Length || expected.Groups.Count != actual.Groups.Count)
            throw new Exception(name + " changed match range or group count");
        for (var group = 0; group < expected.Groups.Count; group++)
        {
            var a = expected.Groups[group]; var b = actual.Groups[group];
            if (a.Success != b.Success || a.Value != b.Value || a.Index != b.Index || a.Captures.Count != b.Captures.Count)
                throw new Exception(name + " changed group capture");
            for (var capture = 0; capture < a.Captures.Count; capture++)
                if (a.Captures[capture].Value != b.Captures[capture].Value || a.Captures[capture].Index != b.Captures[capture].Index)
                    throw new Exception(name + " changed repeated capture");
        }
    }
}
