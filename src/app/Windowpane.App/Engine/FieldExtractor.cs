using System.Text.Json;
using System.Text.RegularExpressions;
using HtmlAgilityPack;
using Fizzler.Systems.HtmlAgilityPack;
using Windowpane.App.Models;

namespace Windowpane.App.Engine;

public static class FieldExtractor
{
    public static Dictionary<string, object> Extract(
        HtmlNode rootNode,
        Dictionary<string, FieldExtraction>? fields,
        Dictionary<string, object>? state = null,
        string? baseUrl = null)
    {
        var result = new Dictionary<string, object>();
        if (fields == null) return result;

        foreach (var kvp in fields)
        {
            var fieldName = kvp.Key;
            var def = kvp.Value;

            if (def.Type == "list")
            {
                var listResult = new List<Dictionary<string, object>>();

                var nodeList = string.IsNullOrEmpty(def.Selector)
                    ? (IEnumerable<HtmlNode>)new[] { rootNode }
                    : rootNode.QuerySelectorAll(def.Selector).ToList();

                // ── JS-hydration fallback ──────────────────────────────────
                // When a CSS selector returned nothing and the blueprint was
                // asking for a plain attr/text extraction, try to satisfy it
                // by mining embedded <script> JSON blobs instead.
                var nodeArr = nodeList is List<HtmlNode> l ? l : nodeList.ToList();
                if (nodeArr.Count == 0
                    && !string.IsNullOrEmpty(def.Selector)       // don't fallback on rootNode
                    && !string.Equals(def.Extract, "scriptJson", StringComparison.OrdinalIgnoreCase)
                    && (def.Fields == null || def.Fields.Count == 0))
                {
                    var fallback = TryJsHydrationFallback(rootNode, def.Extract, def.Attribute);
                    foreach (var item in fallback)
                    {
                        var key = !string.IsNullOrEmpty(def.Attribute) ? def.Attribute : "value";
                        listResult.Add(new Dictionary<string, object> { { key, item } });
                    }
                }

                foreach (var node in nodeArr)
                {
                    if (def.Fields != null && def.Fields.Count > 0)
                    {
                        listResult.Add(Extract(node, def.Fields, state, baseUrl));
                    }
                    else if (string.Equals(def.Extract, "scriptJson", StringComparison.OrdinalIgnoreCase))
                    {
                        // Explicit scriptJson extract (manual blueprint use)
                        var items = ExtractScriptJsonArray(node, def.ScriptJsonFn, def.ScriptJsonPath);
                        foreach (var item in items)
                            listResult.Add(new Dictionary<string, object> { { "value", item } });
                    }
                    else if (!string.IsNullOrEmpty(def.Extract))
                    {
                        var val = ExtractValue(node, def.Extract, def.Attribute, baseUrl);
                        if (val != null)
                        {
                            var key = !string.IsNullOrEmpty(def.Attribute) ? def.Attribute : "value";
                            listResult.Add(new Dictionary<string, object> { { key, val } });
                        }
                    }
                    else
                    {
                        var val = node.InnerText?.Trim();
                        if (!string.IsNullOrEmpty(val))
                            listResult.Add(new Dictionary<string, object> { { "value", val } });
                    }
                }

                result[fieldName] = ApplyTransforms(listResult, def.Transforms, def.Fields, fieldName, state);
            }
            else
            {
                var node = string.IsNullOrEmpty(def.Selector)
                    ? rootNode
                    : rootNode.QuerySelector(def.Selector);

                if (node != null)
                {
                    var val = ExtractValue(node, def.Extract ?? "text", def.Attribute, baseUrl);
                    if (val != null)
                    {
                        result[fieldName] = def.Parse != null
                            ? (object)ApplyParseFunction(val, def.Parse)
                            : val;
                    }
                }
                else if (!string.IsNullOrEmpty(def.Selector))
                {
                    // Node not in static HTML — try JS-hydration fallback.
                    // If the fallback yields values, promote to a list automatically
                    // (same shape as the list branch: array of { key: value } dicts).
                    var fallback = TryJsHydrationFallback(rootNode, def.Extract, def.Attribute).ToList();
                    if (fallback.Count == 1)
                    {
                        // Single hit — keep it scalar
                        result[fieldName] = fallback[0];
                    }
                    else if (fallback.Count > 1)
                    {
                        var key = !string.IsNullOrEmpty(def.Attribute) ? def.Attribute : "value";
                        result[fieldName] = fallback
                            .Select(v => new Dictionary<string, object> { { key, v } })
                            .ToList();
                    }
                }
            }
        }

        return result;
    }

