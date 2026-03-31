using System.Text.Json;
using Windowpane.Plugin.Discord.Models;

namespace Windowpane.Plugin.Discord.Services;

public interface INotificationOrchestrator
{
    Task ProcessAsync(WebhookPayload payload);
}

public class NotificationOrchestrator : INotificationOrchestrator
{
    private readonly IDiscordApiClient _discord;
    private readonly DiscordOptions _opts;
    private readonly ILogger<NotificationOrchestrator> _logger;

    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };

    public NotificationOrchestrator(
        IDiscordApiClient discord,
        DiscordOptions opts,
        ILogger<NotificationOrchestrator> logger)
    {
        _discord = discord;
        _opts = opts;
        _logger = logger;
    }

    public async Task ProcessAsync(WebhookPayload payload)
    {
        if (payload.Data?.PluginResults == null) return;

        var source = _opts.PluginResultSource;
        if (!payload.Data.PluginResults.TryGetValue(source, out var resultElem) || resultElem == null)
        {
            _logger.LogWarning("No plugin result for source '{Source}' in job {JobId}", source, payload.JobId);
            return;
        }

        ImageChestPluginResult? result;
        try
        {
            result = JsonSerializer.Deserialize<ImageChestPluginResult>(resultElem.Value.GetRawText(), JsonOpts);
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "Failed to parse plugin result from '{Source}'", source);
            return;
        }

        if (result == null || result.Albums.Count == 0)
        {
            _logger.LogInformation("No albums in result for job {JobId}", payload.JobId);
            return;
        }

        foreach (var album in result.Albums)
        {
            var cubariUrl = album.AlbumUrl;
            if (!string.IsNullOrWhiteSpace(_opts.CubariBaseUrl))
            {
                try
                {
                    var id = new Uri(album.AlbumUrl).Segments.Last().TrimEnd('/');
                    cubariUrl = $"{_opts.CubariBaseUrl.TrimEnd('/')}/{id}/1/1/";
                }
                catch { /* malformed albumUrl — fall back to albumUrl */ }
            }

            var message = _opts.MessageTemplate
                .Replace("{seriesName}",   album.SeriesName)
                .Replace("{chapterTitle}", album.ChapterTitle)
                .Replace("{albumUrl}",     album.AlbumUrl)
                .Replace("{cubariUrl}",    cubariUrl);

            try
            {
                await _discord.PostMessageAsync(message);
                _logger.LogInformation("Posted Discord message for '{Series} / {Chapter}'",
                    album.SeriesName, album.ChapterTitle);
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Failed to post Discord message for '{Series} / {Chapter}'",
                    album.SeriesName, album.ChapterTitle);
            }
        }
    }
}
