using System.Text.Json.Nodes;

namespace RenpyDocFinder.Services;

/// <summary>文档库：加载 meta、索引层分块与正文层分块（正文按需加载）。</summary>
public sealed class DocLibrary
{
    public MetaInfo Meta { get; private set; } = new();
    private readonly Dictionary<string, List<PageInfo>> _pages = new();
    private readonly Dictionary<string, Dictionary<string, PageInfo>> _bySlug = new();
    private readonly Dictionary<string, Dictionary<string, string>> _html = new();
    private bool _metaLoaded;

    public void LoadMeta()
    {
        if (_metaLoaded) return;
        Meta = MetaInfo.From(JsData.Meta());
        _metaLoaded = true;
    }

    public bool HasLang(string lang) => Meta.Chunks.ContainsKey(lang);

    /// <summary>加载某语言的索引层（每页的 sections / terms），正文 HTML 暂不加载。</summary>
    public void EnsureIndex(string lang)
    {
        LoadMeta();
        if (_pages.ContainsKey(lang)) return;

        var list = new List<PageInfo>();
        var slugs = new Dictionary<string, PageInfo>();
        if (Meta.Chunks.TryGetValue(lang, out var files))
        {
            foreach (var name in files)
            {
                var file = Path.GetFileName(name);
                JsonArray arr;
                try { arr = JsData.ReadArray(file); }
                catch (Exception) { continue; }
                foreach (var node in arr)
                {
                    if (node is not JsonObject o) continue;
                    var page = new PageInfo
                    {
                        Lang = lang,
                        Slug = (string?)o["slug"] ?? "",
                        Title = (string?)o["title"] ?? "",
                        Source = (string?)o["source"] ?? "",
                    };
                    if (o["homeHtml"] is JsonNode hh) page.Html = (string?)hh;
                    if (o["sections"] is JsonArray secs)
                        foreach (var s in secs)
                            page.Sections.Add(new SectionInfo
                            {
                                Id = (string?)s?["id"] ?? "",
                                Title = (string?)s?["title"] ?? "",
                                Text = (string?)s?["text"] ?? "",
                            });
                    if (o["terms"] is JsonArray terms)
                        foreach (var t in terms)
                            page.Terms.Add(new TermInfo
                            {
                                Id = (string?)t?["id"] ?? "",
                                Name = (string?)t?["name"] ?? "",
                                Kind = (string?)t?["kind"] ?? "api",
                                Alias = (bool?)t?["alias"] ?? false,
                            });
                    list.Add(page);
                    if (page.Slug.Length > 0) slugs[page.Slug] = page;
                }
            }
        }
        _pages[lang] = list;
        _bySlug[lang] = slugs;
    }

    public List<PageInfo> Pages(string lang)
    {
        EnsureIndex(lang);
        return _pages.TryGetValue(lang, out var l) ? l : new List<PageInfo>();
    }

    public PageInfo? Page(string lang, string slug)
    {
        EnsureIndex(lang);
        return _bySlug.TryGetValue(lang, out var m) && m.TryGetValue(slug, out var p) ? p : null;
    }

    /// <summary>取正文 HTML：索引层只有首页内联，其余从 pages 分块里按 slug 找。</summary>
    public string? HtmlFor(PageInfo page)
    {
        if (!string.IsNullOrEmpty(page.Html)) return page.Html;
        var lang = page.Lang;
        if (!_html.TryGetValue(lang, out var map))
        {
            map = new Dictionary<string, string>();
            var prefix = lang + ".pages.";
            foreach (var f in Directory.EnumerateFiles(JsData.DataDir, prefix + "*.js").OrderBy(x => x))
            {
                JsonArray arr;
                try { arr = JsData.ReadPages(Path.GetFileName(f)); }
                catch (Exception) { continue; }
                foreach (var node in arr)
                {
                    if (node is not JsonObject o) continue;
                    var slug = (string?)o["slug"] ?? "";
                    var html = (string?)o["html"] ?? "";
                    if (slug.Length > 0) map[slug] = html;
                }
            }
            _html[lang] = map;
        }
        return map.TryGetValue(page.Slug, out var h) ? h : null;
    }

    /// <summary>导航里按顺序排好的全部 slug（上一页 / 下一页用）</summary>
    public List<string> FlatSlugs(string lang)
    {
        LoadMeta();
        var outList = new List<string>();
        if (!Meta.Nav.TryGetValue(lang, out var nav)) return outList;
        foreach (var g in nav.Groups)
            foreach (var it in g.Items)
                outList.Add(it.Slug);
        foreach (var it in nav.Extras)
            outList.Add(it.Slug);
        return outList;
    }
}
