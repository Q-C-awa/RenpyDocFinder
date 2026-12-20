using System.Text;
using System.Text.RegularExpressions;

namespace RenpyDocFinder.Services;

/// <summary>代码块里的一段（text + 语法类别），类别与网页版 .tok-* 一致。</summary>
public sealed class CodeSeg
{
    public string Text = "";
    public string Kind = "";   // com / str / dec / num / kw / builtin / lbl / prop / fn / op / ""
    public CodeSeg(string text, string kind) { Text = text; Kind = kind; }
}

/// <summary>
/// Ren'Py / Python 代码高亮：规则与电脑版网页端 app.js 的 highlightCode 一致
/// （注释 / 字符串 / 装饰器 / 数字 / 关键字 / 内建 / 标签 / 属性 / 函数名 / 运算符）。
/// </summary>
public static class Highlight
{
    private static readonly string[] PyKw =
    {
        "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del", "elif", "else",
        "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal", "not",
        "or", "pass", "raise", "return", "try", "while", "with", "yield",
    };

    private static readonly string[] RenpyKw =
    {
        "define", "default", "init", "python", "early", "hide", "screen", "label", "menu", "return", "call", "jump",
        "if", "elif", "else", "while", "for", "in", "with", "at", "transform", "image", "style", "translate",
        "say", "window", "nvl", "centered", "extend", "voice", "scene", "show", "play", "queue", "stop", "pause",
        "pass", "and", "or", "not", "is", "from", "import", "as", "def", "class", "break", "continue",
        "try", "except", "finally", "raise", "global", "nonlocal", "lambda", "yield", "assert", "del", "on", "action",
        "contains", "use", "transclude", "block", "time", "true", "false", "textbutton", "imagebutton", "text", "key", "timer",
        "bar", "vbar", "hbox", "vbox", "grid", "fixed", "frame", "window", "viewport", "side", "drag", "draggable",
        "droppable", "drag_group", "imagemap", "hotspot", "hotbar", "ground", "insensitive", "mousearea", "null", "input", "button", "add",
        "has", "modal", "tag", "zorder", "variant", "predict", "roll_forward", "sensitive", "event", "music", "sound", "audio",
        "replaced", "replace", "behind", "onlayer", "layer", "end", "while",
    };

    private static readonly string[] PyBuiltin =
    {
        "abs", "all", "any", "bin", "bool", "bytes", "callable", "chr", "classmethod", "compile", "complex", "delattr",
        "dict", "dir", "divmod", "enumerate", "eval", "exec", "filter", "float", "format", "frozenset", "getattr", "globals",
        "hasattr", "hash", "help", "hex", "id", "input", "int", "isinstance", "issubclass", "iter", "len", "list",
        "locals", "map", "max", "memoryview", "min", "next", "object", "oct", "open", "ord", "pow", "print",
        "property", "range", "repr", "reversed", "round", "set", "setattr", "slice", "sorted", "staticmethod", "str", "sum",
        "super", "tuple", "type", "vars", "zip", "self", "cls", "None", "True", "False",
    };

    private static readonly string[] RenpyBuiltin =
    {
        "renpy", "config", "store", "persistent", "gui", "Character", "DynamicCharacter", "Say", "Transform", "Sprite", "Movie", "ATL",
        "dissolve", "fade", "pixellate", "move", "ease", "easein", "easeout", "easeinleft", "easeinright", "easeintop", "easeinbottom", "easeoutleft",
        "easeoutright", "easeouttop", "easeoutbottom", "moveinleft", "moveinright", "moveintop", "moveinbottom", "moveoutleft", "moveoutright", "moveouttop", "moveoutbottom", "zoomin",
        "zoomout", "zoominout", "vpunch", "hpunch", "blinds", "squares", "wipeleft", "wiperight", "wipeup", "wipedown", "slideleft", "slideright",
        "slideup", "slidedown", "slideawayleft", "slideawayright", "slideawayup", "slideawaydown", "pushleft", "pushright", "pushup", "pushdown", "irisin", "irisout",
        "ImageDissolve", "AlphaDissolve", "CropMove", "PushMove", "ComposeTransition", "MultipleTransition", "DictTransitions", "notify", "screenshot", "quit", "restart", "fullscreen",
        "end_game", "error", "say", "input", "jump_out_of_context", "call_in_new_context", "invoke_in_new_context", "smoothstep", "linear", "None", "True", "False",
        "true", "false",
    };

    private static readonly string[] RenpyProp =
    {
        "pos", "xpos", "ypos", "anchor", "xanchor", "yanchor", "align", "xalign", "yalign", "offset", "xoffset", "yoffset",
        "size", "xsize", "ysize", "area", "width", "height", "color", "text_color", "background", "padding", "margin", "spacing",
        "first_indent", "line_spacing", "xfill", "yfill", "fit", "xfit", "yfit", "min_width", "min_height", "xminimum", "yminimum", "xmaximum",
        "ymaximum", "minimum", "layout", "subtitle", "bold", "italic", "underline", "strikethrough", "font", "kerning", "size_group", "text_align",
        "layout_native", "line_overlap_split", "xcenter", "ycenter", "zoom", "rotate", "alpha", "additive", "nearest", "matrixcolor", "shader", "crop",
        "corner_radii", "foreground", "idle", "hover", "insensitive", "selected", "insensitive_child", "action", "activate_sound", "alternate", "style_text", "style_prefix",
        "focus_mask", "keyboard_focus", "tooltip", "scope", "at", "on", "if", "horizontal", "vertical", "xpadding", "ypadding", "first_spacing",
        "box_layout", "box_wrap", "box_wrap_spacing", "order_reverse", "child", "children", "adjust_spacing", "antialias", "black_color", "cursor", "debug", "drop_shadow",
        "hover_background", "hyperlink_functions", "idle_color", "insensitive_background", "justify", "language", "line_leading", "newline_indent", "outlines", "parent", "rest_indent", "ruby_style",
        "selected_color", "selected_background", "slow_abortable", "slow_cps", "slow_cps_multiplier", "text_y_fudge", "angle", "around", "crop_relative", "delay", "events", "rotate_pad",
        "subpixel", "tile", "xanchor", "xoffset", "warper", "start", "end", "who_color", "what_color", "cps", "ctc", "ctc_pause",
        "ctc_position", "who_prefix", "who_suffix", "what_prefix", "what_suffix", "window_background", "window_left_padding", "window_right_padding", "window_top_padding", "window_bottom_padding", "window_xpos", "window_ypos",
        "window_xanchor", "window_yanchor", "window_xalign", "window_yalign", "window_xfill", "window_yfill", "window_xsize", "window_ysize", "window_xminimum", "window_yminimum", "window_xmaximum", "window_ymaximum",
        "range", "value", "adjustment", "changed", "hovered", "unhovered", "fadein", "fadeout", "loop", "noloop",
    };

