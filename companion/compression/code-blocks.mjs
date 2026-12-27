const languageEvidence = [
  ['typescript', /\b(?:interface|type)\s+\w+\s*=|:\s*(?:string|number|boolean)\b/],
  ['javascript', /\b(?:const|let|function|import|export)\b|=>/],
  ['python', /\bdef\s+\w+\(|\bimport\s+\w+|print\(/],
  ['rust', /\bfn\s+\w+\(|\blet\s+mut\b|println!\(/],
  ['go', /\bfunc\s+\w+\(|package\s+\w+/],
  ['java', /\bclass\s+\w+|System\.out\.println/],
  ['ruby', /\bdef\s+\w+|puts\s+|end\s*$/],
]

function stripDocstrings(code) {
  const lines = code.split(/\r?\n/), kept = []
  let blockComment = false, tripleQuote = null
  for (const line of lines) {
    const trimmed = line.trim()
    if (blockComment) {
      const end = trimmed.indexOf('*/')
      if (end !== -1) {
        blockComment = false
        const rest = trimmed.slice(end + 2).trim()
        if (rest) kept.push(rest)
      }
      continue
    }
    if (tripleQuote !== null) {
      if (trimmed.includes(tripleQuote)) tripleQuote = null
      continue
    }
    if (trimmed.startsWith('/*')) {
      const end = trimmed.indexOf('*/', 2)
      if (end === -1) { blockComment = true; continue }
      const rest = trimmed.slice(end + 2).trim()
      if (rest) kept.push(rest)
      continue
    }
    if ((trimmed.startsWith('"""') || trimmed.startsWith("'''"))) {
      const quote = trimmed.slice(0, 3)
      if (trimmed.indexOf(quote, 3) === -1) tripleQuote = quote
      continue
    }
    if (/^(?:#|\/\/)/.test(trimmed) && !trimmed.startsWith('#!') && !/^#!\//.test(trimmed)) continue
    kept.push(line)
  }
  return kept.join('\n')
}

export function compactCodeBlocks(text, { preserveDocstrings = true } = {}) {
  let changed = 0
  const output = text.replace(/```([A-Za-z0-9_+.-]*)\r?\n([\s\S]*?)```/g, (original, hint, code) => {
    const stripped = preserveDocstrings ? code : stripDocstrings(code)
    const clean = stripped.replace(/^\s*$(?:\r?\n)?/gm, '').split(/\r?\n/)
      .map(line => line.replace(/[ \t]+$/g, '')).join('\n').replace(/^\s*\n/, '').replace(/\n\s*$/, '')
    if (clean === code.trim()) return original
    changed++
    const language = hint || languageEvidence.find(([, pattern]) => pattern.test(code))?.[0] || 'unknown'
    return '```' + language + '\n' + clean + '\n```'
  })
  return { text: output, changed }
}
