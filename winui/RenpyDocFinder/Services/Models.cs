using System.Text.Json.Nodes;

namespace RenpyDocFinder.Services;

public sealed class SectionInfo
{
    public string Id = "";
    public string Title = "";
    public string Text = "";
}

public sealed class TermInfo
{
    public string Id = "";
    public string Name = "";
    public string Kind = "api";
    public bool Alias;
}

public sealed class PageInfo
{
    public string Lang = "zh";
    public string Slug = "";
    public string Title = "";
    public string Source = "";
    public List<SectionInfo> Sections = new();
    public List<TermInfo> Terms = new();
    /// <summary>正文 HTML：索引层只有首页内联（homeHtml），其余按需从 pages 分块读取</summary>
    public string? Html;
}

public sealed class NavItem
{
    public string Slug = "";
    public string Title = "";
}

public sealed class NavGroup
{
    public string Caption = "";
    public List<NavItem> Items = new();
    public bool IsExtras;
}

public sealed class LangNav
{
    public List<NavGroup> Groups = new();
    public List<NavItem> Extras = new();
}

public sealed class MetaInfo
{
    public string Generated = "";
    public string ZhVersion = "";
    public string EnVersion = "";
    public int ZhPages;
    public int EnPages;
    public string GiteeApi = "";
    public string EnIndexUrl = "";
    public string EnDocsUrl = "";
    public Dictionary<string, List<string>> Chunks = new();
    public Dictionary<string, LangNav> Nav = new();

    public static MetaInfo From(JsonNode node)
    {
        var m = new MetaInfo();
        m.Generated = (string?)node["generated"] ?? "";
        m.ZhVersion = (string?)node["docZh"]?["version"] ?? "";
        m.EnVersion = (string?)node["docEn"]?["version"] ?? "";
        m.ZhPages = (int?)node["docZh"]?["pages"] ?? 0;
        m.EnPages = (int?)node["docEn"]?["pages"] ?? 0;
        m.GiteeApi = (string?)node["update"]?["giteeApi"] ?? "";
        m.EnIndexUrl = (string?)node["update"]?["enIndexUrl"] ?? "";
        m.EnDocsUrl = (string?)node["update"]?["enDocsUrl"] ?? "";

        if (node["chunks"] is JsonObject chunks)
        {
            foreach (var kv in chunks)
            {
                var list = new List<string>();
                if (kv.Value is JsonArray arr)
                    foreach (var v in arr) if ((string?)v is { } s) list.Add(s);
                m.Chunks[kv.Key] = list;
            }
        }

        if (node["nav"] is JsonObject nav)
        {
            foreach (var kv in nav)
            {
                var ln = new LangNav();
                if (kv.Value?["groups"] is JsonArray groups)
                {
                    foreach (var g in groups)
                    {
                        var ng = new NavGroup { Caption = (string?)g?["caption"] ?? "" };
                        if (g?["items"] is JsonArray items)
                            foreach (var it in items)
                                ng.Items.Add(new NavItem
                                {
                                    Slug = (string?)it?["slug"] ?? "",
                                    Title = (string?)it?["title"] ?? ""
                                });
                        ln.Groups.Add(ng);
                    }
                }
                if (kv.Value?["extras"] is JsonArray extras)
                {
                    foreach (var it in extras)
                        ln.Extras.Add(new NavItem
                        {
                            Slug = (string?)it?["slug"] ?? "",
                            Title = (string?)it?["title"] ?? ""
                        });
                }
                m.Nav[kv.Key] = ln;
            }
        }
        return m;
    }
}
