using System.Text.Json;
using Windowpane.Plugin.Imgur.Data;
using Windowpane.Plugin.Imgur.Models;
using Windowpane.Plugin.Imgur.Services;

var builder = WebApplication.CreateBuilder(args);

var imgurOpts  = builder.Configuration.GetSection("Imgur").Get<ImgurOptions>()!;
var pluginOpts = builder.Configuration.GetSection("Plugin").Get<PluginOptions>()!;

var dbPath = Path.IsPathRooted(pluginOpts.DbPath)
    ? pluginOpts.DbPath
    : Path.Combine(AppDomain.CurrentDomain.BaseDirectory, pluginOpts.DbPath);

builder.Services.AddHttpClient();
builder.Services.AddSingleton(imgurOpts);
builder.Services.AddSingleton<IImgurRepository>(_ => new ImgurRepository(dbPath));
builder.Services.AddSingleton<IImgurApiClient, ImgurApiClient>();
builder.Services.AddSingleton<IUploadOrchestrator, UploadOrchestrator>();

var app = builder.Build();

var jsonOpts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };

// ── Manifest ──────────────────────────────────────────────────────────────────

app.MapGet("/manifest", () => Results.Ok(new
{
    id          = pluginOpts.PluginId,
    name        = "Imgur Upload",
    baseUrl     = "http://localhost:5002",
    description = "Uploads chapter images to Imgur and returns image URLs.",
    settings    = new[]
    {
        new { key = "useAnonymous", label = "Anonymous Upload", type = "bool", @default = imgurOpts.UseAnonymous.ToString().ToLower(), description = "Upload without account attribution" },
    },
}));

// ── Webhook ───────────────────────────────────────────────────────────────────

app.MapPost("/webhook", async (HttpContext ctx, IUploadOrchestrator orchestrator) =>
{
    WebhookPayload? payload;
    try
    {
        payload = await JsonSerializer.DeserializeAsync<WebhookPayload>(ctx.Request.Body, jsonOpts);
    }
    catch
    {
        return Results.BadRequest("Invalid JSON");
    }

    if (payload == null) return Results.BadRequest("Empty payload");
    if (payload.Event != "job-run-completed") return Results.Ok();
    if (payload.Data?.Status != "done") return Results.Ok();

    _ = Task.Run(() => orchestrator.ProcessAsync(payload));

    return Results.Accepted();
});

// ── Management API ────────────────────────────────────────────────────────────

app.MapGet("/api/batches", async (IImgurRepository repo) =>
    Results.Ok(await repo.GetAllBatchesAsync()));

app.MapGet("/api/batches/{id}", async (string id, IImgurRepository repo) =>
{
    var batch = await repo.GetBatchAsync(id);
    if (batch == null) return Results.NotFound();
    var images = await repo.GetImagesByBatchAsync(id);
    return Results.Ok(new { batch, images });
});

app.MapGet("/api/batches/by-job/{jobId}", async (string jobId, IImgurRepository repo) =>
    Results.Ok(await repo.GetBatchesByJobAsync(jobId)));

app.MapGet("/api/batches/by-run/{jobId}/{runId}", async (string jobId, string runId, IImgurRepository repo) =>
    Results.Ok(await repo.GetBatchesByRunAsync(jobId, runId)));

app.MapPost("/api/upload/retrigger", async (HttpContext ctx, IUploadOrchestrator orchestrator) =>
{
    WebhookPayload? payload;
    try
    {
        payload = await JsonSerializer.DeserializeAsync<WebhookPayload>(ctx.Request.Body, jsonOpts);
    }
    catch
    {
        return Results.BadRequest("Invalid JSON");
    }

    if (payload == null) return Results.BadRequest("Empty payload");

    _ = Task.Run(() => orchestrator.ProcessAsync(payload));

    return Results.Accepted(null, new { message = "Upload triggered" });
});

app.MapDelete("/api/batches/{id}", async (string id, IImgurRepository repo) =>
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
            var body = System.Text.Json.JsonSerializer.Serialize(new
            {
                id          = pluginOpts.PluginId,
                name        = "Imgur Upload",
                baseUrl     = "http://localhost:5002",
                description = "Uploads chapter images to Imgur and returns image URLs.",
                settings    = new[]
                {
                    new { key = "useAnonymous", label = "Anonymous Upload", type = "bool", @default = imgurOpts.UseAnonymous.ToString().ToLower(), description = "Upload without account attribution" },
                },
            });
            using var content = new StringContent(body, System.Text.Encoding.UTF8, "application/json");
            await http.PostAsync($"{pluginOpts.WindowpaneUrl.TrimEnd('/')}/api/plugins/register", content);
        }
        catch { /* Windowpane not running — user can hit Refresh in the UI */ }
    });
});

app.Run("http://localhost:5002");
