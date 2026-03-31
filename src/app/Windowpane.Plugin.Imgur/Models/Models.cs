using System.Text.Json;
using System.Text.Json.Serialization;

namespace Windowpane.Plugin.Imgur.Models;

// ── Config binding ────────────────────────────────────────────────────────────

public class ImgurOptions
{
    public string ClientId { get; set; } = string.Empty;
    public bool UseAnonymous { get; set; } = true;
    public FieldMappings FieldMappings { get; set; } = new();
}

public class FieldMappings
{
    public FieldMapping SeriesName { get; set; } = new("metadata", "seriesName");
    public FieldMapping ChapterTitle { get; set; } = new("fields", "title");
    public FieldMapping Pages { get; set; } = new("fields", "downloaded_pages");
}

public class FieldMapping
{
    public FieldMapping() { }
    public FieldMapping(string source, string key) { Source = source; Key = key; }

    /// <summary>"metadata" | "fields"</summary>
    public string Source { get; set; } = string.Empty;
    public string Key { get; set; } = string.Empty;
}

public class PluginOptions
{
    public string DbPath { get; set; } = "data/imgur-plugin.db";
    /// <summary>Base URL of the Windowpane app (e.g. "http://localhost:5001"). Used to register this plugin on startup.</summary>
    public string? WindowpaneUrl { get; set; }
    public string PluginId { get; set; } = "imgur";
}

// ── Incoming webhook payload ───────────────────────────────────────────────────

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

    [JsonPropertyName("error")]
    public string? Error { get; set; }

    [JsonPropertyName("itemCount")]
    public int ItemCount { get; set; }

    [JsonPropertyName("completedAt")]
    public DateTime? CompletedAt { get; set; }

    [JsonPropertyName("metadata")]
    public Dictionary<string, string>? Metadata { get; set; }

    [JsonPropertyName("items")]
    public List<WebhookItem> Items { get; set; } = [];
}

public class WebhookItem
{
    [JsonPropertyName("url")]
    public string Url { get; set; } = string.Empty;

    [JsonPropertyName("fields")]
    public Dictionary<string, JsonElement> Fields { get; set; } = [];
}

// ── Imgur API response shapes ─────────────────────────────────────────────────

public class ImgurAlbumCreateResponse
{
    [JsonPropertyName("data")]
    public ImgurAlbumData? Data { get; set; }

    [JsonPropertyName("success")]
    public bool Success { get; set; }

    [JsonPropertyName("status")]
    public int Status { get; set; }
}

public class ImgurAlbumData
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("deletehash")]
    public string DeleteHash { get; set; } = string.Empty;
}

public class ImgurImageUploadResponse
{
    [JsonPropertyName("data")]
    public ImgurImageData? Data { get; set; }

    [JsonPropertyName("success")]
    public bool Success { get; set; }

    [JsonPropertyName("status")]
    public int Status { get; set; }
}

public class ImgurImageData
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("deletehash")]
    public string DeleteHash { get; set; } = string.Empty;

    [JsonPropertyName("link")]
    public string Link { get; set; } = string.Empty;
}

// ── Persistence models ────────────────────────────────────────────────────────

public class UploadBatch
{
    public string Id { get; set; } = string.Empty;
    public string JobId { get; set; } = string.Empty;
    public string RunId { get; set; } = string.Empty;
    public string SeriesName { get; set; } = string.Empty;
    public string ChapterTitle { get; set; } = string.Empty;
    public string AlbumId { get; set; } = string.Empty;
    public string AlbumDeleteHash { get; set; } = string.Empty;
    public string AlbumUrl { get; set; } = string.Empty;
    public string Status { get; set; } = "pending";
    public string? Error { get; set; }
    public int TotalPages { get; set; }
    public int UploadedPages { get; set; }
    public DateTime CreatedAt { get; set; }
    public DateTime? CompletedAt { get; set; }
}

public class UploadedImage
{
    public string Id { get; set; } = string.Empty;
    public string BatchId { get; set; } = string.Empty;
    public string FilePath { get; set; } = string.Empty;
    public int PageIndex { get; set; }
    public string ImageId { get; set; } = string.Empty;
    public string ImageDeleteHash { get; set; } = string.Empty;
    public string ImageUrl { get; set; } = string.Empty;
    public DateTime UploadedAt { get; set; }
}
