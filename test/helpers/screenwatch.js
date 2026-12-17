export default `
window.__findings = []
if (!window.__watching) {
  window.__watching = true

  const JUNK = /^\\s*(null|undefined|NaN|\\[object Object\\])\\s*$/
  const WITHIN = /(^|[^a-zA-Z])(null|undefined|NaN|\\[object Object\\])([^a-zA-Z]|$)/

  const where = (node) => {
    const at = node && node.nodeType === 1 ? node : node && node.parentElement
    if (!at) return '?'
    const parts = []
    for (let n = at; n && n !== document.body && parts.length < 4; n = n.parentElement) {
      parts.unshift(
        n.tagName.toLowerCase() +
          (n.className ? '.' + String(n.className).trim().split(/\\s+/)[0] : '')
      )
    }
    return parts.join(' ')
  }

  const say = (kind, node, what, value) => {
    const text = String(value == null ? '' : value)
    if (!text) return
    if (JUNK.test(text) || WITHIN.test(text)) {
      window.__findings.push({ kind, at: where(node), what, value: text.slice(0, 120) })
    }
  }

  const watcher = new MutationObserver((records) => {
    for (const record of records) {
      if (record.type === 'attributes') {
        const held = record.target.getAttribute(record.attributeName)
        say('attribute', record.target, record.attributeName, held)
      }
      if (record.type === 'characterData') say('text', record.target, 'text', record.target.data)
      for (const node of record.addedNodes || []) {
        if (node.nodeType === 3) say('text', node, 'text', node.data)
        else if (node.nodeType === 1) say('node', node, 'text', node.textContent)
      }
    }
  })

  watcher.observe(document.documentElement, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true
  })

  window.addEventListener('error', (e) => {
    window.__findings.push({ kind: 'error', at: 'window', what: 'error', value: String(e.message) })
  })
  window.addEventListener('unhandledrejection', (e) => {
    window.__findings.push({
      kind: 'error',
      at: 'window',
      what: 'rejection',
      value: String((e.reason && e.reason.message) || e.reason)
    })
  })
}
`;
