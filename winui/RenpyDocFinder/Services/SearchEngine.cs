using System.Text;
using System.Text.RegularExpressions;

namespace RenpyDocFinder.Services;

public sealed class SearchToken
{
    public string Raw = "";
    public string Norm = "";
    public bool IsCjk;
    public bool IsPhrase;
    public string? CjkChars;
}

public sealed class IndexEntry
{
    public PageInfo Page = null!;
    public SectionInfo Sec = null!;
    public string Text = "";
    public string TitleLower = "";
    public string PageTitleLower = "";
    public string Cjk = "";
    public HashSet<string> Bigrams = new();
    public List<string> Words = new();
    public HashSet<string> WordSet = new();
}

public sealed class TermEntry
{
    public PageInfo Page = null!;
    public TermInfo Term = null!;
    public string NameLower = "";
    public string Kind = "api";
    public bool Alias;
}

public sealed class DocIndex
{
    public List<IndexEntry> Entries = new();
    public List<TermEntry> Terms = new();
    public Dictionary<string, TermEntry> TermByName = new();
}

public sealed class Range2
{
    public int Start;
    public int End;
    public Range2(int s, int e) { Start = s; End = e; }
}

public sealed class ScoreHit
{
    public double Score;
    public List<Range2> Ranges = new();
}

public sealed class SectionHit
{
    public SectionInfo Sec = null!;
    public double Score;
    public List<Range2> Ranges = new();
}

public sealed class PageHit
{
    public PageInfo Page = null!;
    public List<SectionHit> Secs = new();
    public double Best;
}

public sealed class TermHit
{
    public TermEntry Entry = null!;
    public double Score;
}

public sealed class SearchOutcome
{
    public List<TermHit> Terms = new();
    public List<PageHit> Pages = new();
    public int Milliseconds;
}

/// <summary>
/// 字符级模糊搜索：从电脑版网页端 app.js 逐函数移植（索引结构、打分、片段高亮规则完全一致），
/// 所以原生版与网页版搜出来的顺序是一致的。
/// </summary>
public static class SearchEngine
{
    private static readonly Regex CjkRe = new("[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]", RegexOptions.Compiled);
    private static readonly Regex WordRe = new("[a-z0-9_$]+(?:\\.[a-z0-9_$]+)*", RegexOptions.Compiled);
    private static readonly Regex TokenRe = new("\"([^\"]+)\"|'([^']+)'|\\S+", RegexOptions.Compiled);
    private static readonly Regex WsRe = new("\\s+", RegexOptions.Compiled);
    private static readonly Regex CamelRe = new("(?=[A-Z])", RegexOptions.Compiled);

    public static string NormalizeWs(string? s) => WsRe.Replace(s ?? "", " ").Trim();

    /* ---------------- 建索引 ---------------- */
    public static DocIndex BuildIndex(List<PageInfo> pages)
    {
        var idx = new DocIndex();
        foreach (var p in pages)
        {
            foreach (var sec in p.Sections)
            {
                var secText = NormalizeWs(sec.Text);
                var full = NormalizeWs(sec.Title + " " + secText + " " + p.Title);
                var e = new IndexEntry
                {
                    Page = p,
                    Sec = sec,
                    Text = full,
                    TitleLower = NormalizeWs(sec.Title),
                    PageTitleLower = NormalizeWs(p.Title),
                };
                var lower = full.ToLowerInvariant();
                var sb = new StringBuilder();
                foreach (var ch in lower)
                    if (CjkRe.IsMatch(ch.ToString())) sb.Append(ch);
                e.Cjk = sb.ToString();
                for (var i = 0; i + 1 < e.Cjk.Length; i++) e.Bigrams.Add(e.Cjk.Substring(i, 2));
                foreach (Match m in WordRe.Matches(lower))
                {
                    var w = m.Value;
                    if (!e.WordSet.Add(w)) continue;
                    e.Words.Add(w);
                    foreach (var part in w.Split('.'))
                        if (part.Length > 0 && part != w && e.WordSet.Add(part))
                            e.Words.Add(part);
                }
                idx.Entries.Add(e);
            }
            foreach (var tm in p.Terms)
            {
                var te = new TermEntry
                {
                    Page = p,
                    Term = tm,
                    NameLower = (tm.Name ?? "").ToLowerInvariant(),
                    Kind = string.IsNullOrEmpty(tm.Kind) ? "api" : tm.Kind,
                    Alias = tm.Alias,
                };
                idx.Terms.Add(te);
                if (!idx.TermByName.ContainsKey(te.NameLower)) idx.TermByName[te.NameLower] = te;
            }
        }
        return idx;
    }

