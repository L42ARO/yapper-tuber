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
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-2EA44F?style=for-the-badge" alt="License: MIT" /></a>
</p>

<p align="center">
  <a href="https://yappertuber.netlify.app/">Try Demo</a> | <a href="https://github.com/L42ARO/yapper-tuber/releases/latest">Download Latest</a>
</p>

**Y**our **A**rtificial **P**ersona with **P**ose **E**stimation and **R**ambling.

YAPPER is a lightweight VTuber avatar built around a recognizable base
character that you can personalize. It handles both video and audio in one
place: your webcam motion-captures your body, hands, and face, the cartoon
stick figure copies you live, and its voice comes from your mic or from text
you type. Stream or record without showing your face: viewers see and hear
YAPPER instead.

- **Moves like you:** body, hands, fingers, and facial expressions.
- **Talks for you:** mic lip sync, or typed text-to-speech with a speech bubble.
- **Made for OBS:** green screen and crop. See [Use with OBS](#use-with-obs).
- **Lightweight:** just a stick figure, no 3D model to rig.
- **Private:** tracking runs locally; your camera feed is never uploaded.

## Download

Get `yapper.exe` from the
[latest release](https://github.com/L42ARO/yapper-tuber/releases/latest) and
run it: no install, no other files. It needs Windows, Google Chrome, and an
internet connection (the browser loads Three.js, MediaPipe, and the tracking
model). It keeps its certificate and Chrome profile in `%LOCALAPPDATA%\YAPPER`.

Windows may warn that the app is from an unknown publisher, since it isn't
code-signed: choose **More info** → **Run anyway**.

### Browser demo

The page in `web/` is a static site, so it can also be hosted (for example on
Netlify, which picks up `netlify.toml`) for people to try YAPPER in a browser.
The demo has camera tracking, mic lip sync, and typed speech from the box at
the bottom of the rig, but not the desktop overlay or the window that keeps
running behind other windows: for streaming, use `yapper.exe`.

## Project layout

- `web/`: the page (tracking, stick figure, voice, speech bubble). Runs in Chrome.
- `yapper/`: `yapper.exe`, the overlay and server. Builds `web/` into itself.
- `media/`: the README banner, plus the scripts that make it and the app icons.

## YAPPER host (yapper.exe)

`yapper/` is a Rust program that serves the page on `https://localhost:8765`
(and the LAN address) and shows a small always-on-top overlay. The page files
are built into the executable; when it runs from this repository it serves them
from disk instead, so page edits show up on refresh without rebuilding.

- Type a line and press Enter: every open YAPPER page speaks it with the
  browser's voice and shows it in a speech bubble over the rig's head.
- In the overlay or the stage audio bar, **Enter** queues text behind the
  current speech. **Ctrl+Enter** interrupts it and speaks the new line first,
  then resumes the queue.
- **Esc** removes the newest queued line. When the queue is empty, **Esc**
  stops the current speech.
- **Keyboard dictation**: press **Alt+`** (the key under Esc) anywhere, or
  click **Dictate** in the overlay. While it's on, what you type in other apps
  is also copied into the overlay's text box (Backspace and Ctrl+Backspace
  delete from it too); nothing is spoken until you send it. Typing in the
  overlay itself isn't copied twice. Enter in other apps sends nothing.
- These shortcuts work from any app while `yapper.exe` runs:
  - **Alt+`** turns dictation on and off.
  - **Alt+1** sends the overlay's text, like pressing Enter in it.
  - **Alt+2** brings the overlay forward with the cursor at the end of its
    text box, so you can fix a typo and press Enter.
  - **Alt+3** clears the overlay's text box.
  - **Alt+Q** reads the text selected in the app in front out loud, after a
    phrase you set under **⚙** in the overlay (`it says:` by default; leave
    it empty to read the text alone). It copies the selection with Ctrl+C and
    then puts your clipboard back. It does nothing in terminals, where Ctrl+C
    would stop the running program. Clipboard history (Win+V) may keep the
    copied text. Settings are saved in `settings.json` in yapper's data folder.

  yapper takes these keys, so other apps don't see them. Dictation follows
  keys, not the text field: pasted text, autocorrect, and edits made with the
  mouse or arrow keys aren't copied, and accents typed with dead keys come out
  as the plain letter.
- **Open YAPPER** opens the background-proof Chrome window (same as
  `open-yapper.ps1`). **Chrome tab** opens it in your normal Chrome. Chrome
  only opens when you click one of these.
- Drag the overlay by its title row. **×** quits it and stops the server.

### Starting it

From the project folder, run:

```powershell
powershell -ExecutionPolicy Bypass -File .\yapper.ps1
```

It builds the program when it is missing or the Rust code changed (needs
[Rust](https://rustup.rs)), then starts it. After the first build you can also
start the program directly:

```
yapper\target\release\yapper.exe
```

For a desktop shortcut: right-click the desktop → **New** → **Shortcut**, and
use this as the location, with your project folder in place of
`C:\path\to\project`:

```
powershell -ExecutionPolicy Bypass -WindowStyle Hidden -File "C:\path\to\project\yapper.ps1"
```

Chrome only lets a page speak after you click in it once, so click the YAPPER
page (for example **Start camera**) before sending lines.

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

## Use with OBS

1. **Start YAPPER** with `yapper.ps1` or `yapper\target\release\yapper.exe`
   (see [Starting it](#starting-it)). Then **open YAPPER from the overlay** with
   the **Open YAPPER** button (the background-proof window above), not in your
   normal Chrome, and press **Start camera**.
2. **Pick a background.** Under the rig, set **Background** to either:
   - a colour that suits your scene, if you want YAPPER shown as a box, or
   - a key colour such as bright green (`#00FF33`) or blue (`#0000FF`), if you
     want only the character. Avoid black, white, and gray: the rig uses them.
3. **Drag the crop frame** on the rig to the area you want on stream, then press
   **Full screen**. Only the crop is shown, without the page controls.
4. **In OBS, add the window.** **Sources** → **+** → **Window Capture**, then:
   - **Window:** `[chrome.exe]: YAPPER`. Not `[yapper.exe]: YAPPER Controls`,
     which is the overlay.
   - **Capture Method:** *Windows 10 (1903 and up)*.
   - **Window Match Priority:** *Window title must match*.
   - **Capture Audio:** on, if YAPPER's text-to-speech should be heard. Leave
     it off if you only use your own microphone.
5. **Keep the audio clean.** If you use YAPPER's voice, it now comes from that
   capture source. In the **Audio Mixer**, mute **Desktop Audio** so the voice
   isn't heard twice, along with anything else you don't want on stream.
6. **Optional: remove the background.** Right-click the source → **Filters** →
   **Effect Filters** → **+** → **Chroma Key**, set the key colour to the one
   from step 2, and raise **Similarity** until the background is gone. To trim
   the picture, add a **Crop/Pad** filter, or hold **Alt** while dragging an
   edge of the source.
7. **Place it.** Drag and resize the source into a corner of your scene.

You can put other windows on top of YAPPER **only if you opened it with Open
YAPPER in the overlay** (or `open-yapper.ps1`). In a normal Chrome window or
tab, Chrome pauses the page when it isn't on top, and the character freezes on
stream.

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

## Roadmap

YAPPER aims to make getting started with VTubing faster. The recognizable
YAPPER character is the starting point: people can personalize him without
having to find, rig, or upload a model. Head accessories, clothes, and custom
text-to-speech (TTS) voices are examples of ways to make the character feel
like your own.

We also want to improve how YAPPER understands and communicates across face,
voice, text, and other nonverbal inputs. More capable AI models could help
recognize poses more accurately, capture a wider range of facial expressions,
and improve speech recognition and speech-to-text, so YAPPER can respond more
naturally to how people express themselves.
