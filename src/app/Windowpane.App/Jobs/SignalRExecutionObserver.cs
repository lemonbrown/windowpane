using Microsoft.AspNetCore.SignalR;
using Windowpane.App.Engine;
using Windowpane.App.Hubs;

namespace Windowpane.App.Jobs;

public class SignalRExecutionObserver : IExecutionObserver
{
    private readonly IHubContext<PipelineHub> _hub;
    private readonly string _jobId;
    private readonly string _runId;

    public SignalRExecutionObserver(IHubContext<PipelineHub> hub, string jobId, string runId)
    {
        _hub = hub;
        _jobId = jobId;
        _runId = runId;
    }

    private Task Send(string evt, object data) =>
        _hub.Clients.All.SendAsync("jobRunEvent", new { jobId = _jobId, runId = _runId, @event = evt, data });

    public Task OnJobRunStarted(string jobId, string runId, DateTime startedAt) =>
        _hub.Clients.All.SendAsync("jobRunStarted", new { jobId, runId, startedAt });

    public Task OnJobRunCompleted(string jobId, string runId, string status, string? error, int itemCount, DateTime completedAt, IReadOnlyDictionary<string, string>? metadata, IReadOnlyList<CompletedItem> items) =>
        _hub.Clients.All.SendAsync("jobRunCompleted", new { jobId, runId, status, error, itemCount, completedAt });

    public Task OnStepStarted(string stepId) =>
        Send("step-start", new { stepId });

    public Task OnStepCompleted(string stepId, int itemCount) =>
        Send("step-done", new { stepId, itemCount });

    public Task OnFollowStarted(string stepId, int total) =>
        Send("follow-start", new { stepId, total });

    public Task OnFollowItemStarted(string stepId, int index, string url) =>
        Send("follow-item-start", new { stepId, index, url });

    public Task OnFollowItemCompleted(string stepId, int index, int completed) =>
        Send("follow-item-done", new { stepId, index, completed });

    public Task OnFollowItemError(string stepId, int index, int completed, string error) =>
        Send("follow-item-error", new { stepId, index, completed, error });

    public Task OnFollowCompleted(string stepId, int completed, int errors) =>
        Send("follow-done", new { stepId, completed, errors });

    public Task OnDownloadStarted(string actionId, int total) =>
        Send("download-start", new { actionId, total });

    public Task OnDownloadItemCompleted(string actionId, int completed) =>
        Send("download-item-done", new { actionId, completed });

    public Task OnDownloadCompleted(string actionId, int completed, int errors) =>
        Send("download-done", new { actionId, completed, errors });
}
