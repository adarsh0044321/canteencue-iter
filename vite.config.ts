import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { buildSecurityHeadersContent } from './src/config/securityHeaders.ts'

async function proxyToCloudflareHandler(
  moduleRelativePath: string,
  req: IncomingMessage,
  res: ServerResponse,
  env: Record<string, string | undefined>
) {
  try {
    const chunks: Buffer[] = []
    let totalBytes = 0
    const MAX_DEV_BODY = 52 * 1024

    for await (const chunk of req) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
      totalBytes += buf.length
      if (totalBytes > MAX_DEV_BODY) {
        res.writeHead(413, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ error: { message: 'Payload Too Large: Maximum request size is 50KB.' } }))
        return
      }
      chunks.push(buf)
    }

    const rawBody = Buffer.concat(chunks)
    const modUrl = new URL(moduleRelativePath, import.meta.url).href
    const mod = await import(/* @vite-ignore */ modUrl)

    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) {
      if (typeof v === 'string') headers.set(k, v)
      else if (Array.isArray(v)) headers.set(k, v.join(', '))
    }
    // The dev server has no trusted proxy, so use the socket peer for client identity.
    headers.set('cf-connecting-ip', req.socket?.remoteAddress || '127.0.0.1')

    const method = (req.method || 'GET').toUpperCase()
    const webReq = new Request(`http://localhost:3000${req.url || '/'}`, {
      method,
      headers,
      body: method === 'POST' ? rawBody : undefined,
    })

    const handlerName = `onRequest${method.charAt(0)}${method.slice(1).toLowerCase()}`
    const handlerFn = typeof mod[handlerName] === 'function' ? mod[handlerName] : mod.onRequestGet
    const webRes: Response = await handlerFn({ request: webReq, env })

    const outHeaders: Record<string, string> = {}
    webRes.headers.forEach((value, key) => {
      outHeaders[key] = value
    })
    res.writeHead(webRes.status, outHeaders)
    const text = await webRes.text()
    res.end(text)
  } catch {
    res.writeHead(500, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify({ error: { message: 'Local proxy middleware error.' } }))
  }
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = { ...loadEnv(mode, process.cwd(), ''), ...process.env }

  return {
    plugins: [
      react(),
      {
        name: 'vite-plugin-security-headers',
        closeBundle() {
          const distDir = path.resolve(process.cwd(), 'dist')
          if (fs.existsSync(distDir)) {
            fs.writeFileSync(path.join(distDir, '_headers'), buildSecurityHeadersContent(env), 'utf-8')
          }
        },
      },
      {
        name: 'vite-plugin-local-ai-proxies',
        configureServer(server) {
          server.middlewares.use('/adaption', (req, res) => {
            void proxyToCloudflareHandler('./functions/adaption.js', req, res, env)
          })
          server.middlewares.use('/gemini', (req, res) => {
            void proxyToCloudflareHandler('./functions/gemini.js', req, res, env)
          })
          server.middlewares.use('/support', (req, res) => {
            void proxyToCloudflareHandler('./functions/support.js', req, res, env)
          })
        },
      },
    ],
    build: {
      rolldownOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/@supabase')) return 'vendor-supabase'
            if (id.includes('node_modules/lucide-react')) return 'vendor-icons'
            if (id.includes('node_modules/react')) return 'vendor-react'
            if (id.includes('src/data/menu.json')) return 'menu-catalog'
          },
        },
      },
    },
    server: {
      port: 3000,
      host: '127.0.0.1',
      headers: {
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      },
    },
    preview: {
      port: 3000,
      host: '127.0.0.1',
      headers: {
        'X-Frame-Options': 'DENY',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      },
    },
  }
})
