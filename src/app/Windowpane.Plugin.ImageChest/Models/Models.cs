using System.Text.Json.Serialization;

namespace Windowpane.Plugin.ImageChest.Models;

// ── Config binding ────────────────────────────────────────────────────────────

public class ImageChestOptions
{
    /// <summary>Personal access token from ImageChest profile Security tab.</summary>
    public string Token { get; set; } = string.Empty;
    /// <summary>Post privacy: "public" | "hidden" | "secret"</summary>
    public string Privacy { get; set; } = "hidden";
}

public class PluginOptions
{
    public string DbPath { get; set; } = "data/imagechest-plugin.db";
    /// <summary>Base URL of the Windowpane app. Used to self-register on startup.</summary>
    public string? WindowpaneUrl { get; set; }
    public string PluginId { get; set; } = "imagechest";
}

// ── Storage plugin request / response (matches Azure Blob plugin interface) ───

public class UploadRequest
{
    [JsonPropertyName("filePath")]
    public string FilePath { get; set; } = string.Empty;

    /// <summary>
    /// Logical path within the imaginary container, e.g. "My Series/Chapter 1/001.jpg".
    /// The first segment is the series name, the second is the chapter title.
    /// </summary>
    [JsonPropertyName("blobName")]
    public string BlobName { get; set; } = string.Empty;

    [JsonPropertyName("jobId")]
    public string? JobId { get; set; }

    [JsonPropertyName("runId")]
    public string? RunId { get; set; }
}

public class UploadResponse
{
    [JsonPropertyName("blobName")]
    public string BlobName { get; set; } = string.Empty;

    /// <summary>
    /// Returns the local file path unchanged — the actual ImageChest URL is not
    /// known until finalize-run uploads all images in the chapter batch.
    /// </summary>
    [JsonPropertyName("blobUrl")]
    public string BlobUrl { get; set; } = string.Empty;
}

// ── Cubari finalize endpoint ──────────────────────────────────────────────────

public class FinalizeRunRequest
{
    [JsonPropertyName("runId")]
    public string RunId { get; set; } = string.Empty;

    [JsonPropertyName("jobId")]
    public string? JobId { get; set; }
}

public class FinalizeRunResponse
{
    [JsonPropertyName("chapters")]
    public List<ChapterResult> Chapters { get; set; } = [];
}

public class ChapterResult
{
    [JsonPropertyName("seriesName")]
    public string SeriesName { get; set; } = string.Empty;

    [JsonPropertyName("chapterTitle")]
    public string ChapterTitle { get; set; } = string.Empty;

    [JsonPropertyName("postId")]
    public string PostId { get; set; } = string.Empty;

    [JsonPropertyName("postUrl")]
    public string PostUrl { get; set; } = string.Empty;

    /// <summary>Cubari native ImageChest proxy URL.</summary>
    [JsonPropertyName("cubariUrl")]
    public string CubariUrl { get; set; } = string.Empty;
}

// ── Pending upload (buffered until finalize-run) ──────────────────────────────

public class PendingUpload
{
    public string Id        { get; set; } = string.Empty;
    public string RunId     { get; set; } = string.Empty;
    public string JobId     { get; set; } = string.Empty;
    public string BlobName  { get; set; } = string.Empty;
    public string FilePath  { get; set; } = string.Empty;
    public DateTime CreatedAt { get; set; }
}

// ── ImageChest API response shapes ────────────────────────────────────────────

public class ImageChestPostResponse
{
    [JsonPropertyName("data")]
    public ImageChestPost? Data { get; set; }
}

public class ImageChestPost
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("privacy")]
    public string Privacy { get; set; } = string.Empty;

    [JsonPropertyName("images")]
    public List<ImageChestImage> Images { get; set; } = [];
}

public class ImageChestImage
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("description")]
    public string Description { get; set; } = string.Empty;

    [JsonPropertyName("link")]
    public string Link { get; set; } = string.Empty;

    [JsonPropertyName("position")]
    public int Position { get; set; }
}

// ── Persistence models ────────────────────────────────────────────────────────

public class UploadBatch
{
    public string Id { get; set; } = string.Empty;
    public string JobId { get; set; } = string.Empty;
    public string RunId { get; set; } = string.Empty;
    public string SeriesName { get; set; } = string.Empty;
    public string ChapterTitle { get; set; } = string.Empty;
    /// <summary>ImageChest post ID created for this chapter.</summary>
    public string PostId { get; set; } = string.Empty;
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
    public string ImageUrl { get; set; } = string.Empty;
    public DateTime UploadedAt { get; set; }
}
