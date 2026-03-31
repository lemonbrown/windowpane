using System.Text.Json;
using System.Text.Json.Serialization;
using Polly;
using Windowpane.App.Engine;

namespace Windowpane.App.Models;

public class Blueprint
{
    [JsonPropertyName("steps")]
    public List<StepDefinition> Steps { get; set; } = new();

    [JsonPropertyName("metadata")]
    public Dictionary<string, string>? Metadata { get; set; }
}

public class StepDefinition
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;
    
    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;
    
    [JsonPropertyName("label")]
    public string? Label { get; set; }
    
    [JsonPropertyName("url")]
    public string? Url { get; set; }
    
    [JsonPropertyName("constants")]
    public Dictionary<string, string>? Constants { get; set; }

    [JsonPropertyName("fields")]
    public Dictionary<string, FieldExtraction>? Fields { get; set; }

    [JsonPropertyName("from")]
    public FromDefinition? From { get; set; }

    [JsonPropertyName("sampleUrl")]
    public string? SampleUrl { get; set; }

    [JsonExtensionData]
    public Dictionary<string, JsonElement>? Config { get; set; }
}

public class FromDefinition
{
    [JsonPropertyName("step")]
    public string Step { get; set; } = string.Empty;
    
    [JsonPropertyName("list")]
    public string List { get; set; } = string.Empty;
    
    [JsonPropertyName("urlField")]
    public string UrlField { get; set; } = string.Empty;
}

public class FieldExtraction
{
    [JsonPropertyName("selector")]
    public string Selector { get; set; } = string.Empty;

    [JsonPropertyName("type")]
    public string? Type { get; set; }

    [JsonPropertyName("extract")]
    public string? Extract { get; set; }

    [JsonPropertyName("attribute")]
    public string? Attribute { get; set; }

    [JsonPropertyName("fields")]
    public Dictionary<string, FieldExtraction>? Fields { get; set; }

    [JsonPropertyName("parse")]
    public ParseFunction? Parse { get; set; }

    [JsonPropertyName("transforms")]
    public List<ListTransform>? Transforms { get; set; }

    /// <summary>
    /// For extract: "scriptJson" — the JS function name whose first argument to parse as JSON.
    /// e.g. "ts_reader.run"
    /// </summary>
    [JsonPropertyName("scriptJsonFn")]
    public string? ScriptJsonFn { get; set; }

    /// <summary>
    /// For extract: "scriptJson" — dot-notation path into the parsed JSON object.
    /// e.g. "sources.0.images" to reach ts_reader sources[0].images array.
    /// </summary>
    [JsonPropertyName("scriptJsonPath")]
    public string? ScriptJsonPath { get; set; }
}

public class ParseFunction
{
    [JsonPropertyName("fn")]
    public string Fn { get; set; } = string.Empty;

    [JsonPropertyName("pattern")]
    public string? Pattern { get; set; }

    [JsonPropertyName("group")]
    public int? Group { get; set; }

    [JsonPropertyName("format")]
    public string? Format { get; set; }
}

public class ListTransform
{
    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    [JsonPropertyName("n")]
    public int? N { get; set; }

    [JsonPropertyName("by")]
    public string? By { get; set; }

    [JsonPropertyName("direction")]
    public string? Direction { get; set; }

    [JsonPropertyName("trackBy")]
    public string? TrackBy { get; set; }
}

public class ActionDefinition
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("type")]
    public string Type { get; set; } = string.Empty;

    [JsonPropertyName("label")]
    public string? Label { get; set; }

    [JsonExtensionData]
    public Dictionary<string, JsonElement>? Config { get; set; }
}

public class CircuitBreakerOptions
{
    [JsonPropertyName("enabled")]
    public bool Enabled { get; set; } = false;

    /// <summary>Number of recent requests to evaluate the failure rate over.</summary>
    [JsonPropertyName("samplingWindow")]
    public int SamplingWindow { get; set; } = 10;

    /// <summary>Percentage of failures (0–100) required to trip the breaker.</summary>
    [JsonPropertyName("failureThreshold")]
    public int FailureThreshold { get; set; } = 50;

    /// <summary>Seconds to keep the circuit open before allowing a probe request.</summary>
    [JsonPropertyName("breakDuration")]
    public int BreakDuration { get; set; } = 30;
}

public class PolicyOptions
{
    /// <summary>Per-attempt timeout in seconds. Applied per retry, not to the total duration.</summary>
    [JsonPropertyName("timeoutSeconds")]
    public int TimeoutSeconds { get; set; } = 10;

    /// <summary>Max retry attempts. 0 = disabled. Retries on timeout, 429, 5xx only.</summary>
    [JsonPropertyName("maxRetries")]
    public int MaxRetries { get; set; } = 3;

    /// <summary>When true, reads the Retry-After header on 429 responses and waits that long.</summary>
    [JsonPropertyName("honorRetryAfter")]
    public bool HonorRetryAfter { get; set; } = true;

    [JsonPropertyName("circuitBreaker")]
    public CircuitBreakerOptions CircuitBreaker { get; set; } = new();
}

public class DedupOptions
{
    /// <summary>Skip URLs already visited within this run.</summary>
    [JsonPropertyName("inRun")]
    public bool InRun { get; set; } = false;

    /// <summary>Skip URLs scraped in previous runs (requires a saved job — uses DB seen-state).</summary>
    [JsonPropertyName("crossRun")]
    public bool CrossRun { get; set; } = false;
}

