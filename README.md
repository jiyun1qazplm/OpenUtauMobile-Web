# OpenUtau Mobile 网页版

浏览器里的歌声合成编辑器：导入 UTAU 声库、写歌词、编辑音符与表情、播放、导出 WAV、读写 USTX 工程。

**在线使用**：部署后访问 `https://<用户名>.github.io/OpenUtauMobile-Web/`（部署方法见 [DEPLOY.md](DEPLOY.md)）
**本地使用**：双击 `index.html`

![编辑器](screenshot.png)

## 能做什么

- 导入 UTAU 声库（zip 或文件夹），存进浏览器本地，不上传服务器
- 真实 USTX 读写（与 OpenUtau 内核字段一致）
- 音符 / 歌词 / 表情曲线 / 曲速 / 节拍 / 调性编辑，撤消重做
- 播放、缩混导出 WAV（16/24/32bit）或分轨导出
- 深色 / 浅色主题，手机手势（左右滑动移时间线、上下滑动翻音高、双指缩放）

## 限制

- 演唱引擎是浏览器端重新实现的简化版，音色不与原版 worldline 逐采样一致
- DiffSinger / Vogen 声库可导入但不能在浏览器里推理
- 依赖项管理、伴奏分离、干声转换等 App 特有功能未实现

界面、图标、字标来自 [OpenUtau Mobile](https://github.com/vocoder712/OpenUtauMobile)（Apache-2.0）。本页面不是官方 OpenUtau。
