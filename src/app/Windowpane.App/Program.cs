using System.Text.Json;
using Quartz;
using Polly;
using Windowpane.App.Engine;
using Windowpane.App.Handlers;
using Windowpane.App.Hubs;
using Windowpane.App.Jobs;
using Windowpane.App.Models;
using System.Text.Json.Serialization;

var builder = WebApplication.CreateBuilder(args);

// ── CORS (AllowCredentials required for SignalR) ─────────────────────────────
builder.Services.AddCors(options =>
{
    options.AddPolicy("AllowAll", policy =>
    {
        policy.SetIsOriginAllowed(_ => true)
              .AllowAnyHeader()
              .AllowAnyMethod()
              .AllowCredentials();
    });
});

// ── SignalR ──────────────────────────────────────────────────────────────────
builder.Services.AddSignalR();

// ── Quartz ───────────────────────────────────────────────────────────────────
builder.Services.AddQuartz(q =>
{
    q.UseMicrosoftDependencyInjectionJobFactory();
});
builder.Services.AddQuartzHostedService(q => q.WaitForJobsToComplete = true);

// ── Pipeline handlers ────────────────────────────────────────────────────────
builder.Services.AddSingleton<IStepHandler, PageStepHandler>();
builder.Services.AddSingleton<IStepHandler, FollowStepHandler>();
builder.Services.AddSingleton<IActionHandler, DownloadImagesActionHandler>();
builder.Services.AddHttpClient();

// ── Jobs persistence & scheduling ────────────────────────────────────────────
var dbPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "data", "windowpane.db");
builder.Services.AddSingleton<IJobRepository>(_ => new JobRepository(dbPath));
builder.Services.AddSingleton<IPipelineShareRepository>(_ => new PipelineShareRepository(dbPath));
builder.Services.AddSingleton<JobSchedulerService>();
builder.Services.AddSingleton<PluginWebhookDispatcher>();

var app = builder.Build();

app.UseCors("AllowAll");

// ── SignalR hub ───────────────────────────────────────────────────────────────
app.MapHub<PipelineHub>("/pipeline-hub");

