# YAPPER

**Y**our **A**rtificial **P**ersona with **P**ose **E**stimation and **R**ambling:
a custom browser avatar with pose, hand, face, and microphone tracking.

## YAPPER host (yapper.exe)

`yapper/` is a Rust program that replaces `start-lan.ps1`. It serves the page on
`https://localhost:8765` (and the LAN address, with the same `.lan` certificate)
and shows a small always-on-top overlay:

- Type a line and press Enter: every open YAPPER page speaks it with the
  browser's voice and shows it in a speech bubble over the rig's head.
- **Open YAPPER** opens the background-proof Chrome window (same as
  `open-yapper.ps1`). **Chrome tab** opens it in your normal Chrome. Chrome
  only opens when you click one of these.
- Drag the overlay by its title row. **×** quits it and stops the server.

Run `powershell -ExecutionPolicy Bypass -File .\yapper.ps1`: it builds
`yapper\target\release\yapper.exe` when needed and starts it. Stop `serve-lan.mjs` first: both use port
8765. Chrome only lets a page speak after you click in it once, so click the
YAPPER page (for example **Start camera**) before sending lines.

## Run on the local network

Run `powershell -ExecutionPolicy Bypass -File .\start-lan.ps1` from this folder.
Requires Node.js and OpenSSL. The script generates a local HTTPS certificate in
`.lan/` on first use and starts the server on all IPv4 interfaces, port 8765.
Only the app's HTML, CSS, and JavaScript are served.

Open `https://<PC's Wi-Fi IP>:8765` on a device connected to the same Wi-Fi (the
server prints its network addresses when it starts). Accept the local certificate warning
and allow camera and microphone access, then press **Start camera**. Some devices
require trusting the certificate before camera access works. HTTPS is required
for camera/microphone access away from localhost. Each device runs its own avatar
using its own camera; this does not broadcast a shared camera feed.

Internet access is needed to load Three.js, MediaPipe, and the tracking model.
Keep the host PC awake. If Windows Firewall blocks access, allow inbound TCP
8765 from the local subnet. No router port forwarding is needed.

Stop the foreground server with Ctrl+C. If started in the background, find the
process listening on port 8765 and stop that process. Delete `.lan/cert.pem` and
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
