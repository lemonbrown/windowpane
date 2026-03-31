using System.Text.Json;
using System.Text.Json.Serialization;

namespace Windowpane.Plugin.Discord.Models;

// ── Config ────────────────────────────────────────────────────────────────────

public class DiscordOptions
{
    /// <summary>Bot token from the Discord Developer Portal (Bot → Token).</summary>
    public string BotToken { get; set; } = string.Empty;
    /// <summary>ID of the channel the bot should post to. Enable Developer Mode in Discord settings, then right-click a channel → Copy Channel ID.</summary>
    public string ChannelId { get; set; } = string.Empty;
    /// <summary>Which plugin's results to read. Matches the WebhookConfig.Id on the upstream plugin.</summary>
    public string PluginResultSource { get; set; } = "imagechest";
    /// <summary>
    /// Message template. Available tokens: {seriesName}, {chapterTitle}, {albumUrl}, {cubariUrl}.
    /// Supports Discord markdown.
    /// </summary>
    public string MessageTemplate { get; set; } = "**{seriesName}** / {chapterTitle}\n{albumUrl}";
    /// <summary>
    /// Base URL for Cubari links (e.g. "https://cubari.moe/read/imgchest").
    /// When set, {cubariUrl} in the message template resolves to {CubariBaseUrl}/{albumId}/1/1/.
    /// Leave empty to have {cubariUrl} fall back to {albumUrl}.
    /// </summary>
    public string CubariBaseUrl { get; set; } = string.Empty;
}

public class PluginOptions
{
    public string Id { get; set; } = "discord";
    /// <summary>Base URL of the Windowpane app (e.g. "http://localhost:5001"). Used to register this plugin on startup.</summary>
    public string? WindowpaneUrl { get; set; }
}

// ── Incoming webhook payload ──────────────────────────────────────────────────

public class WebhookPayload
{
    [JsonPropertyName("event")]
    public string Event { get; set; } = string.Empty;

    [JsonPropertyName("jobId")]
    public string JobId { get; set; } = string.Empty;

    [JsonPropertyName("runId")]
    public string RunId { get; set; } = string.Empty;

    [JsonPropertyName("timestamp")]
    public DateTime Timestamp { get; set; }

    [JsonPropertyName("data")]
    public WebhookData? Data { get; set; }
}

public class WebhookData
{
    [JsonPropertyName("status")]
    public string Status { get; set; } = string.Empty;

    [JsonPropertyName("pluginResults")]
    public Dictionary<string, JsonElement?>? PluginResults { get; set; }
}

// ── ImageChest result shape parsed from pluginResults ────────────────────────

public class ImageChestPluginResult
{
    [JsonPropertyName("albums")]
    public List<AlbumInfo> Albums { get; set; } = [];
}

public class AlbumInfo
{
    [JsonPropertyName("seriesName")]
    public string SeriesName { get; set; } = string.Empty;

    [JsonPropertyName("chapterTitle")]
    public string ChapterTitle { get; set; } = string.Empty;

    [JsonPropertyName("albumUrl")]
    public string AlbumUrl { get; set; } = string.Empty;
}
