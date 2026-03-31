using System.Text.Json;
using Windowpane.Plugin.AzureBlob.Data;
using Windowpane.Plugin.AzureBlob.Models;
using Windowpane.Plugin.AzureBlob.Services;

var builder = WebApplication.CreateBuilder(args);

var azureOpts  = builder.Configuration.GetSection("AzureBlob").Get<AzureBlobOptions>()
    ?? throw new InvalidOperationException("Missing required configuration section: AzureBlob");
var pluginOpts = builder.Configuration.GetSection("Plugin").Get<PluginOptions>()
    ?? new PluginOptions();

var dbPath = Path.IsPathRooted(pluginOpts.DbPath)
    ? pluginOpts.DbPath
    : Path.Combine(AppDomain.CurrentDomain.BaseDirectory, pluginOpts.DbPath);

builder.Services.AddSingleton(azureOpts);
builder.Services.AddSingleton(pluginOpts);
builder.Services.AddSingleton<IAzureBlobRepository>(_ => new AzureBlobRepository(dbPath));
builder.Services.AddSingleton<AzureBlobUploadService>();
builder.Services.AddSingleton<IAzureBlobUploadService>(sp => sp.GetRequiredService<AzureBlobUploadService>());

var app = builder.Build();

// Ensure the container exists and has the configured access level before accepting requests
var uploadService = app.Services.GetRequiredService<AzureBlobUploadService>();
await uploadService.EnsureContainerExistsAsync(azureOpts.PublicAccess);

// Ensure a permissive CORS rule exists so browser-based readers can fetch blobs directly
await uploadService.EnsureCorsPolicyAsync();

var jsonOpts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };
var jsonWrite = new JsonSerializerOptions { WriteIndented = true };

// ── Manifest ──────────────────────────────────────────────────────────────────

app.MapGet("/manifest", (PluginOptions opts) => Results.Ok(new
{
    id          = opts.PluginId,
    name        = "Azure Blob Storage",
    baseUrl     = "http://localhost:5006",
    description = "Uploads downloaded images directly to Azure Blob Storage during pipeline execution.",
    category    = "storage",
    settings    = new[]
    {
        new { key = "cubari", label = "Cubari URL", type = "bool", @default = "false",
              description = "Generate/update a Cubari-compatible index.json in the series root after all uploads complete." },
    },
}));

// ── Upload (called inline by DownloadImagesActionHandler) ─────────────────────

app.MapPost("/api/upload", async (
    HttpContext ctx,
    IAzureBlobUploadService uploadSvc,
    IAzureBlobRepository repo,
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

    UploadResponse response;
    try
    {
        response = await uploadSvc.UploadAsync(request.FilePath, request.BlobName);
    }
    catch (Exception ex)
    {
        logger.LogError(ex, "Failed to upload blob {BlobName}", request.BlobName);
        return Results.Problem(ex.Message, statusCode: 500);
    }

    // ── Upsert tracking batch ─────────────────────────────────────────────────
    var runId  = request.RunId  ?? string.Empty;
    var jobId  = request.JobId  ?? string.Empty;

    var batch = await repo.GetBatchByRunAsync(runId);
    if (batch == null)
    {
        batch = new UploadBatch
        {
            Id        = Guid.NewGuid().ToString("N"),
            JobId     = jobId,
            RunId     = runId,
            Status    = "uploading",
            CreatedAt = DateTime.UtcNow,
        };
        await repo.CreateBatchAsync(batch);
    }

    batch.UploadedPages++;
    await repo.UpdateBatchAsync(batch);

    await repo.CreateBlobAsync(new UploadedBlob
    {
        Id         = Guid.NewGuid().ToString("N"),
        BatchId    = batch.Id,
        FilePath   = request.FilePath,
        BlobName   = response.BlobName,
        BlobUrl    = response.BlobUrl,
        UploadedAt = DateTime.UtcNow,
    });

    return Results.Ok(response);
});

// ── Cubari finalize (called after all uploads for a run complete) ─────────────

