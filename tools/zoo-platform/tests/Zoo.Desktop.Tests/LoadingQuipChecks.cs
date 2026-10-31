using Zoo.Desktop;

internal static class LoadingQuipChecks
{
    public static void Run(Action<bool, string> check)
    {
        var phrases = LoadingQuipPool.Phrases;
        check(phrases.Count == 60 && phrases.Distinct().Count() == phrases.Count &&
            phrases.All(x => !string.IsNullOrWhiteSpace(x)), "loading quips contain sixty distinct captions");
        var pool = new LoadingQuipPool(new Random(42));
        var rounds = Enumerable.Range(0, 120).Select(_ => Enumerable.Range(0, phrases.Count).Select(_ => pool.Next()).ToArray()).ToArray();
        check(rounds.All(round => round.ToHashSet().SetEquals(phrases)),
            "each shuffled round visits every caption exactly once before any repeats");
        var sequence = rounds.SelectMany(x => x).ToArray();
        check(sequence.Zip(sequence.Skip(1)).All(pair => pair.First != pair.Second),
            "adjacent captions differ even when a shuffled round ends");
        var another = new LoadingQuipPool(new Random(17));
        check(!rounds[0].SequenceEqual(Enumerable.Range(0, phrases.Count).Select(_ => another.Next())),
            "different random seeds produce different startup caption orders");
    }
}
