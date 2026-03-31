using System.Runtime.CompilerServices;
using Polly;
using Windowpane.App.Models;
using Windowpane.App.Engine;

namespace Windowpane.App.Handlers;

public class PageStepHandler : IStepHandler
{
    public string StepType => "page";

    public Task ExecuteAsync(StepDefinition step, PipelineContext context)
    {
        var upstream = context.Items;
        context.Items = ProcessPage(step, context, upstream);
        return Task.CompletedTask;
    }

    private async IAsyncEnumerable<ExecutionItem> ProcessPage(StepDefinition step, PipelineContext context, IAsyncEnumerable<ExecutionItem> upstream)
    {
        var url = step.Url;
        if (string.IsNullOrWhiteSpace(url))
            throw new InvalidOperationException($"Page step '{step.Id}' has no URL configured.");
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != "http" && uri.Scheme != "https"))
            throw new InvalidOperationException($"Page step '{step.Id}' URL must be an absolute http/https URL: '{url}'");

        var response = await context.ResiliencePipeline.ExecuteAsync(
            async ct => await context.HttpClient.GetAsync(uri, ct));
        response.EnsureSuccessStatusCode();
        var html = await response.Content.ReadAsStringAsync();

        var doc = new HtmlAgilityPack.HtmlDocument();
        doc.LoadHtml(html);
        FieldExtractor.NormalizeLazyImages(doc.DocumentNode);

        var extracted = FieldExtractor.Extract(doc.DocumentNode, step.Fields, context.State, url);

        if (step.Constants != null)
            foreach (var (k, v) in step.Constants)
                extracted[k] = v;

        yield return new ExecutionItem { Url = url, Html = html, Fields = extracted };
    }
}

public class FollowStepHandler : IStepHandler
{
    public string StepType => "follow";

    public Task ExecuteAsync(StepDefinition step, PipelineContext context)
    {
        var upstream = context.Items;
        context.Items = ProcessFollow(step, context, upstream);
        return Task.CompletedTask;
    }