    /* ---------------- 查询解析 ---------------- */
    public static List<SearchToken> Tokenize(string q)
    {
        var tokens = new List<SearchToken>();
        foreach (Match m in TokenRe.Matches(q))
        {
            var raw = m.Groups[1].Success ? m.Groups[1].Value : (m.Groups[2].Success ? m.Groups[2].Value : m.Value);
            if (raw.Length == 0) continue;
            tokens.Add(MakeToken(raw));
        }
        return tokens;
    }

    private static SearchToken MakeToken(string raw)
    {
        var norm = raw.ToLowerInvariant();
        var isCjk = CjkRe.IsMatch(norm);
        var isPhrase = norm.Trim().Contains(' ');
        string? cjkChars = null;
        if (isCjk)
        {
            var sb = new StringBuilder();
            foreach (var ch in norm)
                if (CjkRe.IsMatch(ch.ToString())) sb.Append(ch);
            cjkChars = sb.ToString();
        }
        return new SearchToken { Raw = raw, Norm = norm, IsCjk = isCjk, IsPhrase = isPhrase, CjkChars = cjkChars };
    }

    private static int CountChar(string s, string c)
    {
        var n = 0;
        for (var i = 0; i < s.Length; i++) if (s[i].ToString() == c) n++;
        return n;
    }

    private static List<Range2> WordRanges(string text, string word)
    {
        var ranges = new List<Range2>();
        var lower = text.ToLowerInvariant();
        var w = word.ToLowerInvariant();
        if (w.Length == 0) return ranges;
        var i = 0;
        while (i < lower.Length)
        {
            var pos = lower.IndexOf(w, i, StringComparison.Ordinal);
            if (pos < 0) break;
            ranges.Add(new Range2(pos, pos + w.Length));
            i = pos + 1;
        }
        return ranges;
    }

    private static List<int>? SubseqPositions(string text, string needle)
    {
        var pos = new List<int>();
        var ti = 0;
        for (var i = 0; i < text.Length && ti < needle.Length; i++)
            if (text[i] == needle[ti]) { pos.Add(i); ti++; }
        return ti == needle.Length ? pos : null;
    }

    public static int Levenshtein(string a, string b)
    {
        if (a == b) return 0;
        var m = a.Length;
        var n = b.Length;
        if (m == 0) return n;
        if (n == 0) return m;
        var prev = new int[n + 1];
        var cur = new int[n + 1];
        for (var i = 0; i <= n; i++) prev[i] = i;
        for (var i = 1; i <= m; i++)
        {
            cur[0] = i;
            for (var j = 1; j <= n; j++)
            {
                var cost = a[i - 1] == b[j - 1] ? 0 : 1;
                cur[j] = Math.Min(Math.Min(prev[j] + 1, cur[j - 1] + 1), prev[j - 1] + cost);
            }
            (prev, cur) = (cur, prev);
        }
        return prev[n];
    }

    private static List<string> Trigrams(string s)
    {
        var list = new List<string>();
        for (var i = 0; i + 3 <= s.Length; i++) list.Add(s.Substring(i, 3));
        return list;
    }

