// DOEsmith desktop shell: starts the local service (bundled Node.js), opens the
// window and provides the native menu.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs::{create_dir_all, File};
use std::net::{TcpListener, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread::sleep;
use std::time::{Duration, Instant};

use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Manager, RunEvent, WebviewUrl, WebviewWindowBuilder, Wry};

struct Server(Mutex<Option<Child>>);

fn free_port() -> u16 {
    TcpListener::bind("127.0.0.1:0")
        .and_then(|l| l.local_addr())
        .map(|a| a.port())
        .unwrap_or(5788)
}

/// Windows gives paths like `\\?\C:\...`, which Node does not accept; strip the prefix.
fn plain_path(p: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = p.to_string_lossy();
        if let Some(rest) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{rest}"));
        }
        if let Some(rest) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(rest.to_string());
        }
    }
    p
}

fn zh() -> bool {
    sys_locale::get_locale().map(|l| l.to_lowercase().starts_with("zh")).unwrap_or(false)
}

fn tr(en: &'static str, zh_text: &'static str) -> &'static str {
    if zh() {
        zh_text
    } else {
        en
    }
}

fn start_server(app: &AppHandle) -> Result<(u16, Child), String> {
    let res: PathBuf = plain_path(app.path().resource_dir().map_err(|e| e.to_string())?.join("resources"));
    let node = res.join(if cfg!(windows) { "node.exe" } else { "node" });
    let script = res.join("server").join("server.mjs");
    if !node.exists() || !script.exists() {
        return Err(format!("{} {}", tr("The installation is incomplete. Missing files in:", "安装不完整，缺少文件："), res.display()));
    }
    let log_dir = app.path().app_log_dir().unwrap_or_else(|_| std::env::temp_dir());
    let _ = create_dir_all(&log_dir);
    let log = File::create(log_dir.join("server.log")).map_err(|e| e.to_string())?;
    let log2 = log.try_clone().map_err(|e| e.to_string())?;
    let port = free_port();
    let mut cmd = Command::new(&node);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW: no console window
    }
    let child = cmd
        .arg(&script)
        .current_dir(&res)
        .env("DOESMITH_PORT", port.to_string())
        .env("DOESMITH_DESKTOP", "1")
        .env("DOESMITH_PARENT_PID", std::process::id().to_string())
        .env("DOESMITH_APP_ROOT", &res)
        .env("DOESMITH_SELFTEST", std::env::var("DOESMITH_SELFTEST").unwrap_or_default())
        .stdin(Stdio::null())
        .stdout(log)
        .stderr(log2)
        .spawn()
        .map_err(|e| format!("{} {e}", tr("Could not start the DOEsmith service:", "无法启动 DOEsmith 服务：")))?;
    Ok((port, child))
}

fn wait_ready(port: u16, child: &mut Child) -> bool {
    let start = Instant::now();
    while start.elapsed() < Duration::from_secs(25) {
        if TcpStream::connect(("127.0.0.1", port)).is_ok() {
            return true;
        }
        if let Ok(Some(_)) = child.try_wait() {
            return false;
        }
        sleep(Duration::from_millis(80));
    }
    false
}

