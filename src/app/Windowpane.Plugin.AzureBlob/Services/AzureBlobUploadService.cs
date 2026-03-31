using Azure;
using Azure.Identity;
using Azure.Storage;
using Azure.Storage.Blobs;
using Azure.Storage.Blobs.Models;
using Windowpane.Plugin.AzureBlob.Models;

namespace Windowpane.Plugin.AzureBlob.Services;

public interface IAzureBlobUploadService
{
    Task<UploadResponse> UploadAsync(string filePath, string blobName);
    Task<string> UploadTextAsync(string blobName, string content, string contentType);
    Task<string?> DownloadTextAsync(string blobName);
}

public class AzureBlobUploadService : IAzureBlobUploadService
{
    private readonly BlobContainerClient _container;
    private readonly BlobServiceClient _serviceClient;
    private readonly ILogger<AzureBlobUploadService> _logger;

    private static readonly IReadOnlyDictionary<string, string> ContentTypes = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        [".jpg"]  = "image/jpeg",
        [".jpeg"] = "image/jpeg",
        [".png"]  = "image/png",
        [".gif"]  = "image/gif",
        [".webp"] = "image/webp",
        [".avif"] = "image/avif",
        [".bmp"]  = "image/bmp",
    };

    public AzureBlobUploadService(AzureBlobOptions opts, ILogger<AzureBlobUploadService> logger)
    {
        _logger = logger;
        (_serviceClient, _container) = BuildClients(opts);
    }

    public async Task EnsureContainerExistsAsync(bool publicAccess)
    {
        var access = publicAccess ? PublicAccessType.Blob : PublicAccessType.None;
        await _container.CreateIfNotExistsAsync(access);
    }

    /// <summary>
    /// Adds a permissive CORS rule for GET/HEAD/OPTIONS to the storage account if one is not
    /// already present. This allows browser-based readers (e.g. Cubari) to fetch blobs and
    /// index.json files directly without a CORS error.
    /// </summary>
    public async Task EnsureCorsPolicyAsync()
    {
        try
        {
            var props = (await _serviceClient.GetPropertiesAsync()).Value;
            var rules = props.Cors.ToList();

            // Skip if a wildcard GET rule already exists
            if (rules.Any(r => r.AllowedOrigins == "*" && r.AllowedMethods.Contains("GET")))
                return;

            rules.Add(new BlobCorsRule
            {
                AllowedOrigins    = "*",
                AllowedMethods    = "GET,HEAD,OPTIONS",
                AllowedHeaders    = "*",
                ExposedHeaders    = "*",
                MaxAgeInSeconds   = 86400,
            });

            props.Cors = rules;
            await _serviceClient.SetPropertiesAsync(props);
            _logger.LogInformation("Added permissive CORS rule for Cubari access.");
        }
        catch (Exception ex)
        {
            // Non-fatal: CORS may already be configured externally, or caller lacks
            // service-level permissions. Log and continue.
            _logger.LogWarning(ex, "Could not set CORS policy on blob service. Ensure CORS is configured manually if needed.");
        }
    }

    public async Task<UploadResponse> UploadAsync(string filePath, string blobName)
    {
        var ext         = Path.GetExtension(filePath);
        var contentType = ContentTypes.TryGetValue(ext, out var ct) ? ct : "application/octet-stream";

        var blobClient = _container.GetBlobClient(blobName);

        await using var stream = File.OpenRead(filePath);
        await blobClient.UploadAsync(stream, new BlobUploadOptions
        {
            HttpHeaders = new BlobHttpHeaders { ContentType = contentType },
        });

        var cleanUrl = blobClient.Uri.GetLeftPart(UriPartial.Path);
        _logger.LogDebug("Uploaded blob {BlobName} → {Url}", blobName, cleanUrl);

        return new UploadResponse
        {
            BlobName = blobName,
            BlobUrl  = cleanUrl,
        };
    }

    /// <summary>Uploads a UTF-8 text blob (e.g. index.json), overwriting any existing blob.</summary>
    public async Task<string> UploadTextAsync(string blobName, string content, string contentType)
    {
        var blobClient = _container.GetBlobClient(blobName);
        using var stream = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(content));
        await blobClient.UploadAsync(stream, new BlobUploadOptions
        {
            HttpHeaders = new BlobHttpHeaders { ContentType = contentType },
        });

        var cleanUrl = blobClient.Uri.GetLeftPart(UriPartial.Path);
        _logger.LogDebug("Uploaded text blob {BlobName} → {Url}", blobName, cleanUrl);
        return cleanUrl;
    }

    /// <summary>Downloads a blob as a UTF-8 string. Returns null if the blob does not exist.</summary>
    public async Task<string?> DownloadTextAsync(string blobName)
    {
        var blobClient = _container.GetBlobClient(blobName);
        if (!await blobClient.ExistsAsync()) return null;
        var download = await blobClient.DownloadContentAsync();
        return download.Value.Content.ToString();
    }

    // ── Client factory ─────────────────────────────────────────────────────────

    private static (BlobServiceClient service, BlobContainerClient container) BuildClients(AzureBlobOptions opts)
    {
        if (string.IsNullOrWhiteSpace(opts.ContainerName))
            throw new InvalidOperationException("AzureBlob:ContainerName must be set.");

        BlobServiceClient serviceClient;

        // Option 1: full connection string
        if (!string.IsNullOrWhiteSpace(opts.ConnectionString))
        {
            serviceClient = new BlobServiceClient(opts.ConnectionString);
            return (serviceClient, serviceClient.GetBlobContainerClient(opts.ContainerName));
        }

        // Options 2–4 all need an endpoint URI
        var endpoint = !string.IsNullOrWhiteSpace(opts.BlobServiceUrl)
            ? new Uri(opts.BlobServiceUrl)
            : !string.IsNullOrWhiteSpace(opts.AccountName)
                ? new Uri($"https://{opts.AccountName}.blob.core.windows.net")
                : throw new InvalidOperationException(
                    "AzureBlob config requires either ConnectionString, or AccountName (optionally with AccountKey, SasToken, or BlobServiceUrl).");

        // Option 2: account name + account key (StorageSharedKeyCredential)
        if (!string.IsNullOrWhiteSpace(opts.AccountName) && !string.IsNullOrWhiteSpace(opts.AccountKey))
        {
            var cred = new StorageSharedKeyCredential(opts.AccountName, opts.AccountKey);
            serviceClient = new BlobServiceClient(endpoint, cred);
            return (serviceClient, serviceClient.GetBlobContainerClient(opts.ContainerName));
        }

        // Option 3: account name + SAS token
        if (!string.IsNullOrWhiteSpace(opts.SasToken))
        {
            var sasToken = opts.SasToken.TrimStart('?');
            var cred     = new AzureSasCredential(sasToken);
            serviceClient = new BlobServiceClient(endpoint, cred);
            return (serviceClient, serviceClient.GetBlobContainerClient(opts.ContainerName));
        }

        // Option 4: DefaultAzureCredential (managed identity, env vars, Azure CLI, Visual Studio, etc.)
        if (!string.IsNullOrWhiteSpace(opts.AccountName))
        {
            serviceClient = new BlobServiceClient(endpoint, new DefaultAzureCredential());
            return (serviceClient, serviceClient.GetBlobContainerClient(opts.ContainerName));
        }

        throw new InvalidOperationException(
            "AzureBlob config requires one of: ConnectionString, AccountName+AccountKey, AccountName+SasToken, or AccountName (managed identity).");
    }
}
