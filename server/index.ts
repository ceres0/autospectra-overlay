import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { createApp } from './app.ts';
import { cloudConfig, cloudProvider } from './cloud.ts';

const port = Number(process.env.ASSISTANT_PORT || 3210);
if (!Number.isInteger(port) || port < 1024 || port > 65535) {
  throw new Error('ASSISTANT_PORT 应在 1024–65535 之间');
}
const db = new DatabaseSync(process.env.ASSISTANT_DB || 'methods.sqlite');
const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const config = cloudConfig(process.env);
if (process.env.ASO_CLOUD_ENABLED === '1' && !config) {
  console.warn('云端配置不完整或地址无效，已禁用云端模式。');
}
const app = createApp(db, dist, process.env.OLLAMA_MODEL?.trim(), config && cloudProvider(config));
const server = app.listen(port, '127.0.0.1', () => {
  console.log('本机分析工作台 http://127.0.0.1:' + port + '/autospectra-overlay/');
});
server.on('close', () => db.close());
process.once('SIGINT', () => server.close());
process.once('SIGTERM', () => server.close());
