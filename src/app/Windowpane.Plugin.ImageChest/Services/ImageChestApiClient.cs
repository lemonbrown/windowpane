using System.Net.Http.Headers;
using System.Text.Json;
using Windowpane.Plugin.ImageChest.Models;

namespace Windowpane.Plugin.ImageChest.Services;

public interface IImageChestApiClient
{
    /// <summary>
    /// Creates a new post with the given title and the first batch of image files.
    /// Returns the created post.
    /// </summary>
    Task<ImageChestPost> CreatePostAsync(string title, string privacy, IReadOnlyList<string> filePaths);

    /// <summary>
    /// Adds more image files to an existing post (up to 20 per call).
    /// Returns the updated post.
    /// </summary>
    Task<ImageChestPost> AddToPostAsync(string postId, IReadOnlyList<string> filePaths);
}

public class ImageChestApiClient : IImageChestApiClient
{
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly ImageChestOptions _opts;

    private static readonly JsonSerializerOptions JsonOpts = new() { PropertyNameCaseInsensitive = true };
    private const string BaseUrl = "https://api.imgchest.com/v1";

    public ImageChestApiClient(IHttpClientFactory httpClientFactory, ImageChestOptions opts)
    {
        _httpClientFactory = httpClientFactory;
        _opts = opts;
    }

    public async Task<ImageChestPost> CreatePostAsync(string title, string privacy, IReadOnlyList<string> filePaths)
    {
        using var client = BuildClient();
        using var content = new MultipartFormDataContent();

        content.Add(new StringContent(title), "title");
        content.Add(new StringContent(privacy), "privacy");

        await AddFilesToContent(content, filePaths);

        var response = await client.PostAsync($"{BaseUrl}/post", content);
        return await ReadPost(response);
    }

    public async Task<ImageChestPost> AddToPostAsync(string postId, IReadOnlyList<string> filePaths)
    {
        using var client = BuildClient();
        using var content = new MultipartFormDataContent();

        await AddFilesToContent(content, filePaths);

        var response = await client.PostAsync($"{BaseUrl}/post/{postId}/add", content);
        return await ReadPost(response);
    }

    private HttpClient BuildClient()
    {
        var client = _httpClientFactory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", _opts.Token);
        return client;
    }

    private static async Task AddFilesToContent(MultipartFormDataContent content, IReadOnlyList<string> filePaths)
    {
        foreach (var filePath in filePaths)
        {
            var bytes = await File.ReadAllBytesAsync(filePath);
            var fileContent = new ByteArrayContent(bytes);
            fileContent.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
            content.Add(fileContent, "images[]", Path.GetFileName(filePath));
        }
    }

    private static async Task<ImageChestPost> ReadPost(HttpResponseMessage response)
    {
        var body = await response.Content.ReadAsStringAsync();

        if (!response.IsSuccessStatusCode)
            throw new InvalidOperationException($"ImageChest API error ({(int)response.StatusCode}): {body}");

        var result = JsonSerializer.Deserialize<ImageChestPostResponse>(body, JsonOpts);

        if (result?.Data == null)
            throw new InvalidOperationException($"ImageChest returned unexpected body: {body}");

        return result.Data;
    }
}
