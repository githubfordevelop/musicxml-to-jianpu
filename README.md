# 翻谱练琴·转谱工具箱

把 MusicXML、MXL、MIDI、简谱或一段哼唱变成可阅读、可试听的乐谱。双谱页可以切换五线谱、简谱和双谱，点击播放可用钢琴采样试听。三分钟以内的谱可以完整听，长谱从开头试听三分钟。

用微信扫双谱页的导入码，把这份谱存入「翻谱练琴」，再换钢琴、小提琴或管风琴试听和跟弹。

## 安装

```sh
npx skills add githubfordevelop/musicxml-to-jianpu
```

也可在 [GitHub Releases](https://github.com/githubfordevelop/musicxml-to-jianpu/releases) 下载 ZIP。WorkBuddy 用户可以从 [SkillHub](https://skillhub.cn/skills/indiv-skillhub/musicxml-to-jianpu) 获取版本。

## DeepSeek Harness

在 DeepSeek Harness 桌面端打开「插件 → 添加插件」，粘贴以下安装包链接，安装后启用：

```text
https://github.com/githubfordevelop/musicxml-to-jianpu/releases/download/v1.0.55/dsh-fanpu-score-toolkit-1.0.55.tgz
```

也可在「插件 → 发现 → 添加索引源」添加[翻谱练琴插件索引](https://raw.githubusercontent.com/githubfordevelop/musicxml-to-jianpu/main/dsh-index.json)，再搜索「翻谱练琴」。如果没有「发现」标签，先打开实验性插件「自定义插件索引」。

CLI 用户可运行：

```sh
dsh plugin --profile web add https://github.com/githubfordevelop/musicxml-to-jianpu/releases/download/v1.0.55/dsh-fanpu-score-toolkit-1.0.55.tgz
```

在新会话输入「用翻谱练琴的两小节样谱生成双谱，只保存在本机」。已在 DeepSeek Harness 0.2.1-rc.3 验证插件安装、技能加载及样谱转谱。发微信导入码时会用到翻谱练琴的在线服务。

## 试一份两小节样谱

解压 ZIP 或进入仓库目录后运行：

```sh
node score-workshop.js --input examples/fanpu-two-bars.xml --formats musicxml,html --local-only --out demo
```

在浏览器打开生成的 `demo/五线谱与简谱.html`，点「钢琴试听」。需要把这份谱带到微信时，去掉 `--local-only` 并改一个输出目录。发码会把这份生成的 MusicXML 临时发送给「翻谱练琴」服务，导入码一次有效，约 30 分钟。长谱可以用 `--wechat-from` 和 `--wechat-to` 仅为选段发码。

转谱工作台需要 Node.js 20 或更新版本。MXL 读取、PNG 和分享卡涉及 Python 3，图片导出还需要 Pillow。M4A 等音频输入需要 FFmpeg。完整用法见 [SKILL.md](SKILL.md)，音源署名见 [采样来源](assets/sample-credits.md)。

## About

A music notation toolkit for converting MusicXML, MIDI and numbered notation, with an offline piano preview and an optional WeChat Mini Program handoff.
