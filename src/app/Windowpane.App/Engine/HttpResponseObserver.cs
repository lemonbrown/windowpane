using System.Text.Json;
using Windowpane.App.Models;

namespace Windowpane.App.Engine;

public class HttpResponseObserver : IExecutionObserver
{
    private readonly HttpResponse _response;

    public HttpResponseObserver(HttpResponse response)
    {
        _response = response;
    }

    private async Task EmitAsync(string eventName, object data)
    {
        var wrapper = new { @event = eventName, data };
        var json = JsonSerializer.Serialize(wrapper) + "\n";
        await _response.WriteAsync(json);
        await _response.Body.FlushAsync();
    }

    public Task OnJobRunStarted(string jobId, string runId, DateTime startedAt) => Task.CompletedTask;
    public Task OnJobRunCompleted(string jobId, string runId, string status, string? error, int itemCount, DateTime completedAt, IReadOnlyDictionary<string, string>? metadata, IReadOnlyList<CompletedItem> items) => Task.CompletedTask;

    public Task OnStepStarted(string stepId)
    {
        return EmitAsync("step-start", new { stepId });
    }

    public Task OnStepCompleted(string stepId, int itemCount)
    {
        return EmitAsync("step-done", new { stepId, result = new { } });
    }

    public Task OnFollowStarted(string stepId, int total)
    {
        return EmitAsync("follow-start", new { stepId, total });
    }

    public Task OnFollowItemStarted(string stepId, int index, string url)
    {
        return EmitAsync("follow-item-start", new { stepId, index, url });
    }

    public Task OnFollowItemCompleted(string stepId, int index, int completed)
    {
        return EmitAsync("follow-item-done", new { stepId, index, completed });
    }

    public Task OnFollowItemError(string stepId, int index, int completed, string error)
    {
        return EmitAsync("follow-item-error", new { stepId, index, completed, error });
    }

    public Task OnFollowCompleted(string stepId, int completed, int errors)
    {
        return EmitAsync("follow-done", new { stepId, completed, errors });
    }

    public Task OnDownloadStarted(string actionId, int total)
    {
        return EmitAsync("download-start", new { actionId, total });
    }

    public Task OnDownloadItemCompleted(string actionId, int completed)
    {
        return EmitAsync("download-item-done", new { actionId, completed });
    }

    public Task OnDownloadCompleted(string actionId, int completed, int errors)
    {
        return EmitAsync("download-done", new { actionId, completed, errors });
    }
}
