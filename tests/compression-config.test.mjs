import test from 'node:test'
import assert from 'node:assert/strict'
import { compressionConfig, lineLimit } from '../companion/compression/config.mjs'
import { compactCodeBlocks } from '../companion/compression/code-blocks.mjs'

test('configuration retains defaults, switches and intensity scaling', () => {
  const config = compressionConfig({ enabled: false, intensity: 'aggressive', maxLinesPerResult: 51.9, enabledFilters: ['git-log', 2] })
  assert.equal(config.enabled, false)
  assert.equal(config.applyToToolResults, true)
  assert.deepEqual(config.enabledFilters, ['git-log'])
  assert.equal(lineLimit(config.maxLinesPerResult, config.intensity), 26)
  assert.equal(lineLimit(0, 'minimal'), 1)
})
test('code block cleanup preserves comments, indentation and surrounding prose', () => {
  const result = compactCodeBlocks('before\n```py\n# comment\n\n  print(1)  \n```\nafter')
  assert.equal(result.text, 'before\n```py\n# comment\n  print(1)\n```\nafter')
  assert.equal(result.changed, 1)
})

test('preserveDocstrings false strips comments and docstrings inside fenced code blocks', async () => {
  const { apply } = await import('../companion/compression/index.mjs')
  const code = [
    '```python',
    '#!/usr/bin/env python3',
    '"""Module docstring',
    'spanning lines."""',
    'def add(a, b):',
    '    # add two numbers',
    '    return a + b  # inline stays',
    '```',
  ].join('\n')
  const preserved = compactCodeBlocks(code)
  assert.ok(preserved.text.includes('"""Module docstring'))
  const stripped = compactCodeBlocks(code, { preserveDocstrings: false })
  assert.equal(stripped.text.includes('Module docstring'), false)
  assert.equal(stripped.text.includes('# add two numbers'), false)
  assert.ok(stripped.text.includes('def add(a, b):'))
  assert.ok(stripped.text.includes('return a + b'))
  const body = { messages: [{ role: 'tool', tool_call_id: 'call_1', content: code }] }
  const onBody = structuredClone(body)
  const offBody = structuredClone(body)
  assert.equal(apply(onBody, {}, { applyToCodeBlocks: true, preserveDocstrings: false }), true)
  apply(offBody, {}, { applyToCodeBlocks: true, preserveDocstrings: true })
  assert.ok(!onBody.messages[0].content.includes('# add two numbers'))
  assert.ok(offBody.messages[0].content.includes('# add two numbers'))
  const inline = compactCodeBlocks('```js\n/* doc */ const x = 1\nfunction f() {\n  /* multi\n   * line\n   */ return x\n}\n```', { preserveDocstrings: false })
  assert.ok(inline.text.includes('const x = 1'))
  assert.ok(inline.text.includes('return x'))
  assert.equal(inline.text.includes('multi'), false)
})
