using Microsoft.Data.Sqlite;

namespace Windowpane.App.Jobs;

public record DownloadLogEntry(string Id, string Source, DateTime StartedAt, List<string> Files);

public interface IJobRepository
{
    Task<IEnumerable<ScheduledJob>> GetAllJobsAsync();
    Task<ScheduledJob?> GetJobAsync(string id);
    Task CreateJobAsync(ScheduledJob job);
    Task UpdateJobAsync(ScheduledJob job);
    Task DeleteJobAsync(string id);
    Task<IEnumerable<JobRun>> GetRunsAsync(string jobId, int limit = 20);
    Task<JobRun?> GetRunAsync(string runId);
    Task CreateRunAsync(JobRun run);
    Task UpdateRunAsync(JobRun run);
    Task<JobRun?> GetLastSuccessfulRunAsync(string jobId, DateTime since);
    Task AppendDownloadLogAsync(string source, List<string> files);
    Task<IEnumerable<DownloadLogEntry>> GetDownloadLogAsync(int limit = 500);
    Task<Dictionary<string, HashSet<string>>> GetSeenStateAsync(string pipelineId);
    Task MergeSeenStateAsync(string pipelineId, Dictionary<string, HashSet<string>> state);
    Task<int> GetSeenCountAsync(string pipelineId);
    Task ClearSeenStateAsync(string pipelineId);
    Task CreatePluginResultAsync(PluginResult result);
    Task<IEnumerable<PluginResult>> GetPluginResultsByRunAsync(string runId);
    Task UpsertRegisteredPluginAsync(RegisteredPlugin plugin);
    Task UpdatePluginLastSeenAsync(string id, string category, string manifestJson, DateTime lastSeenAt);
    Task<IEnumerable<RegisteredPlugin>> GetAllRegisteredPluginsAsync();
}

public class JobRepository : IJobRepository
{
    private readonly string _connectionString;

