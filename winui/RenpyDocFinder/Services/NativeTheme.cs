using Microsoft.UI.Xaml.Media;
using Windows.UI;

namespace RenpyDocFinder.Services;

/// <summary>
/// 原生渲染用的配色：与 WinUI 主题资源（TextFillColorPrimary、CardBackgroundFillColorDefault 等）
/// 同一套取值，深浅色各一份。切主题时重建内容即可，不需要重启应用。
/// </summary>
public static class NativeTheme
{
    public static bool Dark { get; set; }

    private static Color Parse(string hex)
    {
        hex = hex.TrimStart('#');
        byte a = 255, r, g, b;
        if (hex.Length == 8)
        {
            a = Convert.ToByte(hex.Substring(0, 2), 16);
            r = Convert.ToByte(hex.Substring(2, 2), 16);
            g = Convert.ToByte(hex.Substring(4, 2), 16);
            b = Convert.ToByte(hex.Substring(6, 2), 16);
        }
        else
        {
            r = Convert.ToByte(hex.Substring(0, 2), 16);
            g = Convert.ToByte(hex.Substring(2, 2), 16);
            b = Convert.ToByte(hex.Substring(4, 2), 16);
        }
        return Color.FromArgb(a, r, g, b);
    }

    private static SolidColorBrush B(string light, string dark) => new(Parse(Dark ? dark : light));

    public static SolidColorBrush Text => B("#E4000000", "#FFFFFF");
    public static SolidColorBrush TextSecondary => B("#9E000000", "#C5FFFFFF");
    public static SolidColorBrush TextTertiary => B("#72000000", "#87FFFFFF");
    public static SolidColorBrush Accent => B("#005FB8", "#60CDFF");
    public static SolidColorBrush AccentText => B("#005A9E", "#99EBFF");

    public static SolidColorBrush CodeBg => B("#FAFAFA", "#1E1E1E");
    public static SolidColorBrush CodeFg => B("#1B1B1B", "#E6E6E6");
    public static SolidColorBrush CodeBorder => B("#14000000", "#24FFFFFF");
    public static SolidColorBrush InlineCodeFg => B("#0F2F52", "#9CDCFE");
    public static SolidColorBrush InlineCodeBg => B("#12000000", "#1AFFFFFF");
    public static SolidColorBrush MarkBg => B("#66FFB900", "#4DFFB900");
    public static SolidColorBrush TableHead => B("#0A000000", "#0FFFFFFF");
    public static SolidColorBrush TableBorder => B("#17000000", "#24FFFFFF");
    public static SolidColorBrush CardBg => B("#B3FFFFFF", "#0DFFFFFF");
    public static SolidColorBrush Subtleish => B("#09000000", "#0FFFFFFF");
    public static SolidColorBrush AccentSoft => B("#1A005FB8", "#2460CDFF");

    /* 语法高亮：浅色用 Visual Studio 浅色主题，深色用 VS Code 深色主题 */
    public static SolidColorBrush Tok(string kind) => kind switch
    {
        "kw" => B("#0000FF", "#569CD6"),
        "str" => B("#A31515", "#CE9178"),
        "com" => B("#008000", "#6A9955"),
        "num" => B("#098658", "#B5CEA8"),
        "lbl" => B("#AF00DB", "#C586C0"),
        "dec" => B("#795E26", "#DCDCAA"),
        "builtin" => B("#267F99", "#4EC9B0"),
        "fn" => B("#795E26", "#DCDCAA"),
        "op" => B("#3B3B3B", "#C8C8C8"),
        "prop" => B("#001080", "#9CDCFE"),
        _ => CodeFg,
    };
}
