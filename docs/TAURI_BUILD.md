# Tauri 桌面应用构建指南

## 前置环境

### 1. Rust 工具链（GNU）

本项目使用 GNU 工具链（不需要 Visual Studio Build Tools）。

`powershell
# 下载 GNU 版 rustup 安装器
Invoke-WebRequest -Uri "https://static.rust-lang.org/rustup/dist/x86_64-pc-windows-gnu/rustup-init.exe" -OutFile "C:\Users\Yihao_Gu\AppData\Local\Temp\rustup-init.exe"
& "C:\Users\Yihao_Gu\AppData\Local\Temp\rustup-init.exe" -y --default-host x86_64-pc-windows-gnu

# 重启终端后验证
rustc --version   # 应显示 x86_64-pc-windows-gnu
cargo --version
`

### 2. MinGW-w64（通过 MSYS2）

Rust GNU 工具链需要 MinGW-w64 提供 dlltool.exe 等链接器工具。

`powershell
# 安装 MSYS2: https://www.msys2.org/
# 安装后，将 C:\msys64\mingw64\bin 加入系统 PATH
`

验证：

`powershell
dlltool.exe --version   # 应输出版本号
`

### 3. WebView2 Runtime

Windows 10 1803+ 通常已内置 WebView2 Runtime。如未安装：
https://developer.microsoft.com/microsoft-edge/webview2/

### 4. Node.js

`powershell
node --version   # >= 18
npm --version
`

## 构建步骤

### 开发模式

`powershell
cd <项目根目录>
npm install
npx tauri dev
`

### 生产构建

`powershell
npm install
npx tauri build
`

安装包输出位置：

`
src-tauri\target\release\bundle\nsis\AutoSpectra Overlay_0.6.0_x64-setup.exe
`

## 已知问题

### WebView2Loader.dll 打包

**问题**：GNU 工具链不会自动将 WebView2Loader.dll 打包进 NSIS 安装程序，导致安装后运行报错"找不到 WebView2Loader.dll"。

**解决方案**：在 	auri.conf.json 的 undle.resources 中显式映射：

`json
"resources": {
  "target/release/WebView2Loader.dll": "WebView2Loader.dll"
}
`

这会将 DLL 从 src-tauri/target/release/ 复制到安装根目录（与 exe 同级）。

**首次构建限制**：fresh clone 后第一次 
px tauri build 可能失败，因为 DLL 在 Rust 编译阶段才生成，而 Tauri 打包阶段检查 resources 路径时 DLL 尚不存在。解决方法：

`powershell
# 先运行一次 dev 模式（生成 DLL）
npx tauri dev
# Ctrl+C 退出后，再构建
npx tauri build
`

### beforeBuildCommand 平台兼容性

	auri.conf.json 中的 eforeBuildCommand 使用了 Windows set 命令：

`json
"beforeBuildCommand": "set TAURI_ENVIRONMENT=production&& npm run build"
`

这确保 Vite 构建时使用相对路径 ./（桌面）而非 /autospectra-overlay/（Web）。该命令仅在 Windows cmd.exe 中有效。如在 macOS/Linux 上构建，需改用 xport TAURI_ENVIRONMENT=production && npm run build。

### MSVC 工具链（可选，推荐长期使用）

如果已安装 Visual Studio Build Tools，可切换到 MSVC 工具链以避免上述 DLL 打包问题：

`powershell
rustup toolchain install stable-x86_64-pc-windows-msvc
rustup default stable-x86_64-pc-windows-msvc
npx tauri build
`

MSVC 工具链会自动打包 WebView2Loader.dll，无需 undle.resources 映射。

## 平台抽象层

本项目通过 src/lib/platform.ts 实现双端共存：

| 操作 | 桌面（Tauri） | Web |
|------|---------------|-----|
| 文件保存 | @tauri-apps/plugin-dialog save + plugin-fs writeFile | Blob + <a download> |
| 文件打开 | @tauri-apps/plugin-dialog open + plugin-fs readTextFile | <input type="file"> + FileReader |
| 持久化 | @tauri-apps/plugin-store (AppData JSON) | localforage (IndexedDB) |
| 运行时检测 | '__TAURI_INTERNALS__' in window | — |

## 技术决策

- **Tauri v2 而非 Electron**：包体积 ~15MB vs ~200MB，内存占用低，安全模型匹配离线工具
- **纯壳模式**：Rust 后端不写自定义 command，所有逻辑保留在前端
- **GNU 工具链**：当前开发环境无 Visual Studio Build Tools
- **NSIS 安装包**：内部工具，无需自动更新
- **Windows only**：目标用户均在 Windows 环境
