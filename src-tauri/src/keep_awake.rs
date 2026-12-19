//! Keeps the PC awake while a download runs, and on Linux while a game runs: the idle timer
//! does not see controller input. Both platforms drop the request when Chimaera exits.

use std::time::Duration;
use tauri::{AppHandle, Manager};

use crate::downloads::Downloads;
use crate::watcher::Sessions;

const INTERVAL: Duration = Duration::from_secs(10);

pub fn spawn(app: AppHandle) {
    // A plain thread, not a task: Windows ties the request to the thread that made it.
    std::thread::spawn(move || {
        let mut held = None;
        let mut warned = false;
        loop {
            let busy = app.state::<Downloads>().is_active() || (cfg!(target_os = "linux") && !app.state::<Sessions>().is_empty());
            if busy && held.is_none() {
                match platform::hold() {
                    Ok(request) => held = Some(request),
                    // A desktop without the service would repeat this every tick.
                    Err(error) if !warned => {
                        warned = true;
                        eprintln!("[keep-awake] unavailable: {error}");
                    }
                    Err(_) => {}
                }
            } else if !busy {
                if let Some(request) = held.take() {
                    if let Err(error) = platform::release(request) {
                        eprintln!("[keep-awake] release failed: {error}");
                    }
                }
            }
            std::thread::sleep(INTERVAL);
        }
    });
}

#[cfg(target_os = "linux")]
mod platform {
    use gtk::gio::{bus_get_sync, BusType, Cancellable, DBusCallFlags, DBusConnection};
    use gtk::glib::{ToVariant, Variant};

    fn call(bus: &DBusConnection, method: &str, args: &Variant) -> Result<Variant, String> {
        let name = "org.freedesktop.ScreenSaver";
        bus.call_sync(Some(name), "/org/freedesktop/ScreenSaver", name, method, Some(args), None, DBusCallFlags::NONE, 5000, Cancellable::NONE)
            .map_err(|e| e.to_string())
    }

    /// The connection is kept with the cookie: the desktop ends the request when it closes,
    /// and GLib closes it once nobody holds it.
    pub fn hold() -> Result<(DBusConnection, u32), String> {
        let bus = bus_get_sync(BusType::Session, Cancellable::NONE).map_err(|e| e.to_string())?;
        // GLib's shared connection otherwise ends the process when the bus goes away.
        bus.set_exit_on_close(false);
        let reply = call(&bus, "Inhibit", &("Chimaera", "Downloading or playing a game").to_variant())?;
        let (cookie,) = reply.get::<(u32,)>().ok_or_else(|| format!("unexpected reply {reply}"))?;
        Ok((bus, cookie))
    }

    pub fn release((bus, cookie): (DBusConnection, u32)) -> Result<(), String> {
        call(&bus, "UnInhibit", &(cookie,).to_variant()).map(drop)
    }

    #[cfg(test)]
    mod tests {
        #[test]
        #[ignore = "needs a desktop session"]
        fn the_desktop_accepts_and_ends_the_request() {
            super::release(super::hold().unwrap()).unwrap();
        }
    }
}

#[cfg(windows)]
mod platform {
    use windows::Win32::System::Power::{SetThreadExecutionState, ES_CONTINUOUS, ES_SYSTEM_REQUIRED, EXECUTION_STATE};

    fn set(state: EXECUTION_STATE) -> Result<(), String> {
        // SAFETY: takes flags by value and touches no memory of ours.
        match unsafe { SetThreadExecutionState(state) } {
            EXECUTION_STATE(0) => Err("SetThreadExecutionState was refused".into()),
            _ => Ok(()),
        }
    }

    /// The screen may still turn off.
    pub fn hold() -> Result<(), String> {
        set(ES_CONTINUOUS | ES_SYSTEM_REQUIRED)
    }

    pub fn release(_: ()) -> Result<(), String> {
        set(ES_CONTINUOUS)
    }
}
