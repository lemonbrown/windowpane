using System.Text.Json;
using Microsoft.Data.Sqlite;
using Windowpane.App.Models;

namespace Windowpane.App.Jobs;

public interface IPipelineShareRepository
{
    Task<IEnumerable<SharedPipeline>> GetAllAsync(string? search = null, string? tag = null);
    Task<SharedPipeline?> GetAsync(string id);
    Task<SharedPipeline> CreateAsync(PublishPipelineRequest req);
    Task<SharedPipeline?> IncrementDownloadsAsync(string id);
    Task<SharedPipeline?> VoteAsync(string id, string voterToken, int vote);
    Task<bool> DeleteAsync(string id);
}

public class PipelineShareRepository : IPipelineShareRepository
{
    private readonly string _connectionString;
    private static readonly JsonSerializerOptions _jsonOpts = new() { PropertyNameCaseInsensitive = true };

    // Votes decay with a 30-day half-life: weight = 0.5 ^ (ageDays / 30)
    private const double HalfLifeDays = 30.0;

    public PipelineShareRepository(string dbPath)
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

        // Core pipeline table
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS SharedPipelines (
                Id TEXT PRIMARY KEY,
                Name TEXT NOT NULL,
                Description TEXT NOT NULL DEFAULT '',
                Tags TEXT NOT NULL DEFAULT '[]',
                Author TEXT NOT NULL DEFAULT 'anonymous',
                BlueprintJson TEXT NOT NULL DEFAULT '{}',
                PublishedAt TEXT NOT NULL,
                UpdatedAt TEXT NOT NULL DEFAULT '',
                Downloads INTEGER NOT NULL DEFAULT 0
            );
            """;
        cmd.ExecuteNonQuery();

        // Migration: add UpdatedAt if this is an existing DB that lacks it
        cmd.CommandText = "SELECT COUNT(*) FROM pragma_table_info('SharedPipelines') WHERE name='UpdatedAt'";
        var hasUpdatedAt = (long)(cmd.ExecuteScalar() ?? 0L) > 0;
        if (!hasUpdatedAt)
        {
            cmd.CommandText = "ALTER TABLE SharedPipelines ADD COLUMN UpdatedAt TEXT NOT NULL DEFAULT ''";
            cmd.ExecuteNonQuery();
            // Back-fill existing rows so UpdatedAt = PublishedAt
            cmd.CommandText = "UPDATE SharedPipelines SET UpdatedAt = PublishedAt WHERE UpdatedAt = ''";
            cmd.ExecuteNonQuery();
        }

        // Votes table — one row per (pipeline, voter). VoterToken comes from browser localStorage.
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS PipelineVotes (
                PipelineId TEXT NOT NULL,
                VoterToken TEXT NOT NULL,
                Vote INTEGER NOT NULL,
                VotedAt TEXT NOT NULL,
                PRIMARY KEY (PipelineId, VoterToken),
                FOREIGN KEY (PipelineId) REFERENCES SharedPipelines(Id) ON DELETE CASCADE
            );
            """;
        cmd.ExecuteNonQuery();
    }

    // ── Query helpers ────────────────────────────────────────────────────────

    /// Loads all votes keyed by PipelineId for bulk scoring.
    private async Task<Dictionary<string, List<(int vote, DateTime votedAt)>>> LoadAllVotesAsync(SqliteConnection conn)
    {
        var result = new Dictionary<string, List<(int, DateTime)>>();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT PipelineId, Vote, VotedAt FROM PipelineVotes";
        using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
        {
            var pid = r.GetString(0);
            if (!result.TryGetValue(pid, out var list))
                result[pid] = list = [];
            list.Add((r.GetInt32(1), DateTime.Parse(r.GetString(2))));
        }
        return result;
    }

    private async Task<List<(int vote, DateTime votedAt)>> LoadVotesAsync(SqliteConnection conn, string pipelineId)
    {
        var result = new List<(int, DateTime)>();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Vote, VotedAt FROM PipelineVotes WHERE PipelineId=$id";
        cmd.Parameters.AddWithValue("$id", pipelineId);
        using var r = await cmd.ExecuteReaderAsync();
        while (await r.ReadAsync())
            result.Add((r.GetInt32(0), DateTime.Parse(r.GetString(1))));
        return result;
    }

    private static (int upvotes, int downvotes, double score) ComputeVoteStats(List<(int vote, DateTime votedAt)> votes)
    {
        var now = DateTime.UtcNow;
        int up = 0, down = 0;
        double score = 0.0;
        foreach (var (vote, votedAt) in votes)
        {
            if (vote > 0) up++;
            else if (vote < 0) down++;
            var ageDays = (now - votedAt).TotalDays;
            var weight = Math.Pow(0.5, ageDays / HalfLifeDays);
            score += vote * weight;
        }
        return (up, down, Math.Round(score, 2));
    }

    // ── Public API ───────────────────────────────────────────────────────────

    public async Task<IEnumerable<SharedPipeline>> GetAllAsync(string? search = null, string? tag = null)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();

        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id,Name,Description,Tags,Author,BlueprintJson,PublishedAt,UpdatedAt,Downloads FROM SharedPipelines ORDER BY PublishedAt DESC";
        var results = new List<SharedPipeline>();
        using (var r = await cmd.ExecuteReaderAsync())
            while (await r.ReadAsync()) results.Add(ReadRow(r));

        // Bulk-load votes and attach stats
        var allVotes = await LoadAllVotesAsync(conn);
        foreach (var p in results)
        {
            var votes = allVotes.TryGetValue(p.Id, out var v) ? v : [];
            (p.Upvotes, p.Downvotes, p.Score) = ComputeVoteStats(votes);
        }

        if (!string.IsNullOrWhiteSpace(search))
        {
            var q = search.ToLowerInvariant();
            results = results.Where(p =>
                p.Name.ToLowerInvariant().Contains(q) ||
                p.Description.ToLowerInvariant().Contains(q) ||
                p.Tags.Any(t => t.ToLowerInvariant().Contains(q))
            ).ToList();
        }

        if (!string.IsNullOrWhiteSpace(tag))
        {
            var t = tag.ToLowerInvariant();
            results = results.Where(p => p.Tags.Any(x => x.ToLowerInvariant() == t)).ToList();
        }

        return results;
    }

    public async Task<SharedPipeline?> GetAsync(string id)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();

        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT Id,Name,Description,Tags,Author,BlueprintJson,PublishedAt,UpdatedAt,Downloads FROM SharedPipelines WHERE Id=$id";
        cmd.Parameters.AddWithValue("$id", id);
        SharedPipeline? pipeline;
        using (var r = await cmd.ExecuteReaderAsync())
            pipeline = await r.ReadAsync() ? ReadRow(r) : null;

        if (pipeline is null) return null;
        var votes = await LoadVotesAsync(conn, id);
        (pipeline.Upvotes, pipeline.Downvotes, pipeline.Score) = ComputeVoteStats(votes);
        return pipeline;
    }

    public async Task<SharedPipeline> CreateAsync(PublishPipelineRequest req)
    {
        var now = DateTime.UtcNow;
        var pipeline = new SharedPipeline
        {
            Id = Guid.NewGuid().ToString("N"),
            Name = req.Name,
            Description = req.Description,
            Tags = req.Tags,
            Author = string.IsNullOrWhiteSpace(req.Author) ? "anonymous" : req.Author,
            BlueprintJson = req.BlueprintJson,
            PublishedAt = now,
            UpdatedAt = now,
            Downloads = 0,
        };

        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO SharedPipelines (Id,Name,Description,Tags,Author,BlueprintJson,PublishedAt,UpdatedAt,Downloads)
            VALUES ($id,$name,$description,$tags,$author,$blueprint,$publishedAt,$updatedAt,0)
            """;
        cmd.Parameters.AddWithValue("$id", pipeline.Id);
        cmd.Parameters.AddWithValue("$name", pipeline.Name);
        cmd.Parameters.AddWithValue("$description", pipeline.Description);
        cmd.Parameters.AddWithValue("$tags", JsonSerializer.Serialize(pipeline.Tags));
        cmd.Parameters.AddWithValue("$author", pipeline.Author);
        cmd.Parameters.AddWithValue("$blueprint", pipeline.BlueprintJson);
        cmd.Parameters.AddWithValue("$publishedAt", pipeline.PublishedAt.ToString("O"));
        cmd.Parameters.AddWithValue("$updatedAt", pipeline.UpdatedAt.ToString("O"));
        await cmd.ExecuteNonQueryAsync();

        return pipeline;
    }

    public async Task<SharedPipeline?> IncrementDownloadsAsync(string id)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "UPDATE SharedPipelines SET Downloads=Downloads+1 WHERE Id=$id";
        cmd.Parameters.AddWithValue("$id", id);
        await cmd.ExecuteNonQueryAsync();
        return await GetAsync(id);
    }

    public async Task<SharedPipeline?> VoteAsync(string id, string voterToken, int vote)
    {
        if (string.IsNullOrWhiteSpace(voterToken)) return null;

        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var tx = await conn.BeginTransactionAsync();
        using var cmd = conn.CreateCommand();
        cmd.Transaction = (SqliteTransaction)tx;

        if (vote == 0)
        {
            // Remove vote
            cmd.CommandText = "DELETE FROM PipelineVotes WHERE PipelineId=$pid AND VoterToken=$token";
        }
        else
        {
            // Upsert vote and bump UpdatedAt on the pipeline
            cmd.CommandText = """
                INSERT INTO PipelineVotes (PipelineId, VoterToken, Vote, VotedAt)
                VALUES ($pid, $token, $vote, $votedAt)
                ON CONFLICT(PipelineId, VoterToken) DO UPDATE SET Vote=$vote, VotedAt=$votedAt
                """;
            cmd.Parameters.AddWithValue("$vote", vote);
            cmd.Parameters.AddWithValue("$votedAt", DateTime.UtcNow.ToString("O"));
        }
        cmd.Parameters.AddWithValue("$pid", id);
        cmd.Parameters.AddWithValue("$token", voterToken);
        await cmd.ExecuteNonQueryAsync();

        // Bump UpdatedAt so "last verified" reflects this activity
        cmd.Parameters.Clear();
        cmd.CommandText = "UPDATE SharedPipelines SET UpdatedAt=$now WHERE Id=$id";
        cmd.Parameters.AddWithValue("$now", DateTime.UtcNow.ToString("O"));
        cmd.Parameters.AddWithValue("$id", id);
        await cmd.ExecuteNonQueryAsync();

        await tx.CommitAsync();
        return await GetAsync(id);
    }

    public async Task<bool> DeleteAsync(string id)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM SharedPipelines WHERE Id=$id";
        cmd.Parameters.AddWithValue("$id", id);
        return await cmd.ExecuteNonQueryAsync() > 0;
    }

    private static SharedPipeline ReadRow(SqliteDataReader r) => new()
    {
        Id = r.GetString(0),
        Name = r.GetString(1),
        Description = r.GetString(2),
        Tags = JsonSerializer.Deserialize<List<string>>(r.GetString(3), _jsonOpts) ?? [],
        Author = r.GetString(4),
        BlueprintJson = r.GetString(5),
        PublishedAt = DateTime.Parse(r.GetString(6)),
        UpdatedAt = r.IsDBNull(7) || r.GetString(7) == "" ? DateTime.Parse(r.GetString(6)) : DateTime.Parse(r.GetString(7)),
        Downloads = r.GetInt32(8),
    };
}
