using Microsoft.Data.Sqlite;
using Windowpane.Plugin.Imgur.Models;

namespace Windowpane.Plugin.Imgur.Data;

public interface IImgurRepository
{
    Task<UploadBatch?> GetBatchAsync(string id);
    Task<IEnumerable<UploadBatch>> GetAllBatchesAsync(int limit = 100);
    Task<IEnumerable<UploadBatch>> GetBatchesByJobAsync(string jobId);
    Task<IEnumerable<UploadBatch>> GetBatchesByRunAsync(string jobId, string runId);
    Task<bool> BatchExistsAsync(string runId, string chapterTitle);
    Task CreateBatchAsync(UploadBatch batch);
    Task UpdateBatchAsync(UploadBatch batch);
    Task DeleteBatchAsync(string id);

    Task<IEnumerable<UploadedImage>> GetImagesByBatchAsync(string batchId);
    Task CreateImageAsync(UploadedImage image);
}

public class ImgurRepository : IImgurRepository
{
    private readonly string _connectionString;

    public ImgurRepository(string dbPath)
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
                Id              TEXT PRIMARY KEY,
                JobId           TEXT NOT NULL,
                RunId           TEXT NOT NULL,
                SeriesName      TEXT NOT NULL,
                ChapterTitle    TEXT NOT NULL,
                AlbumId         TEXT NOT NULL DEFAULT '',
                AlbumDeleteHash TEXT NOT NULL DEFAULT '',
                AlbumUrl        TEXT NOT NULL DEFAULT '',
                Status          TEXT NOT NULL DEFAULT 'pending',
                Error           TEXT,
                TotalPages      INTEGER NOT NULL DEFAULT 0,
                UploadedPages   INTEGER NOT NULL DEFAULT 0,
                CreatedAt       TEXT NOT NULL,
                CompletedAt     TEXT
            );

            CREATE TABLE IF NOT EXISTS UploadedImages (
                Id              TEXT PRIMARY KEY,
                BatchId         TEXT NOT NULL,
                FilePath        TEXT NOT NULL,
                PageIndex       INTEGER NOT NULL,
                ImageId         TEXT NOT NULL,
                ImageDeleteHash TEXT NOT NULL,
                ImageUrl        TEXT NOT NULL,
                UploadedAt      TEXT NOT NULL,
                FOREIGN KEY (BatchId) REFERENCES UploadBatches(Id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_batches_jobid  ON UploadBatches(JobId);
            CREATE INDEX IF NOT EXISTS idx_batches_runid  ON UploadBatches(RunId);
            CREATE INDEX IF NOT EXISTS idx_images_batchid ON UploadedImages(BatchId);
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

    public async Task<bool> BatchExistsAsync(string runId, string chapterTitle)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT COUNT(1) FROM UploadBatches WHERE RunId = $runId AND ChapterTitle = $chapterTitle";
        cmd.Parameters.AddWithValue("$runId", runId);
        cmd.Parameters.AddWithValue("$chapterTitle", chapterTitle);
        var count = (long)(await cmd.ExecuteScalarAsync())!;
        return count > 0;
    }

    public async Task CreateBatchAsync(UploadBatch batch)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO UploadBatches
                (Id, JobId, RunId, SeriesName, ChapterTitle, AlbumId, AlbumDeleteHash, AlbumUrl,
                 Status, Error, TotalPages, UploadedPages, CreatedAt, CompletedAt)
            VALUES
                ($id, $jobId, $runId, $seriesName, $chapterTitle, $albumId, $albumDeleteHash, $albumUrl,
                 $status, $error, $totalPages, $uploadedPages, $createdAt, $completedAt)
            """;
        cmd.Parameters.AddWithValue("$id", batch.Id);
        cmd.Parameters.AddWithValue("$jobId", batch.JobId);
        cmd.Parameters.AddWithValue("$runId", batch.RunId);
        cmd.Parameters.AddWithValue("$seriesName", batch.SeriesName);
        cmd.Parameters.AddWithValue("$chapterTitle", batch.ChapterTitle);
        cmd.Parameters.AddWithValue("$albumId", batch.AlbumId);
        cmd.Parameters.AddWithValue("$albumDeleteHash", batch.AlbumDeleteHash);
        cmd.Parameters.AddWithValue("$albumUrl", batch.AlbumUrl);
        cmd.Parameters.AddWithValue("$status", batch.Status);
        cmd.Parameters.AddWithValue("$error", (object?)batch.Error ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$totalPages", batch.TotalPages);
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
                AlbumId = $albumId, AlbumDeleteHash = $albumDeleteHash, AlbumUrl = $albumUrl,
                Status = $status, Error = $error,
                TotalPages = $totalPages, UploadedPages = $uploadedPages,
                CompletedAt = $completedAt
            WHERE Id = $id
            """;
        cmd.Parameters.AddWithValue("$id", batch.Id);
        cmd.Parameters.AddWithValue("$albumId", batch.AlbumId);
        cmd.Parameters.AddWithValue("$albumDeleteHash", batch.AlbumDeleteHash);
        cmd.Parameters.AddWithValue("$albumUrl", batch.AlbumUrl);
        cmd.Parameters.AddWithValue("$status", batch.Status);
        cmd.Parameters.AddWithValue("$error", (object?)batch.Error ?? DBNull.Value);
        cmd.Parameters.AddWithValue("$totalPages", batch.TotalPages);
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

    public async Task<IEnumerable<UploadedImage>> GetImagesByBatchAsync(string batchId)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = "SELECT * FROM UploadedImages WHERE BatchId = $batchId ORDER BY PageIndex";
        cmd.Parameters.AddWithValue("$batchId", batchId);
        using var reader = await cmd.ExecuteReaderAsync();
        var results = new List<UploadedImage>();
        while (await reader.ReadAsync()) results.Add(ReadImage(reader));
        return results;
    }

    public async Task CreateImageAsync(UploadedImage image)
    {
        using var conn = new SqliteConnection(_connectionString);
        await conn.OpenAsync();
        using var cmd = conn.CreateCommand();
        cmd.CommandText = """
            INSERT INTO UploadedImages
                (Id, BatchId, FilePath, PageIndex, ImageId, ImageDeleteHash, ImageUrl, UploadedAt)
            VALUES
                ($id, $batchId, $filePath, $pageIndex, $imageId, $imageDeleteHash, $imageUrl, $uploadedAt)
            """;
        cmd.Parameters.AddWithValue("$id", image.Id);
        cmd.Parameters.AddWithValue("$batchId", image.BatchId);
        cmd.Parameters.AddWithValue("$filePath", image.FilePath);
        cmd.Parameters.AddWithValue("$pageIndex", image.PageIndex);
        cmd.Parameters.AddWithValue("$imageId", image.ImageId);
        cmd.Parameters.AddWithValue("$imageDeleteHash", image.ImageDeleteHash);
        cmd.Parameters.AddWithValue("$imageUrl", image.ImageUrl);
        cmd.Parameters.AddWithValue("$uploadedAt", image.UploadedAt.ToString("O"));
        await cmd.ExecuteNonQueryAsync();
    }

    private static UploadBatch ReadBatch(SqliteDataReader r) => new()
    {
        Id              = r.GetString(r.GetOrdinal("Id")),
        JobId           = r.GetString(r.GetOrdinal("JobId")),
        RunId           = r.GetString(r.GetOrdinal("RunId")),
        SeriesName      = r.GetString(r.GetOrdinal("SeriesName")),
        ChapterTitle    = r.GetString(r.GetOrdinal("ChapterTitle")),
        AlbumId         = r.GetString(r.GetOrdinal("AlbumId")),
        AlbumDeleteHash = r.GetString(r.GetOrdinal("AlbumDeleteHash")),
        AlbumUrl        = r.GetString(r.GetOrdinal("AlbumUrl")),
        Status          = r.GetString(r.GetOrdinal("Status")),
        Error           = r.IsDBNull(r.GetOrdinal("Error")) ? null : r.GetString(r.GetOrdinal("Error")),
        TotalPages      = r.GetInt32(r.GetOrdinal("TotalPages")),
        UploadedPages   = r.GetInt32(r.GetOrdinal("UploadedPages")),
        CreatedAt       = DateTime.Parse(r.GetString(r.GetOrdinal("CreatedAt"))),
        CompletedAt     = r.IsDBNull(r.GetOrdinal("CompletedAt")) ? null : DateTime.Parse(r.GetString(r.GetOrdinal("CompletedAt"))),
    };

    private static UploadedImage ReadImage(SqliteDataReader r) => new()
    {
        Id              = r.GetString(r.GetOrdinal("Id")),
        BatchId         = r.GetString(r.GetOrdinal("BatchId")),
        FilePath        = r.GetString(r.GetOrdinal("FilePath")),
        PageIndex       = r.GetInt32(r.GetOrdinal("PageIndex")),
        ImageId         = r.GetString(r.GetOrdinal("ImageId")),
        ImageDeleteHash = r.GetString(r.GetOrdinal("ImageDeleteHash")),
        ImageUrl        = r.GetString(r.GetOrdinal("ImageUrl")),
        UploadedAt      = DateTime.Parse(r.GetString(r.GetOrdinal("UploadedAt"))),
    };
}
