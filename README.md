# RenPyDoc Finder

[中文说明](README.zh-CN.md)

Browse the English Ren'Py documentation and its community Chinese translation offline. Search by keyword, variable, or API name, such as `dialogue`, `config.name`, or `renpy.say`.

## Usage

- Separate terms with spaces to match all of them, or use `|` to match any of them. Use quotes for an exact phrase, such as `"screen language"`.
- Switch languages without losing your place when a matching section is available. The `EN` badge marks English-only pages.
- Copy syntax-highlighted examples or click an image to preview it. Double-click to zoom and drag to pan.
- Reading and search work offline. To sync new documentation, connect to the internet and check for updates in the desktop or Android app.

Shortcuts: `Ctrl+K` search, `Ctrl+B` toggle sidebar, `Alt+E` switch language, `Alt+T` switch theme.

## Run from source

If `data/` already contains the documentation, open `index.html`. Otherwise, use Node.js 18 or later to build the index from the project root. Adjust the paths to your English HTML and Chinese RST files:

    node build/build.mjs --en-dir ../renpy_en --zh-dir ../renpy_cn/source

## Sources and license

- [Official Ren'Py documentation](https://www.renpy.org/doc/html/) · [Source](https://github.com/renpy/renpy)
- [Chinese translation](https://gitee.com/kurororo666/Renpydoc-ranslate) by 逆转咸鱼, 被诅咒的章鱼, and other contributors.

This is an unofficial tool. The MIT license covers the application code only. Documentation and images retain their original licenses.
