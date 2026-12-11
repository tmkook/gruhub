use tauri::{AppHandle, Manager};
use tauri_plugin_keyring_store::KeyringExt;

#[cfg(desktop)]
#[tauri::command]
fn device_id(app: AppHandle) -> Result<String, String> {
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?;
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("installation-id");
    match std::fs::read_to_string(&path) {
        Ok(id) => Ok(id),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            let id = uuid::Uuid::new_v4().to_string();
            std::fs::write(path, &id).map_err(|e| e.to_string())?;
            Ok(id)
        }
        Err(e) => Err(e.to_string()),
    }
}

#[tauri::command]
fn credentials(app: AppHandle, value: Option<String>) -> Result<Option<String>, String> {
    let store = &app.keyring().store;
    match value {
        Some(v) if v.is_empty() => store.delete("login").map(|_| None),
        Some(v) => store.set_password("login", &v).map(|_| None),
        None => store.get_password("login"),
    }
    .map_err(|e| e.to_string())
}

#[cfg(target_os = "ios")]
#[tauri::command]
fn device_id() -> Result<String, String> {
    let main = objc2::MainThreadMarker::new().ok_or("需要主线程")?;
    objc2_ui_kit::UIDevice::currentDevice(main)
        .identifierForVendor()
        .map(|id| id.UUIDString().to_string())
        .ok_or_else(|| "设备标识不可用".into())
}

#[cfg(target_os = "android")]
type DevicePlugin = tauri::plugin::PluginHandle<tauri::Wry>;

#[cfg(target_os = "android")]
#[tauri::command]
async fn device_id(plugin: tauri::State<'_, DevicePlugin>) -> Result<String, String> {
    let result: serde_json::Value = plugin
        .run_mobile_plugin_async("identity", ())
        .await
        .map_err(|e| e.to_string())?;
    result["id"]
        .as_str()
        .map(str::to_owned)
        .ok_or_else(|| "设备标识不可用".into())
}

#[tauri::command]
async fn foreground_service(_app: AppHandle, active: bool) -> Result<(), String> {
    #[cfg(target_os = "android")]
    {
        _app.state::<DevicePlugin>()
            .run_mobile_plugin_async::<()>("foreground", serde_json::json!({ "active":active }))
            .await
            .map_err(|e| e.to_string())?;
    }
    let _ = active;
    Ok(())
}

#[tauri::command]
async fn open_authorization(window: tauri::Window, url: String) -> Result<(), String> {
    if window.label() != "main" {
        return Err("需要从客户端发起授权".into());
    }
    let url = tauri::Url::parse(&url).map_err(|_| "授权地址无效")?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() {
        return Err("需要 HTTPS 授权地址".into());
    }
    #[cfg(target_os = "android")]
    return window
        .state::<DevicePlugin>()
        .run_mobile_plugin_async("openAuthorization", serde_json::json!({"url":url.as_str()}))
        .await
        .map_err(|e| e.to_string());
    #[cfg(not(target_os = "android"))]
    {
        if let Some(page) = window.get_webview_window("authorization") {
            return page.set_focus().map_err(|e| e.to_string());
        }
        let origin = url.origin();
        tauri::WebviewWindowBuilder::new(
            window.app_handle(),
            "authorization",
            tauri::WebviewUrl::External(url),
        )
        .title("渠道授权")
        .incognito(true)
        .on_navigation(move |next| next.origin() == origin)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
    }
}

#[tauri::command]
async fn browser_tab(window: tauri::Window, args: serde_json::Value) -> Result<serde_json::Value, String> {
    if window.label() != "main" { return Err("仅限客户端主窗口".into()); }
    #[cfg(target_os = "android")]
    return window.state::<DevicePlugin>().run_mobile_plugin_async("browserTab", args)
        .await.map_err(|e| e.to_string());
    #[cfg(not(target_os = "android"))]
    { let _ = args; Err("此功能仅适用于 Android".into()) }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default().plugin(tauri_plugin_keyring_store::init());
    #[cfg(target_os = "android")]
    let builder = builder.plugin(
        tauri::plugin::Builder::<tauri::Wry, ()>::new("device-service")
            .setup(|app, api| {
                app.manage(api.register_android_plugin("com.grupay.client", "DevicePlugin")?);
                Ok(())
            })
            .build(),
    );
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .setup(|app| {
            use tauri::menu::{Menu, MenuItem};
            use tauri::tray::TrayIconBuilder;
            let show = MenuItem::with_id(app, "show", "打开客户端", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "退出", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &quit])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && window.hide().is_ok() {
                    api.prevent_close();
                }
            }
        });
    builder
        .invoke_handler(tauri::generate_handler![
            device_id,
            credentials,
            foreground_service,
            open_authorization,
            browser_tab
        ])
        .run(tauri::generate_context!())
        .expect("启动客户端失败");
}
