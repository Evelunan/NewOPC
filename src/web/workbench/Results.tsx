import { useState } from 'react'
import type { DeliverySummary } from '../../shared/types'

const testLabels = { passed: '通过', failed: '失败', skipped: '跳过', not_run: '未运行', unknown: '待核查' }
const operationLabels = { install: '安装依赖', build: '构建', test: '测试', preview: '预览' }
const outcomeLabels = { succeeded: '成功', failed: '失败', timed_out: '超时', cancelled: '已停止', unknown: '待核查' }
export function Results({ result, getOutput }: { result: DeliverySummary; getOutput?: (id: string) => Promise<string> }) {
  const [output, setOutput] = useState<{ id: string; text: string }>()
  async function viewOutput(id: string) {
    if (!getOutput) return
    try { setOutput({ id, text: await getOutput(id) || '没有输出。' }) }
    catch (error) { setOutput({ id, text: (error as Error).message }) }
  }
  return <section className="paper results-panel" aria-labelledby="results-heading">
    <header className="panel-heading"><h2 id="results-heading">交付结果</h2></header>
    <h3>测试</h3>
    {result.tests.length === 0 && <p className="muted">暂无测试记录。</p>}
    <ul>{result.tests.map(test => <li key={test.name}>{test.name} <strong data-result={test.status}>{testLabels[test.status]}</strong>
      {test.reason && <span className="muted"> · {test.reason}</span>}</li>)}</ul>
    {result.knownIssues.length > 0 && <><h3>需要处理</h3><ul>{result.knownIssues.map(issue => <li key={issue}>{issue}</li>)}</ul></>}
    {result.changedFiles.length > 0 && <details><summary>文件改动（{result.changedFiles.length}）</summary>
      <ul>{result.changedFiles.map(file => <li className="path" key={file}>{file}</li>)}</ul></details>}
    {result.commands.length > 0 && <details><summary>命令记录（{result.commands.length}）</summary>
      <ul>{result.commands.map(run => <li key={run.runId}>
        {operationLabels[run.operation]} · {run.endedAt ? outcomeLabels[run.outcome] : '进行中'}
        {run.exitCode !== null && ' · 退出码 ' + run.exitCode}
        {getOutput && <> <button type="button" onClick={() => void viewOutput(run.runId)}>查看输出</button></>}
        {output?.id === run.runId && <pre className="document">{output.text}</pre>}
      </li>)}</ul></details>}
  </section>
}
