import { z } from "zod";

const defaults = { product: "douyin", scheme: false, timeout: 60000 };

export const adapterConfig = z.strictObject({
  product: z.string().trim().regex(/^[\w-]+$/, "产品只允许字母、数字、下划线和短横线").default(defaults.product),
  scheme: z.boolean().default(defaults.scheme),
  timeout: z.int().min(1000, "建单超时至少 1000 毫秒").max(60000, "建单超时最多 60000 毫秒").default(defaults.timeout),
});

export function compactConfig(input: z.output<typeof adapterConfig>) {
  return {
    ...(input.product !== defaults.product && { product: input.product }),
    ...(input.scheme && { scheme: true }),
    ...(input.timeout !== defaults.timeout && { timeout: input.timeout }),
  };
}
