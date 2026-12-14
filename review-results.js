const { readFileSync, statSync } = require('node:fs')
const { compareChallenges } = require('./lib/score-challenge')
try {
  const names = process.argv.slice(2)
  if (names.length !== 2) throw Error('用法：node review-results.js 第一轮.txt 第二轮.txt')
  const reports = names.map(name => {
    if (statSync(name).size > 1048576) throw Error('请选择 1 MB 以内的结果文件')
    return readFileSync(name, 'utf8')
  })
  const result = compareChallenges(...reports)
  console.log(result.title + '　' + result.firstHits + '/' + result.total + ' → ' + result.secondHits + '/' + result.total)
  for (const [label, items] of [['这次改对', result.improved], ['再练一遍', result.revisit]]) {
    console.log(label + (items.length ? '\n' + items.map(q => '  第 ' + q.bar + ' 小节 · ' + q.kind + '　' + q.question).join('\n') : '　无'))
  }
} catch (error) { console.error(error.message); process.exitCode = 1 }
