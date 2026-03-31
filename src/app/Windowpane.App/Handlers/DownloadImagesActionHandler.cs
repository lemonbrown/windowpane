using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using Polly;
using Windowpane.App.Engine;
using Windowpane.App.Models;

namespace Windowpane.App.Handlers;

public class DownloadImagesActionHandler : IActionHandler
{
    public string ActionType => "downloadImages";

    public Task ExecuteAsync(ActionDefinition action, PipelineContext context)
    {
        var upstream = context.Items;
        context.Items = ProcessDownloadImages(action, context, upstream);
        return Task.CompletedTask;
    }

    private async IAsyncEnumerable<ExecutionItem> ProcessDownloadImages(ActionDefinition action, PipelineContext context, IAsyncEnumerable<ExecutionItem> upstream)
    {
        if (action.Config == null ||
            !action.Config.TryGetValue("sourceField", out var sourceFieldObj) ||
            sourceFieldObj.ValueKind != JsonValueKind.String ||
            !action.Config.TryGetValue("outputField", out var outputFieldObj) ||
            outputFieldObj.ValueKind != JsonValueKind.String)
        {
            throw new ArgumentException("DownloadImagesActionHandler requires 'sourceField' and 'outputField' in action config.");
        }

        var sourceField = sourceFieldObj.GetString() ?? "";
        var outputField = outputFieldObj.GetString() ?? "";

        var downloadPath = "downloads";
        if (action.Config.TryGetValue("downloadPath", out var pathObj) && pathObj.ValueKind == JsonValueKind.String)
        {
            var customPath = pathObj.GetString();
            if (!string.IsNullOrWhiteSpace(customPath)) downloadPath = customPath;
        }

        if (!Path.IsPathRooted(downloadPath))
        {
            downloadPath = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, downloadPath);
        }

        string? urlField = null;
        if (action.Config.TryGetValue("urlField", out var urlFieldObj) && urlFieldObj.ValueKind == JsonValueKind.String)
        {
            urlField = urlFieldObj.GetString();
        }

        string? folderTemplate = null;
        if (action.Config.TryGetValue("folderTemplate", out var ftObj) && ftObj.ValueKind == JsonValueKind.String)
        {
            var ft = ftObj.GetString();
            if (!string.IsNullOrWhiteSpace(ft)) folderTemplate = ft;
        }

        var fileNameMode = "url";
        if (action.Config.TryGetValue("fileNameMode", out var fmObj) && fmObj.ValueKind == JsonValueKind.String)
        {
            fileNameMode = fmObj.GetString() ?? "url";
        }

        var fileNamePadding = 0;
        if (action.Config.TryGetValue("fileNamePadding", out var fpObj) && fpObj.ValueKind == JsonValueKind.Number)
        {
            fileNamePadding = fpObj.GetInt32();
        }

        // ── Azure Blob upload options ──────────────────────────────────────────
        string? uploadPluginUrl = null;
        if (action.Config.TryGetValue("uploadPlugin", out var upObj) && upObj.ValueKind == JsonValueKind.String)
        {
            var v = upObj.GetString();
            if (!string.IsNullOrWhiteSpace(v)) uploadPluginUrl = v.TrimEnd('/');
        }

        var deleteAfterUpload = false;
        if (action.Config.TryGetValue("deleteAfterUpload", out var dauObj) && dauObj.ValueKind == JsonValueKind.True)
        {
            deleteAfterUpload = true;
        }

        var cubari = false;
        if (action.Config.TryGetValue("cubari", out var cubariObj) && cubariObj.ValueKind == JsonValueKind.True)
        {
            cubari = true;
        }

        string? blobPathTemplate = null;
        if (action.Config.TryGetValue("blobPathTemplate", out var bptObj) && bptObj.ValueKind == JsonValueKind.String)
        {
            var v = bptObj.GetString();
            if (!string.IsNullOrWhiteSpace(v)) blobPathTemplate = v;
        }

