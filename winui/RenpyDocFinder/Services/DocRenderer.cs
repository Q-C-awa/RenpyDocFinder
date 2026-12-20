using AngleSharp.Dom;
using AngleSharp.Html.Parser;
using HorizontalAlignment = Microsoft.UI.Xaml.HorizontalAlignment;
using VerticalAlignment = Microsoft.UI.Xaml.VerticalAlignment;
using FontStyle = Windows.UI.Text.FontStyle;
using Microsoft.UI.Text;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Imaging;
using Windows.ApplicationModel.DataTransfer;

namespace RenpyDocFinder.Services;

public sealed class RenderContext
{
    public string Lang = "zh";
    /// <summary>站内跳转（slug + anchor）</summary>
    public Action<string, string?> OnNavigate = (_, _) => { };
    public Action<string> OnOpenExternal = _ => { };
    public Action<string> OnCopy = _ => { };
    /// <summary>标题 / 锚点 id → 元素，供目录跳转与定位高亮用</summary>
    public Dictionary<string, FrameworkElement> Anchors = new();
    /// <summary>定位高亮用的覆盖层（JumpToAnchor 播淡入淡出）</summary>
    public Dictionary<string, FrameworkElement> Flash = new();
    public List<string> HeadingIds = new();
}

/// <summary>
/// 把文档正文的 HTML 用真 WinUI 控件渲染出来（不套 WebView）。
/// 块级：标题 TextBlock、段落 RichTextBlock、代码块（Border + RichTextBlock + 复制按钮）、
/// 列表（带项目符号的 StackPanel）、表格（Grid）、提示块（InfoBar）、插图（Image + 说明）。
/// </summary>
public static class DocRenderer
{
    private const double Indent = 18;

    public static StackPanel Render(string html, RenderContext ctx)
    {
        var doc = new HtmlParser().ParseDocument(html);
        var root = new StackPanel { Orientation = Orientation.Vertical };
        var body = doc.Body;
        if (body == null) return root;
        foreach (var el in body.Children) AddBlock(root, el, ctx, 0);
        return root;
    }

    private static void AddBlock(Panel host, IElement el, RenderContext ctx, double indent)
    {
        var tag = el.TagName.ToLowerInvariant();
        var cls = (el.ClassName ?? "").ToLowerInvariant();
        FrameworkElement? fe;
        switch (tag)
        {
            case "h1": case "h2": case "h3": case "h4": case "h5": case "h6":
                fe = MakeHeading(el, ctx);
                break;
            case "p":
                fe = MakeParagraph(el, ctx);
                break;
            case "pre":
                fe = MakeCodeBlock(el, ctx);
                break;
            case "ul": case "ol":
                fe = MakeList(el, ctx, indent);
                break;
            case "table":
                fe = MakeTable(el, ctx);
                break;
            case "figure":
                fe = MakeFigure(el, ctx);
                break;
            case "img":
                fe = MakeImage(el, ctx);
                break;
            case "hr":
                fe = new Border { Height = 1, Background = NativeTheme.TableBorder, Margin = new Thickness(0, 12, 0, 12) };
                break;
            case "blockquote":
                fe = MakeQuote(el, ctx, indent);
                break;
            case "dl":
                fe = MakeDefinitionList(el, ctx);
                break;
            case "div":
            case "section":
            case "span":
                if (cls.Contains("admonition")) { fe = MakeAdmonition(el, ctx); break; }
                if (cls.Contains("admonition-title")) { fe = MakeParagraph(el, ctx); break; }
                if (cls.Contains("line-block") || cls.Contains("doc-figure")) { fe = MakeContainer(el, ctx, indent); break; }
                fe = MakeContainer(el, ctx, indent);
                break;
            case "script": case "style":
                return;
            case "a":
                /* 空锚点：<a class="rpd-anchor" id="xxx"></a>，登记一下好跳转 */
                var aid = el.GetAttribute("id");
                if (!string.IsNullOrEmpty(aid) && string.IsNullOrWhiteSpace(el.TextContent))
                {
                    var anchor = new Border { Height = 1, Opacity = 0 };
                    ctx.Anchors[aid] = anchor;
                    host.Children.Add(anchor);
                    return;
                }
                fe = MakeParagraph(el, ctx);
                break;
            default:
                fe = MakeParagraph(el, ctx);
                break;
        }
        if (fe == null) return;
        if (fe is FrameworkElement f && f.Parent == null) host.Children.Add(f);
    }

