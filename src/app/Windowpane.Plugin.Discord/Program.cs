using System.Text.Json;
using Windowpane.Plugin.Discord.Models;
using Windowpane.Plugin.Discord.Services;

var builder = WebApplication.CreateBuilder(args);

var discordOpts = builder.Configuration.GetSection("Discord").Get<DiscordOptions>()!;
var pluginOpts  = builder.Configuration.GetSection("Plugin").Get<PluginOptions>()!;

builder.Services.AddHttpClient();
builder.Services.AddSingleton(discordOpts);
builder.Services.AddSingleton(pluginOpts);
builder.Services.AddSingleton<IDiscordApiClient, DiscordApiClient>();
builder.Services.AddSingleton<INotificationOrchestrator, NotificationOrchestrator>();

var app = builder.Build();

var jsonOpts = new JsonSerializerOptions { PropertyNameCaseInsensitive = true };

// ── Manifest ──────────────────────────────────────────────────────────────────

app.MapGet("/manifest", () => Results.Ok(new
{
    id          = pluginOpts.Id,
    name        = "Discord Notifications",
    baseUrl     = "http://localhost:5005",
    description = "Sends a Discord message when a job completes (requires an upstream plugin result).",
    settings    = new[]
    {
        new { key = "channelId",          label = "Channel ID",          type = "string", description = "Override the target channel (leave blank to use config default)" },
        new { key = "messageTemplate",    label = "Message Template",    type = "string", description = "Tokens: {seriesName}, {chapterTitle}, {albumUrl}, {cubariUrl}" },
        new { key = "pluginResultSource", label = "Plugin Result Source", type = "string", description = "Plugin ID to read results from (e.g. imagechest)" },
        new { key = "cubariBaseUrl",      label = "Cubari Base URL",     type = "string", description = "e.g. https://cubari.moe/read/imgchest — leave blank to use {albumUrl} for {cubariUrl}" },
    },
}));

// ── Webhook ───────────────────────────────────────────────────────────────────

app.MapPost("/webhook", async (HttpContext ctx, INotificationOrchestrator orchestrator) =>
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

// ── Register with Windowpane on startup ───────────────────────────────────────

app.Lifetime.ApplicationStarted.Register(() =>
{
    if (string.IsNullOrWhiteSpace(pluginOpts.WindowpaneUrl)) return;
    _ = Task.Run(async () =>
    {
        await Task.Delay(2000); // Allow Windowpane a moment to be ready
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
            var body = System.Text.Json.JsonSerializer.Serialize(new
            {
                id          = pluginOpts.Id,
                name        = "Discord Notifications",
                baseUrl     = "http://localhost:5005",
                description = "Sends a Discord message when a job completes (requires an upstream plugin result).",
                settings    = new[]
                {
                    new { key = "channelId",          label = "Channel ID",           type = "string", description = "Override the target channel (leave blank to use config default)" },
                    new { key = "messageTemplate",    label = "Message Template",     type = "string", description = "Tokens: {seriesName}, {chapterTitle}, {albumUrl}, {cubariUrl}" },
                    new { key = "pluginResultSource", label = "Plugin Result Source", type = "string", description = "Plugin ID to read results from (e.g. imagechest)" },
                    new { key = "cubariBaseUrl",      label = "Cubari Base URL",      type = "string", description = "e.g. https://cubari.moe/read/imgchest — leave blank to use {albumUrl} for {cubariUrl}" },
                },
            });
            using var content = new StringContent(body, System.Text.Encoding.UTF8, "application/json");
            await http.PostAsync($"{pluginOpts.WindowpaneUrl.TrimEnd('/')}/api/plugins/register", content);
        }
        catch { /* Windowpane not running — user can hit Refresh in the UI */ }
    });
});

app.Run("http://localhost:5005");