        // Buffer all items upfront so we can count total files before starting downloads
        var allItems = new List<ExecutionItem>();
        await foreach (var item in upstream) allItems.Add(item);

        int totalFiles = allItems.Sum(item =>
        {
            if (!item.Fields.TryGetValue(sourceField, out var v)) return 0;
            if (v is List<Dictionary<string, object>> ld && !string.IsNullOrEmpty(urlField))
                return ld.Count(d => d.TryGetValue(urlField, out var u) && !string.IsNullOrEmpty(u?.ToString()));
            if (v is List<string> ls) return ls.Count(s => !string.IsNullOrEmpty(s));
            if (v is string s && !string.IsNullOrEmpty(s)) return 1;
            return 0;
        });

        foreach (var obs in context.Observers) await obs.OnDownloadStarted(action.Id, totalFiles);

        int completedFiles = 0;
        int errorFiles     = 0;
        var parallelism    = context.RunOptions.GetConcurrency(action.Id);
        var baseDelay      = context.RunOptions.GetDelay(action.Id);
        var jitterPct      = context.RunOptions.GetJitter(action.Id);

        foreach (var item in allItems)
        {
            var itemFolder = folderTemplate != null
                ? Path.Combine(downloadPath, ResolveTemplate(folderTemplate, item.Fields))
                : downloadPath;

            Directory.CreateDirectory(itemFolder);

            if (!item.Fields.TryGetValue(sourceField, out var valueObj))
            {
                yield return item;
                continue;
            }

            var localPaths = new List<string>();

            if (valueObj is List<Dictionary<string, object>> listDict && !string.IsNullOrEmpty(urlField))
            {
                var urls = listDict
                    .Select(d => d.TryGetValue(urlField, out var v) ? v?.ToString() : null)
                    .ToArray();
                var outputPaths = new string?[urls.Length];

                await Parallel.ForEachAsync(
                    Enumerable.Range(0, urls.Length),
                    new ParallelOptions { MaxDegreeOfParallelism = parallelism },
                    async (i, ct) =>
                    {
                        var rawUrl = urls[i];
                        if (string.IsNullOrEmpty(rawUrl)) return;
                        var delay = ApplyJitter(baseDelay, jitterPct);
                        if (delay > 0) await Task.Delay(delay, ct);
                        var destFileName = fileNameMode == "sequential"
                            ? FormatSequential(i + 1, fileNamePadding, GetExtensionFromUrl(rawUrl))
                            : null;
                        var localPath = await DownloadSingleFile(rawUrl, itemFolder, context.HttpClient, context.ResiliencePipeline, destFileName);
                        if (localPath == null)
                        {
                            Interlocked.Increment(ref errorFiles);
                        }
                        else
                        {
                            outputPaths[i] = await PostProcessAsync(
                                localPath, i, item.Fields, blobPathTemplate,
                                uploadPluginUrl, deleteAfterUpload, context);
                        }
                        var done = Interlocked.Increment(ref completedFiles);
                        await context.ObserverLock.WaitAsync(ct);
                        try { foreach (var obs in context.Observers) await obs.OnDownloadItemCompleted(action.Id, done); }
                        finally { context.ObserverLock.Release(); }
                    });

                localPaths.AddRange(outputPaths.Where(p => p != null)!);
            }
            else if (valueObj is List<string> listStr)
            {
                var urls = listStr.ToArray();
                var outputPaths = new string?[urls.Length];

                await Parallel.ForEachAsync(
                    Enumerable.Range(0, urls.Length),
                    new ParallelOptions { MaxDegreeOfParallelism = parallelism },
                    async (i, ct) =>
                    {
                        var rawUrl = urls[i];
                        if (string.IsNullOrEmpty(rawUrl)) return;
                        var delay = ApplyJitter(baseDelay, jitterPct);
                        if (delay > 0) await Task.Delay(delay, ct);
                        var destFileName = fileNameMode == "sequential"
                            ? FormatSequential(i + 1, fileNamePadding, GetExtensionFromUrl(rawUrl))
                            : null;
                        var localPath = await DownloadSingleFile(rawUrl, itemFolder, context.HttpClient, context.ResiliencePipeline, destFileName);
                        if (localPath == null)
                        {
                            Interlocked.Increment(ref errorFiles);
                        }
                        else
                        {
                            outputPaths[i] = await PostProcessAsync(
                                localPath, i, item.Fields, blobPathTemplate,
                                uploadPluginUrl, deleteAfterUpload, context);
                        }
                        var done = Interlocked.Increment(ref completedFiles);
                        await context.ObserverLock.WaitAsync(ct);
                        try { foreach (var obs in context.Observers) await obs.OnDownloadItemCompleted(action.Id, done); }
                        finally { context.ObserverLock.Release(); }
                    });

                localPaths.AddRange(outputPaths.Where(p => p != null)!);
            }
            else if (valueObj is string singleUrl)
            {
                var delay = ApplyJitter(baseDelay, jitterPct);
                if (delay > 0) await Task.Delay(delay);
                var destFileName = fileNameMode == "sequential"
                    ? FormatSequential(1, fileNamePadding, GetExtensionFromUrl(singleUrl))
                    : null;
                var localPath = await DownloadSingleFile(singleUrl, itemFolder, context.HttpClient, context.ResiliencePipeline, destFileName);
                if (localPath == null)
                {
                    errorFiles++;
                }
                else
                {
                    var outputPath = await PostProcessAsync(
                        localPath, 0, item.Fields, blobPathTemplate,
                        uploadPluginUrl, deleteAfterUpload, context);
                    if (outputPath != null) localPaths.Add(outputPath);
                }
                var done = ++completedFiles;
                foreach (var obs in context.Observers) await obs.OnDownloadItemCompleted(action.Id, done);
            }

            item.Fields[outputField] = localPaths;
            yield return item;
        }