    private static StackPanel MakeContainer(IElement el, RenderContext ctx, double indent)
    {
        var panel = new StackPanel { Orientation = Orientation.Vertical };
        var id = el.GetAttribute("id");
        if (!string.IsNullOrEmpty(id)) ctx.Anchors[id] = panel;
        foreach (var c in el.Children) AddBlock(panel, c, ctx, indent);
        if (panel.Children.Count == 0)
        {
            var txt = el.TextContent.Trim();
            if (txt.Length > 0) panel.Children.Add(MakeParagraph(el, ctx));
        }
        return panel;
    }

    private static FrameworkElement MakeHeading(IElement el, RenderContext ctx)
    {
        var level = el.TagName[1] - '0';
        var id = el.GetAttribute("id") ?? "";
        var tb = new TextBlock
        {
            Text = el.TextContent.Trim(),
            TextWrapping = TextWrapping.Wrap,
            FontFamily = new FontFamily("Segoe UI Variable Display, Segoe UI, Microsoft YaHei UI"),
            FontWeight = FontWeights.SemiBold,
            FontSize = level <= 1 ? 26 : level == 2 ? 21 : level == 3 ? 17 : 15.5,
            Foreground = NativeTheme.Text,
            Margin = new Thickness(0, level <= 1 ? 8 : 14, 0, 6),
            IsTextSelectionEnabled = true,
        };
        var overlay = new Border
        {
            Background = NativeTheme.AccentSoft,
            CornerRadius = new CornerRadius(4),
            Opacity = 0,
            Margin = new Thickness(-8, -2, -8, -2),
        };
        var grid = new Grid();
        grid.Children.Add(overlay);
        grid.Children.Add(tb);
        if (!string.IsNullOrEmpty(id))
        {
            ctx.Anchors[id] = grid;
            ctx.Flash[id] = overlay;
            if (!ctx.HeadingIds.Contains(id)) ctx.HeadingIds.Add(id);
        }
        return grid;
    }

    private static RichTextBlock MakeParagraph(IElement el, RenderContext ctx)
    {
        var rtb = new RichTextBlock
        {
            TextWrapping = TextWrapping.Wrap,
            FontFamily = new FontFamily("Segoe UI Variable Text, Segoe UI, Microsoft YaHei UI"),
            FontSize = 15,
            LineHeight = 26,
            Foreground = NativeTheme.Text,
            IsTextSelectionEnabled = true,
            Margin = new Thickness(0, 0, 0, 12),
        };
        var para = new Paragraph();
        AddInlines(para.Inlines, el, ctx, false, false, false);
        if (para.Inlines.Count == 0) para.Inlines.Add(new Run { Text = el.TextContent.Trim() });
        rtb.Blocks.Add(para);
        return rtb;
    }

    /// <summary>递归把行内节点（文本 / 粗体 / 斜体 / 行内代码 / 链接）塞进一个段落</summary>
    private static void AddInlines(InlineCollection target, IElement el, RenderContext ctx, bool bold, bool italic, bool code)
    {
        foreach (var node in el.ChildNodes)
        {
            if (node is IText t)
            {
                var text = t.Data;
                if (string.IsNullOrEmpty(text)) continue;
                var run = new Run { Text = text };
                if (bold) run.FontWeight = FontWeights.SemiBold;
                if (italic) run.FontStyle = Windows.UI.Text.FontStyle.Italic;
                if (code)
                {
                    run.FontFamily = new FontFamily("Cascadia Mono, Consolas, Courier New");
                    run.Foreground = NativeTheme.InlineCodeFg;
                }
                target.Add(run);
                continue;
            }
            if (node is not IElement e) continue;
            var tag = e.TagName.ToLowerInvariant();
            switch (tag)
            {
                case "br":
                    target.Add(new LineBreak());
                    break;
                case "code": case "kbd": case "tt": case "samp":
                    AddInlines(target, e, ctx, bold, italic, true);
                    break;
                case "strong": case "b":
                    AddInlines(target, e, ctx, true, italic, code);
                    break;
                case "em": case "i": case "cite":
                    AddInlines(target, e, ctx, bold, true, code);
                    break;
                case "mark":
                {
                    var run = new Run { Text = e.TextContent };
                    run.Foreground = NativeTheme.CodeFg;
                    target.Add(run);
                    break;
                }
                case "a":
                {
                    var href = e.GetAttribute("href");
                    if (string.IsNullOrEmpty(href))
                    {
                        AddInlines(target, e, ctx, bold, italic, code);
                        break;
                    }
                    var link = new Hyperlink();
                    link.Foreground = NativeTheme.AccentText;
                    link.UnderlineStyle = UnderlineStyle.None;
                    var label = string.IsNullOrWhiteSpace(e.TextContent) ? href : e.TextContent;
                    link.Inlines.Add(new Run { Text = label });
                    link.Click += (_, _) => DispatchLink(href, ctx);
                    target.Add(link);
                    break;
                }
                case "sup": case "sub": case "span": case "abbr": case "small":
                    AddInlines(target, e, ctx, bold, italic, code);
                    break;
                default:
                    AddInlines(target, e, ctx, bold, italic, code);
                    break;
            }
        }
    }

