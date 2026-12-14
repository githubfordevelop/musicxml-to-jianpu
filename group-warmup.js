const { makeWarmup } = require('./lib/group-warmup')

if (require.main === module) {
  try {
    const { values, positionals } = require('node:util').parseArgs({ allowPositionals: true,
      options: { output: {type:'string'} } })
    if (!/\.txt$/i.test(values.output || '')) throw Error('用法：node group-warmup.js 第一份.txt 第二份.txt --output 合练热身.txt')
    if (positionals.length < 2 || positionals.length > 40) throw Error('请选择 2–40 份结果')
    const fs = require('node:fs'), byPath = new Set()
    const reports = positionals.map(p => {
      const path = fs.realpathSync(p)
      if (byPath.has(path)) throw Error('同一份文件选了两次，请检查清单')
      byPath.add(path)
      if (fs.statSync(path).size > 1048576) throw Error('请选择 1 MB 以内的结果文件')
      return fs.readFileSync(path,'utf8')
    })
    const result = makeWarmup(reports)
    fs.writeFileSync(values.output,result.text,{encoding:'utf8',flag:'wx'})
    console.log(result.title+' · '+result.kind+' · '+result.count+' 份记录')
    for (const row of result.rows) if (row.reports)
      console.log('第 '+row.number+' 小节　'+row.withMistakes+'/'+row.reports+' 份需要再练')
    console.log(values.output+'　'+result.tempo+' 拍/分')
  } catch (error) { console.error(error.message); process.exitCode=1 }
}
module.exports = { makeWarmup }
