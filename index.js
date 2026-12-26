import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
const BUNDLED_CLI = join(HERE, 'dist', 'cli.js')
const DEFAULT_TIMEOUT_MS = 300000
const DEFAULT_MAX_TIMEOUT_MS = 1800000
const DEFAULT_MAX_OUTPUT = 32000
// 单条命令 stdout/stderr 的采集上限，防止失控输出吃内存。
const MAX_CAPTURE = 4 * 1024 * 1024

const TOOL_NAME = 'vocaloid'
const TOOL_DESCRIPTION = 'Run the vocaloid CLI (@jibaru/vocaloid-cli) to compose and edit songs kept as a song.yaml project, export to and import from OpenUtau .ustx, and render audio headlessly. Pass the subcommand and its flags as argv without the program name; no shell is involved, so a JSON value for --params is one argv element. Typical calls: ["schema"] for the full command contract, ["schema","song"] for the song.yaml JSON Schema, ["song","inspect",DIR], ["note","add",DIR,"--track","lead","--params","[{...}]"], ["lyrics","fit",DIR,...], ["song","validate",DIR], ["song","export","--format","ustx",DIR,"--out","OUT.ustx"], ["song","import","FILE.ustx","--out",DIR], ["render",DIR]. Returns the CLI JSON envelope: success {ok:true,data,meta}, failure {ok:false,error:{code,message,hint,details}}. Rendering needs the engine and ffmpeg installed (check with ["doctor"]).'

const SKILL_NAME = 'vocaloid-cli'
const SKILL_DESCRIPTION = '用 vocaloid 工具（封装 @jibaru/vocaloid-cli）写歌、改 song.yaml、导入导出 OpenUtau .ustx、无头渲染时加载。'
const SKILL_CONTENT = `# vocaloid CLI（@jibaru/vocaloid-cli 0.1.0）

DSH 工具 \`vocaloid\` 直接调用本机随插件装的 vocaloid 命令行。它用一个 song.yaml 当唯一数据源：写歌、改歌都改 song.yaml，再导出 .ustx/.vpr/.vsqx/.mid 或渲染音频。今天不保证本机已装渲染引擎，跑渲染前先 doctor。

## 怎么调

vocaloid({ argv: ["song","inspect","DIR"] })

- argv：子命令和参数逐项列出，不带 vocaloid 本身；不经过 shell。--params 的 JSON 整串作为**一个**元素传入（不用在外面再套引号）。
- dir：可选工作目录，相对路径按会话工作区解析；argv 里的相对路径相对它。省略时就是会话工作区。
- timeoutMs：可选，默认 300000。
- 返回 CLI 的 JSON 信封。成功 {ok:true,data,meta}；失败 {ok:false,error:{code,message,hint,details}}，先看 error.hint。
- 契约自描述：argv ["schema"] 列出全部命令和参数形状（JSON 会被压成一行再回传，约 20KB）；["schema","song"] 给 song.yaml 的 JSON Schema；["schema","instruments"] 列乐器名；["schema","<topic>"] 可只查单个主题。

## 典型流程

1. 新建：["init","DIR","--title","歌名"]。加 --style jrock-vocaloid|idol-pop|ballad 可带 --key "F# minor" --tempo 180 生成带和弦与段落的骨架；不加风格是 2 小节起步。--voice 默认 hanami，--language ja|en。
2. 写旋律：argv 依次是 note、add、DIR、--track、lead、--params，最后那个元素就是下面这串 JSON（原样作为一个 argv 元素传入，**不要**自己加反斜杠）：
   [{"at":"1:1","pitch":"C4","dur":"0.5","lyric":"ら"},{"at":"1:2","pitch":"E4","dur":"0.5","lyric":"ら"}]
   --params 可给单个音符对象或数组，dur 也可以是数字。
3. 填词：先 ["lyrics","split","--text","歌词…"] 数音节，再 ["lyrics","fit","DIR","--track","lead","--from","1:1","--text","歌词…"] 按顺序贴到音符上。
4. 校验：["song","validate","DIR"]，错误一次列全，带 tracks[0].notes[12].pitch 这样的路径。
5. 导出 OpenUtau：["song","export","--format","ustx","DIR","--out","绝对或相对路径.ustx"]（纯文件，不需要引擎）。其它格式 vpr / vsqx / mid。
6. 导入 ustx：["song","import","FILE.ustx","--out","DIR"]，把 ustx 的轨道读回 song.yaml。来回转可能丢 ustx 的特有字段，原件留备份。
7. 渲染：["render","DIR"]，产物 build/stems、build/mix.wav、build/mix.mp3。先 ["doctor"] 看 healthy；缺引擎/ffmpeg 时按 nextSteps 跑 ["setup"]（约 600MB 下载）。--only TRACK 只重渲一条，--commercial 要求声库允许商用，交付记得带 CREDITS.md。

## 约定（容易踩的）

- 音高：科学音高 C4 = MIDI 60。\`at\` 是 1 起算的 "小节:拍"（"9:1" 是第 9 小节正拍），写数字则从 0 起算四分音符数。\`dur\` 写数字是四分音符数，"1/8" 这类分数是占全音符的比例（1/8=八分音符）。
- 人声轨单声部，叠音会报错；和声另开人声轨。
- 日语歌词一个音符一个假名（平假名），片假名会选到不同元音；英语整词放第一个音符，后续音节音符写 "+"；任何语言的延音都是 "+"，且必须紧贴前一个音符结尾。休止是留空，不是 "-"。
- 发不准时在音符上加 phonemes: "k a" 强制音素。
- 音色 voiceColor：Root / Fragrance（有劲）/ Nectar（柔）。曲线在 song.yaml 的 curves：dynamics、pitchBend（音分）、breathiness、gender、tension、voicing，点列 [{at,value}]，-100..100（pitchBend 和 voicing 除外）。
- 常用：["note","list","DIR","--track","lead","--from","1:1","--to","9:1"]（索引以这里为准）；["song","inspect","DIR"]；["undo","DIR"]；编辑命令加 "--dry-run" 只校验不落盘。
- note edit 后索引不变，note add 后会按位置重排，改前先重新 list。生成器产生的音符 index 为 null，不能按索引改。

## 退出码

0 成功；2 用法/参数错；3 song.yaml 不合法（details 有路径）；4 缺依赖；5 渲染失败；6 歌词无法发音。`

