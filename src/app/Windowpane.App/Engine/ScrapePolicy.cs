using System.Net;
using Polly;
using Polly.CircuitBreaker;
using Polly.Retry;
using Polly.Timeout;
using Windowpane.App.Models;

namespace Windowpane.App.Engine;

public static class ScrapePolicy
{
    /// <summary>
    /// Builds a Polly resilience pipeline from user-configured <see cref="PolicyOptions"/>.
    /// Strategy order (outer → inner): Circuit Breaker → Retry → Timeout.
    /// </summary>
    public static ResiliencePipeline<HttpResponseMessage> Build(PolicyOptions policy)
    {
        var builder = new ResiliencePipelineBuilder<HttpResponseMessage>();

        // ── Circuit breaker (outermost) ──────────────────────────────────────
        // Trips when failure rate exceeds threshold over a sampling window.
        // Prevents hammering a struggling server and reduces ban risk.
        if (policy.CircuitBreaker.Enabled)
        {
            builder.AddCircuitBreaker(new CircuitBreakerStrategyOptions<HttpResponseMessage>
            {
                SamplingDuration  = TimeSpan.FromSeconds(30),
                MinimumThroughput = Math.Max(2, policy.CircuitBreaker.SamplingWindow),
                FailureRatio      = Math.Clamp(policy.CircuitBreaker.FailureThreshold / 100.0, 0.01, 1.0),
                BreakDuration     = TimeSpan.FromSeconds(Math.Max(5, policy.CircuitBreaker.BreakDuration)),
                ShouldHandle      = ShouldRetryPredicate(),
            });
        }

        // ── Retry with exponential backoff ───────────────────────────────────
        // Retries on: timeout, 429, 5xx.  Passes through: 403, 404, other 4xx.
        if (policy.MaxRetries > 0)
        {
            builder.AddRetry(new RetryStrategyOptions<HttpResponseMessage>
            {
                MaxRetryAttempts = Math.Clamp(policy.MaxRetries, 1, 8),
                BackoffType      = DelayBackoffType.Exponential,
                UseJitter        = true,
                Delay            = TimeSpan.FromSeconds(1),
                ShouldHandle     = ShouldRetryPredicate(),
                // Honor Retry-After header on 429 — overrides exponential backoff delay.
                DelayGenerator   = args =>
                {
                    if (policy.HonorRetryAfter &&
                        args.Outcome.Result?.StatusCode == HttpStatusCode.TooManyRequests)
                    {
                        var delta = args.Outcome.Result.Headers.RetryAfter?.Delta;
                        if (delta.HasValue) return new ValueTask<TimeSpan?>(delta.Value);
                    }
                    return new ValueTask<TimeSpan?>((TimeSpan?)null); // use default exponential backoff
                },
            });
        }

        // ── Per-attempt timeout (innermost) ──────────────────────────────────
        // Applied per retry attempt, not to the total retry duration.
        builder.AddTimeout(TimeSpan.FromSeconds(Math.Max(1, policy.TimeoutSeconds)));

        return builder.Build();
    }

    private static PredicateBuilder<HttpResponseMessage> ShouldRetryPredicate() =>
        new PredicateBuilder<HttpResponseMessage>()
            .Handle<TimeoutRejectedException>()
            .Handle<HttpRequestException>()
            .HandleResult(r => (int)r.StatusCode >= 500 || r.StatusCode == HttpStatusCode.TooManyRequests);
}
