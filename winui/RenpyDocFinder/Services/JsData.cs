using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace RenpyDocFinder.Services;

/// <summary>
/// 读取电脑版网页端同一套构建产物（data 目录下的 js）。
/// 数据是由 build/core.js 生成的：meta.js 是 JSON.parse("…")，其余是 push([...]) 的 JSON 数组。
/// </summary>
public static class JsData
{
    public static string DataDir => Path.Combine(AppContext.BaseDirectory, "data");
    public static string ImageDir => Path.Combine(AppContext.BaseDirectory, "assets", "docimg");

    private static readonly JsonNodeOptions NodeOptions = new() { PropertyNameCaseInsensitive = false };
    private static readonly JsonDocumentOptions DocOptions = new() { AllowTrailingCommas = true };

    public static JsonNode Meta()
    {
        var text = File.ReadAllText(Path.Combine(DataDir, "meta.js"), Encoding.UTF8);
        var i = text.IndexOf("JSON.parse(", StringComparison.Ordinal);
        if (i < 0) throw new InvalidDataException("meta.js 里找不到 JSON.parse");
        var start = text.IndexOf('"', i);
        var end = text.LastIndexOf('"');
        if (start < 0 || end <= start) throw new InvalidDataException("meta.js 里的 JSON 字符串格式不对");
        var json = UnescapeJsString(text.Substring(start + 1, end - start - 1));
        return JsonNode.Parse(json, NodeOptions, DocOptions) ?? throw new InvalidDataException("meta.js 解析失败");
    }

    /// <summary>索引层分块：zh.chunk.0.js → 每个元素是一页（含 sections / terms）</summary>
    public static JsonArray ReadArray(string fileName)
    {
        var path = Path.Combine(DataDir, fileName);
        var text = File.ReadAllText(path, Encoding.UTF8);
        return ExtractArray(text, fileName);
    }

    /// <summary>正文层分块：zh.pages.0.js → 每个元素是一页（含 html）</summary>
    public static JsonArray ReadPages(string fileName) => ReadArray(fileName);

    public static JsonArray ExtractArray(string text, string name)
    {
        var push = text.IndexOf(".push(", StringComparison.Ordinal);
        var start = push >= 0 ? text.IndexOf('[', push) : text.IndexOf('[');
        var end = text.LastIndexOf(']');
        if (start < 0 || end <= start) throw new InvalidDataException(name + " 里找不到 JSON 数组");
        var json = text.Substring(start, end - start + 1);
        return JsonNode.Parse(json, NodeOptions, DocOptions) as JsonArray
               ?? throw new InvalidDataException(name + " 不是数组");
    }

    public static string? ReadReadmeRaw()
    {
        var path = Path.Combine(DataDir, "readme.js");
        if (!File.Exists(path)) return null;
        return File.ReadAllText(path, Encoding.UTF8);
    }

    /// <summary>JSON.parse("…") 里那层 JS 字符串转义</summary>
    private static string UnescapeJsString(string s)
    {
        var sb = new StringBuilder(s.Length);
        for (var i = 0; i < s.Length; i++)
        {
            var c = s[i];
            if (c != '\\' || i + 1 >= s.Length) { sb.Append(c); continue; }
            var n = s[++i];
            switch (n)
            {
                case 'n': sb.Append('\n'); break;
                case 't': sb.Append('\t'); break;
                case 'r': sb.Append('\r'); break;
                case 'b': sb.Append('\b'); break;
                case 'f': sb.Append('\f'); break;
                case 'u' when i + 4 < s.Length:
                    sb.Append((char)Convert.ToInt32(s.Substring(i + 1, 4), 16));
                    i += 4;
                    break;
                case '"': sb.Append('"'); break;
                case '/': sb.Append('/'); break;
                case '\\': sb.Append('\\'); break;
                default: sb.Append(n); break;
            }
        }
        return sb.ToString();
    }
}