    private async IAsyncEnumerable<ExecutionItem> ProcessFollow(
        StepDefinition step,
        PipelineContext context,
        IAsyncEnumerable<ExecutionItem> upstream)
    {
        var fromList = step.From?.List;
        var urlField  = step.From?.UrlField;

        if (string.IsNullOrEmpty(fromList) || string.IsNullOrEmpty(urlField))
            throw new ArgumentException("Follow step requires 'from.list' and 'from.urlField'");

        // ── Collect candidate URLs from upstream ─────────────────────────────
        var candidateUrls = new List<string>();
        await foreach (var item in upstream)
        {
            if (item.Fields.TryGetValue(fromList, out var listObj) && listObj is List<Dictionary<string, object>> list)
            {
                foreach (var dict in list)
                {
                    if (dict.TryGetValue(urlField, out var urlVal) && urlVal?.ToString() is string url && url.StartsWith("http"))
                        candidateUrls.Add(url);
                }
            }
        }

        // ── URL deduplication ────────────────────────────────────────────────
        var urlsToFollow = ApplyDedup(step.Id, candidateUrls, context);

        foreach (var obs in context.Observers) await obs.OnFollowStarted(step.Id, urlsToFollow.Count);

        // ── Per-step settings ────────────────────────────────────────────────
        var baseDelay  = context.RunOptions.GetDelay(step.Id);
        var jitterPct  = context.RunOptions.GetJitter(step.Id);
        var useAdaptive = context.RunOptions.GetAdaptive(step.Id);

        AdaptiveConcurrencyController? adaptive = null;
        if (useAdaptive)
        {
            var initial = context.RunOptions.GetConcurrency(step.Id);
            adaptive = context.AdaptiveControllers.TryGetValue(step.Id, out var existing)
                ? existing
                : context.AdaptiveControllers[step.Id] = new AdaptiveConcurrencyController(initial);
        }

        var parallelism = adaptive?.Current ?? context.RunOptions.GetConcurrency(step.Id);
        var results     = new ExecutionItem?[urlsToFollow.Count];
        int completed   = 0;
        int errors      = 0;

        await Parallel.ForEachAsync(
            urlsToFollow.Select((url, i) => (url, i)),
            new ParallelOptions { MaxDegreeOfParallelism = parallelism },
            async ((string url, int i) item, CancellationToken ct) =>
            {
                var index = item.i + 1;

                // ── Jitter / delay ───────────────────────────────────────────
                var effectiveDelay = adaptive?.GetEffectiveDelay(baseDelay) ?? baseDelay;
                var delay = ApplyJitter(effectiveDelay, jitterPct);
                if (delay > 0) await Task.Delay(delay, ct);

                await context.ObserverLock.WaitAsync(ct);
                try { foreach (var obs in context.Observers) await obs.OnFollowItemStarted(step.Id, index, item.url); }
                finally { context.ObserverLock.Release(); }

                try
                {
                    // ── HTTP request through Polly pipeline ──────────────────
                    var response = await context.ResiliencePipeline.ExecuteAsync(
                        async ct2 => await context.HttpClient.GetAsync(item.url, ct2), ct);

                    // Don't retry 403/404 — but do surface them as errors
                    if (!response.IsSuccessStatusCode)
                        throw new HttpRequestException(
                            $"HTTP {(int)response.StatusCode} {response.ReasonPhrase}", null, response.StatusCode);

                    var html = await response.Content.ReadAsStringAsync(ct);
                    var doc  = new HtmlAgilityPack.HtmlDocument();
                    doc.LoadHtml(html);
                    FieldExtractor.NormalizeLazyImages(doc.DocumentNode);
                    var extracted = FieldExtractor.Extract(doc.DocumentNode, step.Fields, context.State, item.url);

                    if (step.Constants != null)
                        foreach (var (k, v) in step.Constants)
                            extracted[k] = v;

                    results[item.i] = new ExecutionItem { Url = item.url, Html = html, Fields = extracted };
                    adaptive?.RecordSuccess();
                    var done = Interlocked.Increment(ref completed);

                    await context.ObserverLock.WaitAsync(ct);
                    try { foreach (var obs in context.Observers) await obs.OnFollowItemCompleted(step.Id, index, done); }
                    finally { context.ObserverLock.Release(); }
                }
                catch (Exception ex) when (ex is not OperationCanceledException)
                {
                    adaptive?.RecordFailure();
                    Interlocked.Increment(ref errors);
                    var done = Interlocked.Increment(ref completed);

                    await context.ObserverLock.WaitAsync(ct);
                    try { foreach (var obs in context.Observers) await obs.OnFollowItemError(step.Id, index, done, ex.Message); }
                    finally { context.ObserverLock.Release(); }
                }
            });

        foreach (var obs in context.Observers) await obs.OnFollowCompleted(step.Id, completed - errors, errors);

        foreach (var result in results)
            if (result != null) yield return result;
    }

    private static List<string> ApplyDedup(string stepId, List<string> candidates, PipelineContext context)
    {
        var dedup = context.RunOptions.Dedup;
        if (!dedup.InRun && !dedup.CrossRun) return candidates;

        var visitedKey = $"{stepId}.visitedUrls";
        HashSet<string> visited;

        if (dedup.CrossRun && context.State.TryGetValue(visitedKey, out var vo) && vo is HashSet<string> loaded)
        {
            // Use DB-backed set (loaded at run start, saved at run end by Program.cs)
            visited = loaded;
        }
        else
        {
            visited = new HashSet<string>();
            if (dedup.CrossRun)
                context.State[visitedKey] = visited; // register so Program.cs persists it
        }

        return candidates.Where(u => visited.Add(u)).ToList();
    }

    private static int ApplyJitter(int baseDelay, int jitterPct)
    {
        if (baseDelay <= 0 || jitterPct <= 0) return baseDelay;
        var range  = (int)(baseDelay * jitterPct / 100.0);
        var offset = Random.Shared.Next(-range, range + 1);
        return Math.Max(0, baseDelay + offset);
    }
}