    // ── Transforms ─────────────────────────────────────────────────────────

    private static List<Dictionary<string, object>> ApplyTransforms(
        List<Dictionary<string, object>> items,
        List<ListTransform>? transforms,
        Dictionary<string, FieldExtraction>? subFields,
        string fieldName,
        Dictionary<string, object>? state)
    {
        if (transforms == null || transforms.Count == 0) return items;

        var result = items;
        foreach (var transform in transforms)
        {
            result = transform.Type switch
            {
                "limit"        => transform.N.HasValue ? result.Take(transform.N.Value).ToList() : result,
                "limitFromEnd" => transform.N.HasValue ? result.TakeLast(transform.N.Value).ToList() : result,
                "sort"         => ApplySort(result, transform, subFields),
                "novelOnly"    => ApplyNovelOnly(result, transform, fieldName, state),
                _              => result,
            };
        }
        return result;
    }

    private static List<Dictionary<string, object>> ApplySort(
        List<Dictionary<string, object>> items,
        ListTransform transform,
        Dictionary<string, FieldExtraction>? subFields)
    {
        var byField = transform.By;
        var descending = string.Equals(transform.Direction, "desc", StringComparison.OrdinalIgnoreCase);

        ParseFunction? parseFunc = null;
        if (!string.IsNullOrEmpty(byField) && subFields != null && subFields.TryGetValue(byField, out var subDef))
            parseFunc = subDef.Parse;

        if (descending)
            return items.OrderByDescending(item => GetSortKey(item, byField, parseFunc)).ToList();

        return items.OrderBy(item => GetSortKey(item, byField, parseFunc)).ToList();
    }

    private static IComparable GetSortKey(
        Dictionary<string, object> item,
        string? byField,
        ParseFunction? parseFunc)
    {
        string? rawValue = null;

        if (!string.IsNullOrEmpty(byField) && item.TryGetValue(byField, out var fieldVal))
            rawValue = fieldVal?.ToString();
        else if (item.TryGetValue("value", out var val))
            rawValue = val?.ToString();

        if (rawValue == null) return string.Empty;

        return parseFunc != null
            ? ApplyParseFunction(rawValue, parseFunc)
            : (IComparable)rawValue;
    }

    private static List<Dictionary<string, object>> ApplyNovelOnly(
        List<Dictionary<string, object>> items,
        ListTransform transform,
        string fieldName,
        Dictionary<string, object>? state)
    {
        if (state == null || string.IsNullOrEmpty(transform.TrackBy)) return items;

        var stateKey = $"{fieldName}.seen";
        if (!state.TryGetValue(stateKey, out var seenObj) || seenObj is not HashSet<string> seen)
        {
            seen = new HashSet<string>();
            state[stateKey] = seen;
        }

        return items.Where(item =>
        {
            if (!item.TryGetValue(transform.TrackBy!, out var trackVal)) return true;
            var key = trackVal?.ToString() ?? string.Empty;
            return seen.Add(key); // false = already seen
        }).ToList();
    }

    // ── Parse functions ─────────────────────────────────────────────────────

    private static IComparable ApplyParseFunction(string value, ParseFunction parse) =>
        parse.Fn switch
        {
            "extractNumber" => ExtractNumber(value),
            "regex"         => ApplyRegex(value, parse.Pattern, parse.Group ?? 1),
            "parseDate"     => ParseDate(value),
            _               => (IComparable)value,
        };

