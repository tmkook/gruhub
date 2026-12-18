import { expect, test } from 'bun:test';
import { runInNewContext } from 'node:vm';

const source = await Bun.file(new URL('../scripts/douyin.js', import.meta.url)).text();
const origin = 'https://tp-pay.snssdk.com';

function fixture(result = {}, responses = [], href = 'https://www.douyin.com/pay') {
  const calls = [];
  const store = {
    rechargeExternalData: { DiamondInfo: { custom_diamond_x10_rate: 100 } },
    async createOrder(input) {
      calls.push(input);
      return result;
    },
  };
  const window = { location: new URL(href), __RECHARGE_PC_GLOBAL_STORE__: store };
  runInNewContext(source, {
    window,
    navigator: { userAgent: 'test' },
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    AbortController,
    async fetch(path, options) {
      calls.push({ path, body: new URLSearchParams(options.body) });
      const response = responses.shift();
      if (response === undefined) throw new Error('未配置测试响应');
      return Response.json(response);
    },
  });
  return { adapter: window.__GRUPAY_ADAPTER__, store, calls, window };
}

test('页面入口由脚本 config 提供，按同源同路径强匹配，query 与 fragment 不参与', async () => {
  const { adapter, window } = fixture({ order_id: 'T', params: 'https://pay.snssdk.com/any?x=1' }, [
    { status_code: 0, data: { user_info: [] } }, { status_code: 0, data: { diamond: 25 } },
    { status_code: 0, user: { uid: '7', nickname: 'local' } }, { status_code: 0, data: { money: 100, status: 1 } },
  ]);
  expect(adapter.config).toMatchObject({
    product: 'douyin', scheme: false, timeout: 25000,
    login: 'https://creator.douyin.com/',
    home: 'https://www.douyin.com/home',
    pay: 'https://www.douyin.com/pay',
  });
  window.location = new URL('https://www.douyin.com/home?from=mobile#top');
  expect((await adapter.getUserInfo()).ok).toBeTrue();
  expect((await adapter.queryOrder({ tradeNo: 'T', amount: 100 })).paid).toBeTrue();
  window.location = new URL('https://www.douyin.com/pay?x=1');
  expect(adapter.isReady()).toBeTrue();
  expect((await adapter.createOrder({ price: 100, ptcode: 'alipay' })).needsConfirm).toBeTrue();
  for (const href of [
    'https://creator.douyin.com/', 'https://m.douyin.com/home',
    'https://douyin.com/', 'https://www.douyin.com/discover',
  ]) {
    window.location = new URL(href);
    expect(await adapter.getUserInfo()).toMatchObject({
      ok: false, code: 'WRONG_PAGE', url: 'https://www.douyin.com/home',
    });
    expect(await adapter.createOrder({ price: 100, ptcode: 'alipay' })).toMatchObject({
      ok: false, code: 'WRONG_PAGE', url: 'https://www.douyin.com/pay', local: true,
    });
  }
});

test('登录后的抖音首页停在 / 或 /home 都算账号识别首页', async () => {
  for (const href of ['https://www.douyin.com/', 'https://www.douyin.com/home?from=mobile#top']) {
    const { adapter, window } = fixture({}, [
      { status_code: 0, data: { user_info: [] } },
      { status_code: 0, data: { diamond: 25 } },
      { status_code: 0, user: { uid: '7', nickname: 'local' } },
    ]);
    window.location = new URL(href);
    expect((await adapter.getUserInfo()).ok).toBeTrue();
  }
});

test('拒绝伪造域名或跨站跳转，不调用站点交易接口', async () => {
  const { adapter, window, calls } = fixture();
  for (const href of ['https://notdouyin.com/home', 'https://douyin.com.evil.test/', 'http://douyin.com/', 'https://snssdk.com.evil.test/']) {
    window.location = new URL(href);
    expect(adapter.isReady()).toBeFalse();
    expect((await adapter.getUserInfo()).ok).toBeFalse();
    expect((await adapter.createOrder({ price: 100, ptcode: 'alipay' })).ok).toBeFalse();
    expect((await adapter.queryOrder({ tradeNo: 'T', amount: 100 })).ok).toBeFalse();
    expect((await adapter.confirmOrder({ cashdeskUrl: origin + '/?papi_id=x', ptcode: 'alipay' })).ok).toBeFalse();
  }
  expect(calls).toHaveLength(0);
});