    private static readonly string[] LblPrev =
    {
        "label", "screen", "transform", "style", "init", "translate", "with", "at", "behind", "onlayer", "as", "play",
        "queue", "stop", "music", "sound", "audio", "voice", "call", "jump", "show", "scene", "hide", "image",
        "define",
    };

    private static readonly HashSet<string> PyKwSet = new(PyKw);
    private static readonly HashSet<string> RenpyKwSet = new(RenpyKw);
    private static readonly HashSet<string> PyBuiltinSet = new(PyBuiltin);
    private static readonly HashSet<string> RenpyBuiltinSet = new(RenpyBuiltin);
    private static readonly HashSet<string> PropSet = new(RenpyProp);
    private static readonly HashSet<string> LblPrevSet = new(LblPrev);

    private static readonly Regex CodeRe = new(
        "(#[^\\n]*)" +
        "|([rRuUbBfF]{0,2}\"\"\"[\\s\\S]*?\"\"\"|[rRuUbBfF]{0,2}'''[\\s\\S]*?''')" +
        "|([rRuUbBfF]{0,2}\"(?:[^\"\\\\\\n]|\\\\.)*\"|[rRuUbBfF]{0,2}'(?:[^'\\\\\\n]|\\\\.)*')" +
        "|(@[A-Za-z_]\\w*)" +
        "|(\\b0[xX][0-9a-fA-F]+\\b|\\b0[bB][01]+\\b|\\b\\d[\\d_]*(?:\\.[\\d_]*)?(?:[eE][+-]?\\d+)?\\b)" +
        "|([A-Za-z_]\\w*(?=\\s*\\())" +
        "|((?:\\*\\*|==|!=|<=|>=|->|=>|<<|>>|\\+=|-=|\\*=|/=|%=|&=|\\|=|\\^=|//))" +
        "|([+\\-*/%<>=!&|^~:])" +
        "|(\\$)" +
        "|(\\b[A-Za-z_]\\w*\\b)",
        RegexOptions.Compiled);

    public static string GuessLanguage(string code, string? declared)
    {
        var d = (declared ?? "").ToLowerInvariant();
        if (d == "python" || d == "py") return "python";
        if (d == "renpy" || d == "rpy") return "renpy";
        var c = code ?? "";
        if (Regex.IsMatch(c, "^\\s*(label|screen|transform|style|init|define|default|show|scene|menu)\\b", RegexOptions.Multiline))
            return "renpy";
        if (Regex.IsMatch(c, "^\\s*(def|class|import|from|return|if|for|while|try|with)\\b", RegexOptions.Multiline))
            return "python";
        return "text";
    }

    public static List<CodeSeg> Tokenize(string src, string lang)
    {
        var isPy = lang == "python";
        var kw = isPy ? PyKwSet : RenpyKwSet;
        var builtin = isPy ? PyBuiltinSet : RenpyBuiltinSet;
        var segs = new List<CodeSeg>();
        var pos = 0;
        var prevWord = "";

        void PushText(string t, string kind)
        {
            if (t.Length == 0) return;
            if (segs.Count > 0 && segs[^1].Kind == kind) segs[^1].Text += t;
            else segs.Add(new CodeSeg(t, kind));
        }

        foreach (Match m in CodeRe.Matches(src))
        {
            PushText(src.Substring(pos, m.Index - pos), "");
            var token = m.Value;
            var cls = "";
            var ch = token[0];
            if (ch == '#') cls = "com";
            else if (ch == '"' || ch == '\'') cls = "str";
            else if ((ch == 'r' || ch == 'R' || ch == 'u' || ch == 'U' || ch == 'b' || ch == 'B' || ch == 'f' || ch == 'F')
                     && token.Length > 1 && (token[1] == '"' || token[1] == '\'')) cls = "str";
            else if (ch == '@') cls = "dec";
            else if (char.IsDigit(ch)) cls = "num";
            else if (ch == '$') cls = "kw";
            else if (char.IsLetter(ch) || ch == '_')
            {
                if (kw.Contains(token)) cls = "kw";
                else if (builtin.Contains(token)) cls = "builtin";
                else if (prevWord.Length > 0 && LblPrevSet.Contains(prevWord)) cls = "lbl";
                else if (!isPy && PropSet.Contains(token)) cls = "prop";
                else if (m.Groups[6].Success) cls = "fn";
                prevWord = token;
            }
            else cls = "op";
            PushText(token, cls);
            pos = m.Index + m.Length;
        }
        PushText(src.Substring(pos), "");
        return segs;
    }
}
