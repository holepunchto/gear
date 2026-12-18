export default `
window.__drive = (() => {
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  const lines = []
  const say = (line) => {
    lines.push(line)
    try { console.log(line) } catch {}
  }

  const drain = (after) => {
    const found = window.__findings.splice(0, window.__findings.length)
    for (const f of found) {
      say('SCREEN-JUNK after ' + after + ': ' + f.kind + ' ' + f.at + ' ' + f.what + '=' + f.value)
    }
    return found
  }

  const waitFor = async (what, read, want, ms = 10000) => {
    const until = Date.now() + ms
    let last = null
    while (Date.now() < until) {
      last = read()
      if (want === undefined ? !!last : last === want) return { met: true, last }
      await sleep(50)
    }
    return { met: false, last }
  }

  const labelled = (label) => {
    const all = [...document.querySelectorAll('button, a')]
    return (
      all.find((x) => x.textContent.trim() === label) ||
      all.find((x) => x.textContent.trim().startsWith(label))
    )
  }

  const ready = async (ms = 60000) => {
    const until = Date.now() + ms
    while (Date.now() < until) {
      if (history.state && Object.keys(history.state).length > 0) return true
      await sleep(100)
    }
    say('FAIL the page started its client within ' + ms + 'ms')
    return false
  }

  const click = async (label) => {
    await ready()
    const there = await waitFor('a control labelled ' + label, () => (labelled(label) ? 'yes' : 'no'), 'yes')
    if (!there.met) {
      say('FAIL a control labelled ' + label + ' is offered')
      return false
    }
    labelled(label).click()
    drain('click ' + JSON.stringify(label))
    return true
  }

  const fill = async (selector, value) => {
    await ready()
    const there = await waitFor('the field at ' + selector, () => (document.querySelector(selector) ? 'yes' : 'no'), 'yes')
    if (!there.met) {
      say('FAIL a field at ' + selector + ' is offered')
      const forms = [...document.querySelectorAll('form')].map((f) => f.getAttribute('action'))
      const fields = [...document.querySelectorAll('input')].map((i) => i.name || i.type)
      say('instead there are forms ' + JSON.stringify(forms) + ' and fields ' + JSON.stringify(fields))
      return false
    }
    const field = document.querySelector(selector)
    field.focus()
    field.value = value
    field.dispatchEvent(new Event('input', { bubbles: true }))
    field.dispatchEvent(new Event('change', { bubbles: true }))
    drain('fill ' + selector)
    return true
  }

  const sees = (text, ms = 10000) =>
    waitFor('the words ' + text, () => (document.body.innerText.includes(text) ? 'yes' : 'no'), 'yes', ms)

  const check = (what, got, want) => {
    const ok = got === want
    say((ok ? 'PASS ' : 'FAIL ') + what + (ok ? '' : ' — got ' + JSON.stringify(got) + ', wanted ' + JSON.stringify(want)))
    return ok
  }

  const report = async () => {
    drain('the end')
    for (const early of window.__early || []) say('FAIL ' + early)
    await fetch('/api/drive', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lines })
    }).catch(() => {})
  }

  const go = (path) => {
    say('going to ' + path)
    setTimeout(() => { location.href = path }, 400)
    return true
  }

  return { click, fill, sees, check, say, drain, waitFor, go, ready, report, lines }
})();
`;
