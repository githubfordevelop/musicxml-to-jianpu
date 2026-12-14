import { readFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

export const name = 'fanpu-score-toolkit'
export const inject = ['skills']

const path = fileURLToPath(new URL('./SKILL.md', import.meta.url))
const directory = dirname(path)
const candidate = {
  name: 'musicxml-to-jianpu',
  description: '将 MusicXML、MXL、MIDI、简谱、基础 ABC 或单音录音转成可试听的双谱。支持选段、校对和微信扫码导入翻谱练琴。',
  invocation: { modelInvocable: true, userInvocable: true },
  source: 'bundled',
  provider: name,
  rank: 600,
  locator: directory,
  path,
}

export function apply(ctx) {
  ctx.skills.registerProvider(() => ({
    name,
    async list() {
      return [candidate]
    },
    async get() {
      const raw = await readFile(path, 'utf8')
      const content = raw.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '')
      return {
        name: candidate.name,
        description: candidate.description,
        invocation: candidate.invocation,
        source: candidate.source,
        provider: name,
        path,
        resourceBase: { kind: 'directory', path: directory },
        content,
      }
    },
  }))
}
