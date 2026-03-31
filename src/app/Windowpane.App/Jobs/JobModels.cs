using System.Text.Json;

namespace Windowpane.App.Jobs;

public class WebhookConfig
{
    public string Url { get; set; } = string.Empty;
    /// <summary>Identifier for this plugin slot (e.g. "imagechest"). Plugins report back using this id.</summary>
    public string? Id { get; set; }
    /// <summary>If set, this webhook fires only after the named plugin id has reported its result.</summary>
    public string? DependsOn { get; set; }
    /// <summary>Per-job plugin settings passed in every webhook payload. Plugins use these to override their base config.</summary>
    public Dictionary<string, string>? Settings { get; set; }
}

public class PluginSettingSchema
{
    public string Key { get; set; } = string.Empty;
    public string Label { get; set; } = string.Empty;
    /// <summary>"string" | "select" | "bool"</summary>
    public string Type { get; set; } = "string";
    public List<string>? Options { get; set; }
    public string? Default { get; set; }
    public string? Description { get; set; }
}

public class RegisteredPlugin
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    /// <summary>Base URL of the plugin (e.g. "http://localhost:5005"). Webhook URL = BaseUrl + "/webhook".</summary>
    public string BaseUrl { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    /// <summary>
    /// Plugin category controls where in the UI the plugin appears.
    /// "webhook" (default) — post-job notification/upload plugins shown in the Jobs panel.
    /// "storage" — inline pipeline plugins shown in the downloadImages action card only.
    /// </summary>
    public string Category { get; set; } = "webhook";
    public List<PluginSettingSchema> Settings { get; set; } = [];
    public DateTime? LastSeenAt { get; set; }
    public DateTime RegisteredAt { get; set; }
}

public class PluginRegisterRequest
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string BaseUrl { get; set; } = string.Empty;
    public string Description { get; set; } = string.Empty;
    /// <summary>"webhook" | "storage"</summary>
    public string Category { get; set; } = "webhook";
    public List<PluginSettingSchema> Settings { get; set; } = [];
}

public class SchedulePhase
{
    public int IntervalMinutes { get; set; }
    public TimeOnly WindowStart { get; set; }
    public TimeOnly WindowEnd { get; set; }
    /// <summary>Day names to poll on, e.g. ["Thursday"]. Empty means every day.</summary>
    public List<string> DaysOfWeek { get; set; } = [];
}

public class WatchSchedule
{
    public List<SchedulePhase> Phases { get; set; } = [];
    /// <summary>If true, once a run with ItemCount &gt; 0 completes, skip further fires until ResetAfter elapses.</summary>
    public bool StopOnSuccess { get; set; } = true;
    /// <summary>How long a success suppresses further fires. TimeSpan string, e.g. "7.00:00:00" for weekly reset.</summary>
    public string ResetAfter { get; set; } = "7.00:00:00";
}

public class ScheduledJob
{
    public string Id { get; set; } = string.Empty;
    public string Name { get; set; } = string.Empty;
    public string BlueprintJson { get; set; } = "{}";
    public string ActionsJson { get; set; } = "[]";
    public string? CronExpression { get; set; }   // standard 5-field cron (min hour dom month dow)
    public WatchSchedule? WatchSchedule { get; set; }
    public bool Enabled { get; set; } = true;
    public DateTime CreatedAt { get; set; }
    public DateTime UpdatedAt { get; set; }
    public DateTime? LastRunAt { get; set; }
    public string? LastRunStatus { get; set; }     // "running" | "done" | "error"
    public List<WebhookConfig> Webhooks { get; set; } = [];

    /// <summary>
    /// JSON-serialized RunOptions (concurrency, delay, jitter, adaptive, policy, dedup).
    /// Null/empty means use defaults (concurrency=1, no retries, no dedup).
    /// </summary>
    public string RunOptionsJson { get; set; } = "{}";
}

public class JobRun
{
    public string Id { get; set; } = string.Empty;
    public string JobId { get; set; } = string.Empty;
    public DateTime StartedAt { get; set; }
    public DateTime? CompletedAt { get; set; }
    public string Status { get; set; } = "running"; // "running" | "done" | "error"
    public string? Error { get; set; }
    public int ItemCount { get; set; }
    public string? DownloadsJson { get; set; }
    /// <summary>JSON snapshot of { metadata, items } stored after run completes. Used to re-deliver to dependent plugins.</summary>
    public string? ResultsJson { get; set; }
}

public class PluginResult
{
    public string Id { get; set; } = string.Empty;
    public string JobId { get; set; } = string.Empty;
    public string RunId { get; set; } = string.Empty;
    public string PluginId { get; set; } = string.Empty;
    public string Status { get; set; } = string.Empty;  // "done" | "error"
    public string? ResultJson { get; set; }
    public DateTime CompletedAt { get; set; }
}

/// <summary>Request body posted by a plugin to report its results back to Windowpane.</summary>
public class PluginResultRequest
{
    public string PluginId { get; set; } = string.Empty;
    public string Status { get; set; } = string.Empty;
    public JsonElement? Result { get; set; }
}
