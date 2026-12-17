//! `phonebeam devmode` — inspect / trigger the iPhone "Developer Mode" setting over USB
//! (no Mac or Xcode needed). Uses Apple's AMFI lockdown service through usbmuxd, the same
//! service ZenLink uses; a fresh connection is opened for every request because the device
//! closes the AMFI session after replying once.

use idevice::amfi::AmfiClient;
use idevice::usbmuxd::{UsbmuxdAddr, UsbmuxdConnection};
use idevice::provider::UsbmuxdProvider;
use idevice::IdeviceService as _;

use crate::ios;

async fn provider(udid: &str) -> Result<UsbmuxdProvider, String> {
    let mut mux = UsbmuxdConnection::default()
        .await
        .map_err(|e| format!("Apple Mobile Device Service (usbmuxd): {e:?}"))?;
    let dev = mux.get_device(udid).await.map_err(|e| format!("device {udid}: {e:?}"))?;
    let addr = UsbmuxdAddr::from_env_var().map_err(|e| format!("usbmuxd address: {e}"))?;
    Ok(dev.to_provider(addr, "phonebeam"))
}

fn msg(e: impl std::fmt::Debug) -> String {
    format!("{e:?}")
}

pub async fn run(serial: Option<String>, action: &str) -> i32 {
    let (udid, name) = match ios::pick_device(serial).await {
        Ok(v) => v,
        Err(e) => {
            eprintln!("error: {e}");
            return 1;
        }
    };
    eprintln!("device: {name} ({udid})");
    let p = match provider(&udid).await {
        Ok(p) => p,
        Err(e) => {
            eprintln!("error: {e}");
            return 1;
        }
    };

    // status (fresh connection)
    let status = match AmfiClient::connect(&p).await {
        Ok(mut a) => a.get_developer_mode_status().await,
        Err(e) => Err(e),
    };
    match &status {
        Ok(true) => println!("developer_mode: on"),
        Ok(false) => println!("developer_mode: off"),
        Err(e) => println!("developer_mode: unknown ({})", msg(e)),
    }

    match action {
        "status" => 0,
        "reveal" => {
            if matches!(status, Ok(true)) {
                println!("already on — nothing to reveal");
                return 0;
            }
            match AmfiClient::connect(&p).await {
                Ok(mut a) => match a.reveal_developer_mode_option_in_ui().await {
                    Ok(()) => {
                        println!("reveal: ok — open Settings > Privacy & Security on the iPhone; \"Developer Mode\" should now be at the bottom");
                        0
                    }
                    Err(e) => {
                        eprintln!("reveal failed: {}", msg(e));
                        eprintln!("hint: unlock the iPhone and keep the screen on, then retry; if it still fails use 3uTools > Realtime Screen once");
                        1
                    }
                },
                Err(e) => {
                    eprintln!("reveal connect failed: {}", msg(e));
                    1
                }
            }
        }
        "enable" => {
            // iOS 18+: asks the device to enable Developer Mode; the device reboots.
            match AmfiClient::connect(&p).await {
                Ok(mut a) => match a.enable_developer_mode().await {
                    Ok(()) => {
                        println!("enable: ok — the iPhone will reboot; after reboot tap \"Turn On\" on the lock screen and enter the passcode");
                        0
                    }
                    Err(e) => {
                        eprintln!("enable failed: {}", msg(e));
                        eprintln!("hint: reveal the switch first and turn it on in Settings > Privacy & Security > Developer Mode");
                        1
                    }
                },
                Err(e) => {
                    eprintln!("enable connect failed: {}", msg(e));
                    1
                }
            }
        }
        "accept" => match AmfiClient::connect(&p).await {
            Ok(mut a) => match a.accept_developer_mode().await {
                Ok(()) => {
                    println!("accept: ok");
                    0
                }
                Err(e) => {
                    eprintln!("accept failed: {}", msg(e));
                    1
                }
            },
            Err(e) => {
                eprintln!("accept connect failed: {}", msg(e));
                1
            }
        },
        other => {
            eprintln!("unknown devmode action: {other} (use: status | reveal | enable | accept)");
            2
        }
    }
}