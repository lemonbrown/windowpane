using System.Text.Json;
using Windowpane.App.Models;

namespace Windowpane.App.Engine;

public record CompletedItem(string Url, IReadOnlyDictionary<string, JsonElement> Fields);

public interface IStepHandler
{
    string StepType { get; }
    Task ExecuteAsync(StepDefinition step, PipelineContext context);
}

public interface IActionHandler
{
    string ActionType { get; }
    Task ExecuteAsync(ActionDefinition action, PipelineContext context);
}

public interface IExecutionObserver
{
    Task OnJobRunStarted(string jobId, string runId, DateTime startedAt);
    Task OnJobRunCompleted(string jobId, string runId, string status, string? error, int itemCount, DateTime completedAt, IReadOnlyDictionary<string, string>? metadata, IReadOnlyList<CompletedItem> items);
    Task OnStepStarted(string stepId);
    Task OnStepCompleted(string stepId, int itemCount);
    Task OnFollowStarted(string stepId, int total);
    Task OnFollowItemStarted(string stepId, int index, string url);
    Task OnFollowItemCompleted(string stepId, int index, int completed);
    Task OnFollowItemError(string stepId, int index, int completed, string error);
    Task OnFollowCompleted(string stepId, int completed, int errors);
    Task OnDownloadStarted(string actionId, int total);
    Task OnDownloadItemCompleted(string actionId, int completed);
    Task OnDownloadCompleted(string actionId, int completed, int errors);
}

public class ConsoleObserver : IExecutionObserver
{
    public Task OnJobRunStarted(string jobId, string runId, DateTime startedAt) => Task.CompletedTask;
    public Task OnJobRunCompleted(string jobId, string runId, string status, string? error, int itemCount, DateTime completedAt, IReadOnlyDictionary<string, string>? metadata, IReadOnlyList<CompletedItem> items) => Task.CompletedTask;

    public Task OnStepStarted(string stepId)
    {
        Console.WriteLine($"[Pipeline] Step started: {stepId}");
        return Task.CompletedTask;
    }

    public Task OnStepCompleted(string stepId, int itemCount)
    {
        Console.WriteLine($"[Pipeline] Step completed: {stepId} (Enqueued stream processing...)");
        return Task.CompletedTask;
    }

    public Task OnFollowStarted(string stepId, int total) => Task.CompletedTask;
    public Task OnFollowItemStarted(string stepId, int index, string url) => Task.CompletedTask;
    public Task OnFollowItemCompleted(string stepId, int index, int completed) => Task.CompletedTask;
    public Task OnFollowItemError(string stepId, int index, int completed, string error) => Task.CompletedTask;
    public Task OnFollowCompleted(string stepId, int completed, int errors) => Task.CompletedTask;
    public Task OnDownloadStarted(string actionId, int total) => Task.CompletedTask;
    public Task OnDownloadItemCompleted(string actionId, int completed) => Task.CompletedTask;
    public Task OnDownloadCompleted(string actionId, int completed, int errors) => Task.CompletedTask;
}