fn item(app: &AppHandle, id: &str, text: &str, accel: Option<&str>) -> tauri::Result<MenuItem<Wry>> {
    MenuItem::with_id(app, id, text, true, accel)
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let sep = || PredefinedMenuItem::separator(app);
    #[cfg(target_os = "macos")]
    let app_menu = Submenu::with_items(
        app,
        "DOEsmith",
        true,
        &[
            &PredefinedMenuItem::about(app, Some(tr("About DOEsmith", "关于 DOEsmith")), None)?,
            &sep()?,
            &item(app, "connectAI", tr("Connect AI (MCP)…", "连接 AI（MCP）…"), None)?,
            &sep()?,
            &PredefinedMenuItem::hide(app, Some(tr("Hide DOEsmith", "隐藏 DOEsmith")))?,
            &PredefinedMenuItem::hide_others(app, Some(tr("Hide Others", "隐藏其他")))?,
            &PredefinedMenuItem::show_all(app, Some(tr("Show All", "全部显示")))?,
            &sep()?,
            &PredefinedMenuItem::quit(app, Some(tr("Quit DOEsmith", "退出 DOEsmith")))?,
        ],
    )?;
    let file = Submenu::with_items(
        app,
        tr("File", "文件"),
        true,
        &[
            &item(app, "home", tr("All Projects", "所有项目"), Some("CmdOrCtrl+Shift+H"))?,
            &item(app, "import", tr("Import Runs…", "导入试验…"), Some("CmdOrCtrl+I"))?,
            &sep()?,
            &item(app, "exportResults", tr("Export Results to Word…", "导出结果到 Word…"), Some("CmdOrCtrl+E"))?,
            &item(app, "exportProject", tr("Save a Copy of the Project…", "另存项目副本…"), Some("CmdOrCtrl+Shift+E"))?,
            &sep()?,
            &PredefinedMenuItem::close_window(app, Some(tr("Close Window", "关闭窗口")))?,
            #[cfg(not(target_os = "macos"))]
            &PredefinedMenuItem::quit(app, Some(tr("Exit", "退出")))?,
        ],
    )?;
    let edit = Submenu::with_items(
        app,
        tr("Edit", "编辑"),
        true,
        &[
            &item(app, "undo", tr("Undo", "撤销"), Some("CmdOrCtrl+Z"))?,
            &item(app, "redo", tr("Redo", "重做"), Some("CmdOrCtrl+Shift+Z"))?,
            &sep()?,
            &PredefinedMenuItem::cut(app, Some(tr("Cut", "剪切")))?,
            &PredefinedMenuItem::copy(app, Some(tr("Copy", "拷贝")))?,
            &PredefinedMenuItem::paste(app, Some(tr("Paste", "粘贴")))?,
            &PredefinedMenuItem::select_all(app, Some(tr("Select All", "全选")))?,
        ],
    )?;
    #[cfg(target_os = "macos")]
    let window = Submenu::with_items(
        app,
        tr("Window", "窗口"),
        true,
        &[
            &PredefinedMenuItem::minimize(app, Some(tr("Minimize", "最小化")))?,
            &PredefinedMenuItem::maximize(app, Some(tr("Zoom", "缩放")))?,
            &PredefinedMenuItem::fullscreen(app, Some(tr("Enter Full Screen", "进入全屏")))?,
        ],
    )?;
    #[cfg(not(target_os = "macos"))]
    let help = Submenu::with_items(app, tr("Help", "帮助"), true, &[&item(app, "connectAI", tr("Connect AI (MCP)…", "连接 AI（MCP）…"), None)?])?;
    #[cfg(target_os = "macos")]
    return Menu::with_items(app, &[&app_menu, &file, &edit, &window]);
    #[cfg(not(target_os = "macos"))]
    return Menu::with_items(app, &[&file, &edit, &help]);
}

fn main() {
    let app = tauri::Builder::default()
        .menu(|app| build_menu(app))
        .on_menu_event(|app, event| {
            let id = event.id().as_ref().to_string();
            if id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') {
                if let Some(w) = app.get_webview_window("main") {
                    let _ = w.eval(&format!("window.__doesmith && window.__doesmith.command('{id}')"));
                }
            }
        })
        .setup(|app| {
            app.manage(Server(Mutex::new(None)));
            // Self-test mode: hidden window, the interface runs a check and writes a log
            let selftest = std::env::var("DOESMITH_SELFTEST").map(|v| v == "1").unwrap_or(false);
            let win = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("DOEsmith")
                .inner_size(1360.0, 880.0)
                .min_inner_size(980.0, 620.0)
                .disable_drag_drop_handler()
                .visible(!selftest)
                .build()?;
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                let fail = |msg: &str| {
                    let js = format!("window.__doesmithError && window.__doesmithError({:?})", msg);
                    let _ = win.eval(&js);
                };
                match start_server(&handle) {
                    Ok((port, mut child)) => {
                        let ready = wait_ready(port, &mut child);
                        if let Some(state) = handle.try_state::<Server>() {
                            if let Ok(mut g) = state.0.lock() {
                                *g = Some(child);
                            }
                        }
                        if !ready {
                            fail(tr("The DOEsmith service did not start.", "DOEsmith 服务没有正常启动。"));
                            return;
                        }
                        let query = if selftest { "?selftest=1" } else { "" };
                        if selftest {
                            let h = handle.clone();
                            std::thread::spawn(move || {
                                sleep(Duration::from_secs(120));
                                h.exit(0);
                            });
                        }
                        match format!("http://127.0.0.1:{port}/{query}").parse() {
                            Ok(url) => {
                                if win.navigate(url).is_err() {
                                    fail(tr("Could not open the interface.", "无法打开界面。"));
                                }
                            }
                            Err(_) => fail(tr("Could not open the interface.", "无法打开界面。")),
                        }
                    }
                    Err(e) => fail(&e),
                }
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("failed to build the application");

    app.run(|app, event| {
        if let RunEvent::Exit = event {
            if let Some(state) = app.try_state::<Server>() {
                if let Ok(mut guard) = state.0.lock() {
                    if let Some(mut child) = guard.take() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
        }
    });
}