    private static void DispatchLink(string href, RenderContext ctx)
    {
        if (href.StartsWith("#", StringComparison.Ordinal))
        {
            ctx.OnNavigate("", href.Substring(1));
            return;
        }
        if (href.StartsWith("PAGE:", StringComparison.Ordinal))
        {
            var target = href.Substring(5);
            var m = System.Text.RegularExpressions.Regex.Match(target, "^(.*)<([^<>]+)>$");
            if (m.Success) target = m.Groups[2].Value;
            string? anchor = null;
            var hash = target.IndexOf('#');
            if (hash >= 0)
            {
                anchor = target.Substring(hash + 1);
                target = target.Substring(0, hash);
            }
            ctx.OnNavigate(target, anchor);
            return;
        }
        if (href.StartsWith("http://", StringComparison.OrdinalIgnoreCase) ||
            href.StartsWith("https://", StringComparison.OrdinalIgnoreCase) ||
            href.StartsWith("mailto:", StringComparison.OrdinalIgnoreCase))
        {
            ctx.OnOpenExternal(href);
            return;
        }
        var mm = System.Text.RegularExpressions.Regex.Match(href, "^([^#]*?)(?:#(.*))?$");
        var slug = mm.Groups[1].Value.Replace(".html", "").TrimStart('.', '/');
        var anchor2 = mm.Groups[2].Success ? mm.Groups[2].Value : null;
        ctx.OnNavigate(slug.Length > 0 ? slug : "index", anchor2);
    }

    private static FrameworkElement MakeCodeBlock(IElement pre, RenderContext ctx)
    {
        var src = pre.TextContent;
        while (src.EndsWith("\n", StringComparison.Ordinal)) src = src.Substring(0, src.Length - 1);
        var lang = Highlight.GuessLanguage(src, pre.GetAttribute("data-lang"));
        var rtb = new RichTextBlock
        {
            FontFamily = new FontFamily("Cascadia Code, Consolas, Courier New"),
            FontSize = 13,
            LineHeight = 20,
            Foreground = NativeTheme.CodeFg,
            IsTextSelectionEnabled = true,
        };
        var para = new Paragraph();
        if (lang == "text")
        {
            para.Inlines.Add(new Run { Text = src });
        }
        else
        {
            foreach (var seg in Highlight.Tokenize(src, lang))
            {
                var run = new Run { Text = seg.Text };
                if (seg.Kind.Length > 0) run.Foreground = NativeTheme.Tok(seg.Kind);
                para.Inlines.Add(run);
            }
        }
        rtb.Blocks.Add(para);

        var scroller = new ScrollViewer
        {
            HorizontalScrollBarVisibility = ScrollBarVisibility.Auto,
            VerticalScrollBarVisibility = ScrollBarVisibility.Disabled,
            HorizontalScrollMode = ScrollMode.Auto,
            Content = rtb,
            Padding = new Thickness(14, 11, 14, 12),
        };

        var copyBtn = new Button
        {
            Content = new FontIcon { Glyph = "\uE8C8", FontSize = 13 },
            Padding = new Thickness(6, 4, 6, 4),
            Background = new SolidColorBrush(Microsoft.UI.Colors.Transparent),
            BorderThickness = new Thickness(0),
            HorizontalAlignment = HorizontalAlignment.Right,
            VerticalAlignment = VerticalAlignment.Top,
            Margin = new Thickness(0, 4, 6, 0),
            IsTabStop = false,
        };
        ToolTipService.SetToolTip(copyBtn, "复制代码");
        copyBtn.Click += async (_, _) =>
        {
            var pkg = new DataPackage();
            pkg.SetText(src);
            Clipboard.SetContent(pkg);
            try { await System.Threading.Tasks.Task.Delay(1); } catch { }
            ctx.OnCopy("已复制代码");
        };

        var grid = new Grid();
        grid.Children.Add(scroller);
        grid.Children.Add(copyBtn);

        return new Border
        {
            Child = grid,
            Background = NativeTheme.CodeBg,
            BorderBrush = NativeTheme.CodeBorder,
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(4),
            Margin = new Thickness(0, 4, 0, 14),
        };
    }