    private static double ExtractNumber(string value)
    {
        var match = Regex.Match(value, @"\d+(?:\.\d+)?");
        return match.Success && double.TryParse(match.Value, System.Globalization.NumberStyles.Any,
            System.Globalization.CultureInfo.InvariantCulture, out var d) ? d : 0;
    }

    private static string ApplyRegex(string value, string? pattern, int group)
    {
        if (string.IsNullOrEmpty(pattern)) return value;
        var match = Regex.Match(value, pattern);
        return match.Success && match.Groups.Count > group ? match.Groups[group].Value : value;
    }

    private static long ParseDate(string value) =>
        DateTime.TryParse(value, out var dt) ? dt.Ticks : 0;

    // ── Value extraction ────────────────────────────────────────────────────

    private static string? ExtractValue(HtmlNode node, string extract, string? attribute, string? baseUrl)
    {
        var val = extract.ToLowerInvariant() switch
        {
            "attr" => string.IsNullOrEmpty(attribute) ? null : node.GetAttributeValue(attribute, ""),
            "html" => node.InnerHtml,
            _      => node.InnerText?.Trim(),
        };

        if (val != null && extract.Equals("attr", StringComparison.OrdinalIgnoreCase))
        {
            if (attribute?.Equals("href", StringComparison.OrdinalIgnoreCase) == true ||
                attribute?.Equals("src", StringComparison.OrdinalIgnoreCase) == true)
            {
                if (!string.IsNullOrEmpty(baseUrl) && Uri.TryCreate(baseUrl, UriKind.Absolute, out var baseUri))
                {
                    if (Uri.TryCreate(baseUri, val, out var resolved))
                    {
                        return resolved.ToString();
                    }
                }
            }
        }

        return val;
    }

    // ── Lazy-image normalization ────────────────────────────────────────────

    /// <summary>
    /// Rewrites lazy-load image attributes to their canonical counterparts so
    /// extraction works regardless of whether images are eagerly or lazily loaded.
    /// Mirrors the normalizeLazyImages() function in the Node.js server.
    /// </summary>
    public static void NormalizeLazyImages(HtmlNode rootNode)
    {
        foreach (var attr in new[] { "data-src", "data-litespeed-src", "data-lazy-src" })
        {
            foreach (var img in rootNode.QuerySelectorAll($"img[{attr}]"))
            {
                var real = img.GetAttributeValue(attr, "");
                if (!string.IsNullOrEmpty(real))
                {
                    img.SetAttributeValue("src", real);
                    img.Attributes.Remove(attr);
                }
            }
        }
        foreach (var el in rootNode.QuerySelectorAll("img[data-srcset],source[data-srcset]"))
        {
            var real = el.GetAttributeValue("data-srcset", "");
            if (!string.IsNullOrEmpty(real))
            {
                el.SetAttributeValue("srcset", real);
                el.Attributes.Remove("data-srcset");
            }
        }
    }

    // ── JS-hydration fallback registry ────────────────────────────────────

    private record JsHydrationPattern(
        string ScriptRegex,
        string ScriptJsonFn,
        string ScriptJsonPath,
        string? ExtractHint,
        string? AttributeHint);

    private static readonly IReadOnlyList<JsHydrationPattern> JsPatterns = new[]
    {
        // Madara theme / ts-reader: injects chapter images via
        //   ts_reader.run({ sources: [{ images: ["url", ...] }] })
        new JsHydrationPattern(
            ScriptRegex:    @"ts_reader\.run\s*\(",
            ScriptJsonFn:   "ts_reader.run",
            ScriptJsonPath: "sources.0.images",
            ExtractHint:    "attr",
            AttributeHint:  "src"),
    };

