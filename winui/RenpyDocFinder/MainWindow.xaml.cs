using System.Diagnostics;
using Microsoft.UI.Xaml;
using Microsoft.UI.Xaml.Controls;
using Microsoft.UI.Xaml.Documents;
using Microsoft.UI.Xaml.Input;
using Microsoft.UI.Xaml.Media;
using Microsoft.UI.Xaml.Media.Animation;
using RenpyDocFinder.Services;
using Windows.System;

namespace RenpyDocFinder;

public sealed partial class MainWindow : Window
{
    private readonly DocLibrary _lib = new();
    private readonly Dictionary<string, DocIndex> _indexes = new();
    private MetaInfo _meta = new();

    private string _lang = "zh";
    private string _view = "home";
    private string _theme = "auto";
    private PageInfo? _currentPage;
    private readonly List<(string Slug, string? Anchor)> _history = new();

    private Microsoft.UI.Dispatching.DispatcherQueueTimer? _searchTimer;
    private string _pendingQuery = "";
    private RenderContext? _renderCtx;

    public MainWindow()
    {
        InitializeComponent();
        Title = "Renpy文档查询";
        TryResize(1240, 860);

        StatusHint.Text = "Ctrl+K 搜索 · Esc 返回";
        SearchBox.KeyboardAccelerators.Add(new KeyboardAccelerator { Key = VirtualKey.K, Modifiers = VirtualKeyModifiers.Control });
        Root.KeyboardAccelerators.Add(new KeyboardAccelerator { Key = VirtualKey.K, Modifiers = VirtualKeyModifiers.Control });
        Root.KeyboardAccelerators.Add(new KeyboardAccelerator { Key = VirtualKey.E, Modifiers = VirtualKeyModifiers.Menu });
        Root.KeyboardAccelerators.Add(new KeyboardAccelerator { Key = VirtualKey.T, Modifiers = VirtualKeyModifiers.Menu });
        Root.KeyboardAccelerators.Add(new KeyboardAccelerator { Key = VirtualKey.Escape });

        foreach (var acc in Root.KeyboardAccelerators)
        {
            var key = acc.Key;
            acc.Invoked += (_, e) =>
            {
                e.Handled = true;
                switch (key)
                {
                    case VirtualKey.K:
                        SearchBox.Focus(FocusState.Programmatic);
                        break;
                    case VirtualKey.E:
                        ToggleLanguage();
                        break;
                    case VirtualKey.T:
                        ToggleTheme();
                        break;
                    case VirtualKey.Escape:
                        GoBack();
                        break;
                }
            };
        }

        _searchTimer = DispatcherQueue.CreateTimer();
        _searchTimer.Interval = TimeSpan.FromMilliseconds(120);
        _searchTimer.IsRepeating = false;
        _searchTimer.Tick += (_, _) => RunSearch(_pendingQuery);

        BuildFilters();
        DocScroll.ViewChanged += (_, _) => UpdateActiveSection();
        LoadEverything();
        Closed += (_, _) => _searchTimer.Stop();

        /* 命令行 --selftest：跑一遍数据 / 搜索 / 渲染自检并退出 */
        if (Environment.GetCommandLineArgs().Any(a => a == "--selftest"))
        {
            DispatcherQueue.TryEnqueue(() =>
            {
                try { SelfTest.Run(this); } catch (Exception ex) { File.WriteAllText(Path.Combine(AppContext.BaseDirectory, "selftest.txt"), "自检失败：" + ex); }
                Close();
            });
        }
    }

    private bool? _compact;
    private void OnLayoutChanged(object sender, SizeChangedEventArgs e)
    {
        var width = e.NewSize.Width;
        BrandText.Visibility = width >= 850 ? Visibility.Visible : Visibility.Collapsed;
        Brand.Visibility = width >= 580 ? Visibility.Visible : Visibility.Collapsed;
        StatusHint.Visibility = width >= 770 ? Visibility.Visible : Visibility.Collapsed;
        var compact = width < 960;
        if (_compact == compact) return;
        _compact = compact;
        Nav.PaneDisplayMode = compact ? NavigationViewPaneDisplayMode.LeftMinimal : NavigationViewPaneDisplayMode.Left;
        Nav.IsPaneOpen = !compact;
    }

    private void OnTogglePane(object sender, RoutedEventArgs e) => Nav.IsPaneOpen = !Nav.IsPaneOpen;

    private void OnHome(object sender, RoutedEventArgs e)
    {
        SearchBox.Text = "";
        _searchTimer?.Stop();
        _history.Clear();
        _currentPage = null;
        ShowHome();
        HomeScroll.ChangeView(null, 0, null, true);
    }

    private static string CleanTitle(string title) => title.Replace("\uf0c1", "").Replace("¶", "").Trim();

    private void TryResize(int w, int h)
    {
        try
        {
            var appWindow = this.AppWindow;
            appWindow.Resize(new Windows.Graphics.SizeInt32(w, h));
        }
        catch { /* 拿不到 AppWindow 时用默认尺寸 */ }
    }

    /* ---------------- 启动 ---------------- */
    private void LoadEverything()
    {
        try
        {
            _lib.LoadMeta();
            _meta = _lib.Meta;
            _lang = "zh";
            SyncLangBar();
            ApplyTheme(Application.Current.RequestedTheme == ApplicationTheme.Dark ? "dark" : "light");
            BuildNav();
            UpdateStatusBar();
            ViewHost.Children.Clear();
            ShowHome();
            LoadingPanel.Visibility = Visibility.Collapsed;
        }
        catch (Exception ex)
        {
            LoadingPanel.Visibility = Visibility.Visible;
            LoadingText.Text = "文档数据加载失败：" + ex.Message;
        }
    }