    /* ---------------- 打分 ---------------- */
    private static ScoreHit? TokenScoreEntry(IndexEntry e, SearchToken t)
    {
        if (t.IsPhrase)
        {
            var lp = e.Text.ToLowerInvariant().IndexOf(t.Norm, StringComparison.Ordinal);
            if (lp < 0) return null;
            return new ScoreHit { Score = 90 - Math.Min(lp, 60) * 0.25, Ranges = { new Range2(lp, lp + t.Norm.Length) } };
        }
        if (t.IsCjk)
        {
            var cs = t.CjkChars;
            if (string.IsNullOrEmpty(cs)) return null;
            if (cs.Length == 1)
            {
                var cnt = CountChar(e.Cjk, cs);
                if (cnt == 0) return null;
                var p1 = e.Cjk.IndexOf(cs, StringComparison.Ordinal);
                return new ScoreHit { Score = 26 + Math.Min(cnt, 5) * 3, Ranges = { new Range2(p1, p1 + 1) } };
            }
            var exact = e.Cjk.IndexOf(cs, StringComparison.Ordinal);
            if (exact >= 0)
                return new ScoreHit { Score = 100 - Math.Min(exact, 60) * 0.3, Ranges = { new Range2(exact, exact + cs.Length) } };
            var bigrams = new List<string>();
            for (var i = 0; i + 1 < cs.Length; i++) bigrams.Add(cs.Substring(i, 2));
            var hit = bigrams.Count(b => e.Bigrams.Contains(b));
            var cover = bigrams.Count == 0 ? 0 : (double)hit / bigrams.Count;
            var seq = SubseqPositions(e.Cjk, cs);
            if (cover >= 1.0 - 1e-9 && seq != null)
            {
                var gap = seq[^1] - seq[0] + 1;
                var density = (double)cs.Length / gap;
                var r = new ScoreHit { Score = 52 + density * 28 };
                foreach (var p in seq) r.Ranges.Add(new Range2(p, p + 1));
                return r;
            }
            if (cover >= 0.5 && seq != null)
            {
                var r = new ScoreHit { Score = 22 + cover * 30 };
                foreach (var p in seq) r.Ranges.Add(new Range2(p, p + 1));
                return r;
            }
            return null;
        }

        /* 拉丁词 */
        var name = t.Norm;
        if (name.Length == 0) return null;
        if (e.WordSet.Contains(name)) return new ScoreHit { Score = 100, Ranges = WordRanges(e.Text, name) };

        string? bestPrefix = null;
        foreach (var wd in e.Words)
            if (wd.Length > name.Length && wd.StartsWith(name, StringComparison.Ordinal))
                if (bestPrefix == null || wd.Length < bestPrefix.Length) bestPrefix = wd;
        if (bestPrefix != null)
            return new ScoreHit
            {
                Score = 52 + Math.Min(name.Length / (double)Math.Max(bestPrefix.Length, 1) * 22, 22),
                Ranges = WordRanges(e.Text, bestPrefix)
            };

        string? bestSub = null;
        foreach (var wd in e.Words)
            if (wd.Length > name.Length && wd.Contains(name, StringComparison.Ordinal))
                if (bestSub == null || wd.Length < bestSub.Length) bestSub = wd;
        if (bestSub != null) return new ScoreHit { Score = 44, Ranges = WordRanges(e.Text, bestSub) };

        var tgrams = Trigrams(name);
        var bestDice = 0.0;
        string? bestWord = null;
        if (tgrams.Count > 0)
        {
            var tset = new HashSet<string>(tgrams);
            foreach (var wd in e.Words)
            {
                if (Math.Abs(wd.Length - name.Length) > 3) continue;
                var wtri = Trigrams(wd);
                if (wtri.Count == 0) continue;
                var wset = new HashSet<string>();
                var common = 0;
                foreach (var tri in wtri)
                    if (wset.Add(tri) && tset.Contains(tri)) common++;
                var dice = 2.0 * common / (tgrams.Count + wset.Count);
                if (dice > bestDice) { bestDice = dice; bestWord = wd; }
            }
        }
        if (bestDice >= 0.55 && bestWord != null)
            return new ScoreHit { Score = 20 + bestDice * 35, Ranges = WordRanges(e.Text, bestWord) };

        if (name.Length >= 3)
        {
            var maxD = name.Length >= 6 ? 2 : 1;
            foreach (var wd in e.Words)
                if (Math.Abs(wd.Length - name.Length) <= maxD && Levenshtein(wd, name) <= maxD)
                    return new ScoreHit { Score = 18, Ranges = WordRanges(e.Text, wd) };
        }

        var parts = CamelRe.Split(name).Where(x => x.Length > 0).ToArray();
        if (parts.Length > 1)
        {
            var lowerText = e.Text.ToLowerInvariant();
            if (parts.All(p => lowerText.Contains(p.ToLowerInvariant(), StringComparison.Ordinal)))
                return new ScoreHit { Score = 40 };
        }
        return null;
    }

