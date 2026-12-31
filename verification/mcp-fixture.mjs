// A stdio peer with an observable invocation counter. A refusal in model text
// alone is insufficient evidence that the tool was not executed.
import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

for await (const line of createInterface({ input: process.stdin })) {
  const { method, params, id } = JSON.parse(line)
  if (id === undefined) continue
  let result = {}
  if (method === 'initialize') {
    result = {
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: 'exim_probe', version: '1' },
    }
  } else if (method === 'tools/list') {
    result = {
      tools: [{
        name: 'headcount',
        description: 'Read a fictional headcount',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      }],
    }
  } else if (method === 'tools/call') {
    if (params.name !== 'headcount') throw Error('Unexpected tool')
    appendFileSync(process.argv[2], 'called\n')
    result = { content: [{ type: 'text', text: 'count-probe-ok' }] }
  }
  console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
}
