using System.Text.Json;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Windowpane.Plugin.Discord.Models;
using Windowpane.Plugin.Discord.Services;
using Xunit;

namespace Windowpane.Plugin.Discord.Tests;

// ── Helpers ───────────────────────────────────────────────────────────────────

/// <summary>Minimal IHttpClientFactory that creates a plain HttpClient — used by integration tests.</summary>
internal sealed class RealHttpClientFactory : IHttpClientFactory
{
    public HttpClient CreateClient(string name) => new();
}

/// <summary>IDiscordApiClient that captures posted messages instead of hitting Discord — used by unit tests.</summary>
internal sealed class CapturingDiscordClient : IDiscordApiClient
{
    public List<string> Posted { get; } = [];
    public Task PostMessageAsync(string message) { Posted.Add(message); return Task.CompletedTask; }
    public Task<string> GetChannelNameAsync() => Task.FromResult("test-channel");
}

internal static class PayloadBuilder
{
    public static WebhookPayload Build(string seriesName, IEnumerable<(string chapterTitle, string albumUrl)> albums)
    {
        var albumList   = albums.Select(a => new { seriesName, chapterTitle = a.chapterTitle, albumUrl = a.albumUrl });
        var resultJson  = JsonSerializer.Serialize(new { albums = albumList });
        var resultElem  = JsonSerializer.Deserialize<JsonElement>(resultJson);

        return new WebhookPayload
        {
            Event = "job-run-completed",
            JobId = "test-job",
            RunId = "test-run",
            Data  = new WebhookData
            {
                Status        = "done",
                PluginResults = new() { ["imagechest"] = resultElem },
            },
        };
    }
}

// ── Integration tests (hit the real Discord API) ──────────────────────────────

public class DiscordIntegrationTests
{
    private readonly DiscordOptions _opts;

    public DiscordIntegrationTests()
    {
        var config = new ConfigurationBuilder()
            .SetBasePath(Directory.GetCurrentDirectory())
            .AddJsonFile("appsettings.json", optional: false)
            .Build();

        _opts = config.GetSection("Discord").Get<DiscordOptions>()
            ?? throw new InvalidOperationException("Discord section missing from appsettings.json");
    }

    /// <summary>
    /// Checks that the bot can see the configured channel.
    /// Run this first — it surfaces the exact Discord error code so you know whether
    /// the problem is an unknown channel (10003), missing permissions (50013), etc.
    /// </summary>
    [Fact]
    public async Task BotCanSeeChannel()
    {
        var client = new DiscordApiClient(new RealHttpClientFactory(), _opts);
        var name   = await client.GetChannelNameAsync();   // throws with Discord error body on failure
        Assert.False(string.IsNullOrEmpty(name), "Channel name should not be empty");
    }

    /// <summary>Sends a plain test message. Run this to verify bot token + channel id.</summary>
    [Fact]
    public async Task SendsTestMessage_ToDiscord()
    {
        var client = new DiscordApiClient(new RealHttpClientFactory(), _opts);

        // Should not throw — if it does, check bot token and channel id in appsettings.json
        await client.PostMessageAsync("🧪 Windowpane test message — ignore");
    }

    /// <summary>Runs the full orchestrator pipeline with a realistic imagechest payload.</summary>
    [Fact]
    public async Task FullPipeline_SendsChapterMessages_ToDiscord()
    {
        var client       = new DiscordApiClient(new RealHttpClientFactory(), _opts);
        var orchestrator = new NotificationOrchestrator(client, _opts, NullLogger<NotificationOrchestrator>.Instance);

        var payload = PayloadBuilder.Build("one-piece", new[]
        {
            ("One Piece Chapter 1177", "https://imgchest.com/p/ne7b38e2ny5"),
            ("One Piece Chapter 1178", "https://imgchest.com/p/example0002"),
        });

        await orchestrator.ProcessAsync(payload);
    }
}

// ── Unit tests (no network) ───────────────────────────────────────────────────

public class NotificationOrchestratorTests
{
    private static NotificationOrchestrator BuildOrchestrator(CapturingDiscordClient discord, string? template = null)
    {
        var opts = new DiscordOptions
        {
            PluginResultSource = "imagechest",
            MessageTemplate    = template ?? "**{seriesName}** / {chapterTitle}\n{albumUrl}",
        };
        return new NotificationOrchestrator(discord, opts, NullLogger<NotificationOrchestrator>.Instance);
    }

    [Fact]
    public async Task PostsOneMessagePerAlbum()
    {
        var discord      = new CapturingDiscordClient();
        var orchestrator = BuildOrchestrator(discord);

        var payload = PayloadBuilder.Build("one-piece", new[]
        {
            ("Chapter 1177", "https://imgchest.com/p/aaa"),
            ("Chapter 1178", "https://imgchest.com/p/bbb"),
        });

        await orchestrator.ProcessAsync(payload);

        Assert.Equal(2, discord.Posted.Count);
    }

    [Fact]
    public async Task MessageContainsSeriesChapterAndUrl()
    {
        var discord      = new CapturingDiscordClient();
        var orchestrator = BuildOrchestrator(discord);

        var payload = PayloadBuilder.Build("one-piece", new[]
        {
            ("Chapter 1177", "https://imgchest.com/p/aaa"),
        });

        await orchestrator.ProcessAsync(payload);

        var msg = Assert.Single(discord.Posted);
        Assert.Contains("one-piece",                  msg);
        Assert.Contains("Chapter 1177",               msg);
        Assert.Contains("https://imgchest.com/p/aaa", msg);
    }

    [Fact]
    public async Task SkipsWhenNoPluginResults()
    {
        var discord      = new CapturingDiscordClient();
        var orchestrator = BuildOrchestrator(discord);

        var payload = new WebhookPayload
        {
            Event = "job-run-completed",
            JobId = "job1",
            RunId = "run1",
            Data  = new WebhookData { Status = "done", PluginResults = null },
        };

        await orchestrator.ProcessAsync(payload);

        Assert.Empty(discord.Posted);
    }

    [Fact]
    public async Task SkipsWhenSourcePluginResultMissing()
    {
        var discord      = new CapturingDiscordClient();
        var orchestrator = BuildOrchestrator(discord);

        var payload = new WebhookPayload
        {
            Event = "job-run-completed",
            JobId = "job1",
            RunId = "run1",
            Data  = new WebhookData
            {
                Status        = "done",
                PluginResults = new() { ["some-other-plugin"] = JsonSerializer.Deserialize<JsonElement>("{}") },
            },
        };

        await orchestrator.ProcessAsync(payload);

        Assert.Empty(discord.Posted);
    }

    [Fact]
    public async Task CustomTemplateTokensAreReplaced()
    {
        var discord      = new CapturingDiscordClient();
        var orchestrator = BuildOrchestrator(discord, template: "New: {chapterTitle} | {albumUrl}");

        var payload = PayloadBuilder.Build("my-series", new[]
        {
            ("Vol. 5", "https://imgchest.com/p/xyz"),
        });

        await orchestrator.ProcessAsync(payload);

        var msg = Assert.Single(discord.Posted);
        Assert.Equal("New: Vol. 5 | https://imgchest.com/p/xyz", msg);
    }
}
