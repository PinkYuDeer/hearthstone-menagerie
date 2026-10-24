using Avalonia;
using Zoo.Desktop;

internal static class OrbWaveMotionChecks
{
    public static void Run(Action<bool, string> check)
    {
        const double epsilon = 1e-10;
        bool Near(OrbWaveState left, OrbWaveState right) => Math.Abs(left.X - right.X) < epsilon
            && Math.Abs(left.Y - right.Y) < epsilon && Math.Abs(left.VelocityX - right.VelocityX) < epsilon
            && Math.Abs(left.VelocityY - right.VelocityY) < epsilon;
        bool Bounded(OrbWaveState state) => double.IsFinite(state.X) && double.IsFinite(state.Y)
            && double.IsFinite(state.VelocityX) && double.IsFinite(state.VelocityY)
            && state.X * state.X + state.Y * state.Y <= 1 + epsilon
            && state.VelocityX * state.VelocityX + state.VelocityY * state.VelocityY <= 9 + epsilon;
        OrbWaveState Advance(OrbWaveState state, int frames, double step)
        {
            for (int i = 0; i < frames; i++) state = OrbWaveMotion.Step(state, step);
            return state;
        }

        var accelerated = OrbWaveMotion.ApplyVelocityChange(default, new Vector(600, -240));
        var trailing = OrbWaveMotion.Step(accelerated, .08);
        check(accelerated.X == 0 && accelerated.Y == 0 && accelerated.VelocityX < 0 && accelerated.VelocityY > 0
            && trailing.X < 0 && trailing.Y > 0, "orb liquid trails drag acceleration without an instantaneous position jump");
        check(OrbWaveMotion.ApplyVelocityChange(trailing, default) == trailing,
            "unchanged drag velocity adds no wave energy");

        var stopped = OrbWaveMotion.ApplyVelocityChange(trailing, new Vector(-600, 240));
        check(stopped.X == trailing.X && stopped.Y == trailing.Y && stopped.VelocityX > trailing.VelocityX
            && stopped.VelocityY < trailing.VelocityY,
            "stopping the drag changes liquid momentum without snapping its current displacement");

        // A sudden stop after steady travel starts from settled liquid but still
        // applies the full change in window velocity. Follow the complete crest,
        // not the sign at an arbitrary frame from a particular tuning.
        var released = OrbWaveMotion.ApplyVelocityChange(Advance(accelerated, 1200, 1d / 120), new Vector(-1400, 0));
        var releaseTrace = Enumerable.Range(0, 721)
            .Select(frame => (Time: frame / 120d, State: OrbWaveMotion.Step(released, frame / 120d))).ToArray();
        var crest = releaseTrace.MaxBy(sample => sample.State.X);
        var returnCrest = releaseTrace.MinBy(sample => sample.State.X);
        check(crest.Time >= .4 && crest.Time <= .8 && crest.State.X > .5 && crest.State.X < 1,
            "a strong stop builds a visible delayed liquid crest between four and eight tenths of a second");
        check(OrbWaveMotion.Step(released, crest.Time - .15).X > crest.State.X * .85
            && OrbWaveMotion.Step(released, crest.Time + .15).X > crest.State.X * .85,
            "the liquid crest stays broad instead of flicking back immediately");
        check(OrbWaveMotion.Step(released, 1).X > .2,
            "a strong gesture still leaves clearly visible liquid displacement after one second");
        check(returnCrest.Time > crest.Time + 1 && returnCrest.State.X < -.03
            && Math.Abs(returnCrest.State.X) < crest.State.X * .25,
            "liquid returns with one delayed gentle opposing crest instead of rapid oscillations");
        check(releaseTrace.Where(sample => sample.Time >= 4).All(sample => Math.Abs(sample.State.X) < .025),
            "liquid has visibly recovered within four seconds and later ripples remain imperceptible");
        check(Advance(released, 1200, 1d / 120) == default,
            "released liquid settles to exact zero so the motion timer can stop");
        check(new OrbWaveState(.1, 0, 0, 0).Moving,
            "a liquid turning point still counts as moving even at zero instantaneous velocity");

        var thirty = Advance(released, 21, 1d / 30);
        var sixty = Advance(released, 42, 1d / 60);
        var oneTwenty = Advance(released, 84, 1d / 120);
        check(Near(thirty, sixty) && Near(sixty, oneTwenty) && Near(thirty, OrbWaveMotion.Step(released, .7)),
            "liquid displacement and velocity agree at 30, 60 and 120 Hz and with one elapsed-time step");
        OrbWaveState SlowAcceleration(int samples)
        {
            var state = default(OrbWaveState);
            for (int sample = 0; sample < samples; sample++)
            {
                state = OrbWaveMotion.ApplyVelocityChange(state, new Vector(60d / samples, 0));
                state = OrbWaveMotion.Step(state, 1d / samples);
            }
            return state;
        }
        var slowThirty = SlowAcceleration(30);
        var slowSixty = SlowAcceleration(60);
        var slowOneTwenty = SlowAcceleration(120);
        check(slowThirty.X < -.02 && slowSixty.X < -.02 && slowOneTwenty.X < -.02
            && Math.Abs(slowThirty.X - slowOneTwenty.X) < .003
            && Math.Abs(slowThirty.VelocityX - slowOneTwenty.VelocityX) < .005,
            "gradual drag acceleration accumulates at 30, 60 and 120 Hz instead of losing small frequent impulses");

        var reversed = OrbWaveMotion.ApplyVelocityChange(trailing, new Vector(-1200, 0));
        check(reversed.X == trailing.X && reversed.Y == trailing.Y && reversed.VelocityX > trailing.VelocityX
            && OrbWaveMotion.Step(reversed, .08).X > trailing.X,
            "changing drag direction immediately reverses the wave impulse while preserving its current position");
        var diagonal = OrbWaveMotion.ApplyVelocityChange(default, new Vector(400, 400));
        var diagonalLater = OrbWaveMotion.Step(diagonal, .13);
        check(diagonalLater.X == diagonalLater.Y && diagonalLater.VelocityX == diagonalLater.VelocityY,
            "diagonal gestures retain a symmetric two-dimensional liquid response");
        bool symmetric = true;
        foreach (double seconds in new[] { .1, .5, 1, 2, 4, 8 })
        {
            var left = OrbWaveMotion.Step(OrbWaveMotion.ApplyVelocityChange(default, new Vector(1400, 0)), seconds);
            var right = OrbWaveMotion.Step(OrbWaveMotion.ApplyVelocityChange(default, new Vector(-1400, 0)), seconds);
            var up = OrbWaveMotion.Step(OrbWaveMotion.ApplyVelocityChange(default, new Vector(0, 1400)), seconds);
            var down = OrbWaveMotion.Step(OrbWaveMotion.ApplyVelocityChange(default, new Vector(0, -1400)), seconds);
            symmetric &= Near(left, new(-right.X, 0, -right.VelocityX, 0))
                && Near(left, new(up.Y, 0, up.VelocityY, 0))
                && Near(left, new(-down.Y, 0, -down.VelocityY, 0));
        }
        check(symmetric, "liquid crests and recovery are symmetric toward all four sides of the orb");

        var fast = default(OrbWaveState);
        bool stayedBounded = true;
        for (int i = 0; i < 1200; i++)
        {
            fast = OrbWaveMotion.ApplyVelocityChange(fast, new Vector(i % 2 == 0 ? double.MaxValue : -double.MaxValue, 1e200));
            stayedBounded &= Bounded(fast);
            fast = OrbWaveMotion.Step(fast, 1d / 120);
            stayedBounded &= Bounded(fast);
        }
        check(stayedBounded, "repeated extreme-speed gestures stay finite and within the orb in both dimensions");
        check(OrbWaveMotion.Step(released, 30) == default && OrbWaveMotion.Step(released, double.MaxValue) == default
            && Near(OrbWaveMotion.Step(released, 3), Advance(released, 360, 1d / 120)),
            "long rendering pauses consume elapsed time and resume at rest without an explosive or stale wave");

        foreach (double invalidTime in new[] { 0, -1, double.NaN, double.NegativeInfinity, double.PositiveInfinity })
            check(OrbWaveMotion.Step(trailing, invalidTime) == trailing,
                "non-forward or invalid wave elapsed time preserves the finite current state: " + invalidTime);
        var damaged = new OrbWaveState(double.NaN, double.PositiveInfinity, double.NegativeInfinity, double.MaxValue);
        check(Bounded(OrbWaveMotion.Step(damaged, .016))
            && Bounded(OrbWaveMotion.ApplyVelocityChange(damaged, new Vector(double.NaN, double.PositiveInfinity)))
            && Bounded(OrbWaveMotion.Step(new(double.MaxValue, -double.MaxValue, double.MaxValue, -double.MaxValue), .016)),
            "non-finite and oversized external state is repaired before wave integration");
        check(OrbWaveMotion.ApplyVelocityChange(trailing, new Vector(double.NaN, double.PositiveInfinity)) == trailing,
            "invalid gesture components do not inject wave energy");
        check(OrbWaveMotion.Step(new(1e-9, -1e-9, 1e-9, -1e-9), .016) == default,
            "imperceptible wave displacement and velocity normalize to exact rest");
        check(Advance(default, 1200, 1d / 120) == default
            && OrbWaveMotion.ApplyVelocityChange(default, default) == default && !default(OrbWaveState).Moving,
            "an idle orb never self-excites and does not require a physics timer");
    }
}
