import { readFileSync } from 'node:fs';
import { sha256Hex } from './crypto';

function script(file: string) {
  const scripts = readFileSync(new URL(`../scripts/${file}`, import.meta.url), 'utf8');
  if (!scripts.trim()) throw new Error(`产品脚本为空：${file}`);
  return { scripts, script_sha256: sha256Hex(scripts) };
}

/** 产品配置：仅注入脚本，页面入口与默认参数由脚本自身的 config 提供 */
const products = {
  douyin: script('douyin.js'),
};

export function resolveProduct(name: string) {
  return Object.hasOwn(products, name) ? products[name as keyof typeof products] : undefined;
}