    /// <summary>
    /// Scans &lt;script&gt; tags in the document against every registered JS
    /// hydration pattern and returns the first matching list of strings,
    /// or an empty enumerable when nothing matches.
    /// </summary>
    private static IEnumerable<string> TryJsHydrationFallback(
        HtmlNode rootNode,
        string? extract,
        string? attribute)
    {
        foreach (var pattern in JsPatterns)
        {
            if (pattern.ExtractHint != null &&
                !string.Equals(extract, pattern.ExtractHint, StringComparison.OrdinalIgnoreCase))
                continue;

            if (pattern.AttributeHint != null &&
                !string.Equals(attribute, pattern.AttributeHint, StringComparison.OrdinalIgnoreCase))
                continue;

            foreach (var script in rootNode.QuerySelectorAll("script"))
            {
                if (!Regex.IsMatch(script.InnerText ?? string.Empty, pattern.ScriptRegex))
                    continue;

                var items = ExtractScriptJsonArray(script, pattern.ScriptJsonFn, pattern.ScriptJsonPath).ToList();
                if (items.Count > 0) return items;
            }
        }

        return Enumerable.Empty<string>();
    }

    // ── scriptJson extraction ───────────────────────────────────────────────

    /// <summary>
    /// Finds the JSON argument of a JS function call inside a script node,
    /// traverses the dot-notation <paramref name="path"/>, and returns the
    /// resulting strings.  If the path resolves to a JSON array every element
    /// is returned; if it resolves to a scalar the single value is returned.
    /// </summary>
    private static IEnumerable<string> ExtractScriptJsonArray(
        HtmlNode scriptNode,
        string? fnName,
        string? path)
    {
        var text = scriptNode.InnerText;
        if (string.IsNullOrWhiteSpace(text)) yield break;

        // Build pattern:  fnName(   or   (  when fnName is omitted
        var prefix = string.IsNullOrWhiteSpace(fnName)
            ? @"\("
            : Regex.Escape(fnName) + @"\s*\(";

        // Match the outermost balanced { ... } that immediately follows the call
        var startMatch = Regex.Match(text, prefix);
        if (!startMatch.Success) yield break;

        var jsonStart = text.IndexOf('{', startMatch.Index + startMatch.Length - 1);
        if (jsonStart < 0) yield break;

        var json = ExtractBalancedBraces(text, jsonStart);
        if (json == null) yield break;

        JsonDocument doc;
        try { doc = JsonDocument.Parse(json); }
        catch { yield break; }

        using (doc)
        {
            var element = doc.RootElement;

            if (!string.IsNullOrWhiteSpace(path))
            {
                foreach (var segment in path.Split('.'))
                {
                    if (element.ValueKind == JsonValueKind.Array &&
                        int.TryParse(segment, out var idx))
                    {
                        if (idx >= element.GetArrayLength()) yield break;
                        element = element[idx];
                    }
                    else if (element.ValueKind == JsonValueKind.Object)
                    {
                        if (!element.TryGetProperty(segment, out element)) yield break;
                    }
                    else
                    {
                        yield break;
                    }
                }
            }

            if (element.ValueKind == JsonValueKind.Array)
            {
                foreach (var item in element.EnumerateArray())
                {
                    var s = item.ValueKind == JsonValueKind.String
                        ? item.GetString()
                        : item.GetRawText().Trim('"');
                    if (!string.IsNullOrEmpty(s)) yield return s;
                }
            }
            else if (element.ValueKind == JsonValueKind.String)
            {
                var s = element.GetString();
                if (!string.IsNullOrEmpty(s)) yield return s;
            }
        }
    }

    /// <summary>
    /// Returns the JSON object starting at <paramref name="start"/> by counting
    /// brace depth, handling string literals to avoid false positives.
    /// </summary>
    private static string? ExtractBalancedBraces(string text, int start)
    {
        int depth = 0;
        bool inString = false;
        bool escape = false;

        for (int i = start; i < text.Length; i++)
        {
            char c = text[i];

            if (escape) { escape = false; continue; }
            if (c == '\\' && inString) { escape = true; continue; }
            if (c == '"') { inString = !inString; continue; }
            if (inString) continue;

            if (c == '{') depth++;
            else if (c == '}')
            {
                depth--;
                if (depth == 0) return text.Substring(start, i - start + 1);
            }
        }
        return null;
    }
}
