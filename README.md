# vocaloid-cli

> **DSH 插件 fork**：本仓库是 [Jibaru/vocaloid-cli](https://github.com/Jibaru/vocaloid-cli) 0.1.0 的 fork（`zhxs502/vocaloid-cli`）。CLI 来自上游并在本 fork 里补了两处 Windows 兼容（`which` 查 `ffmpeg`/`ffprobe`、引擎二进制名用 `OpenUtau.Cli.exe`），上游的 CLI 文档保留在下方；额外把 DeepSeek Harness（DSH）的 Host-only 插件 bundle 放进同一个仓库，所以整个仓库可以直接当 DSH 插件安装。

## 直接装成 DSH 插件

需要 DSH `0.3.0-rc.2`（`engines.dsh = ^0.3.0-rc.2`）和 Node 20+（宿主自带）。安装规格就是本仓库：

```
github:zhxs502/vocaloid-cli
```

- 在 DSH 的 Plugins 页面添加这个规格；或者让 agent 调 `plugin_manager install_bundle`，把 target 设成同一个字符串。
- 要锁定版本就用 `github:zhxs502/vocaloid-cli#<40 位 commit sha>`。
- 仓库根目录的 `package.json` 声明了 `dsh.bundle.patch`；`dist/cli.js` 是提交进来的预构建 CLI（0.1.0，从上游 `979ba8b` 的代码加上本 fork 的 Windows 修复用 `bun build` 重新打的单文件 bundle）。这个 bundle 打包时已把 npm 依赖全部内联，运行时自包含：装的时候不需要 bun，不需要先装 `@jibaru/vocaloid-cli`，也不经过 npm 装运行时依赖。原来的运行时依赖在本 fork 里移进了 `devDependencies`，只在改源码/重新构建时用得到（`bun install`），这样默认走 npmmirror 的环境也不会卡在它缺的 `@tonaljs/chord@6.9.1` 上。

装好后多两样东西：

- **工具 `vocaloid`**：`argv`（子命令和参数逐项，不带程序名）、`dir`（可选工作目录）、`timeoutMs`。它用宿主 Node 拉起仓库里的 `dist/cli.js`，把 CLI 的 JSON 信封返回给模型。
- **技能 `vocaloid-cli`**：中文速查，含写歌流程、`--params` 传法、`.ustx` 导入导出、退出码。

```js
vocaloid({ argv: ["song","inspect","my-song"] })
vocaloid({ argv: ["note","add","my-song","--track","lead","--params", '[{"at":"1:1","pitch":"C4","dur":"0.5","lyric":"ら"}]'] })
vocaloid({ argv: ["song","export","--format","ustx","my-song","--out","my-song.ustx"] })
vocaloid({ argv: ["render","my-song"], timeoutMs: 900000 })
```

`--params` 的值就是一段 JSON 文本，作为一个 argv 元素原样传入，不要在里面加反斜杠。`dir` 给定时，argv 里的相对路径（含 `--out`）相对它解析；不给就是会话工作目录。

配置在 `cordis.patch.yml` 的 `config`（可在 profile 覆盖）：

| 字段 | 默认 | 说明 |
|---|---|---|
| `timeoutMs` | `300000` | 单次命令默认超时（毫秒） |
| `maxTimeoutMs` | `1800000` | 调用方 `timeoutMs` 的上限 |
| `maxOutputChars` | `32000` | 回传给模型的文本上限；JSON 压成一行后超长才截断（`schema` 全量约 20KB） |
| `cliPath` | 仓库内 `dist/cli.js` | 覆盖要运行的 CLI 入口 |
| `nodePath` | 宿主可执行文件 | 覆盖启动 CLI 的 node；Electron 宿主会自动设 `ELECTRON_RUN_AS_NODE=1` |

**已验证**（DSH 0.3.0-rc.2 / web profile / Windows x64 / Node 26.15）：安装后 `vocaloid` 工具和 `vocaloid-cli` 技能都可加载；`song inspect`、`note add`（有效与非法参数）、`song export --format ustx`、`song import .ustx`、`song validate`、`doctor`、`schema song` 实际跑通；超时/取消会杀掉整棵进程树（Windows `taskkill /t /f`，POSIX 杀进程组），用假 CLI 验证过孙进程会被清掉。**`render` 也在 Windows 上实际出过音**：用本地编译的 `OpenUtau.Cli.exe`（boxboy523/OpenUtau-Headless 提交 `db6ddc7` + `engine/openutau-headless.patch`，`dotnet publish OpenUtau.Cli -c Release -r win-x64 --self-contained true`）和本地经典音源 `uta_defoko.zip`，以 `JapaneseCVVCPhonemizer` 渲染了一首 2.58 秒的《Hello World》（5 个音符），得到非静音的 `mix.wav`、`mix.mp3` 和 `stems/lead.wav`。

**Windows 上想自己出音**：引擎和声库不随本仓库提交。把上面编译出的发布目录放到 `%USERPROFILE%\.vocaloid-cli\engine\openutau`（或设 `VOCALOID_CLI_ENGINE` 指向 exe），再把发布目录里 `runtimes\win-x64\native\worldline.dll` 复制到 exe 同目录（OpenUtau 的经典音源渲染用 P/Invoke 加载它，不会自动去子目录找）；`ffmpeg` 要在 `PATH` 里。本地经典音源用 `vocaloid voice add --path <音源目录> --id <id> --language ja=OpenUtau.Plugin.Builtin.JapaneseCVVCPhonemizer --credit <署名>` 登记。**未验证**：DiffSinger 音源（如默认 hanami）、其它音源、乐器轨（需要 fluidsynth 与 soundfont）和其它平台。插件是纯 Host 插件，没有自己的 Web 面板；插件页的图标/描述渲染未用浏览器核对。

注意：`song import .ustx` 实测会丢掉曲线的 vibrato 和 phoneme override（CLI 自己返回 warnings），来回转换前留好原件；MIDI 只支持导出。本 fork 的改动同样按 MIT 发布，原作者署名保留在 `package.json`。

---

# 上游 CLI 文档（vocaloid-cli 0.1.0）

Compose VOCALOID-style songs as a `song.yaml` and render them to finished audio, headlessly. The CLI is built for AI agents (JSON when piped, a versioned `schema`, structured errors with fixes) and stays readable for humans.

```bash
npm i -g @jibaru/vocaloid-cli
vocaloid setup                      # engine, ffmpeg/fluidsynth check, soundfont, default voice (~600 MB once)
vocaloid init my-song --style jrock-vocaloid --key "F# minor"
vocaloid arrange my-song            # drums, bass, guitars, synth from the chords + form
vocaloid note add my-song --track lead --params '[{"at":"33:1","pitch":"A4","dur":0.5,"lyric":"ら"}]'
vocaloid lyrics fit my-song --track lead --from 33:1 --text "きみのこえがきこえたら"
vocaloid render my-song             # build/stems/*.wav, build/mix.wav, build/mix.mp3, CREDITS.md
```

## What it does

| Area | What you get |
|---|---|
| **Sing** | Rendered with [OpenUtau](https://github.com/stakira/OpenUtau) + DiffSinger through a headless engine build. The default voice is Hoshino Hanami (ja/en/es/ko/zh/de; commercial use allowed, credit required). |
| **Accompany** | Style presets (`jrock-vocaloid`, `idol-pop`, `ballad`) generate drums, bass, guitars and keys from `chords` + `sections`, rendered by FluidSynth with GeneralUser GS. |
| **Mix** | Per-track volume, pan and effects (ffmpeg), loudness-normalized master (-14 LUFS), with stems cached per track. |
| **Export** | `.vpr` (VOCALOID5/6, including AI tracks), `.vsqx` (VOCALOID4), `.ustx` (OpenUtau) and `.mid`. To get the real Hatsune Miku, export and open the result in VOCALOID6 or Piapro Studio. |
| **Import** | `.vpr`, `.vsqx` (v3/v4) and `.ustx` → `song.yaml`. |

## For agents

- `vocaloid schema` lists every command with its flags and output shape. `vocaloid schema song` gives the JSON Schema for `song.yaml`.
- `vocaloid skill install [--agent claude|codex|agents]` installs the agent manual matching the installed CLI version, and `vocaloid skill status` reports drift.
- Every command answers in the envelope `{ok, data, meta:{nextSteps, warnings}}`. Failures answer `{ok:false, error:{code, message, hint, details:[{path, message}]}}`.
- Exit codes:

| Code | Meaning |
|---|---|
| 0 | Success |
| 2 | Usage error |
| 3 | Invalid song |
| 4 | Missing dependency |
| 5 | Render failure |
| 6 | Unpronounceable lyric |

## Conventions

- **Pitch:** C4 = MIDI 60 (middle C).
- **Positions:** `"bar:beat"` (1-based) or a number of quarter notes.
- **Durations:** a number of quarter notes, or a fraction of a whole note (`"1/8"`).
- **Lyrics:** Japanese is one mora per note; English puts the word on its first note and `+` on each extra syllable.

## Requirements

- Node 20+ and ffmpeg.
- fluidsynth for instrument tracks; `vocaloid setup --install-deps` installs it with Homebrew.
- A prebuilt engine for macOS arm64 and Linux x64. On other platforms, build `OpenUtau.Cli` from the fork and run `vocaloid setup --engine-from <dir>`.

## Licenses

MIT. Voices and soundfonts are downloaded from their original sources under their own terms; `vocaloid voice show <id>` prints them and every render writes `CREDITS.md`. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
