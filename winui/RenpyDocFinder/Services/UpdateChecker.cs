using System.Net.Http;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace RenpyDocFinder.Services;

public sealed class UpdateInfo
{
    public bool ZhNewer;
    public string ZhDate = "";
    public string ZhSha = "";
    public string ZhUrl = "";
    public bool EnNewer;
    public string EnVersion = "";
    public string? Error;
    public bool Ok => Error == null;
}

/// <summary>文档更新检测：中文文档看 Gitee 最近提交，英文文档看 renpy.org 的版本号。</summary>
public static class UpdateChecker
{
    private static readonly HttpClient Http = CreateClient();

    private static HttpClient CreateClient()
    {
        var c = new HttpClient { Timeout = TimeSpan.FromSeconds(15) };
        c.DefaultRequestHeaders.UserAgent.ParseAdd("RenPyDoc-Finder/1.0");
        return c;
    }

    public static async Task<UpdateInfo> CheckAsync(MetaInfo meta)
    {
        var info = new UpdateInfo();
        try
        {
            if (!string.IsNullOrEmpty(meta.GiteeApi))
            {
                var json = await Http.GetStringAsync(meta.GiteeApi);
                var arr = JsonNode.Parse(json) as JsonArray;
                var first = arr is { Count: > 0 } ? arr[0] : null;
                info.ZhDate = (string?)first?["commit"]?["date"] ?? "";
                info.ZhSha = (string?)first?["sha"] ?? "";
                info.ZhUrl = "https://gitee.com/kurororo666/Renpydoc-ranslate/commit/" + info.ZhSha;
                if (info.ZhDate.Length > 0 &&
                    DateTime.TryParse(info.ZhDate, out var d) &&
                    DateTime.TryParse(meta.Generated, out var gen) && d > gen)
                    info.ZhNewer = true;
            }
            if (!string.IsNullOrEmpty(meta.EnIndexUrl))
            {
                var html = await Http.GetStringAsync(meta.EnIndexUrl);
                var m = Regex.Match(html, @"Ren['’]Py\s+(\d+(?:\.\d+)+)\s+Documentation");
                if (m.Success)
                {
                    info.EnVersion = m.Groups[1].Value;
                    if (!string.IsNullOrEmpty(meta.EnVersion) && info.EnVersion != meta.EnVersion) info.EnNewer = true;
                }
            }
        }
        catch (Exception ex)
        {
            info.Error = ex.Message;
        }
        return info;
    }
}
