import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'

const offlineShell = {
  name: 'offline-shell',
  apply: 'build',
  enforce: 'post',
  generateBundle(_, bundle) {
    const read = path => readFileSync(new URL(path, import.meta.url))
    const worker = read('./sw.js').toString()
    const hash = createHash('sha256').update(worker)
    const files = ['manifest.webmanifest', 'icon-192.png', 'icon-512.png']
    for (const file of files) hash.update(read('./public/' + file))
    for (const file of Object.values(bundle)) {
      if (file.fileName !== 'index.html' && !file.fileName.startsWith('assets/')) continue
      files.push(file.fileName)
      hash.update(file.code ?? file.source)
    }
    this.emitFile({ type: 'asset', fileName: 'sw.js', source: worker
      .replace('__SHELL__', JSON.stringify(files.map(name => '/' + name)))
      .replace('__REVISION__', JSON.stringify(hash.digest('hex').slice(0, 16))) })
  }
}
export default defineConfig({ plugins: [react(), tailwindcss(), offlineShell] })
