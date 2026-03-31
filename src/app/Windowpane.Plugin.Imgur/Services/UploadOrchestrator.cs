using System.Text.Json;
using Windowpane.Plugin.Imgur.Data;
using Windowpane.Plugin.Imgur.Models;

namespace Windowpane.Plugin.Imgur.Services;

public interface IUploadOrchestrator
{
    Task ProcessAsync(WebhookPayload payload);
}

public class UploadOrchestrator : IUploadOrchestrator
{
    private readonly IImgurApiClient _imgur;
    private readonly IImgurRepository _repo;
    private readonly ImgurOptions _opts;
    private readonly ILogger<UploadOrchestrator> _logger;

    public UploadOrchestrator(IImgurApiClient imgur, IImgurRepository repo, ImgurOptions opts, ILogger<UploadOrchestrator> logger)
    {
        _imgur = imgur;
        _repo = repo;
        _opts = opts;
        _logger = logger;
    }

    public async Task ProcessAsync(WebhookPayload payload)
    {
        if (payload.Data == null) return;

        var mappings = _opts.FieldMappings;
        var metadata = payload.Data.Metadata ?? [];

        if (!TryResolveString(mappings.SeriesName, metadata, null, out var seriesName))
        {
            _logger.LogWarning("Job {JobId} run {RunId}: could not resolve seriesName from mapping (source={Source}, key={Key})",
                payload.JobId, payload.RunId, mappings.SeriesName.Source, mappings.SeriesName.Key);
            return;
        }

        foreach (var item in payload.Data.Items)
        {
            if (!TryResolveString(mappings.ChapterTitle, metadata, item.Fields, out var chapterTitle))
            {
                _logger.LogWarning("Skipping item {Url}: could not resolve chapterTitle", item.Url);
                continue;
            }

            if (!TryResolveStringList(mappings.Pages, metadata, item.Fields, out var pages) || pages.Count == 0)
            {
                _logger.LogWarning("Skipping item {Url}: could not resolve pages or list is empty", item.Url);
                continue;
            }

            if (await _repo.BatchExistsAsync(payload.RunId, chapterTitle))
            {
                _logger.LogInformation("Skipping already-uploaded chapter '{Chapter}' for run {RunId}", chapterTitle, payload.RunId);
                continue;
            }

            await UploadChapterAsync(payload.JobId, payload.RunId, seriesName, chapterTitle, pages);
        }
    }

    private async Task UploadChapterAsync(string jobId, string runId, string seriesName, string chapterTitle, List<string> pages)
    {
        var batch = new UploadBatch
        {
            Id           = Guid.NewGuid().ToString("N"),
            JobId        = jobId,
            RunId        = runId,
            SeriesName   = seriesName,
            ChapterTitle = chapterTitle,
            Status       = "pending",
            TotalPages   = pages.Count,
            CreatedAt    = DateTime.UtcNow,
        };

        await _repo.CreateBatchAsync(batch);

        try
        {
            _logger.LogInformation("Creating Imgur album for '{Series} - {Chapter}'", seriesName, chapterTitle);
            batch.Status = "uploading";
            await _repo.UpdateBatchAsync(batch);

            var album = await _imgur.CreateAlbumAsync($"{seriesName} - {chapterTitle}", $"Uploaded by Windowpane");
            batch.AlbumId         = album.Id;
            batch.AlbumDeleteHash = album.DeleteHash;
            batch.AlbumUrl        = $"https://imgur.com/a/{album.Id}";
            await _repo.UpdateBatchAsync(batch);

            for (int i = 0; i < pages.Count; i++)
            {
                var filePath = pages[i];

                if (!File.Exists(filePath))
                {
                    _logger.LogWarning("Page file not found, skipping: {Path}", filePath);
                    continue;
                }

                var image = await _imgur.UploadImageAsync(filePath, batch.AlbumDeleteHash, i + 1);

                await _repo.CreateImageAsync(new UploadedImage
                {
                    Id              = Guid.NewGuid().ToString("N"),
                    BatchId         = batch.Id,
                    FilePath        = filePath,
                    PageIndex       = i + 1,
                    ImageId         = image.Id,
                    ImageDeleteHash = image.DeleteHash,
                    ImageUrl        = image.Link,
                    UploadedAt      = DateTime.UtcNow,
                });

                batch.UploadedPages++;
                await _repo.UpdateBatchAsync(batch);

                _logger.LogInformation("Uploaded page {Index}/{Total}: {Url}", i + 1, pages.Count, image.Link);
            }

            batch.Status      = "done";
            batch.CompletedAt = DateTime.UtcNow;
            await _repo.UpdateBatchAsync(batch);

            _logger.LogInformation("Finished '{Series} - {Chapter}': {Url}", seriesName, chapterTitle, batch.AlbumUrl);
        }
        catch (Exception ex)
        {
            batch.Status = "error";
            batch.Error  = ex.Message;
            await _repo.UpdateBatchAsync(batch);
            _logger.LogError(ex, "Failed uploading '{Series} - {Chapter}'", seriesName, chapterTitle);
        }
    }

    private static bool TryResolveString(
        FieldMapping mapping,
        Dictionary<string, string> metadata,
        Dictionary<string, JsonElement>? fields,
        out string value)
    {
        value = string.Empty;

        if (mapping.Source == "metadata")
        {
            if (metadata.TryGetValue(mapping.Key, out var v) && !string.IsNullOrWhiteSpace(v))
            {
                value = v;
                return true;
            }
            return false;
        }

        if (mapping.Source == "fields" && fields != null)
        {
            if (fields.TryGetValue(mapping.Key, out var el) && el.ValueKind == JsonValueKind.String)
            {
                value = el.GetString() ?? string.Empty;
                return !string.IsNullOrWhiteSpace(value);
            }
        }

        return false;
    }

    private static bool TryResolveStringList(
        FieldMapping mapping,
        Dictionary<string, string> metadata,
        Dictionary<string, JsonElement>? fields,
        out List<string> value)
    {
        value = [];

        if (mapping.Source != "fields" || fields == null)
            return false;

        if (!fields.TryGetValue(mapping.Key, out var el))
            return false;

        if (el.ValueKind == JsonValueKind.Array)
        {
            value = el.EnumerateArray()
                      .Where(e => e.ValueKind == JsonValueKind.String)
                      .Select(e => e.GetString()!)
                      .Where(s => !string.IsNullOrWhiteSpace(s))
                      .ToList();
            return value.Count > 0;
        }

        return false;
    }
}
