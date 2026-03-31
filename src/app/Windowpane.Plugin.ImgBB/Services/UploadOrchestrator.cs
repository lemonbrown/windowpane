using System.Text.Json;
using Windowpane.Plugin.ImgBB.Data;
using Windowpane.Plugin.ImgBB.Models;

namespace Windowpane.Plugin.ImgBB.Services;

public interface IUploadOrchestrator
{
    Task ProcessAsync(WebhookPayload payload);
}

public class UploadOrchestrator : IUploadOrchestrator
{
    private readonly IImgBBApiClient _imgbb;
    private readonly IImgBBRepository _repo;
    private readonly ImgBBOptions _opts;
    private readonly ILogger<UploadOrchestrator> _logger;

    public UploadOrchestrator(IImgBBApiClient imgbb, IImgBBRepository repo, ImgBBOptions opts, ILogger<UploadOrchestrator> logger)
    {
        _imgbb = imgbb;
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
            Status       = "uploading",
            TotalPages   = pages.Count,
            CreatedAt    = DateTime.UtcNow,
        };

        await _repo.CreateBatchAsync(batch);

        try
        {
            _logger.LogInformation("Uploading '{Series} - {Chapter}' ({Count} pages) to ImgBB", seriesName, chapterTitle, pages.Count);

            for (int i = 0; i < pages.Count; i++)
            {
                var filePath = pages[i];

                if (!File.Exists(filePath))
                {
                    _logger.LogWarning("Page file not found, skipping: {Path}", filePath);
                    continue;
                }

                // Name format: "Series - Chapter - 001"
                var imageName = $"{seriesName} - {chapterTitle} - {(i + 1):D3}";
                var image = await _imgbb.UploadImageAsync(filePath, imageName);

                await _repo.CreateImageAsync(new UploadedImage
                {
                    Id         = Guid.NewGuid().ToString("N"),
                    BatchId    = batch.Id,
                    FilePath   = filePath,
                    PageIndex  = i + 1,
                    ImageId    = image.Id,
                    ImageUrl   = image.Url,
                    DeleteUrl  = image.DeleteUrl,
                    UploadedAt = DateTime.UtcNow,
                });

                batch.UploadedPages++;
                await _repo.UpdateBatchAsync(batch);

                _logger.LogInformation("Uploaded page {Index}/{Total}: {Url}", i + 1, pages.Count, image.Url);
            }

            batch.Status      = "done";
            batch.CompletedAt = DateTime.UtcNow;
            await _repo.UpdateBatchAsync(batch);

            _logger.LogInformation("Finished '{Series} - {Chapter}' ({Uploaded}/{Total} pages)", seriesName, chapterTitle, batch.UploadedPages, batch.TotalPages);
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
                      .Select(e => ExtractString(e, mapping.UrlField))
                      .Where(s => !string.IsNullOrWhiteSpace(s))
                      .Select(s => s!)
                      .ToList();
            return value.Count > 0;
        }

        return false;
    }

    private static string? ExtractString(JsonElement e, string? urlField)
    {
        if (e.ValueKind == JsonValueKind.String)
            return e.GetString();

        if (e.ValueKind == JsonValueKind.Object)
        {
            // Try configured field first, then common URL property names
            var candidates = urlField != null
                ? [urlField, "src", "url", "href"]
                : (string[])["src", "url", "href"];

            foreach (var prop in candidates)
            {
                if (e.TryGetProperty(prop, out var p) && p.ValueKind == JsonValueKind.String)
                    return p.GetString();
            }
        }

        return null;
    }
}
