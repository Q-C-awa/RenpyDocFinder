# RenpyDoc Finder —— WinUI 3 桌面版（电脑端）

电脑端界面用**真正的 WinUI 3 库**写：`Microsoft.UI.Xaml`（Windows App SDK 1.8 里的 WinUI 3），
不是用 HTML / CSS 去模仿 WinUI 外观。文档数据与手机版、旧网页版共用同一份构建产物（`data/` 目录）。

## 为什么是 Windows App SDK

`D:\Renpy_docx\ui\microsoft-ui-xaml-main` 是 WinUI 的**源码仓库**（XAML 框架本体，只能在微软内部
的构建环境里编译），应用要引用的是它的发行形态：NuGet 上的 `Microsoft.WindowsAppSDK`，
其中携带的 `Microsoft.UI.Xaml` 就是 WinUI 3 控件库。所以这里按官方方式引用这个包，
里面用到的每个控件都是 WinUI 自己的实现（不是自绘的仿制品）：

| 界面部分 | 用到的 WinUI 控件 / 能力 |
| --- | --- |
| 窗口背景 | `MicaBackdrop`（Windows 11 系统云母材质，由系统合成） |
| 左侧文档目录 | `NavigationView`（分组标题 `NavigationViewItemHeader`、`NavigationViewItem`、内置选中指示条动画） |
| 搜索框 | `AutoSuggestBox`（`QueryIcon="Find"`） |
| 语言切换 | `SelectorBar` + `SelectorBarItem`（自带滑块指示器动画） |
| 主题 / 更新按钮 | `Button` + `FontIcon`（Segoe Fluent Icons） |
| 首页 / 搜索结果 | `ScrollViewer` + `StackPanel` + `Border`（卡片）+ `RichTextBlock`（摘要高亮） |
| 文档正文 | `TextBlock`（标题）、`RichTextBlock` + `Run`/`Hyperlink`（段落、行内代码、站内链接）、`Grid`（表格）、`InfoBar`（提示块）、`Image`（插图）、`ScrollViewer` + 复制 `Button`（代码块） |
| 更新提示 | `ContentDialog` |
| 载入中 | `ProgressRing` |
| 状态栏 | `Border` + `TextBlock` |

## 动画（全部是 WinUI 自己的动效，不是 CSS 动画）

- `MicaBackdrop` 系统材质
- `EntranceThemeTransition` + `RepositionThemeTransition` + `ContentThemeTransition`
  挂在视图宿主上，切换首页 / 搜索 / 文档页时由框架播放入场与重新排布转场，主题切换也走框架过渡
- `ConnectedAnimationService`：搜索结果卡片的标题「飞」到文档页标题上
- Composition 逐项入场（`AnimateIn`）：`Vector3KeyFrameAnimation` + Fluent 缓动
  `cubic-bezier(0,0,0,1)`，最多错开 14 项、步进 26ms，不会拖长
- Composition 悬停/按下（`WireCardMotion`）：卡片上浮 + `ThemeShadow` 投影 + 轻微缩放
- 定位高亮：`Storyboard` 驱动 `Opacity` 关键帧，跳到锚点时标题闪一层强调色
- `NavigationView` / `SelectorBar` / `ProgressRing` / `ContentDialog` 的自带动画

## 代码结构

```
winui/RenpyDocFinder/
  App.xaml(.cs)            应用入口、资源（字体、正文样式）
  MainWindow.xaml(.cs)     界面：导航 + 命令区 + 三块视图 + 状态栏
  Services/
    JsData.cs              读 data 目录下的构建产物（meta.js / *.chunk.*.js / *.pages.*.js）
    Models.cs              页面 / 章节 / 词条 / 导航 数据结构
    DocLibrary.cs          索引层按需加载、正文层懒加载
    SearchEngine.cs        字符级模糊搜索（从网页版 app.js 逐函数移植，顺序一致）
    Highlight.cs           代码块语法高亮（Ren'Py / Python）
    DocRenderer.cs         正文 HTML → WinUI 控件
    NativeTheme.cs         深浅色配色（与 WinUI 主题资源同源取值）
    UpdateChecker.cs       Gitee 提交 + renpy.org 版本号更新检测
    SelfTest.cs            --selftest：数据 / 搜索 / 渲染 / 界面链路自检
```

## 构建

需要 .NET SDK 8（本机装在 `D:\dotnet`）：

```
D:\dotnet\dotnet.exe build   winui\RenpyDocFinder\RenpyDocFinder.csproj -c Debug   -r win-x64
D:\dotnet\dotnet.exe publish winui\RenpyDocFinder\RenpyDocFinder.csproj -c Release -r win-x64 --self-contained true -o winui\publish\win-x64
```

工程属性：`WindowsPackageType=None`（免安装直接跑）、`WindowsAppSDKSelfContained=true`（自带
Windows App SDK 运行时，目标机器不用另装）、`SelfContained=true`（自带 .NET 运行时）。
构建时会把 `data/*.js` 与 `assets/docimg` 复制到输出目录，所以发布目录可以整个拷走。

## 自检与验证

```
RenpyDocFinder.exe --selftest
```

会在 exe 同目录写 `selftest.txt`，内容包括：meta 读取、两种语言的页数与正文可取页数、
建索引条目数、5 个查询的命中与耗时、一页正文的渲染块数与锚点、以及界面链路
（首页 → 打开 bubble 页 → 锚点跳转 → 搜索 → 清空 → 切英文 → 切主题 → 返回 → 回首页）。
开发时就用它替代人工点按来确认链路通不通。

## 当前限制

- 应用内「同步文档」还是提示性质：原生版不做 JS 重建索引那套，检测到更新会弹 `ContentDialog`
  并给出来源链接；要更新数据请用仓库的文档更新流程重建 `data/` 后再打开应用。
- 文档插图只从本地 `assets/docimg` 查找（网页版那些在线兜底源没有搬过来），
  找不到时显示一行占位文字。
