(() => {
  const H5_UA =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1';

  // 页面入口与默认参数：客户端只按这些地址导航，产品页面知识全部留在脚本内。
  const config = {
    product: 'douyin',
    scheme: false,
    timeout: 25000,
    login: 'https://creator.douyin.com/',
    home: 'https://www.douyin.com/home',
    pay: 'https://www.douyin.com/pay',
  };

  // 仅收银台外部协议使用短码。
  const channels = {
    wechat: { code: 'wx', scene: 'WX_H5', fields: ['mweb_url', 'wx_url'], scheme: 'weixin:' },
    alipay: { code: 'alipay', scene: 'ALI_H5', fields: ['alipay_url'], scheme: 'alipays:' },
    cashier: { fields: ['cashdesk_url'] },
  };
  const supportsPtcode = (ptcode) => typeof ptcode === 'string' && Object.hasOwn(channels, ptcode);
  const storeOf = () => window.__RECHARGE_PC_GLOBAL_STORE__ ?? window.__RECHARGE_WEB_GLOBAL_STORE__;
  // PC 页面对象可能仍在初始化，不能遮住已经就绪的移动端建单接口。
  const orderStore = () =>
    [window.__RECHARGE_PC_GLOBAL_STORE__, window.__RECHARGE_WEB_GLOBAL_STORE__].find(
      (store) => typeof store?.createOrder === 'function' && store.rechargeExternalData?.DiamondInfo,
    );
  const text = (value) => String(value ?? '').trim();
  const fail = (reason) => ({ ok: false, reason });
  function orderFailure(code, reason) {
    const status = Number(code);
    let abnormalType = 'risk';
    if (status === 20003 || status === 4005436) abnormalType = 'authExpired';
    else if ([-666666, 4005177, 4005178].includes(status)) abnormalType = 'needsVerify';
    else if (text(reason).includes('登录')) abnormalType = 'authExpired';
    else if (status === 4005136 || text(reason).includes('频繁')) abnormalType = 'frequent';
    return { ok: false, code, reason, abnormalType };
  }
  const inDomain = (url, domain) =>
    url.protocol === 'https:' && !url.username && !url.password &&
    (url.hostname === domain || url.hostname.endsWith('.' + domain));
  const isDouyin = () => inDomain(new URL(window.location.href), 'douyin.com');
  const isCashdesk = (url) => inDomain(url, 'snssdk.com');
  const pathOf = (url) => url.pathname || '/';
  // 页面入口强匹配：同源同路径，忽略 query 与 fragment。
  const isPage = (target) => {
    try {
      const current = new URL(window.location.href);
      const page = new URL(target);
      return current.origin === page.origin && pathOf(current) === pathOf(page);
    } catch {
      return false;
    }
  };
  // 抖音登录后的首页可能停在 / 或 /home，都视为账号识别首页。
  const homePages = [config.home, new URL('/', config.home).toString()];
  const wrongPage = (reason, url) => ({ ok: false, code: 'WRONG_PAGE', url, reason });
  function decode(value) {
    if (typeof value !== 'string') return value;
    try {
      return JSON.parse(value);
    } catch {
      return value;
    }
  }

  function payment(raw, channel) {
    const outer = decode(raw);
    const inner = decode(outer?.data);
    const values = [inner, outer];
    for (const key of [...channel.fields, 'url', 'h5_url', 'cashdesk_url', 'data']) {
      for (const obj of [inner, outer]) values.push(obj?.[key]);
    }
    for (const value of values) {
      if (typeof value !== 'string' || !value.includes('://')) continue;
      let url;
      try {
        url = new URL(value);
      } catch {
        continue;
      }
      if (url.username || url.password) continue;
      const schema =
        url.protocol === channel.scheme || (channel === channels.alipay && url.protocol === 'alipay:');
      if (!schema && url.protocol !== 'https:') continue;
      const payUrl = value.trim();
      return {
        ok: true,
        payUrl,
        schemaUrl: schema ? payUrl : '',
        needsConfirm: isCashdesk(url) && (channel !== channels.cashier || url.pathname.includes('cashdesk_pc')),
      };
    }
    return fail('未返回对应渠道的有效支付链接');
  }

  async function request(path, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const resp = await fetch(path, {
        cache: 'no-store',
        credentials: 'same-origin',
        ...options,
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error('请求异常 HTTP ' + resp.status);
      return await resp.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function read(path) {
    try {
      const result = await request(path);
      if (result?.status_code === 0) return result;
    } catch {}
    return null;
  }

  async function currentUser() {
    const result = await read(
      '/webcast/wallet_diamond_api/recharge_external_user_info_cache/list/?aid=1128&source=8&guide_source=pc_official_website',
    );
    const users = result?.data?.user_info;
    const current = Array.isArray(users) && users.find((user) => user?.is_current_user);
    if (current) return current;
    const fallback = await read('/aweme/v1/web/user/profile/self/?device_platform=webapp&aid=6383');
    const user = fallback?.user;
    return user?.uid
      ? {
          ...user,
          short_id: user.unique_id || user.short_id || user.uid,
          sec_user_id: user.sec_uid,
          id: user.uid,
          nick_name: user.nickname,
        }
      : storeOf()?.currentUserInfo;
  }

  const riskOf = (ua, scene) =>
    JSON.stringify({
      os_version: scene === 'h5' ? '18.5' : '10_15_7',
      version_code: '',
      did: '',
      iid: '',
      aid: '1128',
      app_name: 'aweme',
      device_platform: scene === 'h5' ? 'iphone' : 'pc',
      device_type: scene === 'h5' ? 'iPhone' : 'Macintosh',
      user_agent: ua,
    });

  async function checkout(scene, papiId, channel, previousTrade = '') {
    const ua = scene === 'pc' ? navigator.userAgent : H5_UA;
    const risk_info = riskOf(ua, scene);
    async function post(action, biz, extra = {}) {
      const json = await request('/gateway-cashier/tp.cashier.trade_' + action, {
        method: 'POST',
        credentials: 'omit',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json, text/plain, */*',
          'x-tt-env': 'prod',
          devinfo: JSON.stringify({ req_ip: '', ua, version: '3.1.1' }),
        },
        body: new URLSearchParams({
          scene,
          risk_info,
          ...extra,
          biz_content: JSON.stringify(biz),
        }).toString(),
      });
      if (json?.code !== 'CA0000')
        throw new Error(json?.error?.msg || json?.error?.inner_msg || '收银台请求失败');
      return json;
    }
    const created = await post('create', { params: { papi_id: papiId } });
    const tradeNo = text(created.data?.trade_info?.trade_no) || previousTrade;
    const process = text(created.process);
    if (!process || !tradeNo) throw new Error('收银台缺少 process 或 trade_no');
    const confirmed = await post(
      'confirm',
      {
        trade_no: tradeNo,
        ptcode: channel.code,
        ptcode_info: { return_url: 'https://www.douyin.com/pay' },
      },
      { process, channel_support_scene: channel.scene },
    );
    return { tradeNo, params: confirmed.data?.pay_params?.data };
  }

  window.__GRUPAY_ADAPTER__ = {
    config,

    isReady() {
      return isDouyin() && !!orderStore();
    },

    async getUserInfo() {
      if (!homePages.some(isPage)) return wrongPage('请先打开账号识别首页', config.home);
      const [user, wallet] = await Promise.all([currentUser(), read('/webcast/wallet/info/?aid=1128')]);
      if (!user || user.is_current_user === false) return fail('未检测到抖音登录态，请先在页面完成登录');
      const externalId = [user.short_id, user.sec_user_id, user.id]
        .map(text)
        .find((id) => id && id !== '0');
      if (!externalId) return fail('无法读取账号标识，请刷新页面后重试');
      const avatar = user.avatar_url || user.avatar || user.avatar_thumb || user.avatar_medium;
      const balance = Number(wallet?.data?.diamond ?? wallet?.data?.money);
      return {
        ok: true,
        externalId,
        nickname: text(user.nick_name) || externalId,
        avatarUrl: typeof avatar === 'string' ? avatar : avatar?.url_list?.[0] || avatar?.url || '',
        balance: Number.isFinite(balance) ? balance : 0,
        userAgent: navigator.userAgent || '',
      };
    },

    async createOrder({ price, ptcode }) {
      if (!isPage(config.pay)) return { ...wrongPage('请先打开充值页面', config.pay), local: true };
      if (!Number.isSafeInteger(price) || price <= 0) return fail('金额必须是正整数分');
      if (!supportsPtcode(ptcode)) {
        return { ...fail('抖音暂不支持该支付方式'), code: 'UNSUPPORTED_PTCODE' };
      }
      const channel = channels[ptcode];
      const store = orderStore();
      if (!store) return fail('充值页面尚未就绪');
      const info = store.rechargeExternalData.DiamondInfo;
      const rate = Number(info.custom_diamond_x10_rate || 0);
      const count = rate > 0 ? Math.round((price * rate) / 100) : price;
      store.selectedCombo = {
        id: 666666,
        price,
        exchange_price: count,
        diamond_count_x10: count,
        diamond_count: count / 10,
        is_customized_diamond: true,
      };

      let result;
      try {
        result = await store.createOrder({
          isOversea: false,
          skipConfirm: channel === channels.cashier,
        });
      } catch (err) {
        const code = err?.status_code ?? err?.data?.status_code ?? null;
        const reason = text(err?.data?.prompts || err?.message);
        if (code == null) {
          // 站点抛异常但没带错误码时先确认登录态，避免把登录失效误记为风控。
          const self = await read('/aweme/v1/web/user/profile/self/?device_platform=webapp&aid=6383');
          if (!self?.user?.uid) {
            return { ...fail('站点登录已失效，请重新登录'), abnormalType: 'authExpired' };
          }
          return reason
            ? orderFailure(null, reason)
            : fail('建单异常：站点未返回原因，请核对站点订单后再试');
        }
        return orderFailure(code, reason || '原生建单异常');
      }
      const code = result?.status_code ?? result?.data?.status_code ?? 0;
      if (code !== 0) {
        return orderFailure(code, result?.data?.prompts || result?.data?.message || '建单失败 (code=' + code + ')');
      }

      const orderId = text(result?.order_id) || text(result?.data?.order_id);
      if (!orderId) return fail('建单结果缺少订单号');
      return { orderId, ...payment(result?.params ?? result?.data?.params, channel) };
    },

    async confirmOrder({ cashdeskUrl, ptcode }) {
      const channel = channels[ptcode];
      if (!supportsPtcode(ptcode) || (!channel.code && ptcode !== 'cashier')) {
        return fail('此渠道不能确认支付');
      }
      try {
        const url = new URL(cashdeskUrl);
        if (!isCashdesk(url) || !isCashdesk(new URL(window.location.href))) return fail('收银台地址无效');
        let papiId = text(url.searchParams.get('papi_id'));
        if (!papiId) return fail('收银台链接缺少 papi_id');
        let previousTrade = '';
        // PC 需要先转换聚合码，其他路径走 H5，路径不影响页面准入。
        if (url.pathname.includes('cashdesk_pc')) {
          const pc = await checkout('pc', papiId, { code: 'qrcode', scene: 'WX_NATIVE,PC' });
          const qr = payment(pc.params, channels.cashier);
          if (!qr.ok) return fail('未返回有效聚合码链接');
          // 收银台在 PC 上返回二维码编码内容，付款人扫码后自行选择渠道。
          if (!channel.code) return qr;
          papiId = text(new URL(qr.payUrl).searchParams.get('papi_id'));
          if (!papiId) return fail('聚合码缺少 papi_id');
          previousTrade = pc.tradeNo;
        }
        if (!channel.code) return fail('收银台链接不是 PC 聚合码，无法返回二维码内容');
        const result = await checkout('h5', papiId, channel, previousTrade);
        const link = payment(result.params, channel);
        return link.needsConfirm ? fail('确认后仍为收银台地址') : link;
      } catch (error) {
        return fail(error.message || '收银台确认异常');
      }
    },

    async queryOrder({ tradeNo, amount }) {
      if (!isDouyin() || !tradeNo || !Number.isSafeInteger(amount) || amount <= 0) return { ok: false, paid: false };
      const json = await read(
        '/webcast/wallet_api/query_order/?aid=1128&order_id=' +
          encodeURIComponent(tradeNo) +
          '&source=3',
      );
      // 该接口以 order_id 为查询条件，返回体不含 order_id，按状态与金额判定。
      const data = json?.data;
      if (Number(data?.money) !== amount || ![0, 1, '0', '1'].includes(data?.status)) {
        return { ok: false, paid: false };
      }
      return { ok: true, paid: Number(data.status) === 1 };
    },
  };
})();
