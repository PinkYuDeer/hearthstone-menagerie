namespace Zoo.Collector.Core;

public static class IdentityMetadata
{
    public static BattlegroundsRating? MergeRatings(BattlegroundsRating? previous, BattlegroundsRating? observed)
        => observed == null ? previous : new(observed.Solo ?? previous?.Solo, observed.Duos ?? previous?.Duos);

    public static IdentityObservation Merge(IdentityObservation? previous, IdentityObservation observed)
    {
        if (previous == null || observed.Account != null && previous.Account != null && observed.Account != previous.Account)
            return observed;
        return observed with
        {
            BattleTag = observed.BattleTag ?? previous.BattleTag,
            Account = observed.Account ?? previous.Account,
            Rating = MergeRatings(previous.Rating, observed.Rating)
        };
    }
}