test('PC 接口尚未初始化时使用已就绪的移动端，检测阶段不建单', async () => {
  const { window, adapter, calls, store } = fixture({
    order_id: 'T', params: { alipay_url: 'https://example.test/pay' },
  });
  window.__RECHARGE_PC_GLOBAL_STORE__ = { createOrder: () => { throw Error('未就绪'); } };
  expect(adapter.isReady()).toBeFalse();
  window.__RECHARGE_WEB_GLOBAL_STORE__ = store;
  expect(adapter.isReady()).toBeTrue();
  expect(calls).toHaveLength(0);
  expect(await adapter.createOrder({ price: 10000, ptcode: 'alipay' })).toMatchObject({
    ok: true, orderId: 'T',
  });
  expect(calls).toHaveLength(1);
});

test('抖音错误在脚本内分类，异常与响应使用相同规则', async () => {
  const input = { price: 100, ptcode: 'wechat' };
  for (const [code, abnormalType] of [
    [20003, 'authExpired'], ['4005436', 'frequent'], [-666666, 'needsVerify'],
    [4005177, 'needsVerify'], [4005178, 'needsVerify'], [4005136, 'frequent'], [999, 'risk'],
  ]) {
    const { adapter, store } = fixture({ status_code: code });
    const resp = await adapter.createOrder(input);
    expect(resp).toMatchObject({ ok: false, code, abnormalType });
    expect(resp.reason).toContain(`code=${code}`);
    store.createOrder = async () => { throw { data: { status_code: code } }; };
    const thrown = await adapter.createOrder(input);
    expect(thrown).toMatchObject({ ok: false, code, abnormalType });
    expect(thrown.reason).toContain(`code=${code}`);
  }
  const { adapter: freq436 } = fixture({ status_code: 4005436 });
  const r436 = await freq436.createOrder(input);
  expect(r436.abnormalType).toBe('frequent');
  expect(r436.reason).toBe('操作频繁，充值功能暂时受限 (code=4005436)');

  const { adapter: promptExtra } = fixture({
    status_code: 4005436,
    extra: { prompt: { Prompt: '你的账号由于操作频繁，导致充值功能暂时受限' } },
  });
  const rExtra = await promptExtra.createOrder(input);
  expect(rExtra.abnormalType).toBe('frequent');
  expect(rExtra.reason).toBe('你的账号由于操作频繁，导致充值功能暂时受限 (code=4005436)');

  const { adapter } = fixture({ status_code: 999, data: { prompts: '操作频繁' } });
  const freq = await adapter.createOrder(input);
  expect(freq.abnormalType).toBe('frequent');
  expect(freq.reason).toBe('操作频繁 (code=999)');
});

test('站点抛异常且无错误码时先确认登录态，仅明确未登录时记登录失效', async () => {
  const input = { price: 100, ptcode: 'wechat' };
  const expired = fixture({}, [
    { status_code: 0, data: { user_info: [] } },
    { status_code: 0, data: {} },
  ]);
  expired.store.createOrder = async () => {
    throw {};
  };
  expect(await expired.adapter.createOrder(input)).toMatchObject({
    ok: false,
    reason: '站点登录已失效，请重新登录',
    abnormalType: 'authExpired',
  });

  const expiredByCode = fixture({}, [{ status_code: 20003 }]);
  expiredByCode.store.createOrder = async () => {
    throw {};
  };
  expect((await expiredByCode.adapter.createOrder(input)).abnormalType).toBe('authExpired');

  const aliveByCache = fixture({}, [
    { status_code: 0, data: { user_info: [{ is_current_user: true, short_id: '7' }] } },
  ]);
  aliveByCache.store.createOrder = async () => {
    throw {};
  };
  const unknown = await aliveByCache.adapter.createOrder(input);
  expect(unknown.ok).toBeFalse();
  expect(unknown.abnormalType).toBeUndefined();
  expect(unknown.reason).toContain('未返回原因');

  // 探测接口失败或被风控拦截时不能误判登录失效。
  const probeFailed = fixture({}, []);
  probeFailed.store.createOrder = async () => {
    throw new Error('网络超时');
  };
  const network = await probeFailed.adapter.createOrder(input);
  expect(network).toMatchObject({
    ok: false,
    reason: '建单网络异常',
  });

  expect(network.abnormalType).toBeUndefined();

  const probeRisk = fixture({}, [{ status_code: 99999 }, { status_code: 10001 }]);
  probeRisk.store.createOrder = async () => {
    throw { data: { prompts: '当前登录环境异常，请稍后再试' } };
  };
  expect(await probeRisk.adapter.createOrder(input)).toMatchObject({
    ok: false,
    reason: '当前登录环境异常，请稍后再试',
    abnormalType: 'risk',
  });

  const loginMessage = fixture({}, [
    { status_code: 0, data: { user_info: [{ is_current_user: true }] } },
  ]);
  loginMessage.store.createOrder = async () => {
    throw new Error('用户未登录');
  };
  expect((await loginMessage.adapter.createOrder(input)).abnormalType).toBe('authExpired');
});

