# 转谱工作台

用 Node.js 20 或更新版本运行 `score-workshop.js`。读取 MXL 需要 Python 3。生成 PNG 或分享卡还需要 Pillow。双谱预览提供同目录的下载入口。手动导入时，将 MusicXML 发到微信文件传输助手，从「翻谱练琴 → 转谱」选文件。生成双谱 HTML 时默认生成一次性微信导入码。需要只在本机处理时加 `--local-only`。这个操作只发送导出的 MusicXML，原录音和练习结果留在本地。

| 输入 | 用法 | 处理方式 |
| --- | --- | --- |
| MusicXML 或 MXL | `--input 乐谱.musicxml` | 多乐器先列出 `--part` ID，多谱表或和弦旋律先列出 `--line` 序号。输出聚焦选中的旋律，原始排版、反复结构和后续速度变化请保留原件。 |
| 简谱 TXT | `--input 简谱.txt` | 首行写 `1=G 3/4`，音符用空格，小节用竖线。用单引号/逗号写八度、下划线缩短、点写附点、横线延长，音符尾部 `~` 记延音线。无首行时可加 `--key G --meter 3/4`。中间欠拍小节补休止。 |
| MIDI | `--input 片段.mid --track 1` | 多轨先列出候选。单轨同起音取最高音，量化到十六分音符。读取开头的 FF 59 调号，缺少时按选定旋律估计，线索较少时用 C 调排版。可用 `--key Eb` 指定写谱调号，保留实际音高。原 MIDI 的速度变化在未裁剪或改速度时保留到 MIDI 输出。 |
| 基础 ABC | `--input 旋律.abc` | 单首、大调、固定拍号、单声部，支持休止、附点时值、八度、升降还原和延音线。复调、歌词、装饰、反复和连音组改用 MusicXML。 |
| 哼唱或拍手录音 | `--input 哼唱.m4a --audio-mode melody --tempo 72` | 每次最多处理 5 分钟。超过 20 秒时自动分段分析并合成一份谱，可改用 `rhythm` 转写拍点。可直接读取 16 位 PCM WAV，M4A、AAC、MP3、FLAC、OGG、OPUS 或裁剪片段需要本机 FFmpeg。处理在本机完成，结果是待校对初稿。 |

MusicXML 或 MXL 带有逐音歌词时，双谱 HTML 会把歌词排在音符下方，导出的 MusicXML 也会保留歌词及其所属段落。MIDI 会读取 UTF-8 的歌词元事件（FF 05），按量化前的起音时点匹配。独立歌词轨同时匹配多条音轨时，请用 `--track` 选旋律，匹配的歌词沿选定音轨输出。同一时点不同的歌词依次排在多行，跨小节的延音只在起音处显示。MIDI 普通文本事件、无法匹配的歌词与不含歌词数据的输入不会生成逐音歌词。

双谱 HTML 打开后可以切换双谱、五线谱或简谱。阅读设置提供米白、白纸、浅绿、夜读、海雾、暮霞、亚麻和靛夜八种主题，谱纸和界面背景一起切换。宋体、黑体和楷体会应用到曲名、简谱字及歌词，字体以设备可用字库为准。谱面字号最小 50%，五线谱、简谱和歌词一并调整。「谱面缩放」可进一步调节整行大小，范围为 45%–130%。更换字体时，拍号和连音组数字也会变化。加上「极紧」小节间距，一屏可以多读几行。全屏后可隐藏或重新显示工具。每页可显示 1、2、3、4、6、8、12 或 16 小节，也能整首连续阅读。另可调行距、单栏或宽屏双栏，以及歌词显隐。支持全屏、键盘翻页和续读，打印会输出所有小节。舒展阅读和紧凑总览按屏宽和音符密度把多个小节排在同一行，二者使用不同的字号和页长。大字练琴使用大字单栏。页脚显示原谱小节编号，例如 12b–13，点击页脚「跳小节」，输入原谱编号即可跳转并标出目标。长谱滚动时，翻页栏会停在屏幕底部；翻到另一页会回到新一页开头。生成成功时，导入码直接出现在谱页曲名旁（窄屏在曲名下方），也可通过全屏工具栏里的「微信导入」查看。过期后用 `send-score.js --preview` 更新原 HTML。

默认输出 `musicxml,mid,abc,txt,html`。用 `--formats musicxml,html,png` 只交付指定格式。MusicXML 中的连音组可导出为 MusicXML、MIDI 和双谱 HTML。简谱 TXT 或 ABC 遇到不能保真的记号时，默认生成其余格式并显示原因。对涉及复杂谱式或大量小节的原谱，先保留原件，再按单条旋律分段。双谱预览可在浏览器直接打印或另存为 PDF。

含小节间转调或变拍的 MusicXML / MXL 可用 `--formats html,png` 一次导出。双谱 HTML 连续显示原小节，每小节标注对应调号和拍号。简谱 PNG 在调号或拍号变化处另起一张，长段继续分页，每张保留原小节范围。需要同时交付可编辑谱时，用 `--formats musicxml,html,png`。

工作台的 MusicXML、MXL 和 MIDI 每次输出最多 400 小节、6000 个音符。长谱可直接传入，用 `--from 81 --to 96` 在生成谱面前选段，保留原谱小节号。MusicXML/MXL 会沿用选段起点前已经生效的调号、拍号和时值单位。只需为转调或变拍的 MusicXML/MXL 导出 PNG 时，可用 `--formats png` 或直接运行 `python3 scripts/convert.py 长谱.mxl --png 简谱.png`。遇到调号或拍号变化自动换页，长谱每页最多 10 行，每页标明调号、拍号和原小节范围。

有可用的公开 HTTPS 文件直链时，用 `--input-url` 替代 `--input`。链接路径应带有文件扩展名，如 `.mid` 或 `.musicxml`。这一步需要本机 curl，源文件只在临时目录读取，用户无需下载后重新上传。

```sh
node score-workshop.js --input 乐谱.mxl --part P1 --line 2 --from 1 --to 8 --transpose=-2 --out 降全音谱
node score-workshop.js --generate rhythm --key C --meter 6/8 --bars 4 --seed 19 --out 节奏练习 --cards
node score-workshop.js --generate scale --key D --meter 4/4 --bars 4 --tempo 72 --out D调音阶 --practice
node score-workshop.js --input 拍手.wav --audio-mode rhythm --tempo 80 --out 拍手节奏
node score-workshop.js --input 手机录音.m4a --clip-start 4 --clip-length 12 --audio-mode melody --tempo 72 --out 哼唱初稿
```

`--generate melody|rhythm|scale` 生成原创短练习，可加 `--level intermediate`、`--seed` 或 `--title`。`--cards` 和 `--practice` 接受最多八小节的选段，分别生成六张分享 PNG 或一份带钢琴实录的离线互动题卡。复杂、长谱优先交付 MusicXML 和所需选段。
