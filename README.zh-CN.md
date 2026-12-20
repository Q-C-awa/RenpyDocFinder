# RenPyDoc Finder

[English](README.md)

离线查阅 Ren'Py 中文译文和英文原文。可以直接搜索中文关键词、变量名或 API，例如 `对话`、`config.name`、`renpy.say`。

## 使用

- 搜索时，空格表示同时匹配，`|` 表示任选其一。用双引号搜索完整短语，如 `"screen language"`。
- 切换中英文时尽量保留阅读位置。目录中的 `EN` 表示该页仅有英文原文。
- 代码块支持语法高亮和复制。点击插图可预览，双击缩放，放大后可拖动查看。
- 阅读和搜索无需联网。需要更新文档时，在桌面版或 Android 版中点击「检查更新」。

常用快捷键：`Ctrl+K` 搜索，`Ctrl+B` 开关目录，`Alt+E` 切换语言，`Alt+T` 切换主题。

## 从源码运行

已有 `data/` 文档数据时，直接打开 `index.html`。首次从源码生成索引，需要 Node.js 18 或更高版本。在项目根目录执行以下命令，按实际位置修改英文 HTML 和中文 RST 目录：

    node build/build.mjs --en-dir ../renpy_en --zh-dir ../renpy_cn/source

## 来源与许可

- [Ren'Py 官方文档](https://www.renpy.org/doc/html/) · [源码](https://github.com/renpy/renpy)
- [社区中文翻译](https://gitee.com/kurororo666/Renpydoc-ranslate)，感谢逆转咸鱼、被诅咒的章鱼等译者。

本项目为非官方工具。程序代码采用 MIT 许可，文档和图片遵循各自来源的许可条款。