function readSettings(config) {
	const c = config ?? {}
	const positive = (value, fallback) => (typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback)
	return {
		cli: typeof c.cliPath === 'string' && c.cliPath !== '' ? c.cliPath : BUNDLED_CLI,
		node: typeof c.nodePath === 'string' && c.nodePath !== '' ? c.nodePath : process.execPath,
		timeoutMs: positive(c.timeoutMs, DEFAULT_TIMEOUT_MS),
		maxTimeoutMs: positive(c.maxTimeoutMs, DEFAULT_MAX_TIMEOUT_MS),
		maxOutputChars: positive(c.maxOutputChars, DEFAULT_MAX_OUTPUT),
	}
}

/** 去掉终端颜色控制符，免得 stderr 里混进转义序列。 */
function stripAnsi(text) {
	return text.replace(/\u001b\[[0-9;?]*[A-Za-z]/g, '')
}

function abortError() {
	const error = new Error('vocaloid CLI was cancelled')
	error.name = 'AbortError'
	return error
}

/** 超时或取消时连孙进程一起杀：渲染会再派生 OpenUtau.Cli、ffmpeg、fluidsynth，只杀 node 会留下孤儿。 */
function killTree(child) {
	if (child.exitCode !== null || typeof child.pid !== 'number') return
	if (process.platform === 'win32') {
		try {
			const killer = spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' })
			killer.on('error', () => { try { child.kill() } catch { /* 已经退出 */ } })
			killer.unref()
		} catch {
			try { child.kill() } catch { /* 已经退出 */ }
		}
		return
	}
	try { process.kill(-child.pid, 'SIGKILL') } catch {
		try { child.kill('SIGKILL') } catch { /* 已经退出 */ }
	}
}

/** 拉起 node + CLI，stdin 关闭、stdout/stderr 全量采集（带上限），超时或取消就杀进程树。 */
function runCli(settings, argv, cwd, timeoutMs, signal) {
	return new Promise((done, fail) => {
		if (signal?.aborted === true) { fail(abortError()); return }
		const env = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' }
		if (process.versions.electron !== undefined) env.ELECTRON_RUN_AS_NODE = '1'
		const child = spawn(settings.node, [settings.cli, '--json', '--no-color', ...argv], {
			cwd,
			env,
			windowsHide: true,
			detached: process.platform !== 'win32',
			stdio: ['ignore', 'pipe', 'pipe'],
		})
		let stdout = ''
		let stderr = ''
		let overflow = false
		let timedOut = false
		let settled = false
		let timer
		const collect = (which, chunk) => {
			const current = which === 'out' ? stdout : stderr
			if (current.length >= MAX_CAPTURE) { overflow = overflow || which === 'out'; return }
			let next = current + chunk
			if (next.length > MAX_CAPTURE) { next = next.slice(0, MAX_CAPTURE); overflow = true }
			if (which === 'out') stdout = next
			else stderr = next
		}
		const finish = (value, error) => {
			if (settled) return
			settled = true
			clearTimeout(timer)
			signal?.removeEventListener('abort', onAbort)
			if (error !== undefined) fail(error)
			else done(value)
		}
		const onAbort = () => killTree(child)
		child.stdout.setEncoding('utf8')
		child.stdout.on('data', (chunk) => collect('out', chunk))
		child.stderr.setEncoding('utf8')
		child.stderr.on('data', (chunk) => collect('err', chunk))
		child.on('error', (error) => finish(undefined, error))
		child.on('close', (code) => {
			if (signal?.aborted === true) { finish(undefined, abortError()); return }
			finish({ exitCode: typeof code === 'number' ? code : -1, stdout, stderr, overflow, timedOut })
		})
		signal?.addEventListener('abort', onAbort, { once: true })
		timer = setTimeout(() => {
			timedOut = true
			killTree(child)
		}, timeoutMs)
	})
}

function renderValue(value, max) {
	const body = typeof value.result === 'string' ? value.result : JSON.stringify(value.result)
	const lines = []
	if (value.ok !== true) lines.push('[vocaloid failed · exit ' + value.exitCode + (value.timedOut === true ? ' · timed out' : '') + ']')
	lines.push(body === undefined || body === null || body === '' ? '(no output)' : body)
	if (typeof value.stderr === 'string' && value.stderr !== '') lines.push('[stderr]', value.stderr)
	let text = lines.join('\n')
	if (text.length > max) text = text.slice(0, max) + '\n…[truncated ' + (text.length - max) + ' of ' + text.length + ' chars]'
	return [{ type: 'text', text }]
}

export function apply(ctx, config) {
	ctx.inject(['tools'], (toolsCtx) => {
		toolsCtx.effect(() => toolsCtx.tools.register({
			name: TOOL_NAME,
			description: TOOL_DESCRIPTION,
			parameters: {
				type: 'object',
				additionalProperties: false,
				required: ['argv'],
				properties: {
					argv: {
						type: 'array',
						items: { type: 'string' },
						description: 'Subcommand and arguments, one per element, without the vocaloid program name: e.g. ["note","add","my-song","--track","lead","--params","[{...}]"].',
					},
					dir: {
						type: 'string',
						description: 'Working directory override for this command. A relative dir resolves against the session working directory; relative paths inside argv (including --out) resolve against this final directory. Defaults to the session working directory.',
					},
					timeoutMs: {
						type: 'number',
						description: 'Kill the command after this many milliseconds. Defaults to the configured timeout (300000) and is capped by the configured maximum.',
					},
				},
			},
			output: {
				schema: { type: 'object', additionalProperties: true },
				render: (_args, value) => renderValue(value, readSettings(config).maxOutputChars),
			},
			async execute(args, exec) {
				const s = readSettings(config)
				const argv = Array.isArray(args.argv) ? args.argv.map((x) => String(x)) : []
				if (argv.length === 0) throw new Error('argv must contain at least a subcommand, e.g. ["schema"]')
				if (!existsSync(s.cli)) throw new Error('vocaloid CLI not found at ' + s.cli + ' (reinstall the plugin dependencies with npm install in its directory)')
				let cwd = process.cwd()
				const wd = ctx.get('workingDirectory')
				if (exec.agent !== undefined && wd !== undefined) cwd = await wd.ensure(exec.agent, exec.signal)
				if (typeof args.dir === 'string' && args.dir !== '') cwd = resolve(cwd, args.dir)
				if (!existsSync(cwd)) throw new Error('working directory not found: ' + cwd)
				const timeoutMs = typeof args.timeoutMs === 'number' && Number.isFinite(args.timeoutMs)
					? Math.max(1000, Math.min(Math.trunc(args.timeoutMs), s.maxTimeoutMs))
					: s.timeoutMs
				const run = await runCli(s, argv, cwd, timeoutMs, exec.signal)
				const raw = run.stdout.trim()
				let parsed
				let isJson = false
				if (raw !== '') {
					try { parsed = JSON.parse(raw); isJson = true } catch { /* 不是 JSON，原样回传 */ }
				}
				const envelope = isJson && parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) && typeof parsed.ok === 'boolean'
				const ok = run.exitCode === 0 && run.timedOut !== true && (envelope ? parsed.ok !== false : true)
				const value = {
					ok,
					exitCode: run.exitCode,
					result: isJson ? parsed : raw,
					stderr: stripAnsi(run.stderr).trim(),
				}
				if (run.timedOut) value.timedOut = true
				if (run.overflow) value.truncated = true
				return value
			},
		}))
	})

	ctx.inject(['skills'], (skillsCtx) => {
		skillsCtx.effect(() => skillsCtx.skills.register({
			name: SKILL_NAME,
			description: SKILL_DESCRIPTION,
			source: 'runtime',
			content: SKILL_CONTENT,
		}))
	})
}
