import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// The API shares the client's host (vidz.jobe.wtf, where Apache proxies these paths to the
// server), so in development the same paths go to the server on :3000 (or $VIDZ_API).
const server = process.env.VIDZ_API || 'http://localhost:3000'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      '/api/': server,
      '/uploads/': server,
      '/embed/': server,
      '/oembed': server,
      // /v/<id> is a client page; only its JSON (?format=json) comes from the server
      '/v/': {
        target: server,
        bypass: (req) => (req.url?.includes('format=json') ? undefined : '/index.html'),
      },
    },
  },
})
