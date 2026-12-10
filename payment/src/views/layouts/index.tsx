import type { MenuOverride } from "../../services/admin-menus.service";
import type { Child } from "hono/jsx";
import {
  DEFAULT_STYLE,
  DEFAULT_THEME,
} from "#library/preferences";
import type { AuthUser } from "../../middlewares/auth.middleware";

interface NavItem {
  href: string;
  label: string;
  icon: string;
  roles?: string[];
  permission?: string;
  exact?: boolean;
}

interface NavGroup {
  label?: string;
  icon?: string;
  items: NavItem[];
}

type NavNode =
  | { kind: "item"; item: NavItem }
  | { kind: "group"; group: { label: string; icon?: string; items: NavItem[] } };

const ICON_PATHS: Record<string, string> = {
  home: "M3 10.5 12 3l9 7.5M5.25 9.75V21h4.5v-6h4.5v6h4.5V9.75",
  orders: "M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01",
  users:
    "M17 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm11 9v-1a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  shield: "M12 3l7 3v6c0 4-3 7-7 9-4-2-7-5-7-9V6l7-3Z",
  key: "M21 2l-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777Zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4",
  settings: "M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6",
  gateways:
    "M5 3h14a2 2 0 0 1 2 2v4H3V5a2 2 0 0 1 2-2Zm-2 9h18v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4Zm4-6h.01M7 16h.01",
  merchants:
    "M17 20v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm11 9v-1a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75",
  stats: "M3 3v18h18M7 15l4-4 3 3 5-6",
  grid: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  wallet:
    "M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7Zm0 4h18",
  receipt:
    "M6 2h12v20l-3-2-3 2-3-2-3 2V2ZM9 7h6M9 11h6M9 15h4",
  package: "M21 8V21H3V8M1 3h22v5H1ZM10 12h4",
  route:
    "M6 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm12-8a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM9 16h6a3 3 0 0 0 3-3V8",
  code: "m8 7-5 5 5 5M16 7l5 5-5 5",
  check: "m5 12 5 5L20 7",
  webhook:
    "M18 16.98h-6c-1.1 0-1.95.94-2.48 1.9A4 4 0 0 1 2 17c.01-.7.2-1.4.57-2M6 17l3.13-5.78c.53-.97.1-2.18-.5-3.1a4 4 0 1 1 6.89-4.06M12 6l3.13 5.73c.53.97 1.77 1.27 2.87 1.27a4 4 0 0 1 0 8",
  overview: "M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z",
  sun: "M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10ZM12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42",
  moon: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79Z",
  menu: "M4 6h16M4 12h16M4 18h16",
  chevronDown: "m6 9 6 6 6-6",
};

function NavIcon(props: { name: string }) {
  return (
    <svg
      class="size-4 shrink-0"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.8"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={ICON_PATHS[props.name] ?? ICON_PATHS.home} />
    </svg>
  );
}

