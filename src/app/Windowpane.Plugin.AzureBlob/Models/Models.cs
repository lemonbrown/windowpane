using System.Text.Json.Serialization;

namespace Windowpane.Plugin.AzureBlob.Models;

// ── Config binding ─────────────────────────────────────────────────────────────

/// <summary>
/// Azure Blob Storage connection options. Auth is resolved in priority order:
/// 1. ConnectionString (full connection string — simplest, includes account + key + endpoint)
/// 2. AccountName + AccountKey (storage shared key credential)
/// 3. AccountName + SasToken (account-level SAS token, starts with "sv=...")
/// 4. AccountName alone (DefaultAzureCredential — managed identity, env vars, Azure CLI, etc.)
/// </summary>
public class AzureBlobOptions
{
    // ── Auth option 1: connection string ──────────────────────────────────────
    /// <summary>
    /// Full Azure Storage connection string, e.g.
    /// "DefaultEndpointsProtocol=https;AccountName=myaccount;AccountKey=base64key==;EndpointSuffix=core.windows.net"
    /// Takes precedence over all other auth options when set.
    /// </summary>
    public string? ConnectionString { get; set; }

    // ── Auth option 2: account name + key ─────────────────────────────────────
    /// <summary>Storage account name (used for options 2, 3, and 4).</summary>
    public string? AccountName { get; set; }

    /// <summary>
    /// Storage account key (base64). Used together with AccountName for shared-key auth.
    /// Takes precedence over SasToken when both are supplied.
    /// </summary>
    public string? AccountKey { get; set; }

    // ── Auth option 3: SAS token ───────────────────────────────────────────────
    /// <summary>
    /// Account-level SAS token (starts with "sv=...").
    /// Used together with AccountName when AccountKey is not set.
    /// </summary>
    public string? SasToken { get; set; }

    // ── Auth option 4: custom endpoint (sovereign clouds / Azurite) ───────────
    /// <summary>
    /// Override the blob service endpoint. Useful for Azurite emulator
    /// ("http://127.0.0.1:10000/devstoreaccount1") or sovereign cloud endpoints.
    /// When omitted the standard "https://{AccountName}.blob.core.windows.net" is used.
    /// </summary>
    public string? BlobServiceUrl { get; set; }

    // ── Container ─────────────────────────────────────────────────────────────
    /// <summary>Target container name. Created automatically if it does not exist.</summary>
    public string ContainerName { get; set; } = "manga-images";

    /// <summary>
    /// Whether to set the container's public access to Blob level so uploaded
    /// images are directly accessible via their URL without a SAS.
    /// Set to false if you want private blobs (URLs will still be stored but
    /// require auth to fetch).
    /// </summary>
    public bool PublicAccess { get; set; } = true;
}

public class PluginOptions
{
    public string DbPath { get; set; } = "data/azureblob-plugin.db";
    /// <summary>Base URL of the Windowpane app. Used to self-register on startup.</summary>
    public string? WindowpaneUrl { get; set; }
    public string PluginId { get; set; } = "azureblob";
}

// ── Upload endpoint request / response ────────────────────────────────────────

public class UploadRequest
{
    /// <summary>Absolute local file path to upload.</summary>
    [JsonPropertyName("filePath")]
    public string FilePath { get; set; } = string.Empty;

    /// <summary>
    /// Blob name (path within the container), e.g. "My Series/Chapter 1/001.jpg".
    /// Slashes create virtual folder hierarchy inside the container.
    /// </summary>
    [JsonPropertyName("blobName")]
    public string BlobName { get; set; } = string.Empty;

    /// <summary>Optional job ID for tracking/grouping in the management UI.</summary>
    [JsonPropertyName("jobId")]
    public string? JobId { get; set; }

    /// <summary>Optional run ID for tracking/grouping in the management UI.</summary>
    [JsonPropertyName("runId")]
    public string? RunId { get; set; }
}

public class UploadResponse
{
    [JsonPropertyName("blobName")]
    public string BlobName { get; set; } = string.Empty;

    [JsonPropertyName("blobUrl")]
    public string BlobUrl { get; set; } = string.Empty;
}

// ── Cubari finalize endpoint ──────────────────────────────────────────────────

public class FinalizeRunRequest
{
    [JsonPropertyName("runId")]
    public string RunId { get; set; } = string.Empty;
}

public class FinalizeRunResponse
{
    [JsonPropertyName("series")]
    public List<SeriesCubariResult> Series { get; set; } = [];
}

public class SeriesCubariResult
{
    [JsonPropertyName("seriesName")]
    public string SeriesName { get; set; } = string.Empty;

    [JsonPropertyName("indexBlobUrl")]
    public string IndexBlobUrl { get; set; } = string.Empty;

    [JsonPropertyName("chaptersFound")]
    public int ChaptersFound { get; set; }
}

// Used internally when building / merging the index.json
public class CubariIndex
{
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("chapters")]
    public List<CubariChapter> Chapters { get; set; } = [];
}

public class CubariChapter
{
    [JsonPropertyName("title")]
    public string Title { get; set; } = string.Empty;

    [JsonPropertyName("groups")]
    public Dictionary<string, List<string>> Groups { get; set; } = [];
}

// ── Persistence models ────────────────────────────────────────────────────────

public class UploadBatch
{
    public string Id           { get; set; } = string.Empty;
    public string JobId        { get; set; } = string.Empty;
    public string RunId        { get; set; } = string.Empty;
    public string Status       { get; set; } = "uploading";
    public string? Error       { get; set; }
    public int    UploadedPages { get; set; }
    public DateTime CreatedAt  { get; set; }
    public DateTime? CompletedAt { get; set; }
}

public class UploadedBlob
{
    public string Id         { get; set; } = string.Empty;
    public string BatchId    { get; set; } = string.Empty;
    public string FilePath   { get; set; } = string.Empty;
    public string BlobName   { get; set; } = string.Empty;
    public string BlobUrl    { get; set; } = string.Empty;
    public DateTime UploadedAt { get; set; }
}