test('收银台按渠道取链接，PC 收银台要求确认以返回二维码内容', async () => {
  const links = {
    mweb_url: 'https://example.test/wechat',
    alipay_url: 'https://example.test/alipay',
    cashdesk_url: origin + '/cashdesk_pc?papi_id=a',
  };
  const { adapter, calls, store } = fixture({
    data: { order_id: 'T', params: JSON.stringify({ data: JSON.stringify(links) }) },
  });
  expect(adapter.isReady()).toBeTrue();
  for (const [ptcode, payUrl, needsConfirm] of [
    ['cashier', links.cashdesk_url, true],
    ['wechat', links.mweb_url, false],
    ['alipay', links.alipay_url, false],
  ]) {
    const order = await adapter.createOrder({ price: 100, ptcode });
    expect(order).toMatchObject({ ok: true, orderId: 'T', payUrl, needsConfirm });
    expect(calls.at(-1).skipConfirm).toBeTrue();
  }
  expect(store.selectedCombo.price).toBe(100);
  for (const ptcode of ['bank', 'card', 'unionpay', 'transfer', 'crypto', 'other', 'wallet', 'ecny', 'wx', 'qrcode', 'unknown', 'constructor']) {
    expect(await adapter.createOrder({ price: 100, ptcode })).toMatchObject({ ok: false, code: 'UNSUPPORTED_PTCODE', reason: '抖音暂不支持该支付方式' });
  }
  expect((await adapter.createOrder({ price: 1.5, ptcode: 'wechat' })).ok).toBeFalse();
  expect(calls).toHaveLength(3);
});

test('微信 PC 收银台转换仅在上游边界使用 qrcode 和 wx', async () => {
  const cashdeskUrl = origin + '/cashdesk_pc?papi_id=first';
  const create = { code: 'CA0000', process: 'P', data: { trade_info: { trade_no: 'TRADE' } } };
  const confirm = (params) => ({
    code: 'CA0000',
    data: { pay_params: { data: JSON.stringify(params) } },
  });
  const { adapter, calls, window } = fixture({ order_id: 'T', params: cashdeskUrl }, [
    create,
    confirm({ data: origin + '/cashdesk?papi_id=next' }),
    create,
    confirm({ mweb_url: 'weixin://pay/test' }),
  ]);
  expect((await adapter.createOrder({ price: 100, ptcode: 'wechat' })).needsConfirm).toBeTrue();
  window.location = new URL(cashdeskUrl);
  const result = await adapter.confirmOrder({ cashdeskUrl, ptcode: 'wechat' });
  expect(result).toMatchObject({ ok: true, schemaUrl: 'weixin://pay/test' });
  const biz = (i) => JSON.parse(calls[i].body.get('biz_content'));
  expect(biz(2).ptcode).toBe('qrcode');
  expect(biz(3).params.papi_id).toBe('next');
  expect(biz(4).ptcode).toBe('wx');
  expect(calls[4].body.get('channel_support_scene')).toBe('WX_H5');
});

test('收银台 PC 确认只转聚合码，返回二维码编码内容', async () => {
  const cashdeskUrl = origin + '/cashdesk_pc?papi_id=first';
  const qrContent = origin + '/caijing/qrcode/redirect?amount=&papi_id=next&use_native=1';
  const { adapter, calls, window } = fixture({ order_id: 'T', params: cashdeskUrl }, [
    { code: 'CA0000', process: 'P', data: { trade_info: { trade_no: 'TRADE' } } },
    {
      code: 'CA0000',
      data: {
        pay_params: {
          data: JSON.stringify({ image_url: origin + '/lego/qrcode?sign=x', data: qrContent }),
        },
      },
    },
  ]);
  expect((await adapter.createOrder({ price: 100, ptcode: 'cashier' })).needsConfirm).toBeTrue();
  window.location = new URL(cashdeskUrl);
  const result = await adapter.confirmOrder({ cashdeskUrl, ptcode: 'cashier' });
  expect(result).toMatchObject({ ok: true, payUrl: qrContent, schemaUrl: '', needsConfirm: false });
  expect(calls).toHaveLength(3);
  const biz = (i) => JSON.parse(calls[i].body.get('biz_content'));
  expect(biz(2).ptcode).toBe('qrcode');
  expect(calls[2].body.get('channel_support_scene')).toBe('WX_NATIVE,PC');
});