    public JobRepository(string dbPath)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(dbPath)!);
        _connectionString = $"Data Source={dbPath}";
        InitializeDatabase();
    }

    private void InitializeDatabase()
    {
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS Jobs (
                Id TEXT PRIMARY KEY,
                Name TEXT NOT NULL,
                BlueprintJson TEXT NOT NULL DEFAULT '{}',
                ActionsJson TEXT NOT NULL DEFAULT '[]',
                CronExpression TEXT,
                Enabled INTEGER NOT NULL DEFAULT 1,
                CreatedAt TEXT NOT NULL,
                UpdatedAt TEXT NOT NULL,
                LastRunAt TEXT,
                LastRunStatus TEXT
            );
            CREATE TABLE IF NOT EXISTS JobRuns (
                Id TEXT PRIMARY KEY,
                JobId TEXT NOT NULL,
                StartedAt TEXT NOT NULL,
                CompletedAt TEXT,
                Status TEXT NOT NULL,
                Error TEXT,
                ItemCount INTEGER NOT NULL DEFAULT 0,
                FOREIGN KEY (JobId) REFERENCES Jobs(Id) ON DELETE CASCADE
            );
            CREATE TABLE IF NOT EXISTS SeenItems (
                PipelineId TEXT NOT NULL,
                StateKey TEXT NOT NULL,
                Value TEXT NOT NULL,
                PRIMARY KEY (PipelineId, StateKey, Value)
            );
            CREATE TABLE IF NOT EXISTS PluginResults (
                Id TEXT PRIMARY KEY,
                JobId TEXT NOT NULL,
                RunId TEXT NOT NULL,
                PluginId TEXT NOT NULL,
                Status TEXT NOT NULL,
                ResultJson TEXT,
                CompletedAt TEXT NOT NULL
            );
            """;
        cmd.ExecuteNonQuery();

        // Migrations — safe to run repeatedly, failures mean column already exists
        foreach (var migration in new[]
        {
            "ALTER TABLE JobRuns ADD COLUMN DownloadsJson TEXT",
            "ALTER TABLE Jobs ADD COLUMN WebhooksJson TEXT NOT NULL DEFAULT '[]'",
            "ALTER TABLE JobRuns ADD COLUMN ResultsJson TEXT",
            "ALTER TABLE Jobs ADD COLUMN WatchScheduleJson TEXT",
            "ALTER TABLE Jobs ADD COLUMN RunOptionsJson TEXT NOT NULL DEFAULT '{}'",
        })
        {
            try { cmd.CommandText = migration; cmd.ExecuteNonQuery(); }
            catch { /* already applied */ }
        }

        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS DownloadLog (
                Id TEXT PRIMARY KEY,
                Source TEXT NOT NULL,
                StartedAt TEXT NOT NULL,
                FilesJson TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS RegisteredPlugins (
                Id TEXT PRIMARY KEY,
                Name TEXT NOT NULL,
                BaseUrl TEXT NOT NULL,
                Description TEXT NOT NULL DEFAULT '',
                Category TEXT NOT NULL DEFAULT 'webhook',
                ManifestJson TEXT NOT NULL DEFAULT '[]',
                LastSeenAt TEXT,
                RegisteredAt TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS idx_plugin_results_run ON PluginResults(RunId);
            """;
        cmd.ExecuteNonQuery();

        // ── Migrations ────────────────────────────────────────────────────────
        // Add Category column to existing databases that pre-date this field.
        try
        {
            using var migCmd = conn.CreateCommand();
            migCmd.CommandText = "ALTER TABLE RegisteredPlugins ADD COLUMN Category TEXT NOT NULL DEFAULT 'webhook'";
            migCmd.ExecuteNonQuery();
        }
        catch { /* column already exists — safe to ignore */ }
    }

    public async Task<IEnumerable<ScheduledJob>> GetAllJobsAsync()
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id,Name,BlueprintJson,ActionsJson,CronExpression,Enabled,CreatedAt,UpdatedAt,LastRunAt,LastRunStatus,WebhooksJson,WatchScheduleJson,RunOptionsJson FROM Jobs ORDER BY CreatedAt DESC";
        var jobs = new List<ScheduledJob>();
        using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync()) jobs.Add(ReadJob(r));
        return jobs;
    }

    public async Task<ScheduledJob?> GetJobAsync(string id)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id,Name,BlueprintJson,ActionsJson,CronExpression,Enabled,CreatedAt,UpdatedAt,LastRunAt,LastRunStatus,WebhooksJson,WatchScheduleJson,RunOptionsJson FROM Jobs WHERE Id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        using var r = await cmd.ExecuteReaderAsync();
        return await r.ReadAsync() ? ReadJob(r) : null;
    }

    public async Task CreateJobAsync(ScheduledJob job)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO Jobs (Id,Name,BlueprintJson,ActionsJson,CronExpression,Enabled,CreatedAt,UpdatedAt,WebhooksJson,WatchScheduleJson,RunOptionsJson)
            VALUES ($id,$name,$blueprint,$actions,$cron,$enabled,$createdAt,$updatedAt,$webhooks,$watchSchedule,$runOptions)
            """;
        cmd.Parameters.AddWithValue("$id", job.Id);
        cmd.Parameters.AddWithValue("$name", job.Name);
        cmd.Parameters.AddWithValue("$blueprint", job.BlueprintJson);
        cmd.Parameters.AddWithValue("$actions", job.ActionsJson);
        cmd.Parameters.AddWithValue("$cron", (object?)job.CronExpression ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$enabled", job.Enabled ? 1 : 0);
        cmd.Parameters.AddWithValue("$createdAt", job.CreatedAt.ToString("O"));
        cmd.Parameters.AddWithValue("$updatedAt", job.UpdatedAt.ToString("O"));
        cmd.Parameters.AddWithValue("$webhooks", System.Text.Json.JsonSerializer.Serialize(job.Webhooks));
        cmd.Parameters.AddWithValue("$watchSchedule", job.WatchSchedule != null
            ? (object)System.Text.Json.JsonSerializer.Serialize(job.WatchSchedule)
            : DBNull.Value);
        cmd.Parameters.AddWithValue("$runOptions", string.IsNullOrWhiteSpace(job.RunOptionsJson) ? "{}" : job.RunOptionsJson);
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task UpdateJobAsync(ScheduledJob job)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            UPDATE Jobs
            SET Name=$name,BlueprintJson=$blueprint,ActionsJson=$actions,CronExpression=$cron,
                Enabled=$enabled,UpdatedAt=$updatedAt,LastRunAt=$lastRunAt,LastRunStatus=$lastRunStatus,
                WebhooksJson=$webhooks,WatchScheduleJson=$watchSchedule,RunOptionsJson=$runOptions
            WHERE Id=$id
            """;
        cmd.Parameters.AddWithValue("$id", job.Id);
        cmd.Parameters.AddWithValue("$name", job.Name);
        cmd.Parameters.AddWithValue("$blueprint", job.BlueprintJson);
        cmd.Parameters.AddWithValue("$actions", job.ActionsJson);
        cmd.Parameters.AddWithValue("$cron", (object?)job.CronExpression ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$enabled", job.Enabled ? 1 : 0);
        cmd.Parameters.AddWithValue("$updatedAt", job.UpdatedAt.ToString("O"));
        cmd.Parameters.AddWithValue("$lastRunAt", (object?)job.LastRunAt?.ToString("O") ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$lastRunStatus", (object?)job.LastRunStatus ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$webhooks", System.Text.Json.JsonSerializer.Serialize(job.Webhooks));
        cmd.Parameters.AddWithValue("$watchSchedule", job.WatchSchedule != null
            ? (object)System.Text.Json.JsonSerializer.Serialize(job.WatchSchedule)
            : DBNull.Value);
        cmd.Parameters.AddWithValue("$runOptions", string.IsNullOrWhiteSpace(job.RunOptionsJson) ? "{}" : job.RunOptionsJson);
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task DeleteJobAsync(string id)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM Jobs WHERE Id=$id";
        cmd.Parameters.AddWithValue("$id", id);
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task<IEnumerable<JobRun>> GetRunsAsync(string jobId, int limit = 20)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id,JobId,StartedAt,CompletedAt,Status,Error,ItemCount,DownloadsJson,ResultsJson FROM JobRuns WHERE JobId=$jobId ORDER BY StartedAt DESC LIMIT $limit";
        cmd.Parameters.AddWithValue("$jobId", jobId);
        cmd.Parameters.AddWithValue("$limit", limit);
        var runs = new List<JobRun>();
        using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync()) runs.Add(ReadRun(r));
        return runs;
    }

    public async Task<JobRun?> GetRunAsync(string runId)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id,JobId,StartedAt,CompletedAt,Status,Error,ItemCount,DownloadsJson,ResultsJson FROM JobRuns WHERE Id=$id";
        cmd.Parameters.AddWithValue("$id", runId);
        using var r = await cmd.ExecuteReaderAsync();
        return await r.ReadAsync() ? ReadRun(r) : null;
    }

    public async Task CreateRunAsync(JobRun run)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "INSERT INTO JobRuns (Id,JobId,StartedAt,Status) VALUES ($id,$jobId,$startedAt,$status)";
        cmd.Parameters.AddWithValue("$id", run.Id);
        cmd.Parameters.AddWithValue("$jobId", run.JobId);
        cmd.Parameters.AddWithValue("$startedAt", run.StartedAt.ToString("O"));
        cmd.Parameters.AddWithValue("$status", run.Status);
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task UpdateRunAsync(JobRun run)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "UPDATE JobRuns SET CompletedAt=$completedAt,Status=$status,Error=$error,ItemCount=$itemCount,DownloadsJson=$downloadsJson,ResultsJson=$resultsJson WHERE Id=$id";
        cmd.Parameters.AddWithValue("$id", run.Id);
        cmd.Parameters.AddWithValue("$completedAt", (object?)run.CompletedAt?.ToString("O") ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$status", run.Status);
        cmd.Parameters.AddWithValue("$error", (object?)run.Error ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$itemCount", run.ItemCount);
        cmd.Parameters.AddWithValue("$downloadsJson", (object?)run.DownloadsJson ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$resultsJson", (object?)run.ResultsJson ?? DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task<JobRun?> GetLastSuccessfulRunAsync(string jobId, DateTime since)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT Id,JobId,StartedAt,CompletedAt,Status,Error,ItemCount,DownloadsJson,ResultsJson
            FROM JobRuns
            WHERE JobId=$jobId AND Status='done' AND ItemCount>0 AND CompletedAt>=$since
            ORDER BY CompletedAt DESC
            LIMIT 1
            """;
        cmd.Parameters.AddWithValue("$jobId", jobId);
        cmd.Parameters.AddWithValue("$since", since.ToString("O"));
        using var r = await cmd.ExecuteReaderAsync();
        return await r.ReadAsync() ? ReadRun(r) : null;
    }

    public async Task AppendDownloadLogAsync(string source, List<string> files)
    {
        if (files.Count == 0) return;
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "INSERT INTO DownloadLog (Id, Source, StartedAt, FilesJson) VALUES ($id, $source, $startedAt, $files)";
        cmd.Parameters.AddWithValue("$id", Guid.NewGuid().ToString("N"));
        cmd.Parameters.AddWithValue("$source", source);
        cmd.Parameters.AddWithValue("$startedAt", DateTime.UtcNow.ToString("O"));
        cmd.Parameters.AddWithValue("$files", System.Text.Json.JsonSerializer.Serialize(files));
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task<IEnumerable<DownloadLogEntry>> GetDownloadLogAsync(int limit = 500)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id, Source, StartedAt, FilesJson FROM DownloadLog ORDER BY StartedAt DESC LIMIT $limit";
        cmd.Parameters.AddWithValue("$limit", limit);
        var results = new List<DownloadLogEntry>();
        using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
        {
            var files = System.Text.Json.JsonSerializer.Deserialize<List<string>>(r.GetString(3)) ?? [];
            results.Add(new DownloadLogEntry(r.GetString(0), r.GetString(1), DateTime.Parse(r.GetString(2)), files));
        }
        return results;
    }

    public async Task<int> GetSeenCountAsync(string pipelineId)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT COUNT(*) FROM SeenItems WHERE PipelineId = $pid";
        cmd.Parameters.AddWithValue("$pid", pipelineId);
        return Convert.ToInt32(await cmd.ExecuteScalarAsync());
    }

    public async Task ClearSeenStateAsync(string pipelineId)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM SeenItems WHERE PipelineId = $pid";
        cmd.Parameters.AddWithValue("$pid", pipelineId);
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task<Dictionary<string, HashSet<string>>> GetSeenStateAsync(string pipelineId)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT StateKey, Value FROM SeenItems WHERE PipelineId = $pid";
        cmd.Parameters.AddWithValue("$pid", pipelineId);
        var result = new Dictionary<string, HashSet<string>>();
        using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
        {
            var key = r.GetString(0);
            var val = r.GetString(1);
            if (!result.TryGetValue(key, out var set))
                result[key] = set = new HashSet<string>();
            set.Add(val);
        }
        return result;
    }

    public async Task MergeSeenStateAsync(string pipelineId, Dictionary<string, HashSet<string>> state)
    {
        if (state.Count == 0) return;
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var tx = conn.BeginTransaction();
        using var cmd = conn.CreateCommand();
        cmd.Transaction = tx;
        cmd.CommandText = "INSERT OR IGNORE INTO SeenItems (PipelineId, StateKey, Value) VALUES ($pid, $key, $val)";
        cmd.Parameters.Add("$pid", SqliteType.Text).Value = pipelineId;
        cmd.Parameters.Add("$key", SqliteType.Text);
        cmd.Parameters.Add("$val", SqliteType.Text);
        foreach (var (key, values) in state)
        {
            cmd.Parameters["$key"].Value = key;
            foreach (var val in values)
            {
                cmd.Parameters["$val"].Value = val;
                await cmd.ExecuteNonQueryAsync();
            }
        }
        await tx.CommitAsync();
    }

    public async Task CreatePluginResultAsync(PluginResult result)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO PluginResults (Id,JobId,RunId,PluginId,Status,ResultJson,CompletedAt)
            VALUES ($id,$jobId,$runId,$pluginId,$status,$resultJson,$completedAt)
            """;
        cmd.Parameters.AddWithValue("$id", result.Id);
        cmd.Parameters.AddWithValue("$jobId", result.JobId);
        cmd.Parameters.AddWithValue("$runId", result.RunId);
        cmd.Parameters.AddWithValue("$pluginId", result.PluginId);
        cmd.Parameters.AddWithValue("$status", result.Status);
        cmd.Parameters.AddWithValue("$resultJson", (object?)result.ResultJson ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$completedAt", result.CompletedAt.ToString("O"));
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task<IEnumerable<PluginResult>> GetPluginResultsByRunAsync(string runId)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id,JobId,RunId,PluginId,Status,ResultJson,CompletedAt FROM PluginResults WHERE RunId=$runId ORDER BY CompletedAt ASC";
        cmd.Parameters.AddWithValue("$runId", runId);
        var results = new List<PluginResult>();
        using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
            results.Add(new PluginResult
            {
                Id          = r.GetString(0),
                JobId       = r.GetString(1),
                RunId       = r.GetString(2),
                PluginId    = r.GetString(3),
                Status      = r.GetString(4),
                ResultJson  = r.IsDBNull(5) ? null : r.GetString(5),
                CompletedAt = DateTime.Parse(r.GetString(6)),
            });
        return results;
    }

    public async Task UpsertRegisteredPluginAsync(RegisteredPlugin plugin)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO RegisteredPlugins (Id, Name, BaseUrl, Description, Category, ManifestJson, LastSeenAt, RegisteredAt)
            VALUES ($id, $name, $baseUrl, $description, $category, $manifestJson, $lastSeenAt, $registeredAt)
            ON CONFLICT(Id) DO UPDATE SET
                Name=$name, BaseUrl=$baseUrl, Description=$description,
                Category=$category, ManifestJson=$manifestJson, LastSeenAt=$lastSeenAt
            """;
        cmd.Parameters.AddWithValue("$id", plugin.Id);
        cmd.Parameters.AddWithValue("$name", plugin.Name);
        cmd.Parameters.AddWithValue("$baseUrl", plugin.BaseUrl);
        cmd.Parameters.AddWithValue("$description", plugin.Description);
        cmd.Parameters.AddWithValue("$category", plugin.Category);
        cmd.Parameters.AddWithValue("$manifestJson", System.Text.Json.JsonSerializer.Serialize(plugin.Settings));
        cmd.Parameters.AddWithValue("$lastSeenAt", (object?)plugin.LastSeenAt?.ToString("O") ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$registeredAt", plugin.RegisteredAt.ToString("O"));
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task UpdatePluginLastSeenAsync(string id, string category, string manifestJson, DateTime lastSeenAt)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "UPDATE RegisteredPlugins SET Category=$category, ManifestJson=$manifestJson, LastSeenAt=$lastSeenAt WHERE Id=$id";
        cmd.Parameters.AddWithValue("$id", id);
        cmd.Parameters.AddWithValue("$category", string.IsNullOrWhiteSpace(category) ? "webhook" : category);
        cmd.Parameters.AddWithValue("$manifestJson", manifestJson);
        cmd.Parameters.AddWithValue("$lastSeenAt", lastSeenAt.ToString("O"));
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task<IEnumerable<RegisteredPlugin>> GetAllRegisteredPluginsAsync()
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id, Name, BaseUrl, Description, Category, ManifestJson, LastSeenAt, RegisteredAt FROM RegisteredPlugins ORDER BY RegisteredAt ASC";
        var results = new List<RegisteredPlugin>();
        using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
        {
            var settings = new List<PluginSettingSchema>();
            try { settings = System.Text.Json.JsonSerializer.Deserialize<List<PluginSettingSchema>>(r.GetString(5)) ?? []; }
            catch { /* malformed — return empty */ }
            results.Add(new RegisteredPlugin
            {
                Id           = r.GetString(0),
                Name         = r.GetString(1),
                BaseUrl      = r.GetString(2),
                Description  = r.GetString(3),
                Category     = r.GetString(4),
                Settings     = settings,
                LastSeenAt   = r.IsDBNull(6) ? null : DateTime.Parse(r.GetString(6)),
                RegisteredAt = DateTime.Parse(r.GetString(7)),
            });
        }
        return results;
    }

    // ── Private helpers ──────────────────────────────────────────────────────

    private static ScheduledJob ReadJob(SqliteDataReader r) => new()
    {
        Id             = r.GetString(0),
        Name           = r.GetString(1),
        BlueprintJson  = r.GetString(2),
        ActionsJson    = r.GetString(3),
        CronExpression = r.IsDBNull(4) ? null : r.GetString(4),
        Enabled        = r.GetInt32(5) == 1,
        CreatedAt      = DateTime.Parse(r.GetString(6)),
        UpdatedAt      = DateTime.Parse(r.GetString(7)),
        LastRunAt      = r.IsDBNull(8) ? null : DateTime.Parse(r.GetString(8)),
        LastRunStatus  = r.IsDBNull(9) ? null : r.GetString(9),
        Webhooks       = r.IsDBNull(10) ? [] : DeserializeWebhooks(r.GetString(10)),
        WatchSchedule  = r.IsDBNull(11) ? null : DeserializeWatchSchedule(r.GetString(11)),
        RunOptionsJson = r.IsDBNull(12) ? "{}" : r.GetString(12),
    };

    private static WatchSchedule? DeserializeWatchSchedule(string json)
    {
        try { return System.Text.Json.JsonSerializer.Deserialize<WatchSchedule>(json); }
        catch { return null; }
    }

    /// <summary>Deserialises the WebhooksJson column, handling both the legacy string-array format and the current WebhookConfig-object format.</summary>
    private static List<WebhookConfig> DeserializeWebhooks(string json)
    {
        try
        {
            return System.Text.Json.JsonSerializer.Deserialize<List<WebhookConfig>>(json) ?? [];
        }
        catch
        {
            // Legacy format: ["url1","url2"]
            try
            {
                var urls = System.Text.Json.JsonSerializer.Deserialize<List<string>>(json) ?? [];
                return urls.Select(u => new WebhookConfig { Url = u }).ToList();
            }
            catch { return []; }
        }
    }

    private static JobRun ReadRun(SqliteDataReader r) => new()
    {
        Id           = r.GetString(0),
        JobId        = r.GetString(1),
        StartedAt    = DateTime.Parse(r.GetString(2)),
        CompletedAt  = r.IsDBNull(3) ? null : DateTime.Parse(r.GetString(3)),
        Status       = r.GetString(4),
        Error        = r.IsDBNull(5) ? null : r.GetString(5),
        ItemCount    = r.GetInt32(6),
        DownloadsJson = r.IsDBNull(7) ? null : r.GetString(7),
        ResultsJson  = r.IsDBNull(8) ? null : r.GetString(8),
    };
}
