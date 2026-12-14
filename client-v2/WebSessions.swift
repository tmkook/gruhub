import WebKit
#if os(macOS)
import FlutterMacOS
#else
import Flutter
#endif

enum GrupaySessions {
    // Keep a single live store per account, including its session-only cookies.
    private static var persistent = [UUID: WKWebsiteDataStore]()

    static func store(_ key: String?) -> WKWebsiteDataStore {
        guard #available(macOS 14, iOS 17, *), let key, let id = UUID(uuidString: key) else {
            // Never use the app-wide store, even for a malformed platform view.
            return .nonPersistent()
        }
        if let active = persistent[id] { return active }
        let active = WKWebsiteDataStore(forIdentifier: id)
        persistent[id] = active
        return active
    }

    private static func matches(_ cookie: HTTPCookie, host: String) -> Bool {
        let domain = cookie.domain
        return host == domain || (domain.hasPrefix(".") &&
            (host == domain.dropFirst() || host.hasSuffix(domain)))
    }

    static func register(_ messenger: FlutterBinaryMessenger) {
        let channel = FlutterMethodChannel(name: "com.grupay.client/web_sessions", binaryMessenger: messenger)
        channel.setMethodCallHandler { call, result in
            guard #available(macOS 14, iOS 17, *),
                  let args = call.arguments as? [String: String],
                  let key = args["id"] else {
                result(FlutterError(code: "unsupported", message: "独立会话需要 macOS 14 或 iOS 17 及以上版本", details: nil))
                return
            }
            guard let id = UUID(uuidString: key) else { result(false); return }
            if call.method == "prepare" { result(true); return }
            if call.method == "delete" {
                let active = store(key)
                active.removeData(ofTypes: WKWebsiteDataStore.allWebsiteDataTypes(), modifiedSince: .distantPast) {
                    persistent.removeValue(forKey: id)
                    DispatchQueue.main.async {
                        WKWebsiteDataStore.remove(forIdentifier: id) { error in
                            if let error {
                                result(FlutterError(code: "delete", message: error.localizedDescription, details: nil))
                            } else {
                                result(true)
                            }
                        }
                    }
                }
                return
            }
            guard let raw = args["url"], let url = URL(string: raw), let host = url.host, url.scheme == "https" else {
                result(FlutterError(code: "url", message: "无效站点", details: nil)); return
            }
            let store = store(key)
            let cookies = store.httpCookieStore
            switch call.method {
            case "cookies":
                cookies.getAllCookies { [store] items in
                    _ = store
                    result(items.filter { cookie in
                        let path = url.path.isEmpty ? "/" : url.path
                        return matches(cookie, host: host) && (path == cookie.path ||
                            path.hasPrefix(cookie.path.hasSuffix("/") ? cookie.path : cookie.path + "/"))
                    }.map { "\($0.name)=\($0.value)" })
                }
            case "setCookie":
                guard let name = args["name"], let value = args["value"], let domain = args["domain"],
                      let cookie = HTTPCookie(properties: [.name: name, .value: value, .domain: domain,
                                                          .path: "/", .secure: "TRUE"]) else {
                    result(FlutterError(code: "cookie", message: "Cookie 无效", details: nil)); return
                }
                cookies.setCookie(cookie) { [store] in _ = store; result(true) }
            default: result(FlutterMethodNotImplemented)
            }
        }
    }
}