    private static FrameworkElement MakeList(IElement list, RenderContext ctx, double indent)
    {
        var ordered = list.TagName.Equals("ol", StringComparison.OrdinalIgnoreCase);
        var host = new StackPanel
        {
            Orientation = Orientation.Vertical,
            Margin = new Thickness(indent, 0, 0, 8),
        };
        var n = 0;
        foreach (var li in list.Children.Where(c => c.TagName.Equals("LI", StringComparison.OrdinalIgnoreCase)))
        {
            n++;
            var row = new Grid { Margin = new Thickness(0, 0, 0, 6) };
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(22) });
            row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

            var bullet = new TextBlock
            {
                Text = ordered ? n + "." : "•",
                FontSize = 15,
                Foreground = NativeTheme.TextTertiary,
                HorizontalAlignment = HorizontalAlignment.Right,
                Margin = new Thickness(0, 0, 8, 0),
                VerticalAlignment = VerticalAlignment.Top,
                LineHeight = 26,
            };
            Grid.SetColumn(bullet, 0);
            row.Children.Add(bullet);

            var cell = new StackPanel { Orientation = Orientation.Vertical };
            /* li 里可能直接是文字，也可能嵌着 p / 子列表 / 代码块 */
            var hasBlock = li.Children.Any(c => c.TagName is "P" or "UL" or "OL" or "PRE" or "TABLE" or "DIV");
            if (hasBlock)
            {
                foreach (var c in li.Children) AddBlock(cell, c, ctx, Math.Min(indent + Indent, 72));
            }
            else
            {
                var rtb = new RichTextBlock
                {
                    TextWrapping = TextWrapping.Wrap,
                    FontFamily = new FontFamily("Segoe UI Variable Text, Segoe UI, Microsoft YaHei UI"),
                    FontSize = 15,
                    LineHeight = 26,
                    Foreground = NativeTheme.Text,
                    IsTextSelectionEnabled = true,
                };
                var para = new Paragraph();
                AddInlines(para.Inlines, li, ctx, false, false, false);
                if (para.Inlines.Count == 0) para.Inlines.Add(new Run { Text = li.TextContent.Trim() });
                rtb.Blocks.Add(para);
                cell.Children.Add(rtb);
            }
            Grid.SetColumn(cell, 1);
            row.Children.Add(cell);
            host.Children.Add(row);
        }
        return host;
    }

    private static FrameworkElement MakeTable(IElement table, RenderContext ctx)
    {
        var rows = table.QuerySelectorAll("tr").ToList();
        if (rows.Count == 0) return MakeParagraph(table, ctx);
        var cols = rows.Max(r => r.Children.Count(c => c.TagName is "TD" or "TH"));
        if (cols == 0) return MakeParagraph(table, ctx);

        var grid = new Grid();
        for (var c = 0; c < cols; c++)
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        var rowIndex = 0;
        foreach (var tr in rows)
        {
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            var cells = tr.Children.Where(c => c.TagName is "TD" or "TH").ToList();
            var isHeader = cells.Any(c => c.TagName == "TH");
            for (var c = 0; c < cells.Count; c++)
            {
                var cell = cells[c];
                var rtb = new RichTextBlock
                {
                    TextWrapping = TextWrapping.Wrap,
                    FontFamily = new FontFamily("Segoe UI Variable Text, Segoe UI, Microsoft YaHei UI"),
                    FontSize = 13.5,
                    LineHeight = 22,
                    Foreground = NativeTheme.Text,
                    IsTextSelectionEnabled = true,
                };
                var para = new Paragraph();
                if (isHeader)
                {
                    var run = new Run { Text = cell.TextContent.Trim(), FontWeight = FontWeights.SemiBold };
                    para.Inlines.Add(run);
                }
                else
                {
                    AddInlines(para.Inlines, cell, ctx, false, false, false);
                    if (para.Inlines.Count == 0) para.Inlines.Add(new Run { Text = cell.TextContent.Trim() });
                }
                rtb.Blocks.Add(para);

                var border = new Border
                {
                    Child = rtb,
                    Padding = new Thickness(10, 7, 10, 8),
                    BorderBrush = NativeTheme.TableBorder,
                    BorderThickness = new Thickness(0, 0, 1, 1),
                    Background = isHeader ? NativeTheme.TableHead : null,
                };
                Grid.SetRow(border, rowIndex);
                Grid.SetColumn(border, c);
                grid.Children.Add(border);
            }
            rowIndex++;
        }

        return new Border
        {
            Child = grid,
            BorderBrush = NativeTheme.TableBorder,
            BorderThickness = new Thickness(1, 1, 0, 0),
            CornerRadius = new CornerRadius(4),
            Margin = new Thickness(0, 4, 0, 14),
            HorizontalAlignment = HorizontalAlignment.Left,
        };
    }

    private static FrameworkElement MakeAdmonition(IElement div, RenderContext ctx)
    {
        var cls = (div.ClassName ?? "").ToLowerInvariant();
        var kind = "note";
        foreach (var k in new[] { "danger", "error", "warning", "caution", "tip", "hint", "important", "seealso", "note" })
            if (cls.Contains(k)) { kind = k; break; }

        var title = "";
        var body = new StackPanel { Orientation = Orientation.Vertical };
        foreach (var child in div.Children)
        {
            if ((child.ClassName ?? "").ToLowerInvariant().Contains("admonition-title"))
                title = child.TextContent.Trim();
            else
                AddBlock(body, child, ctx, 0);
        }
        if (string.IsNullOrEmpty(title))
            title = kind switch
            {
                "tip" or "hint" => "提示",
                "warning" or "caution" => "注意",
                "danger" or "error" => "警告",
                "seealso" => "参见",
                "important" => "重要",
                _ => "说明",
            };

        var bar = new InfoBar
        {
            IsOpen = true,
            IsClosable = false,
            Title = title,
            Severity = kind switch
            {
                "tip" or "hint" => InfoBarSeverity.Success,
                "warning" or "caution" => InfoBarSeverity.Warning,
                "danger" or "error" => InfoBarSeverity.Error,
                _ => InfoBarSeverity.Informational,
            },
            Content = body,
            Margin = new Thickness(0, 4, 0, 14),
        };
        return bar;
    }

    private static FrameworkElement MakeFigure(IElement figure, RenderContext ctx)
    {
        var panel = new StackPanel { Orientation = Orientation.Vertical, HorizontalAlignment = HorizontalAlignment.Left };
        foreach (var child in figure.Children)
        {
            var tag = child.TagName.ToLowerInvariant();
            if (tag == "img") panel.Children.Add(MakeImage(child, ctx));
            else if (tag == "figcaption")
                panel.Children.Add(new TextBlock
                {
                    Text = child.TextContent.Trim(),
                    FontSize = 12.5,
                    Foreground = NativeTheme.TextTertiary,
                    TextWrapping = TextWrapping.Wrap,
                    Margin = new Thickness(0, 6, 0, 12),
                });
            else AddBlock(panel, child, ctx, 0);
        }
        return panel;
    }

    private static FrameworkElement MakeImage(IElement img, RenderContext ctx)
    {
        var key = img.GetAttribute("data-docimg") ?? "";
        var alt = img.GetAttribute("alt") ?? "";
        var src = img.GetAttribute("src") ?? "";
        var path = ResolveImage(key, src);
        if (path == null)
        {
            return new Border
            {
                Background = NativeTheme.Subtleish,
                CornerRadius = new CornerRadius(4),
                Padding = new Thickness(10, 8, 10, 8),
                Margin = new Thickness(0, 4, 0, 12),
                Child = new TextBlock
                {
                    Text = "（图片缺失：" + (key.Length > 0 ? key : alt) + "）",
                    FontSize = 12.5,
                    Foreground = NativeTheme.TextTertiary,
                    TextWrapping = TextWrapping.Wrap,
                },
            };
        }
        double? maxWidth = null;
        var w = img.GetAttribute("data-width");
        if (!string.IsNullOrEmpty(w) && double.TryParse(w, out var wv)) maxWidth = wv;

        var bmp = new BitmapImage();
        try { bmp.UriSource = new Uri(path); } catch { }
        var image = new Image
        {
            Source = bmp,
            Stretch = Stretch.Uniform,
            HorizontalAlignment = HorizontalAlignment.Left,
            MaxHeight = 520,
            Margin = new Thickness(0, 6, 0, 10),
        };
        if (maxWidth.HasValue) image.MaxWidth = Math.Max(80, maxWidth.Value);
        ToolTipService.SetToolTip(image, alt);
        return image;
    }

    private static string? ResolveImage(string key, string src)
    {
        var dir = JsData.ImageDir;
        var candidates = new List<string>();
        if (key.Length > 0)
        {
            var rest = key.StartsWith("zh/", StringComparison.Ordinal) || key.StartsWith("en/", StringComparison.Ordinal)
                ? key.Substring(3)
                : key;
            var baseName = Path.GetFileName(rest);
            var noOshs = rest.StartsWith("oshs/game/", StringComparison.Ordinal) ? rest.Substring("oshs/game/".Length) : rest;
            candidates.Add(Path.Combine(dir, "zh", rest));
            candidates.Add(Path.Combine(dir, "zh", noOshs));
            candidates.Add(Path.Combine(dir, "en", rest));
            candidates.Add(Path.Combine(dir, "en", noOshs));
            candidates.Add(Path.Combine(dir, "zh", baseName));
            candidates.Add(Path.Combine(dir, "en", baseName));
        }
        if (src.Length > 0)
        {
            candidates.Add(Path.Combine(AppContext.BaseDirectory, src.TrimStart('/', '.')));
        }
        foreach (var c in candidates)
            if (File.Exists(c)) return new Uri(c).AbsoluteUri;
        return null;
    }

    private static FrameworkElement MakeQuote(IElement el, RenderContext ctx, double indent)
    {
        var inner = new StackPanel { Orientation = Orientation.Vertical };
        foreach (var c in el.Children) AddBlock(inner, c, ctx, indent);
        return new Border
        {
            BorderBrush = NativeTheme.Accent,
            BorderThickness = new Thickness(3, 0, 0, 0),
            Padding = new Thickness(14, 2, 0, 0),
            Margin = new Thickness(0, 4, 0, 14),
            Child = inner,
        };
    }

    private static FrameworkElement MakeDefinitionList(IElement dl, RenderContext ctx)
    {
        var panel = new StackPanel { Orientation = Orientation.Vertical, Margin = new Thickness(0, 0, 0, 12) };
        foreach (var child in dl.Children)
        {
            var tag = child.TagName.ToLowerInvariant();
            if (tag == "dt")
            {
                panel.Children.Add(new TextBlock
                {
                    Text = child.TextContent.Trim(),
                    FontFamily = new FontFamily("Cascadia Mono, Consolas, Courier New"),
                    FontSize = 13.5,
                    FontWeight = FontWeights.SemiBold,
                    Foreground = NativeTheme.Text,
                    TextWrapping = TextWrapping.Wrap,
                    Margin = new Thickness(0, 8, 0, 2),
                    IsTextSelectionEnabled = true,
                });
            }
            else if (tag == "dd")
            {
                var box = new StackPanel { Orientation = Orientation.Vertical, Margin = new Thickness(16, 0, 0, 0) };
                var hasBlock = child.Children.Any(c => c.TagName is "P" or "UL" or "OL" or "PRE" or "TABLE" or "DL");
                if (hasBlock) foreach (var c in child.Children) AddBlock(box, c, ctx, 0);
                else box.Children.Add(MakeParagraph(child, ctx));
                panel.Children.Add(box);
            }
        }
        return panel;
    }
}
