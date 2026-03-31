using System.Text;
using System.Text.Json;

namespace Windowpane.App.Jobs;

/// <summary>
/// Receives plugin result reports and fires webhooks to any plugins that declared a dependency on the reporting plugin.
/// </summary>
public class PluginWebhookDispatcher
{
    private readonly IJobRepository _jobRepo;
    private readonly IHttpClientFactory _httpClientFactory;

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    public PluginWebhookDispatcher(IJobRepository jobRepo, IHttpClientFactory httpClientFactory)
    {
        _jobRepo = jobRepo;
        _httpClientFactory = httpClientFactory;
    }

    public async Task DispatchAsync(string jobId, string runId, string pluginId, string status, JsonElement? result)
    {
        // Persist the plugin result
        await _jobRepo.CreatePluginResultAsync(new PluginResult
        {
            Id          = Guid.NewGuid().ToString("N"),
            JobId       = jobId,
            RunId       = runId,
            PluginId    = pluginId,
            Status      = status,
            ResultJson  = result.HasValue ? result.Value.GetRawText() : null,
            CompletedAt = DateTime.UtcNow,
        });

        // Find webhooks in this job that depend on the reporting plugin
        var job = await _jobRepo.GetJobAsync(jobId);
        if (job == null) return;

        var dependentWebhooks = job.Webhooks.Where(w => w.DependsOn == pluginId).ToList();
        if (dependentWebhooks.Count == 0) return;

        // Load the run so we can include original items/metadata in the enriched payload
        var run = await _jobRepo.GetRunAsync(runId);
        if (run == null) return;

        // Collect all plugin results for this run so downstream plugins get the full picture
        var allResults = await _jobRepo.GetPluginResultsByRunAsync(runId);
        var pluginResultsMap = allResults.ToDictionary(
            pr => pr.PluginId,
            pr => pr.ResultJson != null
                ? (JsonElement?)JsonSerializer.Deserialize<JsonElement>(pr.ResultJson)
                : null);

        await Task.WhenAll(dependentWebhooks.Select(wh =>
            PostEnrichedAsync(wh, jobId, runId, run, pluginResultsMap)));
    }

    private async Task PostEnrichedAsync(
        WebhookConfig webhook,
        string jobId,
        string runId,
        JobRun run,
        Dictionary<string, JsonElement?> pluginResultsMap)
    {
        if (!Uri.TryCreate(webhook.Url, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            return;

        try
        {
            // Extract stored metadata + items from the run snapshot
            object? metadata = null;
            object? items    = null;
            if (run.ResultsJson != null)
            {
                try
                {
                    var stored = JsonSerializer.Deserialize<JsonElement>(run.ResultsJson);
                    if (stored.TryGetProperty("metadata", out var m)) metadata = m;
                    if (stored.TryGetProperty("items",    out var i)) items    = i;
                }
                catch { /* malformed stored data — send without items */ }
            }

            var data = new Dictionary<string, object?>
            {
                ["status"]        = run.Status,
                ["error"]         = run.Error,
                ["itemCount"]     = run.ItemCount,
                ["completedAt"]   = run.CompletedAt,
                ["metadata"]      = metadata,
                ["items"]         = items,
                ["pluginResults"] = pluginResultsMap,
            };

            var payload = JsonSerializer.Serialize(new Dictionary<string, object?>
            {
                ["event"]     = "job-run-completed",
                ["jobId"]     = jobId,
                ["runId"]     = runId,
                ["timestamp"] = DateTime.UtcNow,
                ["settings"]  = webhook.Settings,
                ["data"]      = data,
            }, JsonOpts);

            using var client = _httpClientFactory.CreateClient();
            client.Timeout = TimeSpan.FromSeconds(10);
            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            await client.PostAsync(uri, content);
        }
        catch
        {
            // Delivery failures must never throw
        }
    }
}
