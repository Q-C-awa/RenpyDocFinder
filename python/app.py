#!/usr/bin/env python3
"""Windows desktop entry point. The UI lives in winui/RenpyDocFinder."""
from pathlib import Path
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[1]
PROJECT = ROOT / 'winui' / 'RenpyDocFinder' / 'RenpyDocFinder.csproj'
OUTPUT = ROOT / 'winui' / 'publish' / 'win-x64'
EXE = OUTPUT / 'RenpyDocFinder.exe'


def ensure_native_app():
    required = (EXE, OUTPUT / 'RenpyDocFinder.dll', OUTPUT / 'App.xbf',
                OUTPUT / 'MainWindow.xbf', OUTPUT / 'RenpyDocFinder.pri',
                OUTPUT / 'data' / 'meta.js')
    if all(path.is_file() for path in required):
        return
    dotnet = shutil.which('dotnet') or Path('D:/dotnet/dotnet.exe')
    if not Path(dotnet).is_file():
        raise RuntimeError('没有找到 WinUI 程序。请先安装 .NET 8 SDK，或使用完整的 Windows 发行目录。')
    if not (ROOT / 'data' / 'meta.js').is_file():
        node = shutil.which('node')
        if not node:
            raise RuntimeError('缺少离线文档数据，请安装 Node.js 后运行 node build/build.mjs。')
        subprocess.run([node, 'build/build.mjs'], cwd=ROOT, check=True)
    subprocess.run([dotnet, 'publish', PROJECT, '-c', 'Release', '-r', 'win-x64',
                    '--self-contained', 'true', '-o', OUTPUT], cwd=ROOT, check=True)
    for path in required:
        if not path.is_file():
            raise RuntimeError(f'WinUI 输出不完整：{path}')


def main():
    if sys.platform != 'win32':
        from legacy_webview import main as legacy_main
        return legacy_main()
    ensure_native_app()
    return subprocess.call([EXE, *sys.argv[1:]], cwd=OUTPUT)


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, RuntimeError, subprocess.CalledProcessError) as exc:
        message = f'启动 WinUI 失败：{exc}'
        if sys.stderr is not None:
            print(message, file=sys.stderr)
        else:
            import ctypes
            ctypes.windll.user32.MessageBoxW(None, message, 'Renpy文档查询', 16)
        sys.exit(1)
