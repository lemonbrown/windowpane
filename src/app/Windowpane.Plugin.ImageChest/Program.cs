using System.Text.Json;
using Windowpane.Plugin.ImageChest.Data;
using Windowpane.Plugin.ImageChest.Models;
using Windowpane.Plugin.ImageChest.Services;

var builder = WebApplication.CreateBuilder(args);

var imageChestOpts = builder.Configuration.GetSection("ImageChest").Get<ImageChestOptions>()!;
var pluginOpts     = builder.Configuration.GetSection("Plugin").Get<PluginOptions>()!;

var dbPath = Path.IsPathRooted(pluginOpts.DbPath)
    ? pluginOpts.DbPath
    : Path.Combine(AppDomain.CurrentDomain.BaseDirectory, pluginOpts.DbPath);

builder.Services.AddHttpClient();
builder.Services.AddSingleton(imageChestOpts);
builder.Services.AddSingleton(pluginOpts);
builder.Services.AddSingleton<IImageChestRepository>(_ => new ImageChestRepository(dbPath));
builder.Services.AddSingleton<IImageChestApiClient, ImageChestApiClient>();
builder.Services.AddSingleton<IUploadOrchestrator, UploadOrchestrator>();

var app = builder.Build();

var jsonOpts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };

// ── Manifest ──────────────────────────────────────────────────────────────────

app.MapGet("/manifest", () => Results.Ok(new
{
    id          = pluginOpts.PluginId,
    name        = "ImageChest",
    baseUrl     = "http://localhost:5004",
    description = "Uploads chapter images to ImageChest and returns per-chapter Cubari URLs.",
    category    = "storage",
    settings    = new object[]
    {
        new { key = "privacy", label = "Privacy", type = "select", options = new[] { "public", "hidden", "secret" }, @default = imageChestOpts.Privacy, description = "Album visibility on ImageChest" },
        new { key = "cubari", label = "Cubari URL", type = "bool", @default = "false", description = "Return Cubari proxy URLs for each uploaded chapter." },
    },
}));

// ── Upload (called inline by DownloadImagesActionHandler) ─────────────────────

app.MapPost("/api/upload", async (
    HttpContext ctx,
    IImageChestRepository repo,
    ILogger<Program> logger) =>
{
    UploadRequest? request;
    try
    {
        request = await JsonSerializer.DeserializeAsync<UploadRequest>(ctx.Request.Body, jsonOpts);
    }
    catch
    {
        return Results.BadRequest("Invalid JSON");
    }

    if (request == null)                              return Results.BadRequest("Empty request");
    if (string.IsNullOrWhiteSpace(request.FilePath)) return Results.BadRequest("filePath is required");
    if (string.IsNullOrWhiteSpace(request.BlobName)) return Results.BadRequest("blobName is required");
    if (!File.Exists(request.FilePath))              return Results.BadRequest($"File not found: {request.FilePath}");

    await repo.CreatePendingAsync(new PendingUpload
    {
        Id        = Guid.NewGuid().ToString("N"),
        RunId     = request.RunId  ?? string.Empty,
        JobId     = request.JobId  ?? string.Empty,
        BlobName  = request.BlobName,
        FilePath  = request.FilePath,
        CreatedAt = DateTime.UtcNow,
    });

    logger.LogDebug("Buffered pending upload {BlobName} for run {RunId}", request.BlobName, request.RunId);

    return Results.Ok(new UploadResponse
    {
        BlobName = request.BlobName,
        BlobUrl  = request.FilePath,
    });
});

// ── Finalize run (called after all uploads for a run complete) ─────────────────

app.MapPost("/api/finalize-run", async (
    HttpContext ctx,
    IUploadOrchestrator orchestrator,
    ILogger<Program> logger) =>
{
    FinalizeRunRequest? request;
    try
    {
        request = await JsonSerializer.DeserializeAsync<FinalizeRunRequest>(ctx.Request.Body, jsonOpts);
    }
    catch
    {
        return Results.BadRequest("Invalid JSON");
    }

    if (request == null || string.IsNullOrWhiteSpace(request.RunId))
        return Results.BadRequest("runId is required");

    var jobId = request.JobId ?? string.Empty;

    try
    {
        var result = await orchestrator.FinalizeRunAsync(request.RunId, jobId);
        return Results.Ok(result);
    }
    catch (Exception ex)
    {
        logger.LogError(ex, "Failed to finalize run {RunId}", request.RunId);
        return Results.Problem(ex.Message, statusCode: 500);
    }
});

// ── Management API ────────────────────────────────────────────────────────────

app.MapGet("/api/batches", async (IImageChestRepository repo) =>
    Results.Ok(await repo.GetAllBatchesAsync()));

app.MapGet("/api/batches/{id}", async (string id, IImageChestRepository repo) =>
{
    var batch = await repo.GetBatchAsync(id);
    if (batch == null) return Results.NotFound();
    var images = await repo.GetImagesByBatchAsync(id);
    return Results.Ok(new { batch, images });
});

app.MapGet("/api/batches/by-job/{jobId}", async (string jobId, IImageChestRepository repo) =>
    Results.Ok(await repo.GetBatchesByJobAsync(jobId)));

app.MapGet("/api/batches/by-run/{jobId}/{runId}", async (string jobId, string runId, IImageChestRepository repo) =>
    Results.Ok(await repo.GetBatchesByRunAsync(jobId, runId)));

app.MapDelete("/api/batches/{id}", async (string id, IImageChestRepository repo) =>
{
    await repo.DeleteBatchAsync(id);
    return Results.NoContent();
});

// ── Register with Windowpane on startup ───────────────────────────────────────

app.Lifetime.ApplicationStarted.Register(() =>
{
    if (string.IsNullOrWhiteSpace(pluginOpts.WindowpaneUrl)) return;
    _ = Task.Run(async () =>
    {
        await Task.Delay(2000);
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
            var body = JsonSerializer.Serialize(new
            {
                id          = pluginOpts.PluginId,
                name        = "ImageChest",
                baseUrl     = "http://localhost:5004",
                description = "Uploads chapter images to ImageChest and returns per-chapter Cubari URLs.",
                category    = "storage",
                settings    = new object[]
                {
                    new { key = "privacy", label = "Privacy", type = "select", options = new[] { "public", "hidden", "secret" }, @default = imageChestOpts.Privacy, description = "Album visibility on ImageChest" },
                    new { key = "cubari", label = "Cubari URL", type = "bool", @default = "false", description = "Return Cubari proxy URLs for each uploaded chapter." },
                },
            });
            using var content = new StringContent(body, System.Text.Encoding.UTF8, "application/json");
            await http.PostAsync($"{pluginOpts.WindowpaneUrl.TrimEnd('/')}/api/plugins/register", content);
        }
        catch { /* Windowpane not running — user can hit Refresh in the UI */ }
    });
});

app.Run("http://localhost:5004");