    private static double? TokenScoreTerm(TermEntry te, SearchToken t)
    {
        if (t.IsCjk || t.IsPhrase) return null;
        var n = te.NameLower;
        var q = t.Norm;
        if (n.Length == 0 || q.Length == 0) return null;
        if (n == q) return 150;
        if (n.StartsWith(q, StringComparison.Ordinal)) return 78 + Math.Min(q.Length / (double)Math.Max(n.Length, 1) * 22, 22);
        if (n.Contains(q, StringComparison.Ordinal)) return 64;
        var tgrams = Trigrams(q);
        var tri = Trigrams(n);
        if (tgrams.Count > 0 && tri.Count > 0)
        {
            var nset = new HashSet<string>(tri);
            var common = tgrams.Count(x => nset.Contains(x));
            var dice = 2.0 * common / (tgrams.Count + tri.Count);
            if (dice >= 0.6) return 30 + dice * 35;
        }
        if (q.Length >= 4 && Levenshtein(n, q) <= 2) return 28;
        return null;
    }

    private static double TitleBonus(IndexEntry e, SearchToken t)
    {
        double b = 0;
        if (t.IsCjk && !string.IsNullOrEmpty(t.CjkChars))
        {
            if (e.TitleLower.Contains(t.CjkChars, StringComparison.Ordinal)) b += 20;
            if (e.PageTitleLower.Contains(t.CjkChars, StringComparison.Ordinal)) b += 32;
        }
        else if (!t.IsPhrase)
        {
            var q = t.Norm;
            if (e.TitleLower.ToLowerInvariant().Contains(q, StringComparison.Ordinal)) b += 20;
            if (e.PageTitleLower.ToLowerInvariant().Contains(q, StringComparison.Ordinal)) b += 32;
        }
        return b;
    }

    private sealed class Matched
    {
        public IndexEntry Entry = null!;
        public double Score;
        public List<Range2> Ranges = new();
    }

    private static List<Matched>? MatchGroup(DocIndex idx, List<SearchToken> tokens)
    {
        if (tokens.Count == 0) return null;
        Dictionary<IndexEntry, Matched>? matched = null;
        foreach (var token in tokens)
        {
            var cur = new Dictionary<IndexEntry, Matched>();
            foreach (var e in idx.Entries)
            {
                var r = TokenScoreEntry(e, token);
                if (r != null) cur[e] = new Matched { Entry = e, Score = r.Score, Ranges = new List<Range2>(r.Ranges) };
            }
            if (cur.Count == 0) return null;
            if (matched == null) { matched = cur; continue; }
            var inter = new Dictionary<IndexEntry, Matched>();
            foreach (var kv in cur)
                if (matched.TryGetValue(kv.Key, out var prev))
                {
                    var m = new Matched { Entry = kv.Value.Entry, Score = prev.Score + kv.Value.Score };
                    m.Ranges.AddRange(prev.Ranges);
                    m.Ranges.AddRange(kv.Value.Ranges);
                    inter[kv.Key] = m;
                }
            matched = inter;
            if (matched.Count == 0) return null;
        }
        if (matched == null) return null;
        var outList = new List<Matched>();
        foreach (var m in matched.Values)
        {
            var bonus = 0.0;
            foreach (var t in tokens) bonus += TitleBonus(m.Entry, t);
            outList.Add(new Matched { Entry = m.Entry, Score = m.Score + bonus, Ranges = m.Ranges });
        }
        outList.Sort((a, b) => b.Score.CompareTo(a.Score));
        return outList;
    }

