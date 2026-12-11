import type { GatewayAdapter } from "./base-adapter";
import { DouyinAdapter } from "./douyin";
import { MockAdapter } from "./mock";

type AdapterFactory = (config: Record<string, unknown>) => GatewayAdapter;

/** adapter_uri → 构造器。新增网关在此注册。 */
const registry = new Map<string, AdapterFactory>([
  ["mock", (config) => new MockAdapter(config)],
  ["douyin", (config) => new DouyinAdapter(config)],
]);

export class UnsupportedAdapterError extends Error {
  constructor(uri: string) {
    super(`Unsupported adapter_uri: ${uri}`);
    this.name = "UnsupportedAdapterError";
  }
}

export function loadAdapter(
  uri: string,
  config: Record<string, unknown> = {},
): GatewayAdapter {
  const create = registry.get(uri);
  if (!create) throw new UnsupportedAdapterError(uri);
  return create(config);
}

export function registerAdapter(uri: string, create: AdapterFactory): void {
  registry.set(uri, create);
}
