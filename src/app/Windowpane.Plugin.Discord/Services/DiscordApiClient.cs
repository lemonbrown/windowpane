using System.Net.Http.Headers;
using System.Text;
using System.Text.Json;
using Windowpane.Plugin.Discord.Models;

namespace Windowpane.Plugin.Discord.Services;

public interface IDiscordApiClient
{
    Task PostMessageAsync(string message);
    /// <summary>Returns the channel name if the bot can see it, or throws with the Discord error body.</summary>
    Task<string> GetChannelNameAsync();
}

public class DiscordApiClient : IDiscordApiClient
{
    private readonly IHttpClientFactory _httpClientFactory;
    private readonly string _botToken;
    private readonly string _channelId;

    private const string DiscordApiBase = "https://discord.com/api/v10";

    public DiscordApiClient(IHttpClientFactory httpClientFactory, DiscordOptions opts)
    {
        _httpClientFactory = httpClientFactory;
        _botToken  = opts.BotToken;
        _channelId = opts.ChannelId;
    }

    public async Task PostMessageAsync(string message)
    {
        if (string.IsNullOrWhiteSpace(_botToken) || string.IsNullOrWhiteSpace(_channelId)) return;

        using var client = BuildClient();
        var payload = JsonSerializer.Serialize(new { content = message });
        using var content = new StringContent(payload, Encoding.UTF8, "application/json");
        var response = await client.PostAsync($"{DiscordApiBase}/channels/{_channelId}/messages", content);
        await EnsureSuccessAsync(response);
    }

    public async Task<string> GetChannelNameAsync()
    {
        using var client = BuildClient();
        var response = await client.GetAsync($"{DiscordApiBase}/channels/{_channelId}");
        await EnsureSuccessAsync(response);

        var body = await response.Content.ReadAsStringAsync();
        using var doc = JsonDocument.Parse(body);
        return doc.RootElement.TryGetProperty("name", out var name) ? name.GetString() ?? "(unnamed)" : "(unknown)";
    }

    private HttpClient BuildClient()
    {
        var client = _httpClientFactory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bot", _botToken);
        return client;
    }

    /// <summary>Like EnsureSuccessStatusCode but includes the Discord error body in the exception message.</summary>
    private static async Task EnsureSuccessAsync(HttpResponseMessage response)
    {
        if (response.IsSuccessStatusCode) return;
        var body = await response.Content.ReadAsStringAsync();
        throw new HttpRequestException(
            $"Discord API {(int)response.StatusCode} {response.ReasonPhrase}: {body}",
            inner: null,
            statusCode: response.StatusCode);
    }
}