// ── On-demand pipeline run (streaming NDJSON) ────────────────────────────────
app.MapPost("/api/run-pipeline", async (HttpContext ctx, IServiceProvider svcs) =>
{
    using var reader = new StreamReader(ctx.Request.Body);
    var body = await reader.ReadToEndAsync();

    using var jsonDoc = JsonDocument.Parse(body);
    if (!jsonDoc.RootElement.TryGetProperty("pipeline", out var pipelineElem))
        return Results.BadRequest("Missing pipeline property in JSON body");

    var jsonOptions = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
    var blueprint = JsonSerializer.Deserialize<Blueprint>(pipelineElem.GetRawText(), jsonOptions);
    if (blueprint == null) return Results.BadRequest("Invalid blueprint");

    IEnumerable<ActionDefinition> actionDefs = [];
    if (jsonDoc.RootElement.TryGetProperty("actions", out var actionsElem))
        actionDefs = JsonSerializer.Deserialize<List<ActionDefinition>>(actionsElem.GetRawText(), jsonOptions) ?? [];

    string? pipelineId = null;
    if (jsonDoc.RootElement.TryGetProperty("pipelineId", out var pidElem))
        pipelineId = pidElem.GetString();

    RunOptions runOptions = new();
    if (jsonDoc.RootElement.TryGetProperty("runOptions", out var runOptionsElem))
        runOptions = JsonSerializer.Deserialize<RunOptions>(runOptionsElem.GetRawText(), jsonOptions) ?? new();

    var stepHandlers = svcs.GetServices<IStepHandler>();
    var actionHandlers = svcs.GetServices<IActionHandler>();
    var observers = new IExecutionObserver[] { new HttpResponseObserver(ctx.Response) };

    var executor = new PipelineExecutor(stepHandlers, actionHandlers, observers);

    var httpClientFactory = svcs.GetRequiredService<IHttpClientFactory>();
    var httpClient = httpClientFactory.CreateClient();
    httpClient.DefaultRequestHeaders.Add("User-Agent", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/119.0.0.0 Safari/537.36");

    var pipelineCtx = new PipelineContext(httpClient, observers)
    {
        RunId             = Guid.NewGuid().ToString("N"),
        RunOptions        = runOptions,
        ResiliencePipeline = ScrapePolicy.Build(runOptions.Policy),
    };

    // Load persisted seen-state into context so novelOnly works across runs
    var repo = svcs.GetRequiredService<IJobRepository>();
    if (pipelineId != null)
    {
        var seenState = await repo.GetSeenStateAsync(pipelineId);
        foreach (var kvp in seenState)
            pipelineCtx.State[kvp.Key] = kvp.Value;
    }

    ctx.Response.Headers["Content-Type"] = "application/x-ndjson";

    try
    {
        await executor.ExecuteAsync(blueprint, actionDefs, pipelineCtx);

        var stepResults = new Dictionary<string, object>();
        int count = 0;
        var downloads = new List<string>();
        await foreach (var item in pipelineCtx.Items)
        {
            count++;
            stepResults[count.ToString()] = item.Fields;
            foreach (var val in item.Fields.Values)
                if (val is List<string> paths) downloads.AddRange(paths.Where(Path.IsPathRooted));
        }

        if (downloads.Count > 0)
            await repo.AppendDownloadLogAsync("Manual", downloads);

        var doneMsg = JsonSerializer.Serialize(new { @event = "done", data = new { stepResults } }) + "\n";
        await ctx.Response.WriteAsync(doneMsg);
    }
    catch (Exception ex)
    {
        var errMsg = JsonSerializer.Serialize(new { @event = "error", data = new { message = ex.Message } }) + "\n";
        await ctx.Response.WriteAsync(errMsg);
    }
    finally
    {
        // Flush updated seen-sets back to SQLite
        if (pipelineId != null)
        {
            var seenToSave = pipelineCtx.State
                .Where(kvp => kvp.Value is HashSet<string>)
                .ToDictionary(kvp => kvp.Key, kvp => (HashSet<string>)kvp.Value);
            if (seenToSave.Count > 0)
                await repo.MergeSeenStateAsync(pipelineId, seenToSave);
        }
    }

    return Results.Empty;
});

// ── Jobs API ──────────────────────────────────────────────────────────────────
app.MapGet("/api/jobs", async (IJobRepository repo) =>
    Results.Ok(await repo.GetAllJobsAsync()));

app.MapPost("/api/jobs", async (HttpContext ctx, IJobRepository repo, JobSchedulerService scheduler) =>
{
    using var reader = new StreamReader(ctx.Request.Body);
    var body = await reader.ReadToEndAsync();
    var job = JsonSerializer.Deserialize<ScheduledJob>(body, new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
    if (job == null) return Results.BadRequest("Invalid job");

    job.Id = Guid.NewGuid().ToString("N");
    job.CreatedAt = DateTime.UtcNow;
    job.UpdatedAt = DateTime.UtcNow;

    await repo.CreateJobAsync(job);
    await scheduler.ScheduleAsync(job);

    return Results.Ok(job);
});

app.MapPut("/api/jobs/{id}", async (string id, HttpContext ctx, IJobRepository repo, JobSchedulerService scheduler) =>
{
    using var reader = new StreamReader(ctx.Request.Body);
    var body = await reader.ReadToEndAsync();
    var updates = JsonSerializer.Deserialize<ScheduledJob>(body, new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
    if (updates == null) return Results.BadRequest("Invalid job");

    var existing = await repo.GetJobAsync(id);
    if (existing == null) return Results.NotFound();

    existing.Name = updates.Name;
    existing.BlueprintJson = updates.BlueprintJson;
    existing.ActionsJson = updates.ActionsJson;
    existing.CronExpression = updates.CronExpression;
    existing.Enabled = updates.Enabled;
    existing.Webhooks = updates.Webhooks;
    existing.RunOptionsJson = updates.RunOptionsJson;
    existing.UpdatedAt = DateTime.UtcNow;

    await repo.UpdateJobAsync(existing);
    await scheduler.UnscheduleAsync(id);
    await scheduler.ScheduleAsync(existing);

    return Results.Ok(existing);
});

app.MapDelete("/api/jobs/{id}", async (string id, IJobRepository repo, JobSchedulerService scheduler) =>
{
    await scheduler.UnscheduleAsync(id);
    await repo.DeleteJobAsync(id);
    return Results.NoContent();
});

app.MapPost("/api/jobs/{id}/run", async (string id, IJobRepository repo, JobSchedulerService scheduler) =>
{
    var job = await repo.GetJobAsync(id);
    if (job == null) return Results.NotFound();
    await scheduler.TriggerNowAsync(id);
    return Results.Ok();
});

app.MapGet("/api/jobs/{id}/runs", async (string id, IJobRepository repo) =>
    Results.Ok(await repo.GetRunsAsync(id)));

app.MapPost("/api/jobs/{jobId}/runs/{runId}/plugin-results", async (
    string jobId, string runId,
    HttpContext ctx,
    PluginWebhookDispatcher dispatcher) =>
{
    PluginResultRequest? req;
    try
    {
        req = await JsonSerializer.DeserializeAsync<PluginResultRequest>(
            ctx.Request.Body,
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
    }
    catch { return Results.BadRequest("Invalid JSON"); }

    if (req == null || string.IsNullOrWhiteSpace(req.PluginId) || string.IsNullOrWhiteSpace(req.Status))
        return Results.BadRequest("pluginId and status are required");

    _ = Task.Run(() => dispatcher.DispatchAsync(jobId, runId, req.PluginId, req.Status, req.Result));
    return Results.Accepted();
});

// ── Plugin registry ───────────────────────────────────────────────────────────

app.MapGet("/api/plugins", async (IJobRepository repo) =>
    Results.Ok(await repo.GetAllRegisteredPluginsAsync()));

app.MapPost("/api/plugins/register", async (HttpContext ctx, IJobRepository repo) =>
{
    PluginRegisterRequest? req;
    try
    {
        req = await JsonSerializer.DeserializeAsync<PluginRegisterRequest>(
            ctx.Request.Body,
            new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
    }
    catch { return Results.BadRequest("Invalid JSON"); }

    if (req == null || string.IsNullOrWhiteSpace(req.Id) || string.IsNullOrWhiteSpace(req.BaseUrl))
        return Results.BadRequest("id and baseUrl are required");

    var plugin = new RegisteredPlugin
    {
        Id           = req.Id,
        Name         = req.Name,
        BaseUrl      = req.BaseUrl.TrimEnd('/'),
        Description  = req.Description,
        Category     = string.IsNullOrWhiteSpace(req.Category) ? "webhook" : req.Category,
        Settings     = req.Settings,
        LastSeenAt   = DateTime.UtcNow,
        RegisteredAt = DateTime.UtcNow,
    };
    await repo.UpsertRegisteredPluginAsync(plugin);
    return Results.Ok(plugin);
});

app.MapPost("/api/plugins/refresh", async (IJobRepository repo, IHttpClientFactory httpClientFactory) =>
{
    var plugins = (await repo.GetAllRegisteredPluginsAsync()).ToList();
    using var http = httpClientFactory.CreateClient();
    http.Timeout = TimeSpan.FromSeconds(3);

    var jsonOpts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };

    await Task.WhenAll(plugins.Select(async plugin =>
    {
        try
        {
            var manifestUrl = $"{plugin.BaseUrl.TrimEnd('/')}/manifest";
            var response = await http.GetAsync(manifestUrl);
            if (!response.IsSuccessStatusCode) return;

            var body = await response.Content.ReadAsStringAsync();
            // Parse to validate + extract settings
            var manifest = JsonSerializer.Deserialize<PluginRegisterRequest>(body, jsonOpts);
            if (manifest == null) return;

            var settingsJson = JsonSerializer.Serialize(manifest.Settings);
            await repo.UpdatePluginLastSeenAsync(plugin.Id, manifest.Category, settingsJson, DateTime.UtcNow);
        }
        catch { /* unreachable — skip, last seen stays stale */ }
    }));

    return Results.Ok(await repo.GetAllRegisteredPluginsAsync());
});

app.MapGet("/api/downloads", async (IJobRepository repo) =>
    Results.Ok(await repo.GetDownloadLogAsync()));

app.MapGet("/api/seen/{pipelineId}/count", async (string pipelineId, IJobRepository repo) =>
    Results.Ok(await repo.GetSeenCountAsync(pipelineId)));

app.MapDelete("/api/seen/{pipelineId}", async (string pipelineId, IJobRepository repo) =>
{
    await repo.ClearSeenStateAsync(pipelineId);
    return Results.NoContent();
});

// ── Shared Pipelines (community marketplace) ─────────────────────────────────
var jsonOpts = new JsonSerializerOptions
{
    PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
    DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
};

app.MapGet("/api/shared-pipelines", async (string? search, string? tag, IPipelineShareRepository shareRepo) =>
{
    var pipelines = await shareRepo.GetAllAsync(search, tag);
    return Results.Json(pipelines, jsonOpts);
});

app.MapGet("/api/shared-pipelines/{id}", async (string id, IPipelineShareRepository shareRepo) =>
{
    var pipeline = await shareRepo.GetAsync(id);
    return pipeline is null ? Results.NotFound() : Results.Json(pipeline, jsonOpts);
});

app.MapPost("/api/shared-pipelines", async (HttpContext ctx, IPipelineShareRepository shareRepo) =>
{
    using var reader = new StreamReader(ctx.Request.Body);
    var body = await reader.ReadToEndAsync();
    var req = JsonSerializer.Deserialize<PublishPipelineRequest>(body, new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
    if (req is null || string.IsNullOrWhiteSpace(req.Name) || string.IsNullOrWhiteSpace(req.BlueprintJson))
        return Results.BadRequest("name and blueprintJson are required");

    var pipeline = await shareRepo.CreateAsync(req);
    return Results.Json(pipeline, jsonOpts);
});

app.MapPost("/api/shared-pipelines/{id}/download", async (string id, IPipelineShareRepository shareRepo) =>
{
    var pipeline = await shareRepo.IncrementDownloadsAsync(id);
    return pipeline is null ? Results.NotFound() : Results.Json(pipeline, jsonOpts);
});

app.MapPost("/api/shared-pipelines/{id}/vote", async (string id, HttpContext ctx, IPipelineShareRepository shareRepo) =>
{
    using var reader = new StreamReader(ctx.Request.Body);
    var body = await reader.ReadToEndAsync();
    var req = JsonSerializer.Deserialize<VoteRequest>(body, new JsonSerializerOptions { PropertyNameCaseInsensitive = true });
    if (req is null || string.IsNullOrWhiteSpace(req.VoterToken))
        return Results.BadRequest("voterToken is required");
    if (req.Vote != -1 && req.Vote != 0 && req.Vote != 1)
        return Results.BadRequest("vote must be -1, 0, or 1");

    var pipeline = await shareRepo.VoteAsync(id, req.VoterToken, req.Vote);
    return pipeline is null ? Results.NotFound() : Results.Json(pipeline, jsonOpts);
});

app.MapDelete("/api/shared-pipelines/{id}", async (string id, IPipelineShareRepository shareRepo) =>
{
    var deleted = await shareRepo.DeleteAsync(id);
    return deleted ? Results.NoContent() : Results.NotFound();
});

// ── Load existing job schedules on startup ────────────────────────────────────
var jobRepo = app.Services.GetRequiredService<IJobRepository>();
var jobScheduler = app.Services.GetRequiredService<JobSchedulerService>();
await jobScheduler.LoadAllAsync(jobRepo);

app.Run("http://localhost:5001");
