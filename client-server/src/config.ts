import { readFileSync } from 'node:fs';
import { sha256Hex } from './crypto';

function script(file: string) {
  const scripts = readFileSync(new URL(`../scripts/${file}`, import.meta.url), 'utf8');
  if (!scripts.trim()) throw new Error(`产品脚本为空：${file}`);
  return { scripts, script_sha256: sha256Hex(scripts) };
}

/** 产品配置：登录页、充值页与注入脚本 */
const products = {
  douyin: {
    login_url: 'https://www.douyin.com/',
    pay_url: 'https://www.douyin.com/pay',
    ...script('douyin.js'),
  },
};

export function resolveProduct(name: string) {
  return Object.hasOwn(products, name) ? products[name as keyof typeof products] : undefined;
}

/**
 * 客户端版本推送配置：发版时只改这里（无需数据库表或管理接口），
 * 客户端每次建立 WS 连接后会收到 app.update 消息，自行比较版本号决定是否提示更新。
 */
export interface AppUpdateInfo {
  latest_version: string;
  /** 允许开启全局接单的最低版本，低于该版本客户端禁止接单 */
  min_version: string;
  update_url: string;
  notes: string;
}

export const appUpdateInfo: AppUpdateInfo = {
  latest_version: '1.0.0',
  min_version: '1.0.0',
  update_url: '',
  notes: '',
};
