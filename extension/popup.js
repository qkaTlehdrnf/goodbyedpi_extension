const $ = (id) => document.getElementById(id);
const toggle = $("toggle");

const REPO = "https://github.com/qkaTlehdrnf/goodbyedpi_extension";
const WIN_INSTALLER =
  REPO + "/releases/latest/download/GoodbyeDPI-for-Chrome-Setup.exe";
// One-line permanent installer for macOS/Linux — the user pastes this, never
// has to open a GitHub page. The URL inside it fetches the install script.
const MAC_INSTALL_BASE =
  "curl -fsSL https://raw.githubusercontent.com/qkaTlehdrnf/" +
  "goodbyedpi_extension/master/native-host/mac-install.sh | sh";

// Bake THIS extension's own id into the command, so the native host is
// registered for whatever build is actually running — the Web Store build or
// an unpacked/dev load. The user copies and pastes once; no id to look up.
function macInstallCmd() {
  const id = (chrome.runtime && chrome.runtime.id) || "";
  return id ? MAC_INSTALL_BASE + " -s -- " + id : MAC_INSTALL_BASE;
}

// Latest state, so the install panel can build a command from live settings.
let state = { settings: null, platform: "" };

function send(message) {
  return new Promise((resolve) => chrome.runtime.sendMessage(message, resolve));
}

function renderProxy(on) {
  $("proxyDot").className = "dot " + (on ? "ok" : "");
  $("proxyText").textContent = "Proxy: " + (on ? "on (Chrome only)" : "off");
  toggle.className = "toggle " + (on ? "on" : "off");
  toggle.setAttribute("aria-pressed", on ? "true" : "false");
  toggle.querySelector(".label").textContent = on ? "ON" : "OFF";
}

function renderBackend(backend, autostart) {
  const dot = $("backendDot");
  const text = $("backendText");

  if (!autostart) {
    dot.className = "dot warn";
    text.textContent = "Backend: manual mode";
    return;
  }
  if (backend && backend.ok && backend.running) {
    dot.className = "dot ok";
    text.textContent = "Backend: running (ciadpi" + (backend.pid ? " #" + backend.pid : "") + ")";
  } else if (backend && backend.ok) {
    dot.className = "dot warn";
    text.textContent = "Backend: stopped";
  } else {
    dot.className = "dot bad";
    text.textContent = "Backend: helper not installed";
  }
}

// ---- Error guidance panel ------------------------------------------------
//
// When something fails, tell the user in plain words what happened and what to
// do next. The raw log stays available, but only inside a collapsed "Show
// technical details" section, for bug reports.

function platformName() {
  if (state.platform === "mac") return "mac";
  if (state.platform === "win") return "win";
  return "linux";
}

// The error text Chrome or the native host gave, whatever shape it came in.
function errorText(res) {
  if (!res) return "";
  const parts = [];
  const d = res.detail;
  if (typeof d === "string") parts.push(d);
  else if (d && typeof d === "object") {
    if (d.error) parts.push(String(d.error));
    if (d.stderr) parts.push(String(d.stderr));
  }
  if (res.error) parts.push(String(res.error));
  return parts.join(" ");
}

// Steps to install (or repair) the companion app on this OS.
function installSteps(g, again) {
  const verb = again ? "Install it again" : "Install it";
  if (platformName() === "win") {
    g.link = { href: WIN_INSTALLER, text: "Download the installer (.exe)" };
    g.steps = [
      verb + ": download the installer with the button below.",
      "Open the downloaded file and follow the setup (about 10 seconds).",
      "Come back here and press Try again.",
    ];
  } else {
    g.cmd = macInstallCmd();
    g.steps = [
      platformName() === "mac"
        ? "Open Terminal (press ⌘ Space, type Terminal, press Enter)."
        : "Open a terminal.",
      "Copy the command below, paste it into the terminal and press Enter.",
      "When it prints \"Done\", come back here and press Try again." +
        (platformName() === "mac"
          ? " If it still fails, quit Chrome completely (⌘Q) and reopen it."
          : ""),
    ];
  }
  return g;
}

