#!/usr/bin/env python3
"""把 OpenUtau Mobile 的真实图标/Logo/应用图标内联进单文件网页。"""
import base64
import io
import os
import re
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
APP = os.path.join(ROOT, "OpenUtauMobile")
ICONS = os.path.join(APP, "Resources", "Icons")

ICON_NAMES = [
    "add", "open", "microphone", "options", "back", "delete", "edit", "play",
    "pause", "save", "undo", "redo", "settings", "anchor", "sine", "magnet",
    "magnet-off", "rename", "note", "edit-off", "edit-pit", "forward-ios",
    "phonemizer", "expand-more", "expand-less", "select", "copy", "paste",
    "selectall", "extension", "folder", "file",
]

FILE_BY_NAME = {
    "add": "ic_sharp_add",
    "open": "ic_sharp_folder_open",
    "microphone": "mingcute_microphone_fill",
    "options": "ion_options_sharp",
    "back": "ic_sharp_arrow_back",
    "delete": "ic_sharp_delete",
    "edit": "ic_sharp_edit",
    "play": "ic_sharp_play_arrow",
    "pause": "ic_sharp_pause",
    "save": "ic_sharp_save",
    "undo": "ic_sharp_undo",
    "redo": "ic_sharp_redo",
    "settings": "ic_sharp_settings",
    "anchor": "iconamoon_cursor_fill",
    "sine": "ph_wave_sine",
    "magnet": "tabler_magnet",
    "magnet-off": "tabler_magnet_off",
    "rename": "bxs_rename",
    "note": "ic_sharp_music_note",
    "edit-off": "edit_off",
    "edit-pit": "edit_pit",
    "forward-ios": "ic_sharp_arrow_forward_ios",
    "phonemizer": "phonemizer",
    "expand-more": "ic_sharp_expand_more",
    "expand-less": "ic_sharp_expand_less",
    "select": "icon_select",
    "copy": "icon_copy",
    "paste": "icon_paste",
    "selectall": "icon_selectall",
    "extension": "ic_sharp_extension",
    "folder": "ic_sharp_folder",
    "file": "ic_sharp_insert_drive_file",
}


def read_icon(name, theme="light"):
    fn = os.path.join(ICONS, theme, FILE_BY_NAME[name] + "_" + theme + ".svg")
    with open(fn, "r", encoding="utf-8") as f:
        svg = f.read()
    vb = re.search(r'viewBox="([^"]+)"', svg)
    inner = re.sub(r"^.*?<svg[^>]*>", "", svg, flags=re.S)
    inner = re.sub(r"</svg>\s*$", "", inner, flags=re.S)
    inner = inner.replace('fill="#000000"', 'fill="currentColor"')
    inner = inner.replace('fill="#ffffff"', 'fill="currentColor"')
    inner = inner.replace('fill="#e0e0e0"', 'fill="currentColor"')
    inner = re.sub(r"<\?xml[^>]*\?>", "", inner)
    return vb.group(1), inner.strip()


def build_sprite():
    parts = []
    for name in ICON_NAMES:
        try:
            vb, inner = read_icon(name)
        except FileNotFoundError:
            continue
        parts.append(
            f'<symbol id="ico-{name}" viewBox="{vb}">{inner}</symbol>'
        )
    return '<svg xmlns="http://www.w3.org/2000/svg" style="display:none" aria-hidden="true">' + "".join(parts) + "</svg>"


def build_logotype(theme):
    fn = os.path.join(ICONS, theme, "logotype_" + theme + ".svg")
    with open(fn, "r", encoding="utf-8") as f:
        svg = f.read()
    svg = re.sub(r"<\?xml[^>]*\?>", "", svg)
    svg = svg.replace("fill: #000000;", "fill: currentColor;")
    svg = svg.replace("fill: #ffffff;", "fill: currentColor;")
    svg = re.sub(r'\sid="_图层_1"\s*data-name="图层 1"', "", svg)
    svg = svg.replace("<defs>", "<defs>")
    return svg.strip()


def build_appicon(size=192):
    from PIL import Image

    fn = os.path.join(APP, "Resources", "AppIcon", "appicon.png")
    im = Image.open(fn).convert("RGBA")
    im = im.resize((size, size), Image.LANCZOS)
    buf = io.BytesIO()
    im.save(buf, format="PNG", optimize=True)
    return "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode()


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    src = os.path.join(here, "template.html")
    out = os.path.abspath(os.path.join(here, "..", "index.html"))
    with open(src, "r", encoding="utf-8") as f:
        html = f.read()
    with open(os.path.join(here, "style.css"), "r", encoding="utf-8") as f:
        css = f.read()
    libs = os.environ.get("OU_LIBS", os.path.join(here, "vendor"))
    parts = []
    for rel in ["js-yaml/dist/js-yaml.min.js", "fflate/umd/index.js"]:
        with open(os.path.join(libs, rel), "r", encoding="utf-8") as f:
            parts.append("/* ---- " + rel + " ---- */\n" + f.read())
    for name in ["ustx.js", "phonemizer.js", "engine.js", "bankstore.js", "render.js", "data.js"]:
        with open(os.path.join(here, "js", name), "r", encoding="utf-8") as f:
            parts.append(f.read())
    with open(os.path.join(here, "app_new.js"), "r", encoding="utf-8") as f:
        parts.append(f.read())
    js = "\n;\n".join(parts)
    html = html.replace("/*@CSS@*/", css)
    html = html.replace("/*@JS@*/", js)
    html = html.replace("<!--@SPRITE@-->", build_sprite())
    html = html.replace("<!--@LOGOTYPE_LIGHT@-->", build_logotype("light"))
    html = html.replace("<!--@LOGOTYPE_DARK@-->", build_logotype("dark"))
    html = html.replace("<!--@APPICON@-->", build_appicon())
    with open(out, "w", encoding="utf-8") as f:
        f.write(html)
    print("built", out, len(html), "bytes")


if __name__ == "__main__":
    main()
