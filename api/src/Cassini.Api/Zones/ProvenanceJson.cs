using System.Text;
using System.Text.Json;

namespace Cassini.Api.Zones;

/// <summary>Zone provenance: a small JSON object stored as jsonb (compared with jsonb equality, key order ignored).</summary>
public static class ProvenanceJson
{
    public const int MaxBytes = 8 * 1024;

    public static bool TryRead(JsonElement? provenance, out string? json, out string error)
    {
        json = null;
        error = "";
        if (provenance is not { } value || value.ValueKind == JsonValueKind.Null)
            return true;
        if (value.ValueKind != JsonValueKind.Object)
        {
            error = "provenance must be a JSON object.";
            return false;
        }

        var raw = value.GetRawText();
        if (Encoding.UTF8.GetByteCount(raw) > MaxBytes)
        {
            error = $"provenance may have at most {MaxBytes} bytes.";
            return false;
        }

        json = raw;
        return true;
    }

    public static JsonElement? Read(string? stored)
    {
        if (stored is null)
            return null;
        using var doc = JsonDocument.Parse(stored);
        return doc.RootElement.Clone();
    }
}