function Shell(props: {
  title?: string;
  user?: AuthUser | null;
  permissions?: string[];
  groups: NavGroup[];
  brand: string;
  logoutPath: string;
  profilePath: string;
  path: string;
  children: Child;
}) {
  const role = props.user?.role ?? "";
  const permissions = props.permissions ?? [];
  const theme = DEFAULT_THEME;
  const style = DEFAULT_STYLE;
  const groups = props.groups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => {
        if (item.roles && !item.roles.includes(role)) return false;
        if (!item.permission) return true;
        return (
          permissions.includes("*") || permissions.includes(item.permission)
        );
      }),
    }))
    .filter((group) => group.items.length > 0);
  const initial = (props.user?.name ?? props.user?.email ?? "?")
    .slice(0, 1)
    .toUpperCase();
  const displayName = props.user?.name ?? "未命名用户";

  const isActive = (item: NavItem) => {
    const [itemPath = "", itemQuery = ""] = item.href.split("?");
    const [currentPath = "", currentQuery = ""] = props.path.split("?");
    const pathMatched = item.exact
      ? currentPath === itemPath
      : currentPath === itemPath || currentPath.startsWith(`${itemPath}/`);
    if (!pathMatched) return false;
    if (!itemQuery) return true;

    const expected = new URLSearchParams(itemQuery);
    const actual = new URLSearchParams(currentQuery);
    for (const [key, value] of expected) {
      if (actual.get(key) !== value) return false;
    }
    return true;
  };

  const navNodes: NavNode[] = groups.reduce<NavNode[]>((acc, group) => {
    if (group.label) {
      acc.push({
        kind: "group",
        group: { label: group.label, icon: group.icon, items: group.items },
      });
    } else {
      for (const item of group.items) acc.push({ kind: "item", item });
    }
    return acc;
  }, []);

  return (
    <html
      lang="zh-CN"
      data-theme-pref={theme}
      data-style={style}
    >
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{props.title ?? props.brand}</title>
        <style
          dangerouslySetInnerHTML={{
            __html:
              "html[data-style-pending] body{visibility:hidden}",
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html:
              '(function(){var t="system";try{var p=JSON.parse(localStorage.getItem("gw-prefs")||"{}");if(p.theme)t=p.theme}catch(e){};var m=window.matchMedia?window.matchMedia("(prefers-color-scheme: dark)"):null;var dark=t==="dark"||(t==="system"&&!!m&&m.matches);document.documentElement.setAttribute("data-theme-pref",t);if(dark)document.documentElement.classList.add("dark");if(t==="system"&&m&&m.addEventListener){m.addEventListener("change",function(){if(document.documentElement.getAttribute("data-theme-pref")==="system"){document.documentElement.classList.toggle("dark",m.matches)}})}})()',
          }}
        />
        <link rel="stylesheet" href="/static/vendor/flatpickr.min.css" />
        <link
          id="app-style"
          rel="stylesheet"
          href={`/static/themes/${style}.css`}
        />
        <script src="/static/vendor/flatpickr.min.js" defer />
        <script src="/static/vendor/basecoat.min.js" defer />
        <script src="/static/vendor/sidebar.min.js" defer />
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{if(localStorage.getItem("gw-sidebar-hidden")==="1"){document.documentElement.setAttribute("data-sidebar-pref","collapsed")}}catch(e){}',
          }}
        />
      </head>
      <body class="min-h-screen bg-background">
        <aside
          id="sidebar"
          class="sidebar"
          data-side="left"
          data-initial-open="true"
          data-initial-mobile-open="false"
        >
          <nav aria-label="主导航">
            <header class="border-b border-sidebar-border px-3">
              <div class="flex items-center gap-3 py-1">
                <div class="flex size-9 shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-sky-400 to-blue-600 text-sm font-bold text-white shadow-sm">
                  PG
                </div>
                <div class="min-w-0">
                  <div class="truncate text-sm font-semibold">{props.brand}</div>
                  <div class="truncate text-xs text-muted-foreground">
                    Payment Gateway
                  </div>
                </div>
              </div>
            </header>
            <section class="scrollbar scrollbar-thin">
              <div role="group" aria-label="导航菜单">
                <ul>
                  {navNodes.map((node) => {
                    if (node.kind === "item") {
                      const item = node.item;
                      const active = isActive(item);
                      return (
                        <li>
                          <a
                            href={item.href}
                            aria-current={active ? "page" : undefined}
                          >
                            <NavIcon name={item.icon} />
                            <span class="truncate">{item.label}</span>
                          </a>
                        </li>
                      );
                    }

                    const group = node.group;
                    const groupActive = group.items.some(isActive);
                    return (
                      <li>
                        <details open={groupActive}>
                          <summary data-active={groupActive ? "true" : undefined}>
                            <NavIcon name={group.icon ?? "grid"} />
                            <span class="truncate">{group.label}</span>
                          </summary>
                          <ul>
                            {group.items.map((item) => {
                              const active = isActive(item);
                              return (
                                <li>
                                  <a
                                    href={item.href}
                                    aria-current={active ? "page" : undefined}
                                  >
                                    <NavIcon name={item.icon} />
                                    <span class="truncate">{item.label}</span>
                                  </a>
                                </li>
                              );
                            })}
                          </ul>
                        </details>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </section>
          </nav>
        </aside>

        <div class="min-h-screen">
          <header class="sticky top-0 z-10 flex h-16 items-center justify-between border-b bg-background/90 px-4 backdrop-blur sm:px-6">
            <div class="flex items-center gap-2">
              <button
                type="button"
                class="btn"
                data-variant="ghost"
                data-size="icon"
                aria-controls="sidebar"
                aria-expanded="true"
                aria-label="切换菜单"
                title="切换菜单"
                onclick="toggleSidebar()"
              >
                <NavIcon name="menu" />
              </button>
              <h1 class="text-lg font-semibold">
                {props.title ?? props.brand}
              </h1>
            </div>

            <div class="flex items-center gap-2">
              <button
                type="button"
                class="btn"
                data-variant="ghost"
                data-size="icon"
                aria-label="切换夜间模式"
                title="切换夜间模式"
                onclick="toggleTheme()"
              >
                <span class="hidden dark:block">
                  <NavIcon name="sun" />
                </span>
                <span class="block dark:hidden">
                  <NavIcon name="moon" />
                </span>
              </button>

              <details class="relative" data-menu>
                <summary class="flex cursor-pointer list-none items-center gap-2 rounded-lg px-2 py-1.5 transition-colors select-none hover:bg-muted [&::-webkit-details-marker]:hidden">
                  <span class="avatar" data-size="sm">
                    {props.user?.image ? (
                      <img src={props.user.image} alt="" />
                    ) : (
                      <span>{initial}</span>
                    )}
                  </span>
                  <span class="hidden max-w-32 truncate text-sm font-medium sm:inline">
                    {displayName}
                  </span>
                  <svg
                    class="size-3.5 text-muted-foreground"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    stroke-width="2"
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    aria-hidden="true"
                  >
                    <path d={ICON_PATHS.chevronDown} />
                  </svg>
                </summary>
                <div class="absolute right-0 z-30 mt-1 w-44 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md">
                  <div class="px-2 py-1.5 text-xs text-muted-foreground">
                    {props.user?.email ?? ""}
                  </div>
                  <a
                    href={props.profilePath}
                    class="flex items-center rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted"
                  >
                    个人资料
                  </a>
                  <a
                    href={`${props.profilePath}/password`}
                    class="flex items-center rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted"
                  >
                    修改密码
                  </a>
                  <a
                    href={`${props.profilePath}/preferences`}
                    class="flex items-center rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted"
                  >
                    偏好设置
                  </a>
                  <a
                    href={`${props.profilePath}/security`}
                    class="flex items-center rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted"
                  >
                    安全设置
                  </a>
                  <form method="post" action={props.logoutPath}>
                    <button
                      type="submit"
                      class="flex w-full items-center rounded-md px-2 py-1.5 text-left text-sm text-destructive transition-colors hover:bg-muted"
                    >
                      退出登录
                    </button>
                  </form>
                </div>
              </details>
            </div>
          </header>

            <main class="p-4 sm:p-6">
              <div class="mx-auto max-w-[1440px] space-y-4">
                {props.children}
              </div>
            </main>
        </div>
        <script
          dangerouslySetInnerHTML={{
            __html:
              'try{if(document.documentElement.getAttribute("data-sidebar-pref")==="collapsed"){var s=document.getElementById("sidebar");if(s){s.setAttribute("aria-hidden","true");s.setAttribute("data-initial-open","false")}}}catch(e){}',
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html:
              'var gwDarkMedia=window.matchMedia?window.matchMedia("(prefers-color-scheme: dark)"):null;' +
              'function getPrefs(){var p={};try{p=JSON.parse(localStorage.getItem("gw-prefs")||"{}")}catch(e){}return p}' +
              'function savePrefs(p){try{localStorage.setItem("gw-prefs",JSON.stringify(p))}catch(e){}}' +
              'function applyTheme(pref){var dark=pref==="dark"||(pref==="system"&&!!gwDarkMedia&&gwDarkMedia.matches);document.documentElement.classList.toggle("dark",dark);document.documentElement.setAttribute("data-theme-pref",pref)}' +
              'function setTheme(pref){var p=getPrefs();p.theme=pref;savePrefs(p);applyTheme(pref)}' +
              'function toggleTheme(){var dark=document.documentElement.classList.contains("dark");setTheme(dark?"light":"dark")}' +
              'function toggleSidebar(){var s=document.getElementById("sidebar");if(!s||!s.toggle)return;s.toggle();try{localStorage.setItem("gw-sidebar-hidden",s.getAttribute("aria-hidden")==="true"?"1":"0")}catch(e){}}' +
              'function setStyleVariant(style){var root=document.documentElement;var link=document.getElementById("app-style");var p=getPrefs();p.style=style;savePrefs(p);root.setAttribute("data-style",style);if(link){var href="/static/themes/"+encodeURIComponent(style)+".css";if(link.getAttribute("href")!==href){root.setAttribute("data-style-pending","");var done=function(){root.removeAttribute("data-style-pending")};link.addEventListener("load",done,{once:true});link.addEventListener("error",done,{once:true});link.setAttribute("href",href);setTimeout(done,3000)}}}' +
              'function formatTimeInZone(iso,tz){try{var f=new Intl.DateTimeFormat("en-US",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});var parts=f.formatToParts(new Date(iso));var pick=function(t){var x=parts.find(function(q){return q.type===t});return x?x.value:""};var h=pick("hour");if(h==="24")h="00";return pick("year")+"-"+pick("month")+"-"+pick("day")+" "+h+":"+pick("minute")+":"+pick("second")}catch(e){return ""}}' +
              'function applyTimezone(tz){if(!tz)return;document.querySelectorAll("time[datetime]").forEach(function(el){var iso=el.getAttribute("datetime");if(!iso)return;var txt=formatTimeInZone(iso,tz);if(txt)el.textContent=txt});document.querySelectorAll("[data-tz-label]").forEach(function(el){el.textContent="当前时区（"+tz+"）"});updateClock()}' +
              'function zoneOffsetMinutes(tz,date){try{var f=new Intl.DateTimeFormat("en-US",{timeZone:tz,year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false});var parts=f.formatToParts(date);var m={};parts.forEach(function(x){m[x.type]=x.value});var asUTC=Date.UTC(Number(m.year),Number(m.month)-1,Number(m.day),Number(m.hour),Number(m.minute),Number(m.second));return Math.round((asUTC-date.getTime())/60000)}catch(e){return 0}}' +
              'function updateClock(){var els=document.querySelectorAll("[data-clock]");if(!els.length)return;var now=new Date();var p=getPrefs();var tz=p.timezone||"Asia/Shanghai";var localTz=(Intl.DateTimeFormat().resolvedOptions().timeZone)||"UTC";var localStr=formatTimeInZone(now.toISOString(),localTz);var zoneStr=formatTimeInZone(now.toISOString(),tz);var diff=zoneOffsetMinutes(tz,now)-zoneOffsetMinutes(localTz,now);var diffStr=diff===0?"无时差":((diff>0?"+":"")+Math.floor(Math.abs(diff)/60)+" 小时"+(Math.abs(diff)%60?(Math.abs(diff)%60)+" 分":""));var set=function(k,v){document.querySelectorAll("[data-clock=\\""+k+"\\"]").forEach(function(el){el.textContent=v})};set("local",localStr+"（"+localTz+"）");set("zone",zoneStr);set("diff",diffStr);document.querySelectorAll("[data-tz-name]").forEach(function(el){el.textContent=tz})}' +
              'function applyPref(part,value){var p=getPrefs();p[part]=value;savePrefs(p);if(part==="theme"){applyTheme(value)}else if(part==="style"){setStyleVariant(value)}else if(part==="timezone"){applyTimezone(value)}}' +
              'if(gwDarkMedia&&gwDarkMedia.addEventListener){gwDarkMedia.addEventListener("change",function(){if(document.documentElement.getAttribute("data-theme-pref")==="system"){document.documentElement.classList.toggle("dark",gwDarkMedia.matches)}})}' +
              'function initOtpInputs(){document.querySelectorAll("[data-otp-input]:not([data-otp-bound])").forEach(function(group){group.setAttribute("data-otp-bound","1");var inputs=Array.prototype.slice.call(group.querySelectorAll("input[data-otp-index]"));var hidden=group.querySelector("input[type=hidden]");function sync(){if(hidden)hidden.value=inputs.map(function(i){return i.value}).join("")}inputs.forEach(function(input,idx){input.addEventListener("input",function(){var v=input.value.replace(/\\D/g,"");input.value=v.slice(-1);sync();if(v&&idx<inputs.length-1)inputs[idx+1].focus()});input.addEventListener("keydown",function(e){if(e.key==="Backspace"&&!input.value&&idx>0){inputs[idx-1].focus();inputs[idx-1].value="";sync()}});input.addEventListener("paste",function(e){e.preventDefault();var text=(e.clipboardData||window.clipboardData).getData("text").replace(/\\D/g,"").slice(0,inputs.length);inputs.forEach(function(inp,i){inp.value=text[i]||""});sync();inputs[Math.max(0,Math.min(text.length,inputs.length-1))].focus()})})})}' +
              '(function(){var p=getPrefs();if(p.style&&p.style!=="vega"){setStyleVariant(p.style)}if(p.timezone){applyTimezone(p.timezone)}document.querySelectorAll("[data-pref]").forEach(function(sel){var part=sel.getAttribute("data-pref");var v=p[part];if(v)sel.value=v});initOtpInputs();updateClock();setInterval(updateClock,1000)})();' +
              'window.addEventListener("pageshow",function(){document.querySelectorAll("dialog[open]").forEach(function(d){d.close()});if(typeof syncSelection==="function")syncSelection()});' +
              'function syncSelection(){var rows=Array.prototype.slice.call(document.querySelectorAll("[data-row-select]:not(:disabled)"));var count=rows.filter(function(r){return r.checked}).length;document.querySelectorAll("[data-selected-count]").forEach(function(el){el.textContent="已选 "+count+" 项";el.classList.toggle("hidden",count===0)});document.querySelectorAll("[data-select-all]").forEach(function(cb){cb.checked=rows.length>0&&count===rows.length;cb.indeterminate=count>0&&count<rows.length});document.querySelectorAll("[data-bulk-trigger]").forEach(function(b){b.disabled=count===0;b.title=count===0?"请先勾选数据":"批量操作"})}' +
              'document.addEventListener("change",function(e){if(e.target.matches("[data-select-all]")){document.querySelectorAll("[data-row-select]:not(:disabled)").forEach(function(r){r.checked=e.target.checked})}if(e.target.matches("[data-select-all],[data-row-select]")){syncSelection()}});' +
              'document.addEventListener("click",function(e){document.querySelectorAll("details[data-menu][open]").forEach(function(d){if(!d.contains(e.target)){d.open=false}})});' +
              'document.addEventListener("click",function(e){var btn=e.target.closest("[data-filter-toggle]");if(!btn)return;var p=document.getElementById(btn.getAttribute("aria-controls"));if(!p)return;var open=p.classList.toggle("hidden")===false;btn.setAttribute("aria-expanded",String(open));var t=btn.querySelector("[data-filter-toggle-text]");if(t)t.textContent=open?"收起":"展开";var s=btn.querySelector("svg");if(s)s.classList.toggle("rotate-180",open)});' +
              'document.addEventListener("click",function(e){var b=e.target.closest("[data-bulk-action]");if(!b)return;var ids=Array.prototype.slice.call(document.querySelectorAll("[data-row-select]:checked:not(:disabled)")).map(function(r){return r.value});if(!ids.length)return;if(!confirm(b.getAttribute("data-bulk-confirm")||"确定执行批量操作？"))return;var f=document.createElement("form");f.method="post";f.action=b.getAttribute("data-bulk-action");ids.forEach(function(id){var i=document.createElement("input");i.type="hidden";i.name="ids";i.value=id;f.appendChild(i)});document.body.appendChild(f);f.submit()});' +
              'document.addEventListener("change",function(e){var cb=e.target.closest("[data-column-toggle]");if(!cb)return;var pop=cb.closest("[data-column-target]");if(!pop)return;var table=document.querySelector("[data-column-scope=\\""+pop.getAttribute("data-column-target")+"\\"]");if(!table)return;table.querySelectorAll("[data-column=\\""+cb.getAttribute("data-column-toggle")+"\\"]").forEach(function(el){el.classList.toggle("hidden",!cb.checked)})});' +
              'document.addEventListener("toggle",function(e){var p=e.target;if(!p||!p.hasAttribute||!p.hasAttribute("popover"))return;if(e.newState!=="open")return;var btn=document.querySelector("[popovertarget=\\""+p.id+"\\"]");if(!btn)return;var r=btn.getBoundingClientRect();var w=p.offsetWidth||128;var h=p.offsetHeight||140;var top=r.bottom+4;if(top+h>window.innerHeight-8){top=Math.max(8,r.top-h-4)}p.style.position="fixed";p.style.margin="0";p.style.top=top+"px";p.style.left=Math.max(8,Math.min(window.innerWidth-w-8,r.right-w))+"px"},true)',
          }}
        />
        <script
          dangerouslySetInnerHTML={{
            __html: `document.addEventListener("DOMContentLoaded",function(){
  if(!window.flatpickr)return;
  var zh={weekdays:{shorthand:["日","一","二","三","四","五","六"],longhand:["周日","周一","周二","周三","周四","周五","周六"]},months:{shorthand:["1月","2月","3月","4月","5月","6月","7月","8月","9月","10月","11月","12月"],longhand:["一月","二月","三月","四月","五月","六月","七月","八月","九月","十月","十一月","十二月"]},firstDayOfWeek:1,rangeSeparator:" ~ ",weekAbbreviation:"周",scrollTitle:"滚动切换",toggleTitle:"点击切换",amPM:["上午","下午"],yearAriaLabel:"年",monthAriaLabel:"月",hourAriaLabel:"时",minuteAriaLabel:"分",time_24hr:true};
  document.querySelectorAll("[data-date-range]").forEach(function(input){
    var wrap=input.parentElement;
    var fromHidden=wrap.querySelector("[data-range-from]");
    var toHidden=wrap.querySelector("[data-range-to]");
    var from=input.getAttribute("data-from")||"";
    var to=input.getAttribute("data-to")||"";
    var defaults=from&&to?[from,to]:(from?[from]:[]);
    window.flatpickr(input,{
      mode:"range",
      dateFormat:"Y-m-d",
      locale:zh,
      showMonths:window.innerWidth>=768?2:1,
      disableMobile:true,
      defaultDate:defaults,
      onChange:function(dates){
        if(fromHidden)fromHidden.value=dates[0]?this.formatDate(dates[0],"Y-m-d"):"";
        if(toHidden)toHidden.value=dates[1]?this.formatDate(dates[1],"Y-m-d"):"";
      }
    });
  });
});`,
          }}
        />
      </body>
    </html>
  );
}

export const ADMIN_NAV: NavGroup[] = [
  {
    items: [{ href: "/admin", label: "主页", icon: "home", exact: true }],
  },
  {
    label: "系统",
    icon: "settings",
    items: [
      {
        href: "/admin/users",
        label: "账号管理",
        icon: "users",
        permission: "system.account.view",
      },
      {
        href: "/admin/roles",
        label: "角色管理",
        icon: "shield",
        permission: "system.role.view",
      },
      {
        href: "/admin/permissions",
        label: "权限管理",
        icon: "key",
        permission: "system.permission.view",
      },
      {
        href: "/admin/menus",
        label: "菜单管理",
        icon: "menu",
        permission: "system.menu.view",
      },
      {
        href: "/admin/settings",
        label: "配置管理",
        icon: "settings",
        permission: "system.settings.view",
      },
    ],
  },
  {
    label: "看板",
    icon: "grid",
    items: [
      {
        href: "/admin/dashboard/gateways",
        label: "网关看板",
        icon: "gateways",
        permission: "dashboard.gateway.view",
      },
      {
        href: "/admin/dashboard/merchants",
        label: "商户看板",
        icon: "merchants",
        permission: "dashboard.merchant.view",
      },
      {
        href: "/admin/dashboard/system",
        label: "系统统计",
        icon: "stats",
        permission: "dashboard.system.view",
      },
    ],
  },
  {
    label: "商户",
    icon: "merchants",
    items: [
      {
        href: "/admin/merchants",
        label: "商户管理",
        icon: "merchants",
        permission: "merchant.manage.view",
      },
      {
        href: "/admin/apps",
        label: "商户应用",
        icon: "grid",
        permission: "merchant.app.view",
      },
      {
        href: "/admin/stats",
        label: "商户统计",
        icon: "stats",
        permission: "merchant.stats.view",
      },
      {
        href: "/admin/wallets",
        label: "商户钱包",
        icon: "wallet",
        permission: "merchant.wallet.view",
      },
      {
        href: "/admin/bills",
        label: "商户账单",
        icon: "receipt",
        permission: "merchant.bill.view",
      },
    ],
  },
  {
    label: "产品",
    icon: "package",
    items: [
      {
        href: "/admin/products",
        label: "主通道管理",
        icon: "package",
        permission: "product.manage.view",
      },
      {
        href: "/admin/channels",
        label: "子通道管理",
        icon: "route",
        permission: "channel.manage.view",
      },
      {
        href: "/admin/gateways",
        label: "网关管理",
        icon: "gateways",
        permission: "gateway.manage.view",
      },
      {
        href: "/admin/interfaces",
        label: "支付接口",
        icon: "code",
        permission: "interface.manage.view",
      },
    ],
  },
  {
    label: "上游管理",
    icon: "gateways",
    items: [
      { href: "/admin/upstream/clients", label: "核销客户", icon: "users", permission: "upstream.client.view" },
      { href: "/admin/upstream/devices", label: "核销设备", icon: "grid", permission: "upstream.device.view" },
      { href: "/admin/upstream/accounts", label: "核销账号", icon: "key", permission: "upstream.account.view" },
      { href: "/admin/upstream/pool", label: "核销码池", icon: "orders", permission: "upstream.pool.view" },
    ],
  },
  {
    label: "订单",
    icon: "orders",
    items: [
      {
        href: "/admin/orders?direction=payin",
        label: "代收订单",
        icon: "orders",
        permission: "order.payin.view",
      },
      {
        href: "/admin/orders?direction=payout",
        label: "代付订单",
        icon: "orders",
        permission: "order.payout.view",
      },
      {
        href: "/admin/settlements",
        label: "结算管理",
        icon: "check",
        permission: "order.settlement.view",
      },
      {
        href: "/admin/callbacks",
        label: "回调管理",
        icon: "webhook",
        permission: "order.callback.view",
      },
    ],
  },
];

export const EDITABLE_ADMIN_MENU = ADMIN_NAV.flatMap((group) => group.items
  .map((item, index) => ({ ...item, group: group.label, sort_order: index + 1 }))
  .filter((item) => item.href !== "/admin" && item.href !== "/admin/menus"));

export function AdminLayout(props: {
  title?: string;
  user?: AuthUser | null;
  permissions?: string[];
  path: string;
  menuOverrides?: MenuOverride[];
  children: Child;
}) {
  const editable = new Set(EDITABLE_ADMIN_MENU.map((item) => item.href));
  const overrides = new Map(props.menuOverrides?.map((item) => [item.href, item]));
  const groups = ADMIN_NAV.map((group) => ({
    ...group,
    items: group.items.map((item, index) => ({
      item,
      index,
      override: editable.has(item.href) ? overrides.get(item.href) : undefined,
    })).filter(({ override }) => override?.enabled !== false)
      .sort((a, b) => (a.override?.sort_order ?? a.index + 1) - (b.override?.sort_order ?? b.index + 1))
      .map(({ item, override }) => ({ ...item, label: override?.label ?? item.label })),
  }));
  return (
    <Shell
      title={props.title}
      user={props.user}
      permissions={props.permissions}
      groups={groups}
      brand="管理后台"
      logoutPath="/admin/logout"
      profilePath="/admin/profile"
      path={props.path}
    >
      {props.children}
    </Shell>
  );
}

const MERCHANT_NAV: NavGroup[] = [
  {
    items: [
      { href: "/merchant", label: "概览", icon: "overview", exact: true },
      { href: "/merchant/apps", label: "应用管理", icon: "key" },
      { href: "/merchant/products", label: "产品授权", icon: "package" },
      { href: "/merchant/stats", label: "统计", icon: "stats" },
      { href: "/merchant/orders?direction=payin", label: "代收订单", icon: "orders" },
      { href: "/merchant/orders?direction=payout", label: "代付订单", icon: "orders" },
      { href: "/merchant/wallet", label: "钱包", icon: "wallet" },
      { href: "/merchant/bills", label: "账单", icon: "receipt" },
      { href: "/merchant/settlements", label: "结算", icon: "check" },
      { href: "/merchant/callbacks", label: "回调通知", icon: "webhook" },
    ],
  },
];

export function MerchantLayout(props: {
  title?: string;
  user?: AuthUser | null;
  path: string;
  children: Child;
}) {
  return (
    <Shell
      title={props.title}
      user={props.user}
      groups={MERCHANT_NAV}
      brand="商户后台"
      logoutPath="/merchant/logout"
      profilePath="/merchant/profile"
      path={props.path}
    >
      {props.children}
    </Shell>
  );
}
