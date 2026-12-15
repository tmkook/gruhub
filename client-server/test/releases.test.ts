import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encryptUserToken, sha256Hex } from '../src/crypto';
import { startServer } from '../src/index';

test('版本发布、分平台推送、幂等重试、历史下载与重启恢复', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'grupay-release-'));
  const start = () => startServer({
    port: 0, dbPath: ':memory:',
    releases: { dir, baseUrl: 'https://example.org', token: 'upload-key' },
  });
  let instance = start();
  const close = () => {
    instance.server.stop(true);
    instance.db.close();
  };
  const base = () => 'http://127.0.0.1:' + instance.server.port;
  const zip = 'PK\x03\x04test';
  const upload = (version: string, platform = 'android-arm64', body = zip, token = 'upload-key', digest = sha256Hex(body)) =>
    fetch(base() + '/releases/' + platform + '/' + version, {
      method: 'PUT', body, headers: {
        Authorization: 'Bearer ' + token, 'X-SHA256': digest, 'X-Release-Notes': encodeURIComponent('更新说明'),
      },
    });
  const connect = async (platform: string) => {
    const user = instance.db.createUser({ username: platform, password: 'secret' });
    const token = encryptUserToken({ id: user.id, username: platform }, user.password_hash);
    const ws = new WebSocket(base().replace('http:', 'ws:') + '/ws/client?device_id=' + platform + '&token=' + encodeURIComponent(token));
    const versions: string[] = [];
    const welcome = Promise.withResolvers<void>();
    const update = Promise.withResolvers<string>();
    ws.onmessage = ({ data }) => {
      const msg = JSON.parse(String(data));
      if (msg.type === 'server.welcome') welcome.resolve();
      if (msg.type === 'app.update') {
        versions.push(msg.data.latest_version);
        update.resolve(msg.data.latest_version);
      }
    };
    ws.onopen = () => ws.send(JSON.stringify({
      id: 'hello', type: 'client.hello', ts: Date.now(), data: { app_platform: platform, app_version: '1.0.0+1' },
    }));
    await welcome.promise;
    return { versions, update: update.promise, ws };
  };
  try {
    const android = await connect('android-arm64');
    const mac = await connect('macos-arm64');
    expect((await upload('1.0.0+2', 'android-arm64', zip, 'wrong')).status).toBe(401);
    expect((await upload('1.0.0+2', 'android-arm64', zip, 'upload-key', '0'.repeat(64))).status).toBe(400);
    expect((await upload('1.0.0+2', 'windows-x64')).status).toBe(400);
    expect((await upload('1.0.0+2', 'other')).status).toBe(400);
    expect((await upload('1.0')).status).toBe(400);
    const result = await upload('1.0.0+2');
    expect(result.status).toBe(201);
    const { data } = await result.json() as { data: { update_url: string; notes: string } };
    expect(data.notes).toBe('更新说明');
    expect(await android.update).toBe('1.0.0+2');
    expect((await upload('1.0.0+2')).status).toBe(200);
    expect((await upload('1.0.0+2', 'android-arm64', zip + 'changed')).status).toBe(409);
    expect((await upload('1.0.0+10')).status).toBe(201);
    expect((await upload('1.0.0+9')).status).toBe(409);
    expect((await upload('1.0.1+1')).status).toBe(409);
    expect((await upload('1.0.1+3', 'macos-arm64')).status).toBe(201);
    expect(await mac.update).toBe('1.0.1+3');
    expect(mac.versions).toEqual(['1.0.1+3']);
    expect(android.versions).toEqual(['1.0.0+2', '1.0.0+10']);
    expect((await upload('1.0.1+3', 'windows-x64', 'MZtest')).status).toBe(201);
    close();
    instance = start();
    const reconnected = await connect('android-arm64');
    expect(await reconnected.update).toBe('1.0.0+10');
    expect(await (await fetch(base() + new URL(data.update_url).pathname)).text()).toBe(zip);
    expect((await fetch(base() + '/downloads/release.json')).status).toBe(404);
  } finally {
    close();
    rmSync(dir, { recursive: true, force: true });
  }
});