app.MapPost("/api/finalize-run", async (
    HttpContext ctx,
    IAzureBlobUploadService uploadSvc,
    IAzureBlobRepository repo,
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

    var blobs = (await repo.GetBlobsByRunAsync(request.RunId)).ToList();
    if (blobs.Count == 0)
        return Results.Ok(new FinalizeRunResponse());

    // ── Group blobs: series → chapter → [blobUrls] ───────────────────────────
    // Expected blob name structure: {series}/{chapter}/{filename}
    // Blobs with fewer than 2 path segments are skipped (no folder context).
    var grouped = new SortedDictionary<string, SortedDictionary<string, List<string>>>(StringComparer.OrdinalIgnoreCase);

    foreach (var blob in blobs)
    {
        // Normalise separators
        var parts = blob.BlobName.Replace('\\', '/').Split('/', StringSplitOptions.RemoveEmptyEntries);
        if (parts.Length < 2) continue;

        var series  = parts[0];
        var chapter = parts.Length >= 3 ? parts[1] : "(all)";

        if (!grouped.TryGetValue(series, out var chapters))
        {
            chapters = new SortedDictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
            grouped[series] = chapters;
        }

        if (!chapters.TryGetValue(chapter, out var urls))
        {
            urls = [];
            chapters[chapter] = urls;
        }

        urls.Add(Uri.UnescapeDataString(blob.BlobUrl));
    }

    var results = new List<SeriesCubariResult>();

    foreach (var (seriesName, chapters) in grouped)
    {
        var indexBlobName = $"{seriesName}/index.json";

        // ── Load and merge existing index.json ───────────────────────────────
        CubariIndex index;
        var existing = await uploadSvc.DownloadTextAsync(indexBlobName);
        if (existing != null)
        {
            try
            {
                index = JsonSerializer.Deserialize<CubariIndex>(existing, jsonOpts) ?? new CubariIndex { Title = seriesName };
            }
            catch
            {
                index = new CubariIndex { Title = seriesName };
            }
        }
        else
        {
            index = new CubariIndex { Title = seriesName };
        }

        // Merge: add or replace chapters from this run
        foreach (var (chapterTitle, urls) in chapters)
        {
            var existing_chapter = index.Chapters.FirstOrDefault(c =>
                string.Equals(c.Title, chapterTitle, StringComparison.OrdinalIgnoreCase));

            if (existing_chapter != null)
            {
                // Replace the image list (re-upload may have changed URLs)
                existing_chapter.Groups[""] = urls;
            }
            else
            {
                index.Chapters.Add(new CubariChapter
                {
                    Title  = chapterTitle,
                    Groups = new Dictionary<string, List<string>> { [""] = urls },
                });
            }
        }

        // Sort chapters naturally by title
        index.Chapters = index.Chapters
            .OrderBy(c => c.Title, StringComparer.OrdinalIgnoreCase)
            .ToList();

        var indexJson = JsonSerializer.Serialize(index, jsonWrite);

        string indexBlobUrl;
        try
        {
            indexBlobUrl = await uploadSvc.UploadTextAsync(indexBlobName, indexJson, "application/json");
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to upload Cubari index for series {Series}", seriesName);
            continue;
        }

        logger.LogInformation("Cubari index updated for series '{Series}': {Url}", seriesName, indexBlobUrl);

        results.Add(new SeriesCubariResult
        {
            SeriesName    = seriesName,
            IndexBlobUrl  = indexBlobUrl,
            ChaptersFound = chapters.Count,
        });
    }

    return Results.Ok(new FinalizeRunResponse { Series = results });
});

// ── Management API ────────────────────────────────────────────────────────────

app.MapGet("/api/batches", async (IAzureBlobRepository repo) =>
    Results.Ok(await repo.GetAllBatchesAsync()));

app.MapGet("/api/batches/{id}", async (string id, IAzureBlobRepository repo) =>
{
    var batch = await repo.GetBatchAsync(id);
    if (batch == null) return Results.NotFound();
    var blobList = await repo.GetBlobsByBatchAsync(id);
    return Results.Ok(new { batch, blobs = blobList });
});

app.MapGet("/api/batches/by-job/{jobId}", async (string jobId, IAzureBlobRepository repo) =>
    Results.Ok(await repo.GetBatchesByJobAsync(jobId)));

app.MapGet("/api/batches/by-run/{jobId}/{runId}", async (string jobId, string runId, IAzureBlobRepository repo) =>
    Results.Ok(await repo.GetBatchesByRunAsync(jobId, runId)));

app.MapDelete("/api/batches/{id}", async (string id, IAzureBlobRepository repo) =>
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
                name        = "Azure Blob Storage",
                baseUrl     = "http://localhost:5006",
                description = "Uploads downloaded images directly to Azure Blob Storage during pipeline execution.",
                category    = "storage",
                settings    = new[]
                {
                    new { key = "cubari", label = "Cubari URL", type = "bool", @default = "false",
                          description = "Generate/update a Cubari-compatible index.json in the series root after all uploads complete." },
                },
            });
            using var content = new StringContent(body, System.Text.Encoding.UTF8, "application/json");
            await http.PostAsync($"{pluginOpts.WindowpaneUrl.TrimEnd('/')}/api/plugins/register", content);
        }
        catch { /* Windowpane not running — user can hit Refresh in the UI */ }
    });
});

app.Run("http://localhost:5006");
