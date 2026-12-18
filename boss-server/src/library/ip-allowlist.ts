import { BlockList, isIP } from "node:net";

/** 只信任直连代理覆盖写入的单值 X-Real-IP。无法识别来源时返回空串。 */
export function callbackIp(peer: string | undefined, headers: Headers, proxy?: string): string {
  const address = peer?.replace(/^::ffff:(?=\d+\.)/i, "");
  if (!address || !isIP(address)) return "";
  if (!proxy || address !== proxy) return address;
  const real = headers.get("x-real-ip")?.trim();
  return real && isIP(real) ? real : "";
}

/**
 * IP 白名单校验。
 * 规则支持单 IP 与 CIDR，如 "203.0.113.7"、"10.0.0.0/8"、"::1"。
 */
export function isIpAllowed(ip: string, rules: string[]): boolean {
  if (rules.length === 0) return true;

  const list = new BlockList();
  let added = 0;

  for (const rule of rules) {
    const [address, prefix] = rule.split("/");
    if (!address) continue;
    const family = address.includes(":") ? "ipv6" : "ipv4";
    try {
      if (prefix !== undefined) {
        list.addSubnet(address, Number(prefix), family);
      } else {
        list.addAddress(address, family);
      }
      added += 1;
    } catch {
      // 非法规则忽略，避免一条脏数据导致全部放行/拒绝
    }
  }

  if (added === 0) return false;
  const family = ip.includes(":") ? "ipv6" : "ipv4";
  try {
    return list.check(ip, family);
  } catch {
    return false;
  }
}
