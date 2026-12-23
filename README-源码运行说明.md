# 爪印 · 源码运行说明

本目录是从 `源码/` 复制到最终提交包的源码副本，保留运行所需文件，不含 `node_modules/` 与 `dist/` 构建产物。历史构建请查看交接包根目录的 `历史构建/`。

## 一、环境

- Windows x64
- Node.js（需支持 `node:sqlite`，建议使用项目开发时使用的 Node 22+/Electron 45 配套版本）
- npm

## 二、本地运行

```bash
npm install
npm start
```

## 三、构建安装包

```bash
npm run dist
```

产物默认在 `dist/爪印-0.1.0-安装包.exe`。若 electron-builder 在“解包默认 Electron 分发包”阶段卡死，可先清理残留的 `electron-builder` / `7za` 进程后重试；本机最终版使用缓存的 Electron zip 手动解包，并通过 `--config.electronDist=...` 完成构建，详见《08-验证与自检/爪印-安装包验证记录.md》。

## 四、目录结构

- `main.js`：Electron 主进程、IPC、文件与数据库操作。
- `preload.js`：通过 contextBridge 暴露最小 API。
- `src/ai.js`、`src/config.js`、`src/db.js`：模型调用、配置持久化、SQLite 数据访问。
- `renderer/`：原生 HTML/CSS/JS 与 canvas 绘制、assets 图片。
- `build/icon.ico`：Windows 应用图标（16/24/32/48/64/128/256px）。
- `package.json`：依赖、脚本与 electron-builder 配置。

## 五、数据位置

源码版与安装包版共用 `%APPDATA%/爪印/`，包含 `data/pawmeme.db`、`config.json`、`photos/`、`stickers/`、`backgrounds/`。卸载或重置前请自行备份。

## 六、已知限制

- Git 历史在 https://github.com/zeyu28794-png/zhuayin（不少于 12 次真实提交）；本源码副本是最终工作目录快照，不含 .git 目录。
- 默认已预填火山方舟北京地域接口地址、豆包 Seedream 图像模型 `doubao-seedream-5-0-flash-260915` 与 `768x768` 出图尺寸；API Key 不写入源码，需自行在设置页填写。文本模型默认留空，请填写已开通的豆包视觉文本模型，不要填生图模型 ID。
- 不配置模型时，AI 文案与 Q 版出图不可用，但手写文案、套版、保存与导出可用。
- 图像模型按张计费，接口不支持 mask 局部编辑，本版本不生成 GIF。
