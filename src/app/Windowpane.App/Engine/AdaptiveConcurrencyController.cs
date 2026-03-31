using System.Collections.Concurrent;

namespace Windowpane.App.Engine;

/// <summary>
/// Tracks recent request outcomes in a sliding window and adjusts concurrency
/// and delay multiplier accordingly.
///
/// On high failure rate (≥50%): reduces concurrency and increases delay multiplier.
/// On low failure rate (≤10%): nudges concurrency up and reduces delay multiplier.
///
/// This gives "soft" adaptive behaviour — the concurrency value returned by
/// <see cref="Current"/> is used as the starting MaxDegreeOfParallelism for the
/// next batch, and <see cref="GetEffectiveDelay"/> scales the user's base delay
/// up or down within the current batch.
/// </summary>
public class AdaptiveConcurrencyController
{
    private readonly int _min;
    private readonly int _max;
    private readonly int _windowSize;
    private int _current;
    private double _delayMultiplier = 1.0;
    private readonly ConcurrentQueue<bool> _window = new();

    public AdaptiveConcurrencyController(int initial, int min = 1, int max = 20, int windowSize = 10)
    {
        _min        = Math.Max(1, min);
        _max        = Math.Max(min, max);
        _current    = Math.Clamp(initial, _min, _max);
        _windowSize = Math.Max(2, windowSize);
    }

    /// <summary>Current recommended concurrency level.</summary>
    public int Current => _current;

    /// <summary>Scales <paramref name="baseDelay"/> up under load, down on success.</summary>
    public int GetEffectiveDelay(int baseDelay) =>
        (int)(baseDelay * _delayMultiplier);

    public void RecordSuccess() => Record(true);
    public void RecordFailure() => Record(false);

    private void Record(bool success)
    {
        _window.Enqueue(success);
        while (_window.Count > _windowSize)
            _window.TryDequeue(out _);

        if (_window.Count < _windowSize) return;

        var all = _window.ToArray();
        var failureRate = (double)all.Count(x => !x) / all.Length;

        if (failureRate >= 0.5)
        {
            // Back off: reduce concurrency and increase delay
            Interlocked.Exchange(ref _current, Math.Max(_min, _current - 1));
            _delayMultiplier = Math.Min(4.0, _delayMultiplier * 1.5);
        }
        else if (failureRate <= 0.1)
        {
            // Healthy: nudge concurrency up and reduce delay penalty
            Interlocked.Exchange(ref _current, Math.Min(_max, _current + 1));
            _delayMultiplier = Math.Max(1.0, _delayMultiplier * 0.9);
        }
    }
}