    /* ---------------- 搜索入口 ---------------- */
    public static SearchOutcome Search(DocIndex idx, string q)
    {
        var started = Environment.TickCount;
        var outcome = new SearchOutcome();
        q = (q ?? "").Trim();
        if (q.Length == 0) return outcome;

        var groups = q.Split('|').Select(g => g.Trim()).Where(g => g.Length > 0).ToList();
        if (groups.Count == 0) return outcome;
        var groupTokens = groups.Select(Tokenize).Where(t => t.Count > 0).ToList();

        var merged = new Dictionary<IndexEntry, Matched>();
        foreach (var tokens in groupTokens)
        {
            var gr = MatchGroup(idx, tokens);
            if (gr == null) continue;
            foreach (var item in gr)
                if (!merged.TryGetValue(item.Entry, out var prev) || item.Score > prev.Score)
                    merged[item.Entry] = item;
        }
        var entries = merged.Values.ToList();
        entries.Sort((a, b) => b.Score.CompareTo(a.Score));

        if (groupTokens.Count == 1 && groupTokens[0].Count == 1)
        {
            var token = groupTokens[0][0];
            var scored = new List<TermHit>();
            if (idx.TermByName.TryGetValue(token.Norm, out var exactTe))
            {
                var s0 = TokenScoreTerm(exactTe, token);
                if (s0 != null) scored.Add(new TermHit { Entry = exactTe, Score = s0.Value });
            }
            foreach (var te in idx.Terms)
            {
                if (te.NameLower == token.Norm) continue;
                var s = TokenScoreTerm(te, token);
                if (s != null) scored.Add(new TermHit { Entry = te, Score = s.Value });
            }
            scored.Sort((a, b) => b.Score.CompareTo(a.Score));
            outcome.Terms = scored.Take(40).ToList();
        }

        var pageMap = new Dictionary<PageInfo, PageHit>();
        var order = new List<PageHit>();
        foreach (var e in entries)
        {
            if (!pageMap.TryGetValue(e.Entry.Page, out var rec))
            {
                rec = new PageHit { Page = e.Entry.Page };
                pageMap[e.Entry.Page] = rec;
                order.Add(rec);
            }
            if (rec.Secs.Count < 3)
                rec.Secs.Add(new SectionHit { Sec = e.Entry.Sec, Score = e.Score, Ranges = e.Ranges });
        }
        foreach (var pr in order) pr.Best = pr.Secs.Count > 0 ? pr.Secs[0].Score : 0;
        outcome.Pages = order.OrderByDescending(x => x.Best).Take(70).ToList();

        outcome.Milliseconds = Math.Max(1, Environment.TickCount - started);
        return outcome;
    }