// Turn a failure result into { title, why, steps, cmd?, link?, settings? }.
function guideFor(res) {
  const reason = (res && res.reason) || "unknown";
  const err = errorText(res);

  if (reason === "install") {
    return installSteps({
      title: "Set up the companion app",
      why: "The extension needs a small companion app on this computer to run the local proxy. You only do this once.",
    });
  }

  if (reason === "host-missing") {
    if (/forbidden/i.test(err)) {
      return installSteps({
        title: "Companion app needs to be re-linked",
        why: "The companion app is installed, but it was set up for a different copy of this extension.",
      }, true);
    }
    if (/exited|failed to start|communicating|python/i.test(err)) {
      const g = installSteps({
        title: "Companion app couldn't start",
        why: "The companion app is installed but crashed while starting, so the proxy can't run.",
      }, true);
      if (platformName() === "mac") {
        g.steps.splice(2, 0,
          "If it still fails, run xcode-select --install in Terminal to add Python 3 (the app needs it), then install again.");
      }
      return g;
    }
    return installSteps({
      title: "One-time setup needed",
      why: "The companion app that runs the local proxy isn't installed on this computer yet, so the toggle can't turn on. Your internet still works normally.",
    });
  }

  if (reason === "start-failed") {
    if (/in use/i.test(err)) {
      const steps = [
        "Open settings and change the port (for example to 1081), then save.",
        "Or quit the program that is using the port.",
        "Press Try again.",
      ];
      if (/VS Code|Code \(pid/i.test(err)) {
        steps.splice(1, 1, "Or, in VS Code's Ports panel, stop forwarding that port.");
      }
      return {
        title: "The proxy port is busy",
        why: "Another program on this computer is already using the port the proxy needs.",
        steps,
        settings: true,
      };
    }
    if (/not found/i.test(err)) {
      return installSteps({
        title: "The proxy program is missing",
        why: "The companion app is installed, but the proxy program (ciadpi) it launches is gone.",
      }, true);
    }
    if (/unrecognized|invalid|unknown option|option/i.test(err)) {
      return {
        title: "The bypass settings weren't accepted",
        why: "The proxy refused to start with the arguments in Settings.",
        steps: [
          "Open settings and pick the Recommended preset (or fix the arguments), then save.",
          "Press Try again.",
        ],
        settings: true,
      };
    }
    return installSteps({
      title: "The proxy couldn't start",
      why: "The companion app is installed but the proxy stopped right after launching.",
    }, true);
  }

  if (reason === "proxy-set-failed") {
    return {
      title: "Chrome blocked the proxy setting",
      why: "Another extension (often a VPN or proxy extension) or a company policy is controlling Chrome's proxy.",
      steps: [
        "Open chrome://extensions and turn off other VPN or proxy extensions.",
        "Press Try again.",
      ],
    };
  }

  if (reason === "proxy-unreachable") {
    return {
      title: "Nothing is running on the proxy port",
      why: "You're in manual mode, and no proxy is answering at " + endpointText() + ".",
      steps: [
        "Start ciadpi yourself on that address, then press Try again.",
        "Or, easier: open settings, turn on automatic start, and set up the companion app.",
      ],
      settings: true,
    };
  }

  if (reason === "backend-stopped") {
    return {
      title: "The proxy stopped, so it was turned off",
      why: "The local proxy stopped and couldn't be restarted. It was turned off so your internet keeps working.",
      steps: [
        "Press Try again.",
        "If this keeps happening, open settings and try a different port or preset.",
      ],
      settings: true,
    };
  }

  if (reason === "no-response") {
    return {
      title: "The extension didn't respond",
      why: "The extension's background part stopped answering.",
      steps: [
        "Close this popup and open it again, then press Try again.",
        "If that doesn't help, open chrome://extensions and turn this extension off and on.",
      ],
    };
  }

  return {
    title: "Something went wrong",
    why: "The proxy couldn't be turned on.",
    steps: [
      "Press Try again.",
      "If it keeps failing, open the technical details below and send them with a bug report.",
    ],
  };
}

function endpointText() {
  const s = state.settings;
  return s ? s.host + ":" + s.port : "127.0.0.1:1080";
}

// res: the failure result. withLog: put the raw log in the collapsed section.
function showHelp(res, withLog = true) {
  const g = guideFor(res);
  $("helpTitle").textContent = g.title;
  $("helpWhy").textContent = g.why;

  const ol = $("helpSteps");
  ol.textContent = "";
  for (const step of g.steps) {
    const li = document.createElement("li");
    li.textContent = step;
    ol.appendChild(li);
  }

  $("helpCmd").textContent = g.cmd || "";
  $("helpCmdWrap").classList.toggle("hidden", !g.cmd);

  const link = $("helpLink");
  if (g.link) {
    link.href = g.link.href;
    link.textContent = g.link.text;
  }
  link.classList.toggle("hidden", !g.link);

  $("helpSettings").classList.toggle("hidden", !g.settings);
  // "Install" from the footer is not an error: nothing to retry yet.
  $("retry").classList.toggle("hidden", res && res.reason === "install");

  if (withLog && res && res.reason !== "install") fillDiag(res);
  else $("diag").classList.add("hidden");

  $("help").classList.remove("hidden");
}

function hideHelp() {
  $("help").classList.add("hidden");
  $("diag").classList.add("hidden");
  $("diag").open = false;
}

// The raw failure detail, for a bug report. Kept collapsed so it doesn't get in
// the way of the instructions above it.
function fillDiag(res) {
  const lines = ["reason: " + (res.reason || "unknown")];
  if (res.hostInstalled != null) lines.push("hostInstalled: " + res.hostInstalled);
  if (res.detail !== undefined) {
    let d;
    try {
      d = typeof res.detail === "string" ? res.detail : JSON.stringify(res.detail);
    } catch (e) {
      d = String(res.detail);
    }
    lines.push("detail: " + d);
  }
  if (res.error) lines.push("error: " + res.error);
  if (res.at) lines.push("at: " + new Date(res.at).toLocaleString());
  // Versions + OS so a pasted report pins down exactly what was running.
  lines.push("extension: " + chrome.runtime.getManifest().version);
  lines.push("host: " + (res.hostVersion || (res.hostInstalled ? "unknown (older than 1.1.0)" : "not installed")));
  lines.push("os: " + (state.platform || "unknown"));
  $("diagText").textContent = lines.join("\n");
  $("diag").classList.remove("hidden");
}

// ---- Wiring --------------------------------------------------------------

async function refresh() {
  const res = await send({ type: "getState" });
  if (!res || !res.ok) return;
  state.settings = res.settings;
  state.platform = res.platform || "";
  renderProxy(res.settings.enabled);
  renderBackend(res.backend, res.settings.autostart);
  // Show the port ciadpi really runs on — the host may have moved off a busy one.
  const livePort = res.backend && res.backend.running && res.backend.port;
  $("endpoint").textContent = res.settings.host + ":" + (livePort || res.settings.port);

  if (res.lastFailure && !res.settings.enabled) {
    // The watchdog turned the proxy off while the popup was closed: say why.
    showHelp(res.lastFailure);
  } else if (res.settings.autostart && res.backend && !res.backend.ok) {
    // Auto-start is on but the companion app doesn't answer: guide up front.
    showHelp({ reason: "host-missing", hostInstalled: false, detail: res.backend });
  } else {
    hideHelp();
  }
}

async function setEnabled(turningOn) {
  toggle.disabled = true;
  $("retry").disabled = true;
  const res = await send({ type: "toggle", enabled: turningOn });
  toggle.disabled = false;
  $("retry").disabled = false;
  // Always log the raw result — with the SW console open this shows exactly what
  // the background reported when the toggle wouldn't turn on.
  console.log("[GoodbyeDPI] toggle ->", res);
  if (!res || !res.ok) {
    // The message itself failed (SW error). Surface it so it isn't a silent no-op.
    showHelp(res || { reason: "no-response", error: "background did not respond" });
    return;
  }

  renderProxy(res.enabled);
  if (turningOn && !res.enabled) {
    // Enable was refused — the internet is left alone; explain what to do.
    showHelp(res);
  } else {
    hideHelp();
  }
  const st = await send({ type: "getState" });
  if (st && st.ok) renderBackend(st.backend, st.settings.autostart);
}

toggle.addEventListener("click", () => setEnabled(!toggle.classList.contains("on")));
$("retry").addEventListener("click", () => setEnabled(true));

$("helpSettings").addEventListener("click", () => chrome.runtime.openOptionsPage());

async function copyToButton(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    btn.textContent = "Copied";
    setTimeout(() => (btn.textContent = "Copy"), 1500);
  } catch (e) {
    /* clipboard blocked — user can still select the text */
  }
}

$("copyCmd").addEventListener("click", () => copyToButton($("helpCmd").textContent, $("copyCmd")));

$("copyDiag").addEventListener("click", () =>
  copyToButton($("diagText").textContent, $("copyDiag"))
);

$("showInstall").addEventListener("click", (e) => {
  e.preventDefault();
  if ($("help").classList.contains("hidden")) showHelp({ reason: "install" }, false);
  else hideHelp();
});

$("openOptions").addEventListener("click", (e) => {
  e.preventDefault();
  chrome.runtime.openOptionsPage();
});

refresh();
