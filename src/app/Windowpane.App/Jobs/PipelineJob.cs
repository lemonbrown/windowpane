using System.Text.Json;
using Microsoft.AspNetCore.SignalR;
using Quartz;
using Windowpane.App.Engine;
using Windowpane.App.Handlers;
using Windowpane.App.Hubs;
using Windowpane.App.Models;

namespace Windowpane.App.Jobs;

[DisallowConcurrentExecution]
public class PipelineJob : IJob
{
    private readonly IJobRepository _jobRepository;
    private readonly IEnumerable<IStepHandler> _stepHandlers;
    private readonly IEnumerable<IActionHandler> _actionHandlers;
    private readonly IHubContext<PipelineHub> _hub;
    private readonly IHttpClientFactory _httpClientFactory;

    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };

    public PipelineJob(
        IJobRepository jobRepository,
        IEnumerable<IStepHandler> stepHandlers,
        IEnumerable<IActionHandler> actionHandlers,
        IHubContext<PipelineHub> hub,
        IHttpClientFactory httpClientFactory)
    {
        _jobRepository = jobRepository;
        _stepHandlers = stepHandlers;
        _actionHandlers = actionHandlers;
        _hub = hub;
        _httpClientFactory = httpClientFactory;
    }

    public async Task Execute(IJobExecutionContext context)
    {
        var jobId = context.JobDetail.JobDataMap.GetString("jobId")!;
        var job = await _jobRepository.GetJobAsync(jobId);
        if (job == null) return;

        // Success gate: if StopOnSuccess is set and a successful run already exists within the
        // reset window, skip this fire — the chapter was already found.
        if (job.WatchSchedule?.StopOnSuccess == true)
        {
            var resetAfter = TimeSpan.Parse(job.WatchSchedule.ResetAfter);
            var lastSuccess = await _jobRepository.GetLastSuccessfulRunAsync(jobId, DateTime.UtcNow - resetAfter);
            if (lastSuccess != null) return;
        }

        var runId = Guid.NewGuid().ToString("N");
        var run = new JobRun { Id = runId, JobId = jobId, StartedAt = DateTime.UtcNow, Status = "running" };

        await _jobRepository.CreateRunAsync(run);
        job.LastRunAt = run.StartedAt;
        job.LastRunStatus = "running";
        await _jobRepository.UpdateJobAsync(job);

        var observers = new List<IExecutionObserver>
        {
            new SignalRExecutionObserver(_hub, jobId, runId),
        };

        if (job.Webhooks.Count > 0)
            observers.Add(new WebhookExecutionObserver(_httpClientFactory, job.Webhooks, jobId, runId));

        await Task.WhenAll(observers.Select(o => o.OnJobRunStarted(jobId, runId, run.StartedAt)));

        var blueprint = JsonSerializer.Deserialize<Blueprint>(job.BlueprintJson, JsonOpts)!;
        var actions = JsonSerializer.Deserialize<List<ActionDefinition>>(job.ActionsJson, JsonOpts) ?? [];

        // ── Build RunOptions from stored JSON (defaults to empty = serial, no retries) ──
        var runOptions = new RunOptions();
        if (!string.IsNullOrWhiteSpace(job.RunOptionsJson) && job.RunOptionsJson != "{}")
        {
            try { runOptions = JsonSerializer.Deserialize<RunOptions>(job.RunOptionsJson, JsonOpts) ?? new(); }
            catch { /* malformed — use defaults */ }
        }

        var httpClient = _httpClientFactory.CreateClient();
        httpClient.DefaultRequestHeaders.Add("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36");

        var pipelineCtx = new PipelineContext(httpClient, observers)
        {
            JobId              = jobId,
            RunId              = runId,
            RunOptions         = runOptions,
            ResiliencePipeline = ScrapePolicy.Build(runOptions.Policy),
        };

        // ── Load persisted seen-state so cross-run dedup works ───────────────
        var seenState = await _jobRepository.GetSeenStateAsync(jobId);
        foreach (var kvp in seenState)
            pipelineCtx.State[kvp.Key] = kvp.Value;

        var executor = new PipelineExecutor(_stepHandlers, _actionHandlers, observers);

        var collectedItems = new List<CompletedItem>();

        try
        {
            await executor.ExecuteAsync(blueprint, actions, pipelineCtx);

            int count = 0;
            var allDownloads = new List<string>();
            await foreach (var item in pipelineCtx.Items)
            {
                count++;
                var fields = item.Fields.ToDictionary(
                    kvp => kvp.Key,
                    kvp => JsonSerializer.SerializeToElement(kvp.Value));
                collectedItems.Add(new CompletedItem(item.Url, fields));

                foreach (var val in item.Fields.Values)
                {
                    if (val is List<string> paths)
                        allDownloads.AddRange(paths.Where(Path.IsPathRooted));
                }
            }

            run.Status = "done";
            run.ItemCount = count;
            run.DownloadsJson = allDownloads.Count > 0 ? JsonSerializer.Serialize(allDownloads) : null;
            run.ResultsJson = JsonSerializer.Serialize(new { metadata = blueprint.Metadata, items = collectedItems });
            if (allDownloads.Count > 0)
                await _jobRepository.AppendDownloadLogAsync(job.Name, allDownloads);
            job.LastRunStatus = "done";
        }
        catch (Exception ex)
        {
            run.Status = "error";
            run.Error = ex.Message;
            job.LastRunStatus = "error";
        }
        finally
        {
            // ── Flush updated seen-sets back to SQLite ───────────────────────
            var seenToSave = pipelineCtx.State
                .Where(kvp => kvp.Value is HashSet<string>)
                .ToDictionary(kvp => kvp.Key, kvp => (HashSet<string>)kvp.Value);
            if (seenToSave.Count > 0)
                await _jobRepository.MergeSeenStateAsync(jobId, seenToSave);
        }

        run.CompletedAt = DateTime.UtcNow;
        job.LastRunAt = run.StartedAt;

        await _jobRepository.UpdateRunAsync(run);
        await _jobRepository.UpdateJobAsync(job);

        await Task.WhenAll(observers.Select(o => o.OnJobRunCompleted(jobId, runId, run.Status, run.Error, run.ItemCount, run.CompletedAt.Value, blueprint.Metadata, collectedItems)));

        // Broadcast updated job list so UI refreshes status
        var jobs = await _jobRepository.GetAllJobsAsync();
        await _hub.Clients.All.SendAsync("jobsUpdated", jobs);
    }
}
