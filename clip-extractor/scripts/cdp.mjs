// 极简 CDP 客户端：对 Electron 页面执行 JS 表达式 / 截图。
// 用法：node cdp.mjs eval '<expression>'（自动 await Promise）
//       node cdp.mjs shot /path/out.png
import WebSocket from 'ws'

const [, , cmd, arg] = process.argv

const PORT = process.env.CDP_PORT || '9222'
const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()
const page = targets.find((t) => t.type === 'page')
if (!page) throw new Error('no page target')

const ws = new WebSocket(page.webSocketDebuggerUrl)
let seq = 0
const pending = new Map()
ws.on('message', (data) => {
  const msg = JSON.parse(data)
  if (msg.id && pending.has(msg.id)) {
    pending.get(msg.id)(msg)
    pending.delete(msg.id)
  }
})
const send = (method, params = {}) =>
  new Promise((resolve) => {
    const id = ++seq
    pending.set(id, resolve)
    ws.send(JSON.stringify({ id, method, params }))
  })

await new Promise((r) => ws.on('open', r))

if (cmd === 'eval') {
  const res = await send('Runtime.evaluate', {
    expression: arg,
    awaitPromise: true,
    returnByValue: true,
    timeout: 120000,
  })
  if (res.result?.exceptionDetails) {
    console.error('EXCEPTION:', JSON.stringify(res.result.exceptionDetails.exception?.description
      ?? res.result.exceptionDetails.text))
    process.exit(1)
  }
  console.log(JSON.stringify(res.result?.result?.value ?? null, null, 2))
} else if (cmd === 'shot') {
  const res = await send('Page.captureScreenshot', { format: 'png' })
  const { writeFileSync } = await import('node:fs')
  writeFileSync(arg, Buffer.from(res.result.data, 'base64'))
  console.log('saved', arg)
} else if (cmd === 'hoverquery') {
  // hoverquery '<selector>' '<expr>'：强制 selector 进入 :hover 后在页面里执行 expr
  const [, , , selector, expr] = process.argv
  await send('DOM.enable')
  await send('CSS.enable')
  const { root } = (await send('DOM.getDocument', { depth: -1 })).result
  const { nodeId } = (await send('DOM.querySelector', { nodeId: root.nodeId, selector })).result
  if (!nodeId) throw new Error('selector not found: ' + selector)
  await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
  await new Promise((r) => setTimeout(r, 150))
  const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true })
  console.log(JSON.stringify(res.result?.result?.value ?? null, null, 2))
} else if (cmd === 'forcehover') {
  // forcehover '<selector>' '<outPng>'：强制目标元素进入 :hover 后截图
  const [, , , selector, out] = process.argv
  await send('DOM.enable')
  await send('CSS.enable')
  const { root } = (await send('DOM.getDocument', { depth: -1 })).result
  const { nodeId } = (await send('DOM.querySelector', { nodeId: root.nodeId, selector })).result
  if (!nodeId) throw new Error('selector not found: ' + selector)
  await send('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['hover'] })
  await new Promise((r) => setTimeout(r, 300))
  const res = await send('Page.captureScreenshot', { format: 'png' })
  const { writeFileSync } = await import('node:fs')
  writeFileSync(out, Buffer.from(res.result.data, 'base64'))
  console.log('saved', out)
}
ws.close()