    private void UpdateStatusBar()
    {
        StatusDocs.Text = "中文 " + _meta.ZhPages + " 页 · 英文 " + _meta.EnPages + " 页" +
                          (string.IsNullOrEmpty(_meta.EnVersion) ? "" : " · v" + _meta.EnVersion);
        StatusUpdate.Text = "更新检测待命";
    }

    /* ---------------- 左侧导航 ---------------- */
    private void BuildNav()
    {
        Nav.MenuItems.Clear();
        if (!_meta.Nav.TryGetValue(_lang, out var nav)) return;
        var total = 0;
        foreach (var g in nav.Groups)
        {
            Nav.MenuItems.Add(new NavigationViewItemHeader { Content = g.Caption });
            foreach (var it in g.Items)
            {
                total++;
                Nav.MenuItems.Add(new NavigationViewItem
                {
                    Content = CleanTitle(string.IsNullOrEmpty(it.Title) || it.Title == it.Slug
                        ? _lib.Page(_lang, it.Slug)?.Title ?? it.Slug : it.Title),
                    Tag = it.Slug,
                });
            }
        }
        if (nav.Extras.Count > 0)
        {
            Nav.MenuItems.Add(new NavigationViewItemHeader { Content = _lang == "zh" ? "索引与样例" : "Indices" });
            foreach (var it in nav.Extras)
            {
                total++;
                Nav.MenuItems.Add(new NavigationViewItem
                {
                    Content = CleanTitle(string.IsNullOrEmpty(it.Title) || it.Title == it.Slug
                        ? _lib.Page(_lang, it.Slug)?.Title ?? it.Slug : it.Title),
                    Tag = it.Slug,
                });
            }
        }
        PaneCount.Text = total + " 项";
    }

    private void OnNavSelectionChanged(NavigationView sender, NavigationViewSelectionChangedEventArgs args)
    {
        if (args.SelectedItemContainer is NavigationViewItem item && item.Tag is string slug && slug.Length > 0
            && (_view != "page" || _currentPage?.Slug != slug))
            OpenPage(slug, null, true);
    }

    /* ---------------- 视图切换 ---------------- */
    /// <summary>
    /// 只保留当前视图，入场动效由各内容区域分别处理。
    /// </summary>
    private void SetView(string name)
    {
        SourceButton.IsEnabled = name == "page";
        if (_compact == true) Nav.IsPaneOpen = false;
        _view = name;
        if (name != "page") Nav.SelectedItem = null;
        FrameworkElement target = name switch
        {
            "results" => ResultsHost,
            "page" => PageHost,
            _ => HomeScroll,
        };
        if (ViewHost.Children.Count == 1 && ReferenceEquals(ViewHost.Children[0], target)) return;
        ViewHost.Children.Clear();
        target.Visibility = Visibility.Visible;
        ViewHost.Children.Add(target);
        if (name == "page") AnimateIn(new[] { PageTitle }, 1);
    }

    /* ---------------- 首页 ---------------- */
    private void ShowHome()
    {
        SetView("home");
        HomePanel.Children.Clear();
        _currentPage = null;
        _filter = 0;
        _history.Clear();

        /* 作者 / 概览卡片 */
        var hero = new Border
        {
            Background = (Brush)Application.Current.Resources["CardBackgroundFillColorDefaultBrush"],
            BorderBrush = (Brush)Application.Current.Resources["CardStrokeColorDefaultBrush"],
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(16),
            Padding = new Thickness(22, 18, 22, 20),
        };
        var heroPanel = new StackPanel { Spacing = 10 };
        heroPanel.Children.Add(new TextBlock
        {
            Text = "Ren'Py 文档查询",
            FontFamily = new FontFamily("Segoe UI Variable Display, Segoe UI, Microsoft YaHei UI"),
            FontSize = 26,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
        });
        heroPanel.Children.Add(new TextBlock
        {
            Text = "离线中英文 Ren'Py 文档 · 字符级模糊搜索",
            Foreground = (Brush)Application.Current.Resources["TextFillColorSecondaryBrush"],
            TextWrapping = TextWrapping.Wrap,
        });
        var chipRow = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        chipRow.Children.Add(Chip("作者 QC"));
        chipRow.Children.Add(Chip("中文 " + _meta.ZhPages + " 页"));
        chipRow.Children.Add(Chip("英文 " + _meta.EnPages + " 页" + (string.IsNullOrEmpty(_meta.EnVersion) ? "" : " · v" + _meta.EnVersion)));
        heroPanel.Children.Add(chipRow);

        var links = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        void Link(string name, string url)
        {
            var link = new HyperlinkButton { Content = name, Padding = new Thickness(0, 4, 6, 4) };
            link.Click += (_, _) => OpenExternal(url);
            links.Children.Add(link);
        }
        Link("GitHub 仓库", "https://github.com/Q-C-awa/RenpyDocFinder");
        Link("README 原文", "https://github.com/Q-C-awa/RenpyDocFinder/blob/main/" + (_lang == "zh" ? "README.zh-CN.md" : "README.md"));
        heroPanel.Children.Add(links);
        var avatar = new Button { Content = "QC", FontSize = 22, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            CornerRadius = new CornerRadius(34), Width = 68, Height = 68, VerticalAlignment = VerticalAlignment.Top,
            Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
        avatar.Click += (_, _) => OpenExternal("https://github.com/Q-C-awa");
        var actions = new StackPanel { Spacing = 10, VerticalAlignment = VerticalAlignment.Center };
        var search = new Button { Content = "搜索文档", Padding = new Thickness(20, 9, 20, 9), CornerRadius = new CornerRadius(22),
            Style = (Style)Application.Current.Resources["AccentButtonStyle"] };
        search.Click += (_, _) => SearchBox.Focus(FocusState.Programmatic);
        var update = new Button { Content = "检查更新", Padding = search.Padding, CornerRadius = search.CornerRadius };
        update.Click += OnCheckUpdate;
        actions.Children.Add(search);
        actions.Children.Add(update);
        var layout = new Grid { ColumnSpacing = 20 };
        layout.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        layout.ColumnDefinitions.Add(new ColumnDefinition());
        layout.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Auto });
        Grid.SetColumn(heroPanel, 1);
        Grid.SetColumn(actions, 2);
        layout.Children.Add(avatar);
        layout.Children.Add(heroPanel);
        layout.Children.Add(actions);
        layout.SizeChanged += (_, e) =>
        {
            avatar.Visibility = e.NewSize.Width >= 490 ? Visibility.Visible : Visibility.Collapsed;
            actions.Visibility = e.NewSize.Width >= 620 ? Visibility.Visible : Visibility.Collapsed;
            chipRow.Visibility = e.NewSize.Width >= 380 ? Visibility.Visible : Visibility.Collapsed;
        };
        hero.Child = layout;
        HomePanel.Children.Add(hero);

