# YAPPER

<p align="center">
  <img src="media/banner.png" alt="YAPPER: Your Artificial Persona with Pose Estimation and Rambling" width="100%" />
</p>

<p align="center">
  <img src="https://img.shields.io/badge/JavaScript-ES_modules-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black" alt="JavaScript ES modules" />
  <img src="https://img.shields.io/badge/Rust-2021-000000?style=for-the-badge&logo=rust&logoColor=white" alt="Rust 2021" />
  <img src="https://img.shields.io/badge/Three.js-0.170-000000?style=for-the-badge&logo=threedotjs&logoColor=white" alt="Three.js 0.170" />
  <img src="https://img.shields.io/badge/MediaPipe-Holistic_1.2.3-0097A7?style=for-the-badge&logo=mediapipe&logoColor=white" alt="MediaPipe Holistic 1.2.3" />
  <img src="https://img.shields.io/badge/Web_Speech_API-4285F4?style=for-the-badge&logo=googlechrome&logoColor=white" alt="Web Speech API" />
  <img src="https://img.shields.io/badge/egui-0.31-2B2B2B?style=for-the-badge&logo=rust&logoColor=white" alt="egui 0.31" />
  <img src="https://img.shields.io/badge/axum-0.8-5C3A21?style=for-the-badge&logo=rust&logoColor=white" alt="axum 0.8" />
  <img src="https://img.shields.io/badge/Platform-Windows-0078D4?style=for-the-badge&logo=windows&logoColor=white" alt="Platform: Windows" />
</p>

**Y**our **A**rtificial **P**ersona with **P**ose **E**stimation and **R**ambling:
a custom browser avatar with pose, hand, face, and microphone tracking.

## YAPPER host (yapper.exe)

`yapper/` is a Rust program that serves the page on `https://localhost:8765`
(and the LAN address) and shows a small always-on-top overlay:

- Type a line and press Enter: every open YAPPER page speaks it with the
  browser's voice and shows it in a speech bubble over the rig's head.
- **Open YAPPER** opens the background-proof Chrome window (same as
  `open-yapper.ps1`). **Chrome tab** opens it in your normal Chrome. Chrome
  only opens when you click one of these.
- Drag the overlay by its title row. **×** quits it and stops the server.

Run `powershell -ExecutionPolicy Bypass -File .\yapper.ps1`: it builds
`yapper\target\release\yapper.exe` when needed and starts it. Chrome only lets a page speak after you click in it
once, so click the YAPPER page (for example **Start camera**) before sending
lines.

## Run on the local network

`yapper.exe` listens on all IPv4 interfaces, port 8765, and makes a local HTTPS
certificate in `.lan/` on first run. Only the app's HTML, CSS, and JavaScript
are served.

Open `https://<PC's Wi-Fi IP>:8765` on a device connected to the same Wi-Fi
(`ipconfig` shows the PC's address). Accept the local certificate warning
and allow camera and microphone access, then press **Start camera**. Some devices
require trusting the certificate before camera access works. HTTPS is required
for camera/microphone access away from localhost. Each device runs its own avatar
using its own camera; this does not broadcast a shared camera feed.

Internet access is needed to load Three.js, MediaPipe, and the tracking model.
Keep the host PC awake. If Windows Firewall blocks access, allow inbound TCP
8765 from the local subnet. No router port forwarding is needed.

The server stops when you quit the overlay with **×**. Delete `.lan/cert.pem` and
`.lan/key.pem` together to regenerate the certificate after an address change.

## Keep it running in the background

Chrome pauses drawing for tabs and windows it thinks are hidden, which freezes
the rig in window capture. With the server running, open YAPPER with
`powershell -ExecutionPolicy Bypass -File .\open-yapper.ps1`. It starts Chrome
in its own window and profile (`.chrome-yapper/`) with background throttling
off. Accept the certificate warning and camera prompt once. Keep the app as the
only tab in that window: a tab behind another tab is still paused.

## Access through Tailscale

With the app server running, Tailscale Serve provides private HTTPS access at
`https://<machine-name>.<tailnet-name>.ts.net:8765/` (shown by
`tailscale serve status`).

Connect the other device to this tailnet and allow camera/microphone access in
its browser. Tailnet access rules still apply. The host PC must stay awake with
Tailscale and the app server running.

Configured with `tailscale serve --bg --https=8765 https+insecure://127.0.0.1:8765`.
Check with `tailscale serve status`; disable with
`tailscale serve --https=8765 off`. The proxy runs in the background and uses a
trusted HTTPS certificate. This does not enable public internet access.
