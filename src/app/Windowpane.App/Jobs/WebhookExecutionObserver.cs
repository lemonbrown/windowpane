using System.Text;
using System.Text.Json;
using Windowpane.App.Engine;

namespace Windowpane.App.Jobs;

public class WebhookExecutionObserver : IExecutionObserver
{
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly IReadOnlyList<WebhookConfig> _webhooks;
    private readonly string _jobId;
    private readonly string _runId;

    private static readonly JsonSerializerOptions JsonOpts = new()
    {
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    };

    public WebhookExecutionObserver(IHttpClientFactory httpClientFactory, IReadOnlyList<WebhookConfig> webhooks, string jobId, string runId)
    {
        _httpClientFactory = httpClientFactory;
        _webhooks = webhooks;
        _jobId = jobId;
        _runId = runId;
    }

    // Only fire webhooks with no dependency — dependent webhooks are triggered later by PluginWebhookDispatcher
    private Task Fire(string eventName, object data) =>
        Task.WhenAll(_webhooks.Where(w => w.DependsOn == null)
            .Select(w => PostAsync(w.Url, w.Settings, eventName, data)));

    private async Task PostAsync(string url, Dictionary<string, string>? settings, string eventName, object data)
    {
        if (!Uri.TryCreate(url, UriKind.Absolute, out var uri) ||
            (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps))
            return;

        try
        {
            var payload = JsonSerializer.Serialize(new
            {
                @event = eventName,
                jobId = _jobId,
                runId = _runId,
                timestamp = DateTime.UtcNow,
                settings,
                data,
            }, JsonOpts);

            using var client = _httpClientFactory.CreateClient();
            client.Timeout = TimeSpan.FromSeconds(10);
            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            await client.PostAsync(uri, content);
        }
        catch
        {
            // Webhook delivery failures must never block or fail the job run
        }
    }

    public Task OnJobRunStarted(string jobId, string runId, DateTime startedAt) =>
        Fire("job-run-started", new { startedAt });

    public Task OnJobRunCompleted(string jobId, string runId, string status, string? error, int itemCount, DateTime completedAt, IReadOnlyDictionary<string, string>? metadata, IReadOnlyList<CompletedItem> items) =>
        Fire("job-run-completed", new { status, error, itemCount, completedAt, metadata, items });

    public Task OnStepStarted(string stepId) =>
        Fire("step-started", new { stepId });

    public Task OnStepCompleted(string stepId, int itemCount) =>
        Fire("step-completed", new { stepId, itemCount });

    public Task OnFollowStarted(string stepId, int total) =>
        Fire("follow-started", new { stepId, total });

    public Task OnFollowItemStarted(string stepId, int index, string url) =>
        Fire("follow-item-started", new { stepId, index, url });

    public Task OnFollowItemCompleted(string stepId, int index, int completed) =>
        Fire("follow-item-completed", new { stepId, index, completed });

    public Task OnFollowItemError(string stepId, int index, int completed, string error) =>
        Fire("follow-item-error", new { stepId, index, completed, error });

    public Task OnFollowCompleted(string stepId, int completed, int errors) =>
        Fire("follow-completed", new { stepId, completed, errors });

    public Task OnDownloadStarted(string actionId, int total) =>
        Fire("download-started", new { actionId, total });

    public Task OnDownloadItemCompleted(string actionId, int completed) =>
        Fire("download-item-completed", new { actionId, completed });

    public Task OnDownloadCompleted(string actionId, int completed, int errors) =>
        Fire("download-completed", new { actionId, completed, errors });
}
