# 部署到 GitHub Pages

本目录就是一个可直接发布的静态站点（无构建、无依赖，`index.html` 为单文件成品）。

## 方式一：网页上传（不需要命令行）

1. 在 GitHub 新建仓库，例如 `OpenUtauMobile-Web`（Public）
2. 仓库页 → **Add file → Upload files**，把本目录里**除 `src/` 以外**的文件全部拖进去（`index.html`、`icon-192.png`、`icon-512.png`、`manifest.webmanifest`、`sw.js`、`.nojekyll`、`README.md`、`LICENSE.txt`）
   - 想保留源码也可以一起上传 `src/`
3. **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main` / folder: `/ (root)` → Save**
4. 1～2 分钟后访问 `https://<你的用户名>.github.io/OpenUtauMobile-Web/`

## 方式二：命令行

```bash
cd OpenUtauMobile-Web
git init
git add .
git commit -m "OpenUtau Mobile web"
git branch -M main
git remote add origin https://github.com/<你的用户名>/OpenUtauMobile-Web.git
git push -u origin main
```

推送后开 Pages（同上面的 Settings → Pages），或用 GitHub Actions 自动发布。

## 注意事项

- `.nojekyll` 必须保留：没有它 GitHub Pages 会跳过下划线开头的文件
- 站点是纯静态 HTTPS 页面，声库导入、播放、导出 WAV 都在浏览器本地完成，**声库不会上传到任何服务器**（存在浏览器 IndexedDB 里）
- 手机打开后可「添加到主屏幕」，`manifest.webmanifest` 已配置，离线也能再打开（Service Worker 缓存）
- 前提：使用现代手机浏览器（Chrome / Edge / Safari 15+）；iOS Safari 需要用户点击后才允许播放声音
