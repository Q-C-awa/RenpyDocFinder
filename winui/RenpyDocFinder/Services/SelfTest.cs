using System.Text;

namespace RenpyDocFinder.Services;

/// <summary>
/// 自检（命令行加 --selftest 触发）：不开界面也能确认数据加载、搜索、正文渲染三条链路是否正常，
/// 结果写到 exe 同目录的 selftest.txt，方便没有可视环境时验证。
/// </summary>
public static class SelfTest
{
    public static string Run(MainWindow window)
    {
        var sb = new StringBuilder();
        void Line(string s) => sb.AppendLine(s);

        Line("== RenpyDoc Finder 自检 " + DateTime.Now.ToString("s") + " ==");
        var lib = new DocLibrary();
        lib.LoadMeta();
        Line("meta.generated = " + lib.Meta.Generated);
        Line("zh pages = " + lib.Meta.ZhPages + " / en pages = " + lib.Meta.EnPages + " / en version = " + lib.Meta.EnVersion);

        foreach (var lang in new[] { "zh", "en" })
        {
            lib.EnsureIndex(lang);
            var pages = lib.Pages(lang);
            var htmlCount = pages.Count(p => !string.IsNullOrEmpty(lib.HtmlFor(p)));
            Line(lang + " 索引页数 = " + pages.Count + "，能取到正文的页数 = " + htmlCount);

            var sw = System.Diagnostics.Stopwatch.StartNew();
            var idx = SearchEngine.BuildIndex(pages);
            sw.Stop();
            Line(lang + " 建索引: " + idx.Entries.Count + " 条目 / " + idx.Terms.Count + " 词条 / " + sw.ElapsedMilliseconds + " ms");
        }

        var queries = new[] { "label", "气泡", "config.perspective", "screen|text", "layeredimage" };
        foreach (var q in queries)
        {
            var pages = lib.Pages("zh");
            var idx = SearchEngine.BuildIndex(pages);
            var res = SearchEngine.Search(idx, q);
            var secs = res.Pages.Sum(p => p.Secs.Count);
            Line("查询 [" + q + "] 词条 " + res.Terms.Count + " 条 / 章节 " + secs + " 条 / " + res.Milliseconds + " ms");
            foreach (var t in res.Terms.Take(3)) Line("    词条: " + t.Entry.Term.Name + " (" + t.Entry.Kind + ") 分数 " + Math.Round(t.Score, 1));
            foreach (var p in res.Pages.Take(3))
                Line("    页面: " + p.Page.Title + " [" + p.Page.Slug + "] 最佳分 " + Math.Round(p.Best, 1) +
                     " / " + (p.Secs.Count > 0 ? p.Secs[0].Sec.Title : ""));
        }

        /* 正文渲染：把一页 HTML 真的变成 WinUI 控件，数一数块数 */
        var page = lib.Page("zh", "bubble") ?? lib.Pages("zh").First();
        var html = lib.HtmlFor(page) ?? "";
        var ctx = new RenderContext { Lang = "zh" };
        var panel = DocRenderer.Render(html, ctx);
        Line("渲染页 [" + page.Title + "]：" + panel.Children.Count + " 个块，" + ctx.Anchors.Count + " 个锚点，标题 " + ctx.HeadingIds.Count + " 个");
        Line("    前 8 个锚点: " + string.Join(", ", ctx.HeadingIds.Take(8)));

        /* 界面链路：切视图 / 开页面 / 搜索 / 切语言 / 切主题 / 锚点跳转 / 返回 */
        Line("");
        Line("== 界面链路 ==");
        Line("启动后: " + window.DebugState());
        window.DebugOpenPage("bubble");
        Line("打开 bubble 页: " + window.DebugState());
        window.DebugJump("retained-bubbles");
        Line("跳锚点 retained-bubbles: " + window.DebugState());
        window.DebugSearch("label");
        Line("搜索 label: " + window.DebugState());
        window.DebugSearch("config.perspective");
        Line("搜索 config.perspective: " + window.DebugState());
        window.DebugSearch("");
        Line("清空搜索: " + window.DebugState());
        window.DebugOpenPage("bubble");
        window.DebugSwitchLang("en");
        Line("切到英文: " + window.DebugState());
        window.DebugToggleTheme();
        Line("切主题: " + window.DebugState());
        window.DebugSwitchLang("zh");
        window.DebugBack();
        Line("返回: " + window.DebugState());
        window.DebugHome();
        Line("回首页: " + window.DebugState());

        var outPath = Path.Combine(AppContext.BaseDirectory, "selftest.txt");
        File.WriteAllText(outPath, sb.ToString(), new UTF8Encoding(false));
        return outPath;
    }
}
