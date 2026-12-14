import { BlockList } from "node:net";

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