public class RunOptions
{
    [JsonPropertyName("concurrency")]
    public Dictionary<string, int> Concurrency { get; set; } = new();

    /// <summary>Base delay in milliseconds between requests, per step/action.</summary>
    [JsonPropertyName("delay")]
    public Dictionary<string, int> Delay { get; set; } = new();

    /// <summary>Jitter percentage (0–100) applied ± to the base delay, per step/action.</summary>
    [JsonPropertyName("jitter")]
    public Dictionary<string, int> Jitter { get; set; } = new();

    /// <summary>Whether adaptive concurrency is enabled per step.</summary>
    [JsonPropertyName("adaptive")]
    public Dictionary<string, bool> Adaptive { get; set; } = new();

    [JsonPropertyName("policy")]
    public PolicyOptions Policy { get; set; } = new();

    [JsonPropertyName("dedup")]
    public DedupOptions Dedup { get; set; } = new();

    public int GetConcurrency(string stepId) =>
        Concurrency.TryGetValue(stepId, out var n) ? Math.Max(1, n) : 1;

    public int GetDelay(string stepId) =>
        Delay.TryGetValue(stepId, out var n) ? Math.Max(0, n) : 0;

    public int GetJitter(string stepId) =>
        Jitter.TryGetValue(stepId, out var n) ? Math.Clamp(n, 0, 100) : 0;

    public bool GetAdaptive(string stepId) =>
        Adaptive.TryGetValue(stepId, out var v) && v;
}

public class PipelineContext
{
    public HttpClient HttpClient { get; }

    /// <summary>Set by PipelineJob when executing a saved job. Null for on-demand runs.</summary>
    public string? JobId { get; set; }
    /// <summary>Set by PipelineJob for each run. Null for on-demand runs.</summary>
    public string? RunId { get; set; }

    public IAsyncEnumerable<ExecutionItem> Items { get; set; }

    public Dictionary<string, object> State { get; } = new();

    public IEnumerable<IExecutionObserver> Observers { get; }

    public RunOptions RunOptions { get; set; } = new();

    /// <summary>Polly resilience pipeline built from <see cref="RunOptions.Policy"/>.</summary>
    public ResiliencePipeline<HttpResponseMessage> ResiliencePipeline { get; set; } =
        ResiliencePipeline<HttpResponseMessage>.Empty;

    /// <summary>Per-step adaptive concurrency controllers, keyed by step/action ID.</summary>
    public Dictionary<string, AdaptiveConcurrencyController> AdaptiveControllers { get; } = new();

    /// <summary>Serializes observer writes so concurrent parallel tasks don't interleave NDJSON output.</summary>
    public SemaphoreSlim ObserverLock { get; } = new(1, 1);

    public PipelineContext(HttpClient httpClient, IEnumerable<IExecutionObserver> observers)
    {
        HttpClient = httpClient;
        Observers = observers;
        Items = AsyncEnumerable.Empty<ExecutionItem>();
    }
}

public class ExecutionItem
{
    public string Url { get; set; } = string.Empty;
    public string Html { get; set; } = string.Empty;
    public Dictionary<string, object> Fields { get; set; } = new();
}

public class SharedPipeline
{
    [JsonPropertyName("id")]
    public string Id { get; set; } = string.Empty;

    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("description")]
    public string Description { get; set; } = string.Empty;

    [JsonPropertyName("tags")]
    public List<string> Tags { get; set; } = new();

    [JsonPropertyName("author")]
    public string Author { get; set; } = "anonymous";

    [JsonPropertyName("blueprintJson")]
    public string BlueprintJson { get; set; } = string.Empty;

    [JsonPropertyName("publishedAt")]
    public DateTime PublishedAt { get; set; }

    /// <summary>Bumped whenever anyone votes — acts as "last verified" signal.</summary>
    [JsonPropertyName("updatedAt")]
    public DateTime UpdatedAt { get; set; }

    [JsonPropertyName("downloads")]
    public int Downloads { get; set; }

    /// <summary>Raw thumbs-up count (all time).</summary>
    [JsonPropertyName("upvotes")]
    public int Upvotes { get; set; }

    /// <summary>Raw thumbs-down count (all time).</summary>
    [JsonPropertyName("downvotes")]
    public int Downvotes { get; set; }

    /// <summary>Decay-weighted score. Votes lose half their weight every 30 days.</summary>
    [JsonPropertyName("score")]
    public double Score { get; set; }
}

public class VoteRequest
{
    /// <summary>+1 = upvote, -1 = downvote, 0 = remove vote.</summary>
    [JsonPropertyName("vote")]
    public int Vote { get; set; }

    /// <summary>Stable random token stored in browser localStorage to identify the voter.</summary>
    [JsonPropertyName("voterToken")]
    public string VoterToken { get; set; } = string.Empty;
}

public class PublishPipelineRequest
{
    [JsonPropertyName("name")]
    public string Name { get; set; } = string.Empty;

    [JsonPropertyName("description")]
    public string Description { get; set; } = string.Empty;

    [JsonPropertyName("tags")]
    public List<string> Tags { get; set; } = new();

    [JsonPropertyName("author")]
    public string Author { get; set; } = "anonymous";

    [JsonPropertyName("blueprintJson")]
    public string BlueprintJson { get; set; } = string.Empty;
}
