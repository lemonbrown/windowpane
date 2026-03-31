using Microsoft.Data.Sqlite;
using Windowpane.Plugin.AzureBlob.Models;

namespace Windowpane.Plugin.AzureBlob.Data;

public interface IAzureBlobRepository
{
    Task<UploadBatch?> GetBatchAsync(string id);
    Task<IEnumerable<UploadBatch>> GetAllBatchesAsync(int limit = 100);
    Task<IEnumerable<UploadBatch>> GetBatchesByJobAsync(string jobId);
    Task<IEnumerable<UploadBatch>> GetBatchesByRunAsync(string jobId, string runId);
    Task<UploadBatch?> GetBatchByRunAsync(string runId);
    Task CreateBatchAsync(UploadBatch batch);
    Task UpdateBatchAsync(UploadBatch batch);
    Task DeleteBatchAsync(string id);

    Task<IEnumerable<UploadedBlob>> GetBlobsByBatchAsync(string batchId);
    Task<IEnumerable<UploadedBlob>> GetBlobsByRunAsync(string runId);
    Task CreateBlobAsync(UploadedBlob blob);
}

public class AzureBlobRepository : IAzureBlobRepository
{
    private readonly string _connectionString;

    public AzureBlobRepository(string dbPath)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(dbPath)!);
        _connectionString = $"Data Source={dbPath}";
        InitializeSchema();
    }

    private void InitializeSchema()
    {
        using var conn = new SqliteConnection(_connectionString);
        conn.Open();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            CREATE TABLE IF NOT EXISTS UploadBatches (
                Id           TEXT PRIMARY KEY,
                JobId        TEXT NOT NULL DEFAULT '',
                RunId        TEXT NOT NULL DEFAULT '',
                Status       TEXT NOT NULL DEFAULT 'uploading',
                Error        TEXT,
                UploadedPages INTEGER NOT NULL DEFAULT 0,
                CreatedAt    TEXT NOT NULL,
                CompletedAt  TEXT
            );

            CREATE TABLE IF NOT EXISTS UploadedBlobs (
                Id         TEXT PRIMARY KEY,
                BatchId    TEXT NOT NULL,
                FilePath   TEXT NOT NULL,
                BlobName   TEXT NOT NULL,
                BlobUrl    TEXT NOT NULL,
                UploadedAt TEXT NOT NULL,
                FOREIGN KEY (BatchId) REFERENCES UploadBatches(Id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_batches_jobid ON UploadBatches(JobId);
            CREATE INDEX IF NOT EXISTS idx_batches_runid ON UploadBatches(RunId);
            CREATE INDEX IF NOT EXISTS idx_blobs_batchid ON UploadedBlobs(BatchId);
            """;
        cmd.ExecuteNonQuery();
    }

    public async Task<UploadBatch?> GetBatchAsync(string id)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT * FROM UploadBatches WHERE Id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        using var reader = await cmd.ExecuteReaderAsync();
        return await reader.ReadAsync() ? ReadBatch(reader) : null;
    }

    public async Task<IEnumerable<UploadBatch>> GetAllBatchesAsync(int limit = 100)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT * FROM UploadBatches ORDER BY CreatedAt DESC LIMIT $limit";
        cmd.Parameters.AddWithValue("$limit", limit);
        using var reader = await cmd.ExecuteReaderAsync();
        var results = new List<UploadBatch>();
        while (await reader.ReadAsync()) results.Add(ReadBatch(reader));
        return results;
    }

    public async Task<IEnumerable<UploadBatch>> GetBatchesByJobAsync(string jobId)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT * FROM UploadBatches WHERE JobId = $jobId ORDER BY CreatedAt DESC";
        cmd.Parameters.AddWithValue("$jobId", jobId);
        using var reader = await cmd.ExecuteReaderAsync();
        var results = new List<UploadBatch>();
        while (await reader.ReadAsync()) results.Add(ReadBatch(reader));
        return results;
    }

    public async Task<IEnumerable<UploadBatch>> GetBatchesByRunAsync(string jobId, string runId)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT * FROM UploadBatches WHERE JobId = $jobId AND RunId = $runId ORDER BY CreatedAt DESC";
        cmd.Parameters.AddWithValue("$jobId", jobId);
        cmd.Parameters.AddWithValue("$runId", runId);
        using var reader = await cmd.ExecuteReaderAsync();
        var results = new List<UploadBatch>();
        while (await reader.ReadAsync()) results.Add(ReadBatch(reader));
        return results;
    }

    public async Task<UploadBatch?> GetBatchByRunAsync(string runId)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT * FROM UploadBatches WHERE RunId = $runId LIMIT 1";
        cmd.Parameters.AddWithValue("$runId", runId);
        using var reader = await cmd.ExecuteReaderAsync();
        return await reader.ReadAsync() ? ReadBatch(reader) : null;
    }

    public async Task CreateBatchAsync(UploadBatch batch)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO UploadBatches (Id, JobId, RunId, Status, Error, UploadedPages, CreatedAt, CompletedAt)
            VALUES ($id, $jobId, $runId, $status, $error, $uploadedPages, $createdAt, $completedAt)
            """;
        cmd.Parameters.AddWithValue("$id", batch.Id);
        cmd.Parameters.AddWithValue("$jobId", batch.JobId);
        cmd.Parameters.AddWithValue("$runId", batch.RunId);
        cmd.Parameters.AddWithValue("$status", batch.Status);
        cmd.Parameters.AddWithValue("$error", (object?)batch.Error ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$uploadedPages", batch.UploadedPages);
        cmd.Parameters.AddWithValue("$createdAt", batch.CreatedAt.ToString("O"));
        cmd.Parameters.AddWithValue("$completedAt", batch.CompletedAt.HasValue ? batch.CompletedAt.Value.ToString("O") : DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task UpdateBatchAsync(UploadBatch batch)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            UPDATE UploadBatches SET
                Status = $status, Error = $error,
                UploadedPages = $uploadedPages, CompletedAt = $completedAt
            WHERE Id = $id
            """;
        cmd.Parameters.AddWithValue("$id", batch.Id);
        cmd.Parameters.AddWithValue("$status", batch.Status);
        cmd.Parameters.AddWithValue("$error", (object?)batch.Error ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$uploadedPages", batch.UploadedPages);
        cmd.Parameters.AddWithValue("$completedAt", batch.CompletedAt.HasValue ? batch.CompletedAt.Value.ToString("O") : DBNull.Value);
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task DeleteBatchAsync(string id)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "DELETE FROM UploadBatches WHERE Id = $id";
        cmd.Parameters.AddWithValue("$id", id);
        await cmd.ExecuteNonQueryAsync();
    }

    public async Task<IEnumerable<UploadedBlob>> GetBlobsByRunAsync(string runId)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            SELECT b.Id, b.BatchId, b.FilePath, b.BlobName, b.BlobUrl, b.UploadedAt
            FROM UploadedBlobs b
            JOIN UploadBatches batch ON b.BatchId = batch.Id
            WHERE batch.RunId = $runId
            ORDER BY b.BlobName
            """;
        cmd.Parameters.AddWithValue("$runId", runId);
        using var reader = await cmd.ExecuteReaderAsync();
        var results = new List<UploadedBlob>();
        while (await reader.ReadAsync()) results.Add(ReadBlob(reader));
        return results;
    }

    public async Task<IEnumerable<UploadedBlob>> GetBlobsByBatchAsync(string batchId)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT * FROM UploadedBlobs WHERE BatchId = $batchId ORDER BY UploadedAt";
        cmd.Parameters.AddWithValue("$batchId", batchId);
        using var reader = await cmd.ExecuteReaderAsync();
        var results = new List<UploadedBlob>();
        while (await reader.ReadAsync()) results.Add(ReadBlob(reader));
        return results;
    }

    public async Task CreateBlobAsync(UploadedBlob blob)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO UploadedBlobs (Id, BatchId, FilePath, BlobName, BlobUrl, UploadedAt)
            VALUES ($id, $batchId, $filePath, $blobName, $blobUrl, $uploadedAt)
            """;
        cmd.Parameters.AddWithValue("$id", blob.Id);
        cmd.Parameters.AddWithValue("$batchId", blob.BatchId);
        cmd.Parameters.AddWithValue("$filePath", blob.FilePath);
        cmd.Parameters.AddWithValue("$blobName", blob.BlobName);
        cmd.Parameters.AddWithValue("$blobUrl", blob.BlobUrl);
        cmd.Parameters.AddWithValue("$uploadedAt", blob.UploadedAt.ToString("O"));
        await cmd.ExecuteNonQueryAsync();
    }

    private static UploadBatch ReadBatch(SqliteDataReader r) => new()
    {
        Id            = r.GetString(r.GetOrdinal("Id")),
        JobId         = r.GetString(r.GetOrdinal("JobId")),
        RunId         = r.GetString(r.GetOrdinal("RunId")),
        Status        = r.GetString(r.GetOrdinal("Status")),
        Error         = r.IsDBNull(r.GetOrdinal("Error")) ? null : r.GetString(r.GetOrdinal("Error")),
        UploadedPages = r.GetInt32(r.GetOrdinal("UploadedPages")),
        CreatedAt     = DateTime.Parse(r.GetString(r.GetOrdinal("CreatedAt"))),
        CompletedAt   = r.IsDBNull(r.GetOrdinal("CompletedAt")) ? null : DateTime.Parse(r.GetString(r.GetOrdinal("CompletedAt"))),
    };

    private static UploadedBlob ReadBlob(SqliteDataReader r) => new()
    {
        Id         = r.GetString(r.GetOrdinal("Id")),
        BatchId    = r.GetString(r.GetOrdinal("BatchId")),
        FilePath   = r.GetString(r.GetOrdinal("FilePath")),
        BlobName   = r.GetString(r.GetOrdinal("BlobName")),
        BlobUrl    = r.GetString(r.GetOrdinal("BlobUrl")),
        UploadedAt = DateTime.Parse(r.GetString(r.GetOrdinal("UploadedAt"))),
    };
}