        foreach (var obs in context.Observers) await obs.OnDownloadCompleted(action.Id, completedFiles - errorFiles, errorFiles);

        if (cubari && uploadPluginUrl != null)
        {
            await FinalizeRunForCubariAsync(uploadPluginUrl, context.RunId ?? string.Empty, context.JobId);
        }
    }

    // ── Azure Blob post-processing ─────────────────────────────────────────────

    /// <summary>
    /// After a file is downloaded, optionally uploads it to the Azure Blob plugin.
    /// Returns the blob URL on success, the original local path on failure, or the
    /// local path unchanged if no plugin is configured.
    /// On success with deleteAfterUpload=true the local file is deleted.
    /// </summary>
    private static async Task<string> PostProcessAsync(
        string localPath,
        int index,
        Dictionary<string, object> itemFields,
        string? blobPathTemplate,
        string? uploadPluginUrl,
        bool deleteAfterUpload,
        PipelineContext context)
    {
        if (uploadPluginUrl == null) return localPath;

        var blobName = ResolveBlobName(blobPathTemplate, itemFields, localPath, index);

        try
        {
            using var httpClient = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
            var payload = JsonSerializer.Serialize(new
            {
                filePath = localPath,
                blobName,
                jobId = context.JobId,
                runId = context.RunId,
            });
            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            var response = await httpClient.PostAsync($"{uploadPluginUrl}/api/upload", content);

            if (!response.IsSuccessStatusCode)
            {
                var err = await response.Content.ReadAsStringAsync();
                // Log is unavailable here; errors surface as kept local paths
                _ = err; // suppress unused warning
                return localPath;
            }

            var result = await response.Content.ReadFromJsonAsync<BlobUploadResult>();
            if (result?.BlobUrl == null) return localPath;

            if (deleteAfterUpload)
            {
                try { File.Delete(localPath); }
                catch { /* non-fatal — leave the file */ }
            }

            return result.BlobUrl;
        }
        catch
        {
            // Plugin unreachable or failed — keep local path so the run doesn't lose data
            return localPath;
        }
    }

    private record BlobUploadResult(string BlobName, string BlobUrl);

    private static async Task FinalizeRunForCubariAsync(string uploadPluginUrl, string runId, string? jobId)
    {
        try
        {
            using var http = new HttpClient { Timeout = TimeSpan.FromSeconds(60) };
            var body = JsonSerializer.Serialize(new { runId, jobId });
            using var content = new StringContent(body, Encoding.UTF8, "application/json");
            await http.PostAsync($"{uploadPluginUrl}/api/finalize-run", content);
        }
        catch { /* Non-fatal — plugin finalization failed silently */ }
    }

    /// <summary>
    /// Builds the blob name as: {resolvedTemplate}/{localFileName}
    /// or just {localFileName} when no template is provided.
    /// </summary>
    private static string ResolveBlobName(
        string? blobPathTemplate,
        Dictionary<string, object> itemFields,
        string localPath,
        int index)
    {
        var fileName = Path.GetFileName(localPath);

        if (string.IsNullOrWhiteSpace(blobPathTemplate))
            return fileName;

        var prefix = ResolveTemplate(blobPathTemplate, itemFields);
        return string.IsNullOrWhiteSpace(prefix)
            ? fileName
            : $"{prefix}/{fileName}";
    }

    // ── Helpers (unchanged from original) ─────────────────────────────────────

    private static string ResolveTemplate(string template, Dictionary<string, object> fields)
    {
        return Regex.Replace(template, @"\{(\w+)\}", m =>
        {
            var key = m.Groups[1].Value;
            var value = fields.TryGetValue(key, out var v) ? v?.ToString() ?? "" : "";
            return SanitizePathSegment(value);
        });
    }

    private static readonly char[] InvalidSegmentChars =
        Path.GetInvalidFileNameChars().Concat(['/', '\\']).Distinct().ToArray();

    private static string SanitizePathSegment(string value)
    {
        var sb = new StringBuilder(value.Length);
        foreach (var c in value)
            if (!InvalidSegmentChars.Contains(c)) sb.Append(c);
        return sb.ToString().Trim();
    }

    private static string FormatSequential(int index, int padding, string ext)
    {
        var name = padding > 0 ? index.ToString().PadLeft(padding, '0') : index.ToString();
        return name + ext;
    }

    private static string GetExtensionFromUrl(string url)
    {
        try
        {
            var path = new Uri(url).AbsolutePath;
            var ext = Path.GetExtension(path);
            return string.IsNullOrEmpty(ext) ? ".jpg" : ext;
        }
        catch { return ".jpg"; }
    }

    private static int ApplyJitter(int baseDelay, int jitterPct)
    {
        if (baseDelay <= 0 || jitterPct <= 0) return baseDelay;
        var range  = (int)(baseDelay * jitterPct / 100.0);
        var offset = Random.Shared.Next(-range, range + 1);
        return Math.Max(0, baseDelay + offset);
    }

    private async Task<string?> DownloadSingleFile(
        string url,
        string destFolder,
        HttpClient httpClient,
        Polly.ResiliencePipeline<HttpResponseMessage> pipeline,
        string? destFileName = null)
    {
        if (string.IsNullOrWhiteSpace(url)) return null;
        if (!url.StartsWith("http")) return null;

        try
        {
            var uri      = new Uri(url);
            var filename = destFileName ?? Path.GetFileName(uri.AbsolutePath);
            if (string.IsNullOrEmpty(filename)) filename = Guid.NewGuid().ToString() + ".jpg";

            var destPath = Path.Combine(destFolder, filename);

            if (!File.Exists(destPath))
            {
                var response = await pipeline.ExecuteAsync(
                    async ct => await httpClient.GetAsync(url, ct));
                if (!response.IsSuccessStatusCode) return null;
                var bytes = await response.Content.ReadAsByteArrayAsync();
                await File.WriteAllBytesAsync(destPath, bytes);
            }

            return destPath;
        }
        catch
        {
            return null;
        }
    }
}
