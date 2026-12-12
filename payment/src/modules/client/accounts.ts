import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { client } from "#database";
import { upstreamCredentialKey } from "#env";
import { loadAdapter } from "../../gateways/factory";

export interface Owner {
  clientId: number;
  gatewayId: number;
  deviceId: number;
}
export interface Channel {
  adapter_uri: string;
  adapter_config: Record<string, unknown>;
}
export class ClientError extends Error {}

function seal(grant: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", upstreamCredentialKey(), iv);
  const bytes = Buffer.concat([cipher.update(grant, "utf8"), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), bytes]).toString("base64");
}
export function openCredential(value: string) {
  const bytes = Buffer.from(value, "base64");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    upstreamCredentialKey(),
    bytes.subarray(0, 12),
  );
  decipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([
    decipher.update(bytes.subarray(28)),
    decipher.final(),
  ]).toString();
}
function verifier(channel: Channel, deviceId: number, userAgent?: string | null) {
  const adapter = loadAdapter(channel.adapter_uri, {
    ...channel.adapter_config,
    ...(userAgent ? { user_agent: userAgent } : {}),
    deviceId,
  });
  if (!adapter.getUserInfo) throw new ClientError("当前网关尚未接入账号授权");
  return adapter.getUserInfo.bind(adapter);
}
export async function authorize(
  owner: Owner,
  channel: Channel,
  grant: string,
  accountId?: number,
  userAgent?: string,
) {
  const normalizedGrant = grant.replace(/\r?\n/g, "").trim();
  if (!normalizedGrant) throw new ClientError("授权无效，请重新获取");
  const ua = userAgent?.trim() || null;
  const info = await verifier(channel, owner.deviceId, ua)(normalizedGrant);
  if (!info) throw new ClientError("授权无效，请重新获取");
  if (accountId) {
    const existing =
      await client`select id from client_device_accounts where id=${accountId} and device_id=${owner.deviceId}
      and external_id=${info.externalId} and enabled and deleted_at is null`;
    if (!existing.length) throw new ClientError("授权身份与当前账号不符");
  }
  const encrypted = seal(normalizedGrant);
  const rows = await client`insert into client_device_accounts as a
    (gateway_id,client_id,device_id,external_id,nickname,balance,cookie,user_agent,login_status,last_check_at)
    select g.id,c.id,d.id,${info.externalId},${info.nickname},${info.balance},${encrypted},${ua},true,now()
    from clients c join gateways g on g.id=c.gateway_id join client_devices d on d.client_id=c.id
    where c.id=${owner.clientId} and d.id=${owner.deviceId} and g.id=${owner.gatewayId}
      and c.enabled and d.enabled and g.enabled and c.deleted_at is null and d.deleted_at is null and g.deleted_at is null
    for share of c,d,g
    on conflict(gateway_id,external_id) do update set nickname=excluded.nickname,balance=excluded.balance,
      cookie=excluded.cookie,user_agent=coalesce(excluded.user_agent,a.user_agent),login_status=true,last_check_at=now(),updated_at=now()
    where a.device_id=excluded.device_id and a.client_id=excluded.client_id and a.deleted_at is null and a.enabled
    returning id`;
  if (!rows.length) throw new ClientError("该账号无法在当前设备授权");
}
export async function checkAccounts(owner: Owner, channel: Channel) {
  const accounts =
    await client`select id,cookie,external_id,user_agent from client_device_accounts where device_id=${owner.deviceId}
    and enabled and login_status and cookie is not null and deleted_at is null
    and (last_check_at is null or last_check_at <= now()-interval '30 minutes')`;
  if (!accounts.length) return;
  for (const account of accounts) {
    const verify = verifier(channel, owner.deviceId, account.user_agent);
    let info;
    try {
      info = await verify(openCredential(account.cookie));
    } catch {
      // A transient upstream failure leaves authorization intact until the next scheduled check.
      await client`update client_device_accounts set last_check_at=now() where id=${account.id} and cookie=${account.cookie}`;
      continue;
    }
    const valid = info?.externalId === account.external_id;
    await client`update client_device_accounts set login_status=${valid},last_check_at=now(),
      balance=coalesce(${valid ? info!.balance : null},balance), nickname=coalesce(${valid ? info!.nickname : null},nickname),
      cookie=case when ${valid} then cookie else null end,updated_at=now()
      where id=${account.id} and device_id=${owner.deviceId} and cookie=${account.cookie} and deleted_at is null`;
  }
}
