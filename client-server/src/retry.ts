import { existsSync } from 'node:fs';
import { join } from 'node:path';

async function retry() {
  const file = join(import.meta.dir, '../.env');
  if (existsSync(file)) process.loadEnvFile(file);
  const key = process.env.API_KEY;
  if (!key) throw new Error('请配置 API_KEY');
  const response = await fetch(
    'http://127.0.0.1:' + Number(process.env.PORT ?? 8787) + '/api/notify/retry',
    {
      method: 'POST',
      headers: { authorization: 'Bearer ' + key },
      redirect: 'error',
      signal: AbortSignal.timeout(55000),
    },
  );
  if (!response.ok) throw new Error('回调重试任务失败 ' + response.status);
  const { data } = (await response.json()) as { data: { sent: number; failed: number } };
  console.log(JSON.stringify(data));
  if (data.failed) process.exitCode = 1;
}

export default { scheduled: retry };
if (Bun.argv.includes('--install')) await Bun.cron(import.meta.url, '* * * * *', 'client-notify-retry');
else if (Bun.argv.includes('--run')) await retry();
