using Windowpane.Plugin.ImageChest.Data;
using Windowpane.Plugin.ImageChest.Models;

namespace Windowpane.Plugin.ImageChest.Services;

public interface IUploadOrchestrator
{
    Task<FinalizeRunResponse> FinalizeRunAsync(string runId, string jobId);
}

public class UploadOrchestrator : IUploadOrchestrator
{
    // ImageChest allows up to 20 images per request
    private const int MaxImagesPerRequest = 20;

    private readonly IImageChestApiClient _apiClient;
    private readonly IImageChestRepository _repo;
    private readonly ImageChestOptions _opts;
    private readonly ILogger<UploadOrchestrator> _logger;

    public UploadOrchestrator(
        IImageChestApiClient apiClient,
        IImageChestRepository repo,
        ImageChestOptions opts,
        ILogger<UploadOrchestrator> logger)
    {
        _apiClient = apiClient;
        _repo      = repo;
        _opts      = opts;
        _logger    = logger;
    }

    public async Task<FinalizeRunResponse> FinalizeRunAsync(string runId, string jobId)
    {
        var pending = (await _repo.GetPendingByRunAsync(runId)).ToList();
        if (pending.Count == 0)
            return new FinalizeRunResponse();

        // Group by series (first segment) then chapter (second segment) from blobName.
        // BlobName is ordered alphabetically by the repository query, so images within
        // each chapter are already in the correct order (works well with sequential naming).
        var grouped = new SortedDictionary<string, SortedDictionary<string, List<string>>>(StringComparer.OrdinalIgnoreCase);

        foreach (var p in pending)
        {
            var parts = p.BlobName.Replace('\\', '/').Split('/', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 2) continue;

            var series  = parts[0];
            var chapter = parts.Length >= 3 ? parts[1] : "(all)";

            if (!grouped.TryGetValue(series, out var chapters))
            {
                chapters = new SortedDictionary<string, List<string>>(StringComparer.OrdinalIgnoreCase);
                grouped[series] = chapters;
            }

            if (!chapters.TryGetValue(chapter, out var files))
            {
                files = [];
                chapters[chapter] = files;
            }

            files.Add(p.FilePath);
        }

        var results = new List<ChapterResult>();

        foreach (var (seriesName, chapters) in grouped)
        {
            foreach (var (chapterTitle, filePaths) in chapters)
            {
                var result = await UploadChapterAsync(runId, jobId, seriesName, chapterTitle, filePaths);
                if (result != null) results.Add(result);
            }
        }

        // Clean up pending records now that they've been processed
        await _repo.DeletePendingByRunAsync(runId);

        return new FinalizeRunResponse { Chapters = results };
    }

    private async Task<ChapterResult?> UploadChapterAsync(
        string runId, string jobId,
        string seriesName, string chapterTitle,
        List<string> filePaths)
    {
        // Filter missing files
        var existingFiles = filePaths.Where(p =>
        {
            if (File.Exists(p)) return true;
            _logger.LogWarning("Page file not found, skipping: {Path}", p);
            return false;
        }).ToList();

        if (existingFiles.Count == 0)
        {
            _logger.LogWarning("No valid files for '{Series} / {Chapter}' — skipping", seriesName, chapterTitle);
            return null;
        }

        var batch = new UploadBatch
        {
            Id           = Guid.NewGuid().ToString("N"),
            JobId        = jobId,
            RunId        = runId,
            SeriesName   = seriesName,
            ChapterTitle = chapterTitle,
            Status       = "uploading",
            TotalPages   = existingFiles.Count,
            CreatedAt    = DateTime.UtcNow,
        };

        await _repo.CreateBatchAsync(batch);

        try
        {
            _logger.LogInformation("Uploading '{Series} / {Chapter}' ({Count} pages) to ImageChest",
                seriesName, chapterTitle, existingFiles.Count);

            var postTitle  = $"{seriesName} / {chapterTitle}";
            var firstChunk = existingFiles.Take(MaxImagesPerRequest).ToList();
            var post       = await _apiClient.CreatePostAsync(postTitle, _opts.Privacy, firstChunk);

            batch.PostId = post.Id;
            await _repo.UpdateBatchAsync(batch);

            await PersistImages(batch, post.Images, firstChunk, pageOffset: 0);
            batch.UploadedPages += firstChunk.Count;
            await _repo.UpdateBatchAsync(batch);

            _logger.LogInformation("Created post {PostId} for '{Series} / {Chapter}', uploaded {Count}/{Total} pages",
                post.Id, seriesName, chapterTitle, batch.UploadedPages, existingFiles.Count);

            for (int offset = MaxImagesPerRequest; offset < existingFiles.Count; offset += MaxImagesPerRequest)
            {
                var chunk   = existingFiles.Skip(offset).Take(MaxImagesPerRequest).ToList();
                var updated = await _apiClient.AddToPostAsync(post.Id, chunk);

                var newImages = updated.Images
                    .OrderBy(i => i.Position)
                    .Skip(batch.UploadedPages)
                    .ToList();

                await PersistImages(batch, newImages, chunk, pageOffset: batch.UploadedPages);
                batch.UploadedPages += chunk.Count;
                await _repo.UpdateBatchAsync(batch);

                _logger.LogInformation("Added chunk to post {PostId}: {Uploaded}/{Total} pages",
                    post.Id, batch.UploadedPages, existingFiles.Count);
            }

            batch.Status      = "done";
            batch.CompletedAt = DateTime.UtcNow;
            await _repo.UpdateBatchAsync(batch);

            _logger.LogInformation("Finished '{Series} / {Chapter}' — post {PostId}",
                seriesName, chapterTitle, post.Id);

            return new ChapterResult
            {
                SeriesName   = seriesName,
                ChapterTitle = chapterTitle,
                PostId       = post.Id,
                PostUrl      = $"https://imgchest.com/p/{post.Id}",
                CubariUrl    = $"https://cubari.moe/read/imgchest/{post.Id}/",
            };
        }
        catch (Exception ex)
        {
            batch.Status = "error";
            batch.Error  = ex.Message;
            await _repo.UpdateBatchAsync(batch);
            _logger.LogError(ex, "Failed uploading '{Series} / {Chapter}'", seriesName, chapterTitle);
            return null;
        }
    }

    private async Task PersistImages(
        UploadBatch batch,
        IReadOnlyList<ImageChestImage> responseImages,
        IReadOnlyList<string> filePaths,
        int pageOffset)
    {
        for (int i = 0; i < Math.Min(responseImages.Count, filePaths.Count); i++)
        {
            var img = responseImages[i];
            await _repo.CreateImageAsync(new UploadedImage
            {
                Id         = Guid.NewGuid().ToString("N"),
                BatchId    = batch.Id,
                FilePath   = filePaths[i],
                PageIndex  = pageOffset + i + 1,
                ImageId    = img.Id,
                ImageUrl   = img.Link,
                UploadedAt = DateTime.UtcNow,
            });
        }
    }
}
