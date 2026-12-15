import { createHash, timingSafeEqual } from 'node:crypto';
import { createWriteStream, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import type { Hono } from 'hono';

export const maxReleaseBytes = 256 * 1024 * 1024;
const formats = new Map([
  ['android-arm64', 'apk'],
  ['windows-x64', 'exe'],
  ['macos-arm64', 'zip'],
]);
const digestPattern = /^[a-f0-9]{64}$/;
const versionPattern = /^(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\.(?:0|[1-9]\d{0,4})\+[1-9]\d{0,9}$/;

export interface ReleaseOptions {
  dir: string;
  baseUrl: string;
  token: string;
}

interface Release {
  latest_version: string;
  min_version: string;
  notes: string;
  update_url: string;
  sha256: string;
}

function filename(platform: string, version: string) {
  const ext = formats.get(platform);
  if (!ext || !versionPattern.test(version) || Number(version.split('+')[1]) > 2100000000) return;
  return `grupay-client-app-${platform}-${version}.${ext}`;
}

function newer(a: string, b: string) {
  const [majorA = 0, minorA = 0, patchA = 0, buildA = 0] = a.split(/[.+]/).map(Number);
  const [majorB = 0, minorB = 0, patchB = 0, buildB = 0] = b.split(/[.+]/).map(Number);
  return buildA > buildB && (majorA - majorB || minorA - minorB || patchA - patchB) >= 0;
}

export class ReleaseStore {
  private readonly latest = new Map<string, Release>();
  private readonly files = new Map<string, Release>();
  private readonly base: string;

  constructor(private readonly options: ReleaseOptions) {
    const url = new URL(options.baseUrl);
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
      throw new Error('RELEASE_BASE_URL 必须为 HTTPS 服务根地址');
    }
    this.base = url.href.replace(/\/$/, '');
    mkdirSync(options.dir, { recursive: true });
    this.scan();
  }

  get(platform: string) {
    return this.latest.get(platform);
  }

  private scan() {
    this.latest.clear();
    this.files.clear();
    for (const entry of readdirSync(this.options.dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith('grupay-client-app-')) continue;
      const dir = join(this.options.dir, entry.name);
      try {
        const { platform, version, notes, sha256, size } = JSON.parse(readFileSync(join(dir, 'release.json'), 'utf8'));
        const stat = lstatSync(join(dir, 'package'));
        if (typeof version !== 'string' || filename(platform, version) !== entry.name ||
            !stat.isFile() || stat.size !== size || !size || typeof notes !== 'string' ||
            typeof sha256 !== 'string' || !digestPattern.test(sha256)) throw new Error('版本信息无效');
        const release = {
          latest_version: version, min_version: '1.0.0', notes, sha256,
          update_url: `${this.base}/downloads/${entry.name}`,
        };
        this.files.set(entry.name, release);
        const current = this.get(platform);
        if (!current || newer(version, current.latest_version)) this.latest.set(platform, release);
      } catch (error) {
        console.warn('跳过无效客户端版本', entry.name, error);
      }
    }
  }

  register(app: Hono, notify: (platform: string) => void) {
    const { dir, token } = this.options;
    app.get('/downloads/:name', (c) => {
      const name = c.req.param('name');
      if (!this.files.has(name)) return c.notFound();
      return new Response(Bun.file(join(dir, name, 'package')), {
        headers: {
          'Content-Disposition': `attachment; filename="${name}"`,
          'Content-Type': 'application/octet-stream',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    });

    app.put('/releases/:platform/:version', async (c) => {
      const fail = (code: 400 | 401 | 409 | 413, message: string) => c.json({ code, message, data: null }, code);
      if (!token) return c.notFound();
      const auth = Buffer.from(c.req.header('Authorization') ?? '');
      const expected = Buffer.from('Bearer ' + token);
      if (auth.length !== expected.length || !timingSafeEqual(auth, expected)) return fail(401, '发布密钥无效');
      const { platform, version } = c.req.param();
      const name = filename(platform, version);
      const sha256 = c.req.header('X-SHA256') ?? '';
      const body = c.req.raw.body;
      if (!name || !body || !digestPattern.test(sha256)) return fail(400, '请检查平台、版本、文件和 SHA256');
      let notes: string;
      try {
        notes = decodeURIComponent(c.req.header('X-Release-Notes') ?? '');
      } catch {
        return fail(400, '更新说明编码错误');
      }
      if (notes.length > 1000) return fail(400, '更新说明过长');
      const tmp = await mkdtemp(join(dir, '.incoming-'));
      try {
        const hash = createHash('sha256');
        let size = 0;
        let prefix = Buffer.alloc(0);
        const tooLarge = new Error('安装包过大');
        try {
          await pipeline(async function* () {
            for await (const chunk of body) {
              size += chunk.byteLength;
              if (size > maxReleaseBytes) throw tooLarge;
              if (prefix.length < 4) prefix = Buffer.concat([prefix, chunk.subarray(0, 4 - prefix.length)]);
              hash.update(chunk);
              yield chunk;
            }
          }, createWriteStream(join(tmp, 'package')));
        } catch (error) {
          if (error === tooLarge) return fail(413, tooLarge.message);
          throw error;
        }
        const magic = platform === 'windows-x64' ? '4d5a' : '504b0304';
        if (!prefix.toString('hex').startsWith(magic) || hash.digest('hex') !== sha256) {
          return fail(400, '安装包格式或摘要不匹配');
        }
        // 最后一次检查至目录改名之间不让出事件循环，避免并发发布覆盖或回退。
        const previous = this.files.get(name);
        if (previous?.sha256 === sha256) return c.json({ code: 0, data: previous });
        const current = this.get(platform);
        if (previous || (current && !newer(version, current.latest_version))) {
          return fail(409, '版本已存在或版本号、构建号未递增');
        }
        writeFileSync(join(tmp, 'release.json'), JSON.stringify({ platform, version, notes, sha256, size }));
        renameSync(tmp, join(dir, name));
        this.scan();
        notify(platform);
        return c.json({ code: 0, data: this.files.get(name) }, 201);
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    });
  }
}
