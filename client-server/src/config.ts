import { readFileSync } from 'node:fs';
import { sha256Hex } from './crypto';

function script(file: string) {
  const scripts = readFileSync(new URL(`../scripts/${file}`, import.meta.url), 'utf8');
  if (!scripts.trim()) throw new Error(`产品脚本为空：${file}`);
  return { scripts, script_sha256: sha256Hex(scripts) };
}

/** 产品配置：登录页、账号识别首页、充值页与注入脚本 */
const products = {
  douyin: {
    login_url: 'https://creator.douyin.com',
    home_url: 'https://www.douyin.com/',
    pay_url: 'https://www.douyin.com/pay',
    ...script('douyin.js'),
  },
};

export function resolveProduct(name: string) {
  return Object.hasOwn(products, name) ? products[name as keyof typeof products] : undefined;
}
