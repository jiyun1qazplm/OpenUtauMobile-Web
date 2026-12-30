#!/usr/bin/env python3
"""把图标/Logo/应用图标内联进单文件网页。

模板占位：
  /*@CSS@*/              ← src/style.css
  /*@JS@*/               ← vendor 库 + js 模块 + app_new.js
  <!--@SPRITE@-->        ← assets/sprite.svg
  <!--@LOGOTYPE_LIGHT@--> / <!--@LOGOTYPE_DARK@--> ← assets/logotype_*.svg
  <!--@APPICON@-->       ← assets/appicon.png (base64)

说明：图标/Logo/应用图标资源最初来自上游 OpenUtau Mobile 仓库，提取后存放在
src/assets/，构建不再依赖上层目录里的安卓源码。换图标时替换 assets 里的文件即可。
"""
import base64
import os

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(HERE, "assets")

# 拼接顺序：vendor 库 → 本地 js 模块 → 界面代码
VENDOR = [
    ("js-yaml/dist/js-yaml.min.js", "js-yaml/dist/js-yaml.min.js"),
    ("fflate/umd/index.js", "fflate/umd/index.js"),
    ("vendor/zipjs/zipjs.browser.js", "zipjs/zipjs.browser.js"),
    ("vendor/iconv/iconv-lite.browser.js", "iconv/iconv-lite.browser.js"),
]
MODULES = ["ustx.js", "phonemizer.js", "engine.js", "bankstore.js", "render.js", "data.js"]


def read_text(path):
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def build_appicon():
    with open(os.path.join(ASSETS, "appicon.png"), "rb") as f:
        return "data:image/png;base64," + base64.b64encode(f.read()).decode()


def main():
    here = HERE
    out = os.path.abspath(os.path.join(here, "..", "index.html"))
    html = read_text(os.path.join(here, "template.html"))
    css = read_text(os.path.join(here, "style.css"))
    libs = os.environ.get("OU_LIBS", os.path.join(here, "vendor"))
    parts = []
    for header, rel in VENDOR:
        parts.append("/* ---- " + header + " ---- */\n" + read_text(os.path.join(libs, rel)))
    for name in MODULES:
        parts.append(read_text(os.path.join(here, "js", name)))
    js = "\n;\n".join(parts)
    # 界面代码直接接在 data.js 之后（与原构建一致，不插入分隔符）
    js += read_text(os.path.join(here, "app_new.js"))
    html = html.replace("/*@CSS@*/", css)
    html = html.replace("/*@JS@*/", js)
    html = html.replace("<!--@SPRITE@-->", read_text(os.path.join(ASSETS, "sprite.svg")))
    html = html.replace("<!--@LOGOTYPE_LIGHT@-->", read_text(os.path.join(ASSETS, "logotype_light.svg")))
    html = html.replace("<!--@LOGOTYPE_DARK@-->", read_text(os.path.join(ASSETS, "logotype_dark.svg")))
    html = html.replace("<!--@APPICON@-->", build_appicon())
    with open(out, "w", encoding="utf-8") as f:
        f.write(html)
    print("built", out, len(html), "bytes")


if __name__ == "__main__":
    main()