test('支付宝 H5 直连，拒绝缺失交易号和错误渠道', async () => {
  const { adapter, calls, window } = fixture({ params: 'https://example.test/pay' }, [
    { code: 'CA0000', process: 'P', data: { trade_info: { trade_no: 'TRADE' } } },
    { code: 'CA0000', data: { pay_params: { data: { alipay_url: 'alipays://pay/test' } } } },
  ]);
  expect((await adapter.createOrder({ price: 100, ptcode: 'alipay' })).ok).toBeFalse();
  const cashdeskUrl = 'https://pay.snssdk.com/new/checkout?x=1&papi_id=a#mobile';
  window.location = new URL('https://tp-pay.snssdk.com/redirect?from=test');
  expect((await adapter.confirmOrder({ cashdeskUrl, ptcode: 'cashier' })).ok).toBeFalse();
  expect((await adapter.confirmOrder({ cashdeskUrl, ptcode: 'alipay' })).schemaUrl).toBe(
    'alipays://pay/test',
  );
  expect(calls[2].body.get('channel_support_scene')).toBe('ALI_H5');
  for (const params of [
    'javascript:alert(1)',
    'weixin://pay/test',
    { data: { mweb_url: 'https://example.test/w' } },
  ]) {
    const invalid = fixture({ order_id: 'T', params });
    expect((await invalid.adapter.createOrder({ price: 100, ptcode: 'alipay' })).ok).toBeFalse();
  }
});

test('查单按状态与金额认定已付，不依赖接口回显交易号', async () => {
  // 真实接口只回状态、金额与创建时间，不回 order_id（order_id 是查询条件）。
  const good = { money: 100, status: 1, create_time: 1797271097 };
  for (const data of [
    good,
    { ...good, order_id: 'T' },
    { ...good, money: 99 },
    { ...good, status: 0 },
    { status: 1 },
    {},
  ]) {
    const { adapter } = fixture({}, [{ status_code: 0, data }]);
    const result = await adapter.queryOrder({ tradeNo: 'T', amount: 100 });
    expect(result.ok).toBe(data.money === 100 && [0, 1].includes(data.status));
    expect(result.paid).toBe(data.status === 1 && data.money === 100);
  }
});

test('用户资料接口无当前用户时回退，保留钱包余额', async () => {
  const { adapter } = fixture({}, [
    { status_code: 0, data: { user_info: [] } },
    { status_code: 0, data: { diamond: 25 } },
    { status_code: 0, user: { uid: '7', nickname: 'local' } },
  ], 'https://www.douyin.com/');
  expect(await adapter.getUserInfo()).toMatchObject({
    ok: true,
    externalId: '7',
    nickname: 'local',
    balance: 25,
  });
});

test('数字与字符串零都要验证订单号和链接，违规保留原始错误码', async () => {
  const input = { price: 100, ptcode: 'alipay' };
  for (const status_code of [0, '0']) {
    const data = { status_code, order_id: 'T', params: { alipay_url: 'https://example.test/pay' } };
    const { adapter, calls } = fixture({ data });
    expect(await adapter.createOrder(input)).toMatchObject({ ok: true, orderId: 'T' });
    expect(calls).toHaveLength(1);
    const missing = await fixture({ status_code }).adapter.createOrder(input);
    expect(missing.ok).toBeFalse();
    expect(missing.abnormalType).toBeUndefined();
  }
  const noCode = fixture({ data: { prompts: '违规操作' } });
  expect(await noCode.adapter.createOrder(input)).toMatchObject({
    ok: false, reason: '违规操作', abnormalType: 'risk',
  });
  noCode.store.createOrder = async () => { throw new TypeError('invalid response'); };
  expect((await noCode.adapter.createOrder(input)).abnormalType).toBeUndefined();
  const refused = fixture({ status_code: '999', message: '违规操作' });
  expect(await refused.adapter.createOrder(input)).toMatchObject({
    ok: false, code: '999', reason: '违规操作 (code=999)', abnormalType: 'risk',
  });
});

test('收银台异常保留原订单，明确违规才标记风险', async () => {
  for (const msg of ['请求失败', '违规操作']) {
    const { window, adapter, calls } = fixture({
      order_id: 'T', params: { cashdesk_url: origin + '/cashdesk?papi_id=a' },
    });
    window.nativeFetch = async () => Response.json({ code: 'ERROR', error: { msg } });
    const result = await adapter.createOrder({ price: 100, ptcode: 'alipay' });
    expect(result).toMatchObject({ ok: false, orderId: 'T', reason: '收银台确认失败：' + msg });
    expect(result.abnormalType).toBe(msg === '违规操作' ? 'risk' : undefined);
    expect(calls).toHaveLength(1);
  }
});
