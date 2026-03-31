using System.Net.Http.Headers;
using System.Text.Json;
using Windowpane.Plugin.Imgur.Models;

namespace Windowpane.Plugin.Imgur.Services;

public interface IImgurApiClient
{
    Task<ImgurAlbumData> CreateAlbumAsync(string title, string description);
    Task<ImgurImageData> UploadImageAsync(string filePath, string albumDeleteHash, int pageIndex);
}

public class ImgurApiClient : IImgurApiClient
{
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ImgurOptions _opts;

    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };

    public ImgurApiClient(IHttpClientFactory httpClientFactory, ImgurOptions opts)
    {
        _httpClientFactory = httpClientFactory;
        _opts = opts;
    }

    public async Task<ImgurAlbumData> CreateAlbumAsync(string title, string description)
    {
        using var client = CreateClient();
        using var content = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["title"]       = title,
            ["description"] = description,
            ["privacy"]     = "hidden",
        });

        var response = await client.PostAsync("https://api.imgur.com/3/album", content);
        var body = await response.Content.ReadAsStringAsync();

        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException($"Imgur album create failed ({(int)response.StatusCode}): {body}");

        var result = JsonSerializer.Deserialize<ImgurAlbumCreateResponse>(body, JsonOpts);

        if (result?.Success != true || result.Data == null)
            throw new InvalidOperationException($"Imgur album create returned unexpected body: {body}");

        return result.Data;
    }

    public async Task<ImgurImageData> UploadImageAsync(string filePath, string albumDeleteHash, int pageIndex)
    {
        var bytes = await File.ReadAllBytesAsync(filePath);

        using var client = CreateClient();
        using var content = new MultipartFormDataContent();
        content.Add(new ByteArrayContent(bytes) { Headers = { ContentType = new MediaTypeHeaderValue("application/octet-stream") } }, "image", Path.GetFileName(filePath));
        content.Add(new StringContent(albumDeleteHash), "album");
        content.Add(new StringContent(pageIndex.ToString("D3")), "name");
        content.Add(new StringContent("file"), "type");

        var response = await client.PostAsync("https://api.imgur.com/3/image", content);
        var body = await response.Content.ReadAsStringAsync();

        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException($"Imgur image upload failed ({(int)response.StatusCode}): {body}");

        var result = JsonSerializer.Deserialize<ImgurImageUploadResponse>(body, JsonOpts);

        if (result?.Success != true || result.Data == null)
            throw new InvalidOperationException($"Imgur image upload returned unexpected body: {body}");

        return result.Data;
    }

    private HttpClient CreateClient()
    {
        var client = _httpClientFactory.CreateClient();
        var authHeader = _opts.UseAnonymous
            ? $"Client-ID {_opts.ClientId}"
            : $"Bearer TODO_ACCESS_TOKEN";
        client.DefaultRequestHeaders.Add("Authorization", authHeader);
        return client;
    }
}