        /* 文档索引：直接用 index 页的正文（和网页端同一份数据） */
        var indexPage = _lib.Page(_lang, "index");
        if (indexPage != null)
        {
            var html = _lib.HtmlFor(indexPage);
            if (!string.IsNullOrEmpty(html))
            {
                var card = new Border
                {
                    Background = (Brush)Application.Current.Resources["CardBackgroundFillColorDefaultBrush"],
                    BorderBrush = (Brush)Application.Current.Resources["CardStrokeColorDefaultBrush"],
                    BorderThickness = new Thickness(1),
                    CornerRadius = new CornerRadius(16),
                    Padding = new Thickness(20, 14, 20, 8),
                };
                var box = new StackPanel { Spacing = 2 };
                box.Children.Add(new TextBlock
                {
                    Text = "文档索引",
                    FontSize = 15,
                    FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                    Margin = new Thickness(0, 0, 0, 6),
                });
                var ctx = new RenderContext
                {
                    Lang = _lang,
                    OnNavigate = (slug, anchor) => OpenPage(slug.Length == 0 ? (_currentPage?.Slug ?? "index") : slug, anchor, true),
                    OnOpenExternal = OpenExternal,
                    OnCopy = m => Toast(m),
                };
                box.Children.Add(DocRenderer.Render(html, ctx));
                card.Child = box;
                HomePanel.Children.Add(card);
            }
        }
        AddReadme();
        AnimateIn(HomePanel.Children, 3, 32);
    }

    private void AddReadme()
    {
        var raw = JsData.ReadReadmeRaw();
        if (raw == null || raw.IndexOf('{') < 0) return;
        try
        {
            var json = System.Text.Json.Nodes.JsonNode.Parse(raw[raw.IndexOf('{')..].Trim().TrimEnd(';'));
            var md = json?[_lang]?.GetValue<string>();
            if (string.IsNullOrWhiteSpace(md)) return;
            var preview = new TextBlock { Text = md, TextWrapping = TextWrapping.Wrap, IsTextSelectionEnabled = true,
                MaxLines = 6, LineHeight = 23, TextTrimming = TextTrimming.CharacterEllipsis };
            var toggle = new Button { Content = "展开全部", CornerRadius = new CornerRadius(18), HorizontalAlignment = HorizontalAlignment.Right };
            toggle.Click += (_, _) =>
            {
                preview.MaxLines = preview.MaxLines == 0 ? 6 : 0;
                toggle.Content = preview.MaxLines == 0 ? "收起" : "展开全部";
            };
            var header = new Grid();
            header.Children.Add(new TextBlock { Text = "README 预览", FontSize = 16, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold, VerticalAlignment = VerticalAlignment.Center });
            header.Children.Add(toggle);
            var body = new StackPanel { Spacing = 12 };
            body.Children.Add(header);
            body.Children.Add(preview);
            HomePanel.Children.Add(new Border { Child = body, Padding = new Thickness(20), CornerRadius = new CornerRadius(16),
                Background = (Brush)Application.Current.Resources["CardBackgroundFillColorDefaultBrush"] });
        }
        catch (System.Text.Json.JsonException) { Toast("README 预览数据不可用"); }
    }

    private static Border Chip(string text) => new()
    {
        Background = (Brush)Application.Current.Resources["CardBackgroundFillColorSecondaryBrush"],
        BorderBrush = (Brush)Application.Current.Resources["CardStrokeColorDefaultBrush"],
        BorderThickness = new Thickness(1),
        CornerRadius = new CornerRadius(16),
        Padding = new Thickness(9, 3, 9, 4),
        Child = new TextBlock { Text = text, FontSize = 12.5, Foreground = (Brush)Application.Current.Resources["TextFillColorSecondaryBrush"] },
    };

    /* ---------------- 搜索 ---------------- */
    private void OnSearchTextChanged(AutoSuggestBox sender, AutoSuggestBoxTextChangedEventArgs args)
    {
        /* UserInput = 用户敲字；ProgrammaticChange = 程序改文本（清空、自动化测试），都要响应 */
        if (args.Reason is not (AutoSuggestionBoxTextChangeReason.UserInput or AutoSuggestionBoxTextChangeReason.ProgrammaticChange)) return;
        _pendingQuery = sender.Text ?? "";
        _searchTimer?.Start();
    }

    private void OnSearchSubmitted(AutoSuggestBox sender, AutoSuggestBoxQuerySubmittedEventArgs args) => RunSearch(sender.Text ?? "");

    private void OnSearchKeyDown(object sender, KeyRoutedEventArgs e)
    {
        if (e.Key == VirtualKey.Escape)
        {
            SearchBox.Text = "";
            e.Handled = true;
        }
    }

    private DocIndex Index(string lang)
    {
        if (_indexes.TryGetValue(lang, out var idx)) return idx;
        idx = SearchEngine.BuildIndex(_lib.Pages(lang));
        _indexes[lang] = idx;
        return idx;
    }

    private int _filter;
    private static int TermGroup(string kind) => kind switch
    {
        "var" or "data" or "define" or "default" or "envvar" or "option" => 2,
        "label" => 3,
        _ => 1,
    };

    private void BuildFilters()
    {
        foreach (var name in new[] { "全部", "API 条目", "变量", "标签", "正文" })
        {
            int index = Filters.Children.Count;
            var button = new Button { Content = name, CornerRadius = new CornerRadius(18), Padding = new Thickness(15, 6, 15, 6) };
            button.Click += (_, _) =>
            {
                if (_filter == index) return;
                _filter = index;
                RunSearch(SearchBox.Text);
            };
            Filters.Children.Add(button);
        }
    }

    private static void SelectChip(Button chip, bool active)
    {
        chip.Style = (Style)Application.Current.Resources[active ? "AccentButtonStyle" : "DefaultButtonStyle"];
    }

    private void RunSearch(string q)
    {
        _searchTimer?.Stop();
        q = (q ?? "").Trim();
        if (q.Length == 0)
        {
            if (_view == "results") ShowHome();
            return;
        }
        var idx = Index(_lang);
        var outcome = SearchEngine.Search(idx, q);
        if (_filter != 0)
        {
            outcome.Terms.RemoveAll(hit => TermGroup(hit.Entry.Kind) != _filter);
            if (_filter != 4) outcome.Pages.Clear();
        }
        for (int i = 0; i < Filters.Children.Count; i++) SelectChip((Button)Filters.Children[i], _filter == i);
        ResultsScroll.ChangeView(null, 0, null, true);
        var tokens = new List<SearchToken>();
        foreach (var group in q.Split('|'))
            tokens.AddRange(SearchEngine.Tokenize(group.Trim()));

        SetView("results");
        ResultsPanel.Children.Clear();

        var total = outcome.Terms.Count + outcome.Pages.Sum(p => p.Secs.Count);
        ResultsPanel.Children.Add(new TextBlock
        {
            Text = "共 " + total + " 条结果 · " + outcome.Milliseconds + " ms · " + (_lang == "zh" ? "中文索引" : "EN 索引"),
            Style = (Style)Application.Current.Resources["CaptionTextBlockStyle"],
            Foreground = (Brush)Application.Current.Resources["TextFillColorSecondaryBrush"],
            Margin = new Thickness(2, 0, 0, 2),
        });

        if (total == 0)
        {
            var empty = new StackPanel { Spacing = 6, Margin = new Thickness(2, 24, 0, 0) };
            empty.Children.Add(new TextBlock { Text = "没有找到相关结果", FontSize = 18, FontWeight = Microsoft.UI.Text.FontWeights.SemiBold });
            empty.Children.Add(new TextBlock
            {
                Text = "试试更短的关键词、用「|」连接多个词，或者切换到英文文档搜索。",
                Foreground = (Brush)Application.Current.Resources["TextFillColorSecondaryBrush"],
                TextWrapping = TextWrapping.Wrap,
            });
            ResultsPanel.Children.Add(empty);
            return;
        }

        var resultCards = new List<UIElement>();
        foreach (var th in outcome.Terms)
        {
            var e = th.Entry;
            var card = ResultCard(
                KindLabel(e.Kind) + (e.Alias ? " · EN" : ""),
                e.Term.Name,
                e.Page.Title + "  ›  " + (string.IsNullOrEmpty(e.Term.Id) ? e.Term.Name : e.Term.Id),
                null,
                "查看定义");
            var slug = e.Page.Slug;
            var anchor = e.Term.Id;
            card.Tapped += (_, _) =>
            {
                PrepareTitleAnimation(card);
                OpenPage(slug, anchor, true);
            };
            ResultsPanel.Children.Add(card);
            resultCards.Add(card);
        }

        foreach (var ph in outcome.Pages)
        {
            foreach (var sec in ph.Secs)
            {
                var snippet = SearchEngine.MakeSnippet(sec.Sec.Text, tokens, out var marks);
                var card = ResultCard("章节", ph.Page.Title, ph.Page.Title + "  ›  " + sec.Sec.Title, snippet, marks, "查看");
                var slug = ph.Page.Slug;
                var anchor = sec.Sec.Id;
                card.Tapped += (_, _) =>
                {
                    PrepareTitleAnimation(card);
                    OpenPage(slug, anchor, true);
                };
                ResultsPanel.Children.Add(card);
                resultCards.Add(card);
            }
        }
        AnimateIn(resultCards);
    }

    private Border ResultCard(string badge, string title, string bread, string? snippet, string action)
        => ResultCard(badge, title, bread, snippet, new List<Range2>(), action);

    private Border ResultCard(string badge, string title, string bread, string? snippet, List<Range2> marks, string action)
    {
        var panel = new StackPanel { Spacing = 5 };
        var head = new StackPanel { Orientation = Orientation.Horizontal, Spacing = 8 };
        head.Children.Add(new Border
        {
            Background = (Brush)Application.Current.Resources["CardBackgroundFillColorSecondaryBrush"],
            CornerRadius = new CornerRadius(16),
            Padding = new Thickness(7, 2, 7, 3),
            VerticalAlignment = VerticalAlignment.Center,
            Child = new TextBlock
            {
                Text = badge,
                FontSize = 11.5,
                Foreground = (Brush)Application.Current.Resources["TextFillColorSecondaryBrush"],
            },
        });
        var titleText = new TextBlock
        {
            Text = CleanTitle(title),
            FontSize = 15,
            FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
            TextTrimming = TextTrimming.CharacterEllipsis,
            VerticalAlignment = VerticalAlignment.Center,
        };
        head.Children.Add(titleText);
        panel.Children.Add(head);
        panel.Children.Add(new TextBlock
        {
            Text = bread,
            FontSize = 12.5,
            Foreground = (Brush)Application.Current.Resources["TextFillColorTertiaryBrush"],
            TextTrimming = TextTrimming.CharacterEllipsis,
        });
        if (snippet != null)
        {
            var rtb = new RichTextBlock
            {
                FontSize = 13.5,
                LineHeight = 22,
                TextWrapping = TextWrapping.Wrap,
                Foreground = (Brush)Application.Current.Resources["TextFillColorSecondaryBrush"],
                IsTextSelectionEnabled = false,
                MaxLines = 3,
                TextTrimming = TextTrimming.CharacterEllipsis,
            };
            var para = new Paragraph();
            var pos = 0;
            foreach (var m in marks)
            {
                if (m.Start > pos) para.Inlines.Add(new Run { Text = snippet.Substring(pos, m.Start - pos) });
                var run = new Run
                {
                    Text = snippet.Substring(m.Start, Math.Min(m.End, snippet.Length) - m.Start),
                    FontWeight = Microsoft.UI.Text.FontWeights.SemiBold,
                    Foreground = (Brush)Application.Current.Resources["TextFillColorPrimaryBrush"],
                };
                para.Inlines.Add(run);
                pos = Math.Min(m.End, snippet.Length);
            }
            if (pos < snippet.Length) para.Inlines.Add(new Run { Text = snippet.Substring(pos) });
            rtb.Blocks.Add(para);
            panel.Children.Add(rtb);
        }
        panel.Children.Add(new TextBlock
        {
            Text = action,
            FontSize = 12.5,
            Foreground = (Brush)Application.Current.Resources["TextFillColorTertiaryBrush"],
        });

        var card = new Border
        {
            Background = (Brush)Application.Current.Resources["CardBackgroundFillColorDefaultBrush"],
            BorderBrush = (Brush)Application.Current.Resources["CardStrokeColorDefaultBrush"],
            BorderThickness = new Thickness(1),
            CornerRadius = new CornerRadius(16),
            Padding = new Thickness(16, 12, 16, 13),
            Child = panel,
        };
        card.Tag = titleText;
        WireCardMotion(card);
        return card;
    }

    /// <summary>
    /// 列表入场：用 Composition 逐项做「上浮 + 淡入 + Fluent 缓动」，节拍由自己控制
    /// （默认错开前 6 项，步进 18ms，总时长不会拖长）。
    /// </summary>
    private static bool MotionEnabled => new Windows.UI.ViewManagement.UISettings().AnimationsEnabled;

    private static void AnimateIn(IEnumerable<UIElement> items, int max = 6, int stepMs = 18, float rise = 10f)
    {
        try
        {
            if (!MotionEnabled) return;
            var i = 0;
            foreach (var item in items)
            {
                if (i >= max) break;
                if (item is not FrameworkElement fe) { i++; continue; }
                Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.SetIsTranslationEnabled(fe, true);
                var visual = Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.GetElementVisual(fe);
                var comp = visual.Compositor;
                var ease = comp.CreateCubicBezierEasingFunction(new System.Numerics.Vector2(.22f, 1f), new System.Numerics.Vector2(.36f, 1f));

                var move = comp.CreateVector3KeyFrameAnimation();
                move.InsertKeyFrame(0f, new System.Numerics.Vector3(0, rise, 0));
                move.InsertKeyFrame(1f, new System.Numerics.Vector3(0, 0, 0), ease);
                move.DelayTime = TimeSpan.FromMilliseconds(i * stepMs);
                move.DelayBehavior = Microsoft.UI.Composition.AnimationDelayBehavior.SetInitialValueBeforeDelay;
                move.Duration = TimeSpan.FromMilliseconds(320);
                visual.StartAnimation("Translation", move);

                var fade = comp.CreateScalarKeyFrameAnimation();
                fade.InsertKeyFrame(0f, 0f);
                fade.InsertKeyFrame(1f, 1f, ease);
                fade.DelayTime = TimeSpan.FromMilliseconds(i * stepMs);
                fade.DelayBehavior = Microsoft.UI.Composition.AnimationDelayBehavior.SetInitialValueBeforeDelay;
                fade.Duration = TimeSpan.FromMilliseconds(220);
                visual.StartAnimation("Opacity", fade);
                i++;
            }
        }
        catch { /* 拿不到 Composition 就直接显示 */ }
    }

    /// <summary>卡片的悬停 / 按下动效：Composition 动画（60fps）+ ThemeShadow 投影</summary>
    private static void WireCardMotion(Border card)
    {
        try
        {
            Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.SetIsTranslationEnabled(card, true);
            if (!MotionEnabled) return;
            card.Shadow = new ThemeShadow();
            var visual = Microsoft.UI.Xaml.Hosting.ElementCompositionPreview.GetElementVisual(card);
            var comp = visual.Compositor;

            void Animate(float z, float scale, int ms)
            {
                var move = comp.CreateVector3KeyFrameAnimation();
                move.InsertKeyFrame(1f, new System.Numerics.Vector3(0, z > 0 ? -1.5f : 0f, z));
                move.Duration = TimeSpan.FromMilliseconds(ms);
                visual.StartAnimation("Translation", move);

                var sc = comp.CreateVector3KeyFrameAnimation();
                sc.InsertKeyFrame(1f, new System.Numerics.Vector3(scale, scale, 1f));
                sc.Duration = TimeSpan.FromMilliseconds(ms);
                visual.StartAnimation("Scale", sc);
            }

            card.SizeChanged += (_, e) => visual.CenterPoint = new System.Numerics.Vector3((float)e.NewSize.Width / 2, (float)e.NewSize.Height / 2, 0);
            card.PointerEntered += (_, _) =>
            {
                Animate(14f, 1.0f, 150);
                card.BorderBrush = (Brush)Application.Current.Resources["ControlStrokeColorDefaultBrush"];
            };
            card.PointerExited += (_, _) =>
            {
                Animate(0f, 1.0f, 170);
                card.BorderBrush = (Brush)Application.Current.Resources["CardStrokeColorDefaultBrush"];
            };
            card.PointerPressed += (_, _) => Animate(8f, 0.995f, 90);
            card.PointerReleased += (_, _) => Animate(14f, 1.0f, 150);
        }
        catch { /* 拿不到 Composition 就退化成普通卡片 */ }
    }

    private static string KindLabel(string kind) => kind switch
    {
        "function" => "函数",
        "class" => "类",
        "method" => "方法",
        "attribute" or "property" => "属性",
        "var" => "变量",
        "data" => "数据",
        "define" => "定义",
        "default" => "默认值",
        "label" => "标签",
        "exception" => "异常",
        "enum" => "枚举",
        "api" => "API",
        "transform-property" or "style-property" or "screen-property" => "属性",
        "text-tag" => "文本标签",
        "describe" => "说明",
        _ => "API",
    };

    /* ---------------- 文档页 ---------------- */
    private void OpenPage(string slug, string? anchor, bool pushHistory)
    {
        var page = _lib.Page(_lang, slug);
        if (page == null)
        {
            /* 当前语言没有这一页：换另一门语言再试 */
            var other = _lang == "zh" ? "en" : "zh";
            var p2 = _lib.Page(other, slug);
            if (p2 == null) return;
            _lang = other;
            SyncLangBar();
            BuildNav();
            page = p2;
            Toast(_lang == "zh" ? "已切到中文文档" : "已切到英文文档");
        }
        var html = _lib.HtmlFor(page);
        if (string.IsNullOrEmpty(html))
        {
            Toast("这一页的正文缺失，请重新构建索引");
            return;
        }
        if (pushHistory && _currentPage != null && _currentPage.Slug != slug)
            _history.Add((_currentPage.Slug, null));

        _currentPage = page;
        SetView("page");
        BackButton.Visibility = Visibility.Visible;
        PageTitle.Text = (_lang == "zh" ? "中文" : "EN") + " · " + CleanTitle(page.Title);

        /* 目录芯片 */
        _activeChip = null;
        TocPanel.Children.Clear();
        var tocChips = new List<UIElement>();
        RenderContext ctx = new()
        {
            Lang = _lang,
            OnNavigate = (target, anc) =>
            {
                if (string.IsNullOrEmpty(target)) JumpToAnchor(anc);
                else OpenPage(target, anc, true);
            },
            OnOpenExternal = OpenExternal,
            OnCopy = m => Toast(m),
        };
        _renderCtx = ctx;

        foreach (var sec in page.Sections)
        {
            if (string.IsNullOrEmpty(sec.Id)) continue;
            var id = sec.Id;
            var chip = new Button
            {
                Content = new TextBlock { Text = CleanTitle(string.IsNullOrEmpty(sec.Title) ? sec.Id : sec.Title), FontSize = 12.5 },
                Padding = new Thickness(10, 4, 10, 5),
                CornerRadius = new CornerRadius(16),
                Tag = id,
                BorderThickness = new Thickness(0),
            };
            chip.Click += (_, _) => JumpToAnchor(id);
            TocPanel.Children.Add(chip);
            tocChips.Add(chip);
        }
        TocScroll.Visibility = tocChips.Count == 0 ? Visibility.Collapsed : Visibility.Visible;
        TocScroll.ChangeView(0, null, null, true);
        AnimateIn(tocChips, 6, 16, 6f);

        DocPanel.Children.Clear();
        var body = DocRenderer.Render(html, ctx);
        body.Spacing = 0;
        DocPanel.Children.Add(body);
        AnimateIn(body.Children, 5, 20);

        /* 上一页 / 下一页 */
        var navBar = BuildPrevNext(page.Slug);
        if (navBar != null) DocPanel.Children.Add(navBar);

        DocScroll.ChangeView(null, 0, null, true);
        SelectNavItem(page.Slug);
        try
        {
            var anim = ConnectedAnimationService.GetForCurrentView().GetAnimation("docTitle");
            if (anim != null)
            {
                anim.Configuration = new BasicConnectedAnimationConfiguration();
                anim.TryStart(PageTitle);
            }
        }
        catch { /* 连通动画失败不影响打开页面 */ }
        DispatcherQueue.TryEnqueue(() =>
        {
            if (_renderCtx != ctx || _view != "page") return;
            if (anchor != null) JumpToAnchor(anchor);
            UpdateActiveSection();
        });
    }

    private FrameworkElement? BuildPrevNext(string slug)
    {
        var flat = _lib.FlatSlugs(_lang);
        var i = flat.IndexOf(slug);
        if (i < 0) return null;
        var row = new Grid { Margin = new Thickness(0, 26, 0, 0), ColumnSpacing = 12 };
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
        row.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });

        FrameworkElement NavCard(string title, string label, string target, bool right)
        {
            var panel = new StackPanel { Spacing = 3, HorizontalAlignment = right ? HorizontalAlignment.Right : HorizontalAlignment.Left };
            panel.Children.Add(new TextBlock { Text = label, FontSize = 12, Foreground = (Brush)Application.Current.Resources["TextFillColorTertiaryBrush"] });
            panel.Children.Add(new TextBlock
            {
                Text = CleanTitle(title),
                FontSize = 14.5,
                TextWrapping = TextWrapping.Wrap,
                TextAlignment = right ? TextAlignment.Right : TextAlignment.Left,
            });
            var btn = new Button
            {
                Content = panel,
                CornerRadius = new CornerRadius(16),
                HorizontalAlignment = HorizontalAlignment.Stretch,
                HorizontalContentAlignment = right ? HorizontalAlignment.Right : HorizontalAlignment.Left,
                Padding = new Thickness(14, 10, 14, 11),
                Background = (Brush)Application.Current.Resources["CardBackgroundFillColorDefaultBrush"],
                BorderBrush = (Brush)Application.Current.Resources["CardStrokeColorDefaultBrush"],
                BorderThickness = new Thickness(1),
            };
            btn.Click += (_, _) => OpenPage(target, null, true);
            return btn;
        }

        if (i > 0)
        {
            var prev = flat[i - 1];
            var card = NavCard(PageTitleOf(prev), "上一页", prev, false);
            Grid.SetColumn(card, 0);
            row.Children.Add(card);
        }
        if (i < flat.Count - 1)
        {
            var next = flat[i + 1];
            var card = NavCard(PageTitleOf(next), "下一页", next, true);
            Grid.SetColumn(card, 1);
            row.Children.Add(card);
        }
        return row;
    }

    private string PageTitleOf(string slug)
    {
        var p = _lib.Page(_lang, slug);
        return p == null ? slug : (string.IsNullOrEmpty(p.Title) ? p.Slug : p.Title);
    }

    private Button? _activeChip;
    private void UpdateActiveSection()
    {
        if (_view != "page" || _renderCtx == null || !DocPanel.IsLoaded) return;
        Button? current = null;
        foreach (var chip in TocPanel.Children.OfType<Button>())
        {
            if (chip.Tag is not string id || !_renderCtx.Anchors.TryGetValue(id, out var target) || !target.IsLoaded) continue;
            current ??= chip;
            var y = target.TransformToVisual(DocScroll).TransformPoint(default).Y;
            if (y > DocScroll.ViewportHeight * .1 + 8) break;
            current = chip;
        }
        if (current == null || current == _activeChip) return;
        if (_activeChip != null) SelectChip(_activeChip, false);
        _activeChip = current;
        SelectChip(current, true);
        current.StartBringIntoView(new BringIntoViewOptions { AnimationDesired = MotionEnabled });
    }

    private void JumpToAnchor(string? anchor)
    {
        if (string.IsNullOrEmpty(anchor) || _renderCtx == null) return;
        if (!_renderCtx.Anchors.TryGetValue(anchor, out var target)) return;
        target.StartBringIntoView(new BringIntoViewOptions
        {
            AnimationDesired = MotionEnabled,
            VerticalAlignmentRatio = 0.08,
        });
        if (MotionEnabled && _renderCtx.Flash.TryGetValue(anchor, out var overlay)) FlashOverlay(overlay);
    }

    private static void FlashOverlay(FrameworkElement overlay)
    {
        overlay.Opacity = 0;
        var sb = new Storyboard();
        var anim = new DoubleAnimationUsingKeyFrames();
        anim.KeyFrames.Add(new LinearDoubleKeyFrame { Value = 1, KeyTime = KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(140)) });
        anim.KeyFrames.Add(new LinearDoubleKeyFrame { Value = 1, KeyTime = KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(900)) });
        anim.KeyFrames.Add(new LinearDoubleKeyFrame { Value = 0, KeyTime = KeyTime.FromTimeSpan(TimeSpan.FromMilliseconds(1600)) });
        Storyboard.SetTarget(anim, overlay);
        Storyboard.SetTargetProperty(anim, "Opacity");
        sb.Children.Add(anim);
        sb.Begin();
    }

    /// <summary>WinUI 的连通动画：结果卡的标题「飞」到文档页标题上</summary>
    private static void PrepareTitleAnimation(Border card)
    {
        try
        {
            if (MotionEnabled && card.Tag is UIElement src)
                ConnectedAnimationService.GetForCurrentView().PrepareToAnimate("docTitle", src);
        }
        catch { /* 不支持就跳过 */ }
    }

    private void OnPageBack(object sender, RoutedEventArgs e) => GoBack();

    private void GoBack()
    {
        if (_view == "page" && _history.Count > 0)
        {
            var last = _history[^1];
            _history.RemoveAt(_history.Count - 1);
            var page = _lib.Page(_lang, last.Slug);
            if (page != null)
            {
                var keep = _currentPage;
                _currentPage = null;   /* 避免再次压栈 */
                OpenPage(last.Slug, last.Anchor, false);
                if (_currentPage == null) _currentPage = keep;
                BackButton.Visibility = Visibility.Visible;
                return;
            }
        }
        if (_view == "page" && !string.IsNullOrWhiteSpace(SearchBox.Text)) SetView("results");
        else if (_view == "results") ShowHome();
        else if (_view == "page") ShowHome();
    }

    private void SelectNavItem(string slug)
    {
        foreach (var obj in Nav.MenuItems)
            if (obj is NavigationViewItem item && item.Tag as string == slug)
            {
                Nav.SelectedItem = item;
                return;
            }
    }

    /* ---------------- 语言 / 主题 ---------------- */
    private void OnLangChanged(SelectorBar sender, SelectorBarSelectionChangedEventArgs args)
    {
        var selected = sender.SelectedItem;
        if (selected == null) return;
        var lang = selected == LangEnItem ? "en" : "zh";
        if (lang == _lang) return;
        _lang = lang;
        _history.Clear();
        BuildNav();
        if (_view == "page" && _currentPage != null) OpenPage(_currentPage.Slug, null, false);
        else if (_view == "results") RunSearch(SearchBox.Text);
        else ShowHome();
        Toast(_lang == "zh" ? "已切换为中文翻译文档" : "已切换为英文原版文档");
    }

    private void SyncLangBar()
    {
        LangBar.SelectedItem = _lang == "en" ? LangEnItem : LangZhItem;
    }

    private void ToggleLanguage()
    {
        LangBar.SelectedItem = _lang == "zh" ? LangEnItem : LangZhItem;
    }

    private void OnToggleTheme(object sender, RoutedEventArgs e) => ToggleTheme();

    private void ToggleTheme()
    {
        _theme = _theme == "dark" ? "light" : "dark";
        ApplyTheme(_theme);
        if (_view == "page" && _currentPage != null) OpenPage(_currentPage.Slug, null, false);
        else if (_view == "results") RunSearch(SearchBox.Text);
        else ShowHome();
        Toast(_theme == "dark" ? "已切换为深色主题" : "已切换为浅色主题");
    }

    private void ApplyTheme(string theme)
    {
        _theme = theme;
        var dark = theme == "dark";
        Root.RequestedTheme = dark ? ElementTheme.Dark : ElementTheme.Light;
        NativeTheme.Dark = dark;
        ThemeIcon.Glyph = dark ? "\uE706" : "\uE793";
    }

    /* ---------------- 更新检测 ---------------- */
    private void OnCheckUpdate(object sender, RoutedEventArgs e) => _ = CheckUpdatesAsync();

    private async Task CheckUpdatesAsync()
    {
        StatusUpdate.Text = "正在检查更新…";
        var info = await UpdateChecker.CheckAsync(_meta);
        if (!info.Ok)
        {
            StatusUpdate.Text = "无法检查更新：" + info.Error;
            return;
        }
        if (!info.ZhNewer && !info.EnNewer)
        {
            StatusUpdate.Text = "文档已是最新（" + DateTime.Now.ToString("HH:mm") + " 检查）";
            return;
        }
        StatusUpdate.Text = "检测到文档更新";

        var lines = new List<string>();
        if (info.ZhNewer) lines.Add("中文翻译文档：Gitee 仓库有新提交（" + info.ZhSha[..Math.Min(7, info.ZhSha.Length)] + "）");
        if (info.EnNewer) lines.Add("英文官方文档：已更新到 v" + info.EnVersion + "（本地为 v" + _meta.EnVersion + "）");

        var dialog = new ContentDialog
        {
            XamlRoot = Root.XamlRoot,
            Title = "检测到文档更新",
            Content = new TextBlock
            {
                Text = string.Join("\n", lines) +
                       "\n\n原生版目前只提供更新提示：同步文档请用仓库里的更新脚本重建 data 目录，再重新打开应用。",
                TextWrapping = TextWrapping.Wrap,
            },
            PrimaryButtonText = info.ZhNewer ? "查看提交" : "打开官方文档",
            CloseButtonText = "知道了",
            DefaultButton = ContentDialogButton.Primary,
        };
        var result = await dialog.ShowAsync();
        if (result == ContentDialogResult.Primary)
            OpenExternal(info.ZhNewer ? info.ZhUrl : _meta.EnDocsUrl);
    }

    /* ---------------- 外链 / 原文 ---------------- */
    private void OnOpenSource(object sender, RoutedEventArgs e)
    {
        if (_currentPage == null) return;
        OpenExternal(_lang == "zh"
            ? "https://gitee.com/kurororo666/Renpydoc-ranslate/blob/master/source/" + _currentPage.Slug + ".rst"
            : "https://www.renpy.org/doc/html/" + _currentPage.Slug + ".html");
    }

    private void OnOpenZhRepo(object sender, RoutedEventArgs e)
        => OpenExternal("https://gitee.com/kurororo666/Renpydoc-ranslate");

    private void OnOpenEnDocs(object sender, RoutedEventArgs e)
        => OpenExternal(string.IsNullOrEmpty(_meta.EnDocsUrl) ? "https://www.renpy.org/doc/html/" : _meta.EnDocsUrl);

    private static void OpenExternal(string url)
    {
        try
        {
            Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
        }
        catch { /* 没有浏览器时忽略 */ }
    }

    private void Toast(string message) => StatusUpdate.Text = message;

    /* ---------------- 自检用的内部钩子（--selftest 时由 SelfTest 调用） ---------------- */

    internal string DebugState()
    {
        var active = ViewHost.Children.Count == 0
            ? "(空)"
            : ViewHost.Children[0] == HomeScroll ? "home"
            : ViewHost.Children[0] == ResultsHost ? "results"
            : ViewHost.Children[0] == PageHost ? "page" : "?";
        return "view=" + _view + " | ViewHost 子节点=" + ViewHost.Children.Count + " (" + active + ")" +
               " | 首页块=" + HomePanel.Children.Count +
               " | 结果卡=" + ResultsPanel.Children.Count +
               " | 正文块=" + DocPanel.Children.Count +
               " | 目录芯片=" + TocPanel.Children.Count +
               " | 标题=" + PageTitle.Text +
               " | 状态栏=" + StatusDocs.Text + " / " + StatusUpdate.Text;
    }

    internal void DebugOpenPage(string slug) => OpenPage(slug, null, true);
    internal void DebugSearch(string q) { SearchBox.Text = q; RunSearch(q); }
    internal void DebugHome() => ShowHome();
    internal void DebugSwitchLang(string lang) { LangBar.SelectedItem = lang == "en" ? LangEnItem : LangZhItem; }
    internal void DebugToggleTheme() => ToggleTheme();
    internal void DebugJump(string anchor) => JumpToAnchor(anchor);
    internal void DebugBack() => GoBack();
}
