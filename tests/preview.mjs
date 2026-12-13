// Loopback only. Run with Node 24+ for a deterministic simulation, without Cloudflare credentials.
import { createServer } from 'vite';
import { snapshot, minute } from './fixture.mjs';
import { mockEnv, request } from './db.mjs';
import worker from '../worker/index.js';
import { tick } from '../worker/book.ts';

const env = mockEnv();
const user = {key:'GOLD-TEST-ONLY', deviceId:'preview-user'};
const admin = {adminKey:env.ADMIN_KEY};
const post = (body, url) => worker.fetch(request(body,url),env);
await post({...admin,customKey:user.key},'/admin/create');
await post(user,'/verify');
const start = Math.floor(Date.now() / 900000) * 900000;
const market = {
  marketSnapshot:async end => snapshot(1,12.75,end),
  bars:async () => [{time:start-900000,low:2314,high:2320}],
};
await tick(env.SIGNALS,start-900000,market);
await tick(env.SIGNALS,start-900000+minute,market);
await tick(env.SIGNALS,start,market);

process.env.VITE_LOCAL_TEST_API='/preview-api';
const server = await createServer({
  server: {host:'127.0.0.1', port:5189, strictPort:true},
  plugins:[{
    name:'local-test-only',
    transform(src,id) {
      if (id.endsWith('/src/App.tsx')) return src.replace('https://data-api.binance.vision/api/v3/ticker/price?symbol=PAXGUSDT', '/preview-api/ticker');
    },
    configureServer(server) {
      server.middlewares.use('/preview-api',async (req,res) => {
        res.setHeader('Content-Type','application/json');
        res.setHeader('Cache-Control','no-store');
        if (req.url==='/ticker') return res.end(JSON.stringify({price:2316.75}));
        let body='';
        for await (const chunk of req) body+=chunk;
        const params=JSON.parse(body||'{}');
        if (params.key === user.key) params.deviceId = user.deviceId;
        const response = await post(params,req.url);
        const data = await response.json();
        if (data.feed) data.serverTime = start + 20000;
        res.statusCode=response.status;
        res.end(JSON.stringify(data));
      });
    },
  }],
});
await server.listen();
server.printUrls();