    /* ---------------- 片段与高亮（移植 collectRanges / makeSnippet） ---------------- */
    public static List<Range2> CollectRanges(string text, List<SearchToken> tokens)
    {
        var ranges = new List<Range2>();
        foreach (var token in tokens)
        {
            if (token.IsCjk && !string.IsNullOrEmpty(token.CjkChars))
            {
                var cs = token.CjkChars;
                if (cs.Length == 1)
                {
                    var i0 = 0;
                    while (i0 < text.Length)
                    {
                        var p = text.IndexOf(cs, i0, StringComparison.Ordinal);
                        if (p < 0) break;
                        ranges.Add(new Range2(p, p + 1));
                        i0 = p + 1;
                    }
                }
                else if (text.Contains(cs, StringComparison.Ordinal))
                {
                    var i2 = 0;
                    while (i2 < text.Length)
                    {
                        var p = text.IndexOf(cs, i2, StringComparison.Ordinal);
                        if (p < 0) break;
                        ranges.Add(new Range2(p, p + cs.Length));
                        i2 = p + 1;
                    }
                }
                else
                {
                    var seq = SubseqPositions(text, cs);
                    if (seq != null) foreach (var p in seq) ranges.Add(new Range2(p, p + 1));
                }
            }
            else if (!token.IsPhrase)
            {
                var found = false;
                if (token.Norm.Length > 0)
                {
                    try
                    {
                        var re = new Regex("\\b" + Regex.Escape(token.Norm) + "\\b", RegexOptions.IgnoreCase);
                        foreach (Match m in re.Matches(text))
                        {
                            ranges.Add(new Range2(m.Index, m.Index + m.Length));
                            found = true;
                        }
                    }
                    catch (Exception) { /* 正则异常时退回 indexOf */ }
                }
                if (!found && token.Norm.Length > 0)
                {
                    var lower = text.ToLowerInvariant();
                    var q3 = token.Norm.ToLowerInvariant();
                    var i3 = 0;
                    while (i3 < text.Length)
                    {
                        var p = lower.IndexOf(q3, i3, StringComparison.Ordinal);
                        if (p < 0) break;
                        ranges.Add(new Range2(p, p + q3.Length));
                        i3 = p + 1;
                    }
                }
            }
            else
            {
                var lower = text.ToLowerInvariant();
                var q4 = token.Norm.ToLowerInvariant();
                var i4 = 0;
                while (i4 < text.Length)
                {
                    var p = lower.IndexOf(q4, i4, StringComparison.Ordinal);
                    if (p < 0) break;
                    ranges.Add(new Range2(p, p + q4.Length));
                    i4 = p + 1;
                }
            }
        }
        ranges.Sort((a, b) => a.Start != b.Start ? a.Start.CompareTo(b.Start) : a.End.CompareTo(b.End));
        var merged = new List<Range2>();
        foreach (var r in ranges)
        {
            var last = merged.Count > 0 ? merged[^1] : null;
            if (last != null && r.Start <= last.End + 1)
            {
                if (r.End > last.End) last.End = r.End;
            }
            else merged.Add(new Range2(r.Start, r.End));
        }
        return merged;
    }

    /// <summary>做一段摘要：窗口跟着第一个命中词走，返回纯文本与其中的命中区间</summary>
    public static string MakeSnippet(string rawText, List<SearchToken> tokens, out List<Range2> marks, int budget = 168)
    {
        var text = NormalizeWs(rawText);
        marks = new List<Range2>();
        var ranges = CollectRanges(text, tokens);
        if (ranges.Count == 0)
        {
            if (text.Length <= budget) return text;
            return text.Substring(0, budget) + "…";
        }
        var r0 = ranges[0];
        var start = Math.Max(0, r0.Start - 34);
        var end = Math.Min(text.Length, Math.Max(r0.End + 80, start + 60));
        if (start > 0)
        {
            var sp = text.IndexOf(' ', start);
            if (sp >= 0 && sp < r0.Start) start = sp + 1;
        }
        if (end < text.Length)
        {
            var sp2 = text.LastIndexOf(' ', end);
            if (sp2 > r0.End) end = sp2;
        }
        var win = text.Substring(start, end - start);
        foreach (var r in CollectRanges(win, tokens))
            marks.Add(new Range2(r.Start, r.End));
        return (start > 0 ? "…" : "") + win + (end < text.Length ? "…" : "");
    }
}
