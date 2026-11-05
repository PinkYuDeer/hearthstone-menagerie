using Avalonia;

namespace Zoo.Desktop;

/// <summary>Normalized displacement and velocity per second of the liquid inside a stationary orb.</summary>
public readonly record struct OrbWaveState(double X, double Y, double VelocityX, double VelocityY)
{
    public bool Moving => X != 0 || Y != 0 || VelocityX != 0 || VelocityY != 0;
}

/// <summary>Drag acceleration excites a bounded, time-based damped wave without moving the window.</summary>
public static class OrbWaveMotion
{
    // A full impulse reaches its broad first crest after about half a second,
    // then flows back over several seconds with one small opposite crest.
    private const double NaturalFrequency = 2.4;
    private const double Damping = 1.1;
    private const double VelocityCoupling = .0025;
    // Keep this small enough that gradual acceleration still accumulates when
    // pointer samples arrive frequently; a visible-rest threshold would eat it.
    private const double RestEnergy = .0001 * .0001;
    private static readonly double WaveFrequency = Math.Sqrt(NaturalFrequency * NaturalFrequency - Damping * Damping);

    /// <summary>Accepts the change in window velocity in DIP/s; the liquid receives the opposite impulse.</summary>
    public static OrbWaveState ApplyVelocityChange(OrbWaveState state, Vector deltaVelocity)
    {
        state = Normalize(state);
        return Normalize(state with
        {
            VelocityX = state.VelocityX - FiniteOrZero(deltaVelocity.X) * VelocityCoupling,
            VelocityY = state.VelocityY - FiniteOrZero(deltaVelocity.Y) * VelocityCoupling
        });
    }

    /// <summary>Advances the exact damped oscillator solution, including time spent between rendering callbacks.</summary>
    public static OrbWaveState Step(OrbWaveState state, double seconds)
    {
        state = Normalize(state);
        if (!state.Moving || !double.IsFinite(seconds) || seconds <= 0) return state;
        // Even the maximum admitted energy is imperceptible after this pause. Avoid huge trig arguments.
        if (seconds >= 8) return default;

        double decay = Math.Exp(-Damping * seconds);
        double cosine = Math.Cos(WaveFrequency * seconds);
        double sineOverFrequency = Math.Sin(WaveFrequency * seconds) / WaveFrequency;
        (double Position, double Velocity) Advance(double position, double velocity) => (
            decay * (position * cosine + (velocity + Damping * position) * sineOverFrequency),
            decay * (velocity * cosine - (Damping * velocity + NaturalFrequency * NaturalFrequency * position) * sineOverFrequency));

        var x = Advance(state.X, state.VelocityX);
        var y = Advance(state.Y, state.VelocityY);
        return Normalize(new(x.Position, y.Position, x.Velocity, y.Velocity));
    }

    private static OrbWaveState Normalize(OrbWaveState state)
    {
        double x = FiniteOrZero(state.X), y = FiniteOrZero(state.Y);
        double vx = FiniteOrZero(state.VelocityX), vy = FiniteOrZero(state.VelocityY);
        LimitLength(ref x, ref y, 1);
        double positionEnergy = Math.Min(1, x * x + y * y);
        // Preserve position when applying an impulse. Only cap the remaining kinetic energy.
        // E = |position|² + |velocity / frequency|² never increases during free damped motion.
        LimitLength(ref vx, ref vy, NaturalFrequency * Math.Sqrt(1 - positionEnergy));
        double energy = positionEnergy + (vx * vx + vy * vy) / (NaturalFrequency * NaturalFrequency);
        return energy <= RestEnergy ? default : new(x, y, vx, vy);
    }

    private static void LimitLength(ref double x, ref double y, double maximum)
    {
        double largest = Math.Max(Math.Abs(x), Math.Abs(y));
        if (largest == 0) return;
        // Scale before squaring so even finite double.MaxValue inputs cannot overflow.
        double unitX = x / largest, unitY = y / largest;
        double unitLength = Math.Sqrt(unitX * unitX + unitY * unitY);
        if (largest <= maximum / unitLength) return;
        double length = maximum / unitLength;
        x = unitX * length;
        y = unitY * length;
    }

    private static double FiniteOrZero(double value) => double.IsFinite(value) ? value : 0;
}
