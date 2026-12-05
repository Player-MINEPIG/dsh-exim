import { build } from 'esbuild'
import { mkdir, writeFile } from 'node:fs/promises'
const result = await build({
  entryPoints: ['src/client.jsx'],
  bundle: true,
  format: 'cjs',
  external: ['react'],
  loader: { '.css': 'text' },
  write: false,
})
await mkdir('dist', { recursive: true })
await writeFile(
  'dist/client.js',
  `window.__ModuleLoader__.load({id:'dsh-exim',factory:require=>{
  var module={exports:{}},exports=module.exports
  Object.defineProperty(exports,Symbol.toStringTag,{value:'Module'})
  ${result.outputFiles[0].text}
  return module.exports
}})`,
)
