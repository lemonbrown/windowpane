using System.Net.Http.Headers;
using System.Text.Json;
using Windowpane.Plugin.ImgBB.Models;

namespace Windowpane.Plugin.ImgBB.Services;

public interface IImgBBApiClient
{
    Task<ImgBBImageData> UploadImageAsync(string filePath, string name);
}

public class ImgBBApiClient : IImgBBApiClient
{
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ImgBBOptions _opts;

    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };

    public ImgBBApiClient(IHttpClientFactory httpClientFactory, ImgBBOptions opts)
    {
        _httpClientFactory = httpClientFactory;
        _opts = opts;
    }

    public async Task<ImgBBImageData> UploadImageAsync(string filePath, string name)
    {
        var bytes = await File.ReadAllBytesAsync(filePath);

        using var client = _httpClientFactory.CreateClient();
        using var content = new MultipartFormDataContent();
        content.Add(
            new ByteArrayContent(bytes) { Headers = { ContentType = new MediaTypeHeaderValue("application/octet-stream") } },
            "image",
            Path.GetFileName(filePath));
        content.Add(new StringContent(name), "name");

        var response = await client.PostAsync($"https://api.imgbb.com/1/upload?key={_opts.ApiKey}", content);
        var body = await response.Content.ReadAsStringAsync();

        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException($"ImgBB upload failed ({(int)response.StatusCode}): {body}");

        var result = JsonSerializer.Deserialize<ImgBBUploadResponse>(body, JsonOpts);

        if (result?.Success != true || result.Data == null)
            throw new InvalidOperationException($"ImgBB upload returned unexpected body: {body}");

        return result.Data;
    }
}
