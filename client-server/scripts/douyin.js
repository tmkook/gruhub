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
  const AUTH_EXPIRED_CODES = new Set([8, 20003]);
  const FREQUENT_CODES = new Set([4005136, 4005436]);
  const AUTH_EXPIRED_RE = /未登录|请先?登录|重新登录|登录已?(?:过期|失效)/;
  const RISK_RE = /违规|环境异常/;
  const orderMessage = (value) => text(
    value?.data?.prompts || value?.extra?.prompt?.Prompt || value?.data?.message ||
    value?.prompts || value?.message || value?.extra?.description,
  );
  function orderFailure(code, reason) {
    const status = code == null ? NaN : Number(code);
    const msg = text(reason);
    let abnormalType = 'risk';
    if (AUTH_EXPIRED_CODES.has(status)) abnormalType = 'authExpired';
    else if ([-666666, 4005177, 4005178].includes(status)) abnormalType = 'needsVerify';
    else if (AUTH_EXPIRED_RE.test(msg)) abnormalType = 'authExpired';
    else if (FREQUENT_CODES.has(status) || msg.includes('频繁')) abnormalType = 'frequent';
    const resolvedReason =
      msg ||
      (status === 4005436
        ? '操作频繁，充值功能暂时受限 (code=4005436)'
        : code != null
          ? `原生建单异常 (code=${code})`
          : '建单异常');
    return { ok: false, code, reason: resolvedReason, abnormalType };
  }
  const inDomain = (url, domain) =>
    url.protocol === 'https:' && !url.username && !url.password &&
    (url.hostname === domain || url.hostname.endsWith('.' + domain));
  const isDouyin = () => inDomain(new URL(window.location.href), 'douyin.com');
  const isCashdesk = (url) => inDomain(url, 'snssdk.com');
  const isPcCashdesk = (url) => url.pathname.includes('cashdesk_pc');
  const isWechatUrl = (url) => inDomain(url, 'tenpay.com') || inDomain(url, 'weixin.qq.com');
  const isAlipayUrl = (url) => inDomain(url, 'alipay.com') || inDomain(url, 'alipaydev.com');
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
      if (channel === channels.wechat && isAlipayUrl(url)) continue;
      if (channel === channels.alipay && isWechatUrl(url)) continue;
      const payUrl = value.trim();
      return {
        ok: true,
        payUrl,
        schemaUrl: schema ? payUrl : '',
        needsConfirm: isCashdesk(url) && (channel !== channels.cashier || isPcCashdesk(url)),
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

  const USER_CACHE_PATH =
    '/webcast/wallet_diamond_api/recharge_external_user_info_cache/list/?aid=1128&source=8&guide_source=pc_official_website';
  const SELF_PROFILE_PATH = '/aweme/v1/web/user/profile/self/?device_platform=webapp&aid=6383';

  async function safeRequest(path) {
    try {
      return await request(path);
    } catch {
      return null;
    }
  }

  // 仅在接口明确返回未登录错误码，或正常响应(status_code===0)且无当前用户时判定登录失效；
  // 探测请求超时、HTTP 异常或风控拦截一律不误判为登录失效。
  async function isAuthExpired() {
    const cache = await safeRequest(USER_CACHE_PATH);
    if (cache) {
      const code = Number(cache.status_code);
      if (AUTH_EXPIRED_CODES.has(code)) return true;
      if (code === 0) {
        const users = cache.data?.user_info;
        if (Array.isArray(users) && users.some((user) => user?.is_current_user)) return false;
      }
    }
    const self = await safeRequest(SELF_PROFILE_PATH);
    if (!self) return false;
    const selfCode = Number(self.status_code);
    if (AUTH_EXPIRED_CODES.has(selfCode)) return true;
    return selfCode === 0 && !self.user?.uid;
  }

  async function currentUser() {
    const result = await read(USER_CACHE_PATH);
    const users = result?.data?.user_info;
    const current = Array.isArray(users) && users.find((user) => user?.is_current_user);
    if (current) return current;
    const fallback = await read(SELF_PROFILE_PATH);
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

  async function fetchCashdeskJson(fullUrl, options) {
    if (typeof window.nativeFetch === 'function') {
      const resp = await window.nativeFetch(fullUrl, { ...options, timeoutMs: 8000 });
      if (!resp.ok) throw new Error('请求异常 HTTP ' + resp.status);
      return await resp.json();
    }
    return await request(new URL(fullUrl).pathname, options);
  }

  async function checkout(cashdeskOrigin, scene, papiId, channel, previousTrade = '') {
    const ua = scene === 'pc' ? navigator.userAgent : H5_UA;
    const risk_info = riskOf(ua, scene);
    async function post(action, biz, extra = {}) {
      const fullUrl = cashdeskOrigin + '/gateway-cashier/tp.cashier.trade_' + action;
      const json = await fetchCashdeskJson(fullUrl, {
        method: 'POST',
        credentials: 'omit',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json, text/plain, */*',
          'x-tt-env': 'prod',
          'User-Agent': ua,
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

  const SCHEMA_RE = /(weixin:\/\/wap\/pay[^\s"'<>]+|alipays?:\/\/[^\s"'<>]+)/i;
  async function extractSchemaUrl(payUrl) {
    const trimmed = text(payUrl);
    if (!trimmed) return '';
    const lower = trimmed.toLowerCase();
    if (lower.startsWith('weixin://') || lower.startsWith('alipay://') || lower.startsWith('alipays://')) {
      return trimmed;
    }
    if (typeof window.nativeFetch !== 'function') return '';
    try {
      const resp = await window.nativeFetch(trimmed, {
        method: 'GET',
        headers: { Referer: config.pay, 'User-Agent': H5_UA },
        followRedirects: true,
        timeoutMs: 6000,
      });
      const redirect = text(resp?.redirectUrl);
      if (/^(weixin|alipays?):\/\//i.test(redirect)) return redirect;
      const body = typeof resp?.text === 'function' ? await resp.text() : text(resp?.bodyText);
      const match = body.match(SCHEMA_RE);
      return match ? match[1] : '';
    } catch {
      return '';
    }
  }

  // 第一步（公共）：仅调用站点原生下单（始终跳过页面自带确认），返回 { ok, orderId, rawParams }。
  async function createRawOrder(price) {
    const store = orderStore();
    if (!store) return { ...fail('充值页面尚未就绪'), local: true };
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
      // 始终跳过页面自带确认（H5 页面默认渠道可能是支付宝，会忽略外部 ptcode），统一由 confirmOrder 按 ptcode 确认。
      result = await store.createOrder({ isOversea: false, skipConfirm: true });
    } catch (err) {
      const code = err?.status_code ?? err?.data?.status_code ?? err?.extra?.error_code ?? null;
      const reason = orderMessage(err);
      if (code == null) {
        if (RISK_RE.test(reason) || AUTH_EXPIRED_RE.test(reason) || reason.includes('频繁')) {
          return orderFailure(null, reason);
        }
        if (await isAuthExpired()) {
          return { ...fail('站点登录已失效，请重新登录'), abnormalType: 'authExpired' };
        }
        if (/网络超时|网络异常|网络错误|failed to fetch|networkerror|timeout/i.test(reason)) {
          return fail('建单网络异常');
        }
        return fail('建单异常：站点未返回原因或错误码');
      }
      return orderFailure(code, reason ? `${reason} (code=${code})` : '');
    }
    const code = result?.status_code ?? result?.data?.status_code ?? 0;
    const orderId = text(result?.order_id) || text(result?.data?.order_id);
    if (code !== 0 && code !== '0') {
      const msg = orderMessage(result);
      return orderFailure(code, msg ? `${msg} (code=${code})` : '');
    }
    if (!orderId) {
      const msg = orderMessage(result);
      if (RISK_RE.test(msg) || AUTH_EXPIRED_RE.test(msg) || msg.includes('频繁')) {
        return orderFailure(null, msg);
      }
      return fail('建单结果缺少订单号');
    }
    return { ok: true, orderId, rawParams: result?.params ?? result?.data?.params };
  }

  // H5 端收银台确认：直接按指定渠道走 H5 confirm 并校验返回链接。
  async function confirmH5(url, channel, previousTrade = '', fallbackOrigin = '') {
    if (!channel.code) return fail('收银台链接不是 PC 聚合码，无法返回二维码内容');
    const papiId = text(url.searchParams.get('papi_id'));
    if (!papiId) return fail(previousTrade ? '聚合码缺少 papi_id' : '收银台链接缺少 papi_id');
    const origin = isCashdesk(url) ? url.origin : fallbackOrigin;
    const result = await checkout(origin, 'h5', papiId, channel, previousTrade);
    const link = payment(result.params, channel);
    return link.needsConfirm ? fail('确认后仍为收银台地址') : link;
  }

  // PC 端收银台确认：先转聚合码（cashier 直接返回聚合码 H5 收银台），微信/支付宝继续走 confirmH5。
  async function confirmPc(url, channel) {
    const papiId = text(url.searchParams.get('papi_id'));
    if (!papiId) return fail('收银台链接缺少 papi_id');
    const pc = await checkout(url.origin, 'pc', papiId, { code: 'qrcode', scene: 'WX_NATIVE,PC' });
    const qr = payment(pc.params, channels.cashier);
    if (!qr.ok) return fail('未返回有效聚合码链接');
    if (!channel.code) return qr;
    return await confirmH5(new URL(qr.payUrl), channel, pc.tradeNo, url.origin);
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

    async createOrder({ price, ptcode, extractSchema = false }) {
      if (!isPage(config.pay)) return { ...wrongPage('请先打开充值页面', config.pay), local: true };
      if (!Number.isSafeInteger(price) || price <= 0) return fail('金额必须是正整数分');
      if (!supportsPtcode(ptcode)) {
        return { ...fail('抖音暂不支持该支付方式'), code: 'UNSUPPORTED_PTCODE' };
      }
      const channel = channels[ptcode];
      const raw = await createRawOrder(price);
      if (!raw.ok) return raw;
      let link = payment(raw.rawParams, channel);
      if (!link.ok) return { orderId: raw.orderId, ...link };
      // 客户端注入 window.nativeFetch 后，收银台确认（PC / H5 分流）与 Schema 提取在脚本内一步完成。
      if (link.needsConfirm && typeof window.nativeFetch === 'function') {
        const confirmed = await this.confirmOrder({ cashdeskUrl: link.payUrl, ptcode });
        if (!confirmed.ok) {
          return { orderId: raw.orderId, ...confirmed, reason: '收银台确认失败：' + confirmed.reason };
        }
        link = confirmed;
      }
      if (extractSchema && channel.scheme && !link.schemaUrl && typeof window.nativeFetch === 'function') {
        const schemaUrl = await extractSchemaUrl(link.payUrl);
        if (schemaUrl) link = { ...link, schemaUrl };
      }
      return { orderId: raw.orderId, ...link };
    },

    async confirmOrder({ cashdeskUrl, ptcode }) {
      const channel = channels[ptcode];
      if (!supportsPtcode(ptcode) || (!channel.code && ptcode !== 'cashier')) {
        return fail('此渠道不能确认支付');
      }
      try {
        const url = new URL(cashdeskUrl);
        const hasNative = typeof window.nativeFetch === 'function';
        if (!isCashdesk(url) || (!hasNative && !isCashdesk(new URL(window.location.href)))) {
          return fail('收银台地址无效');
        }
        return isPcCashdesk(url)
          ? await confirmPc(url, channel)
          : await confirmH5(url, channel);
      } catch (error) {
        if (RISK_RE.test(error?.message)) return orderFailure(null, error.message);
        return fail(error?.message || '收银台确认异常');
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
