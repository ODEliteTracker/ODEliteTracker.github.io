#!/usr/bin/env bash
set -euo pipefail

if [[ $EUID -eq 0 ]]; then
    echo "Error: Run this installer as your normal user, not root; sudo will be requested if needed." >&2
    exit 1
fi

odtracker_steam_deck=false
if [[ -r /etc/os-release ]]; then
    . /etc/os-release
    if [[ "${ID:-}" == "steamos" ]]; then
        odtracker_steam_deck=true
    fi
fi
if [[ -r /sys/class/dmi/id/product_name ]]; then
    IFS= read -r product_name < /sys/class/dmi/id/product_name || true
    case "$product_name" in
        Jupiter|Galileo) odtracker_steam_deck=true ;;
    esac
fi
export ODTRACKER_STEAM_DECK="$odtracker_steam_deck"

need_python=false
need_wine=false
command -v python3 >/dev/null 2>&1 || need_python=true
for arg in "$@"; do
    if [[ "$arg" == "--wine" ]] && ! command -v wine >/dev/null 2>&1; then
        need_wine=true
    fi
done

if $need_python || $need_wine; then
    if [[ ! -r /etc/os-release ]]; then
        echo "Error: Cannot detect the distribution; install Python 3 and, for --wine, Wine." >&2
        exit 1
    fi
    . /etc/os-release
    distro=" ${ID:-} ${ID_LIKE:-} "
    if $odtracker_steam_deck || [[ "$distro" == *" bazzite "* ]] || [[ -e /run/ostree-booted ]]; then
        echo "Error: Missing Python 3 or Wine on an immutable system. The installer will not modify its base image." >&2
        echo "Use the Steam/Bottles/Heroic route, or provide the missing tools in a supported environment." >&2
        exit 1
    fi
    packages=()
    if [[ "$distro" == *" debian "* || "$distro" == *" ubuntu "* ]]; then
        manager=apt
        $need_python && packages+=(python3)
        $need_wine && packages+=(wine)
    elif [[ "$distro" == *" fedora "* || "$distro" == *" rhel "* ]]; then
        manager=dnf
        $need_python && packages+=(python3)
        $need_wine && packages+=(wine)
    elif [[ "$distro" == *" arch "* || "$distro" == *" manjaro "* ]]; then
        manager=pacman
        $need_python && packages+=(python)
        $need_wine && packages+=(wine)
    else
        echo "Error: Unsupported distribution. Install Python 3 and, for --wine, Wine, then retry." >&2
        exit 1
    fi
    echo "Missing dependencies: ${packages[*]}. Install them with $manager? This changes system packages."
    if [[ ! -t 0 ]]; then
        echo "Error: Run interactively to approve installation, or install the dependencies yourself." >&2
        exit 1
    fi
    read -r -p "Continue? [y/N] " answer
    if [[ ! "$answer" =~ ^[Yy]([Ee][Ss])?$ ]]; then
        echo "Dependency installation cancelled." >&2
        exit 1
    fi
    elevate=()
    if [[ $EUID -ne 0 ]]; then
        if ! command -v sudo >/dev/null 2>&1; then
            echo "Error: sudo is required to install system packages." >&2
            exit 1
        fi
        elevate=(sudo)
    fi
    case "$manager" in
        apt) "${elevate[@]}" apt update; "${elevate[@]}" apt install -y "${packages[@]}" ;;
        dnf) "${elevate[@]}" dnf install -y "${packages[@]}" ;;
        pacman) "${elevate[@]}" pacman -S --needed --noconfirm "${packages[@]}" ;;
    esac
fi

if ! command -v python3 >/dev/null 2>&1 || { $need_wine && ! command -v wine >/dev/null 2>&1; }; then
    echo "Error: A required command is still missing after package installation." >&2
    exit 1
fi

# The program is passed on descriptor 3 so that stdin stays on the terminal for prompts.
exec python3 /dev/fd/3 "$@" 3<<'PY'
import argparse
import base64
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shlex
import shutil
import stat
import subprocess
import sys
import tempfile
import time
import urllib.request
import zipfile

APP_ID = "359320"
BACKUPS_TO_KEEP = 2
# Process names are cut to 15 characters, so match only the start.
GAME_PROCESSES = "^(EDLaunch|EliteDangerous|MinEdLauncher)"
GAME_WAIT_SECONDS = 120
API = "https://api.github.com/repos/WarmedxMints/ODEliteTracker/releases/latest"

# The tracker's icon, a 128x128 PNG.
ICON_PNG = """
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
"""


def fail(message):
    raise SystemExit("Error: " + message)


def find_protontricks(name):
    bin_dir = Path(os.environ.get("PIPX_BIN_DIR") or Path.home() / ".local/bin")
    candidate = bin_dir / name
    if candidate.is_file() and os.access(candidate, os.X_OK):
        return str(candidate)
    return shutil.which(name)


def setup_debian():
    if os.environ.get("ODTRACKER_STEAM_DECK") == "true" or Path("/run/ostree-booted").exists():
        fail("This setup will not change system packages on Steam Deck or an immutable system.")
    os_release = Path("/etc/os-release").read_text(encoding="utf-8")
    distro = re.findall(r'^(?:ID|ID_LIKE)=(.*)$', os_release, re.M)
    if not any(name in value.strip('"').split() for value in distro for name in ("debian", "ubuntu")):
        fail("--setup-debian is only for Debian/Ubuntu family systems.")
    if os.geteuid() == 0:
        fail("Run --setup-debian as your normal user, not root; sudo will be requested if needed.")
    if not sys.stdin.isatty():
        fail("Run --setup-debian interactively to approve package installation.")
    print("This will install Debian packages pipx, python3-venv, winetricks and cabextract,")
    print("then install or upgrade Protontricks for your user with pipx.")
    if input("Continue? [y/N] ").strip().lower() not in ("y", "yes"):
        fail("Dependency installation cancelled.")
    sudo = shutil.which("sudo")
    if not sudo:
        fail("sudo is required to install Debian packages.")
    for command in ([sudo, "apt", "update"],
                    [sudo, "apt", "install", "-y", "pipx", "python3-venv", "winetricks", "cabextract"]):
        if subprocess.run(command).returncode:
            fail("Debian package installation failed; check the output and retry.")
    pipx = shutil.which("pipx")
    if not pipx or not shutil.which("winetricks"):
        fail("pipx or winetricks is still missing after package installation.")
    result = subprocess.run([pipx, "list", "--json"], capture_output=True, text=True)
    if result.returncode:
        fail("Could not inspect pipx installations; check pipx and retry.")
    try:
        installed = json.loads(result.stdout)["venvs"]
    except (ValueError, KeyError, TypeError):
        fail("Could not read the pipx installation list.")
    if not isinstance(installed, dict):
        fail("Could not read the pipx installation list.")
    action = "upgrade" if "protontricks" in installed else "install"
    if subprocess.run([pipx, action, "protontricks"]).returncode:
        fail("pipx could not install or upgrade Protontricks; check its output.")
    bin_dir = Path(os.environ.get("PIPX_BIN_DIR") or Path.home() / ".local/bin")
    protontricks = bin_dir / "protontricks"
    launcher = bin_dir / "protontricks-launch"
    if not all(path.is_file() and os.access(path, os.X_OK) for path in (protontricks, launcher)):
        fail("pipx finished, but Protontricks commands were not found.")
    version = subprocess.run([str(protontricks), "--version"], capture_output=True, text=True)
    match = re.search(r"\b(\d+)\.(\d+)\.(\d+)\b", version.stdout + version.stderr)
    if version.returncode or not match or tuple(map(int, match.groups())) < (1, 15, 2):
        fail("Protontricks 1.15.2 or newer could not be verified; check your pipx installation.")
    print(f"Protontricks {match.group(0)} is available at {protontricks}.")


def steam_prefixes():
    home = Path.home()
    roots = [
        home / ".local/share/Steam",
        home / ".steam/steam",
        home / ".var/app/com.valvesoftware.Steam/.local/share/Steam",
        home / ".var/app/com.valvesoftware.Steam/data/Steam",
    ]
    libraries = list(roots)
    for root in roots:
        vdf = root / "steamapps/libraryfolders.vdf"
        if not vdf.is_file():
            continue
        text = vdf.read_text(encoding="utf-8-sig")
        # Steam's KeyValues strings escape backslashes and double quotes.
        for value in re.findall(r'"path"\s+"((?:\\.|[^"\\])*)"', text):
            libraries.append(Path(re.sub(r'\\([\\"])', r'\1', value)))
    found = {}
    for library in libraries:
        compat = library / "steamapps/compatdata" / APP_ID
        prefix = compat / "pfx"
        if (prefix / "drive_c").is_dir() and (prefix / "system.reg").is_file():
            found[str(prefix.resolve())] = prefix.resolve()
    return list(found.values())


def select_prefix(explicit):
    if explicit:
        prefix = Path(explicit).expanduser().resolve()
    else:
        found = steam_prefixes()
        if not found:
            fail("No initialized Steam prefix found. Launch Elite once, or pass --prefix PATH.")
        if len(found) > 1:
            print("Multiple Elite Dangerous prefixes found:", file=sys.stderr)
            for path in found:
                print("  " + str(path), file=sys.stderr)
            fail("Choose one explicitly with --prefix PATH.")
        prefix = found[0]
    if not (prefix / "drive_c").is_dir() or not (prefix / "system.reg").is_file():
        fail(f"{prefix} is not an initialized Wine prefix (drive_c and system.reg are required).")
    return prefix


def managed_wine_prefix():
    data_home = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")
    if not data_home.is_absolute():
        fail("XDG_DATA_HOME must be an absolute path.")
    prefix = data_home / "od-elite-tracker/wine-prefix"
    marker = prefix / ".odtracker-managed-prefix"
    if not prefix.exists():
        prefix.mkdir(parents=True)
        marker.write_text("OD Elite Tracker managed Wine prefix\n", encoding="utf-8")
    elif not marker.is_file() or marker.is_symlink():
        fail(f"{prefix} already exists and is not an installer-managed prefix; refusing to change it.")
    env = dict(os.environ, WINEPREFIX=str(prefix), WINEARCH="win64")
    if not (prefix / "system.reg").is_file() or not (prefix / "drive_c").is_dir():
        print(f"Initializing isolated Wine prefix: {prefix}", flush=True)
        result = subprocess.run(["wine", "wineboot", "--init"], env=env)
        if result.returncode:
            fail(f"Wine prefix initialization failed (exit {result.returncode}). Check Wine's output and retry.")
        # wineserver saves the registry in the background after wineboot returns.
        print("Waiting for Wine to finish saving the prefix...", flush=True)
        deadline = time.monotonic() + 90
        while not (prefix / "system.reg").is_file() or not (prefix / "drive_c").is_dir():
            if time.monotonic() >= deadline:
                fail("Wine did not finish creating the prefix. Check Wine's output and retry.")
            time.sleep(1)
    return prefix


def connect_journals(prefix, explicit):
    if explicit:
        journal = Path(explicit).expanduser().resolve()
        if not journal.is_dir():
            fail(f"Journal directory does not exist: {journal}")
    else:
        candidates = {}
        for game_prefix in steam_prefixes():
            for path in (game_prefix / "drive_c/users").glob(
                "*/Saved Games/Frontier Developments/Elite Dangerous"
            ):
                if path.is_dir() and any(path.glob("Journal.*.log")):
                    candidates[str(path.resolve())] = path.resolve()
        if len(candidates) != 1:
            print("Journal folder not uniquely detected; use --journals PATH or set Change Logs Folder in the app.")
            for candidate in candidates:
                print(f"  {candidate}")
            return
        journal = next(iter(candidates.values()))

    env = dict(os.environ, WINEPREFIX=str(prefix), WINEARCH="win64", WINEDEBUG="-all")
    result = subprocess.run(["wine", "cmd", "/c", "echo", "%USERPROFILE%"],
                            env=env, text=True, capture_output=True)
    matches = re.findall(r"(?im)^C:\\users\\([^\\/\r\n]+)\s*$", result.stdout)
    if result.returncode or len(matches) != 1 or matches[0] in (".", ".."):
        fail("Could not determine Wine's user profile. Check Wine and set Change Logs Folder manually.")
    destination = prefix / "drive_c/users" / matches[0] / "Saved Games/Frontier Developments/Elite Dangerous"
    destination.parent.mkdir(parents=True, exist_ok=True)
    if destination.is_symlink() and destination.resolve() == journal:
        pass
    elif destination.exists() or destination.is_symlink():
        fail(f"Journal destination already exists: {destination}. Refusing to replace it.")
    else:
        destination.symlink_to(journal, target_is_directory=True)
    print(f"Linked game journals: {journal}", flush=True)


def create_wine_launcher(prefix, executable):
    wine = shutil.which("wine")
    if not wine:
        fail("Wine is no longer available on PATH.")
    launcher = prefix / "launch-od-elite-tracker.sh"
    if launcher.is_symlink():
        fail(f"Refusing to overwrite launcher symlink: {launcher}")
    contents = ("#!/usr/bin/env bash\nset -euo pipefail\n"
                f"export WINEPREFIX={shlex.quote(str(prefix))}\n"
                "export WINEARCH=win64\n"
                f"exec {shlex.quote(wine)} {shlex.quote(str(executable))} \"$@\"\n")
    launcher.write_text(contents, encoding="utf-8")
    launcher.chmod(0o755)
    print(f"Wine launcher: {launcher}")
    return launcher


def configure_steam_software_rendering(prefix):
    native = find_protontricks("protontricks")
    flatpak = shutil.which("flatpak")
    compat = str(prefix.parent)
    if native:
        command = [native]
    elif flatpak:
        app_id = "com.github.Matoking.protontricks"
        installed = subprocess.run(
            [flatpak, "info", app_id], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
        ).returncode == 0
        if not installed:
            if os.environ.get("ODTRACKER_STEAM_DECK") == "true":
                fail("Install Protontricks manually from Discover or Flathub on Steam Deck, then retry.")
            print("Protontricks is required to configure Steam's prefix.")
            if not sys.stdin.isatty():
                fail(f"Install {app_id} from Flathub and retry in a terminal.")
            answer = input("Install Protontricks from Flathub for this user? [y/N] ")
            if answer.strip().lower() not in ("y", "yes"):
                fail("Protontricks installation declined; software rendering was not configured.")
            result = subprocess.run([flatpak, "install", "--user", "-y", "flathub", app_id])
            if result.returncode:
                fail("Protontricks installation failed; check Flathub configuration and retry.")
        command = [flatpak, "run", f"--env=STEAM_COMPAT_DATA_PATH={compat}", app_id]
    else:
        fail("Install Protontricks (native or Flatpak) and retry to configure software rendering.")

    registry = r"HKCU\Software\Microsoft\Avalon.Graphics"
    add = ["wine", "reg", "add", registry, "/v", "DisableHWAcceleration",
           "/t", "REG_DWORD", "/d", "1", "/f"]
    query = ["wine", "reg", "query", registry, "/v", "DisableHWAcceleration"]
    shell_command = " ".join(map(shlex.quote, add)) + " && " + " ".join(map(shlex.quote, query))
    env = dict(os.environ, STEAM_COMPAT_DATA_PATH=compat)
    print("Turning off hardware acceleration for the tracker's window, and any other WPF apps in this prefix.", flush=True)
    print("Elite itself doesn't use this setting, so the game isn't affected.", flush=True)
    result = subprocess.run(command + ["-c", shell_command, APP_ID], env=env)
    if result.returncode:
        fail("Protontricks could not configure software rendering. Check its output and Flatpak permissions, then retry.")
    print("Software rendering is set for the tracker's window.", flush=True)


def tracker_launch_command(prefix, executable):
    native = find_protontricks("protontricks-launch")
    flatpak = shutil.which("flatpak")
    compat = str(prefix.parent)
    if native:
        command = [native, "--appid", APP_ID, str(executable)]
    elif flatpak and subprocess.run(
        [flatpak, "info", "com.github.Matoking.protontricks"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
    ).returncode == 0:
        command = [
            flatpak, "run", f"--env=STEAM_COMPAT_DATA_PATH={compat}",
            "--command=protontricks-launch", "com.github.Matoking.protontricks",
            "--appid", APP_ID, str(executable),
        ]
    else:
        fail("Install Protontricks (including protontricks-launch), then retry.")
    return command


def combined_launch_commands(prefix, executable):
    opener = shutil.which("xdg-open")
    if not opener:
        fail("xdg-open is required to launch Elite through Steam.")
    command = tracker_launch_command(prefix, executable)
    return opener, command


def wait_for_game():
    print(f"Waiting up to {GAME_WAIT_SECONDS} seconds for Elite to start...", flush=True)
    deadline = time.monotonic() + GAME_WAIT_SECONDS
    while time.monotonic() < deadline:
        for path in Path("/proc").glob("[0-9]*/comm"):
            try:
                if re.match(GAME_PROCESSES, path.read_text(errors="replace")):
                    return
            except OSError:
                continue
        time.sleep(2)
    print("Elite was not detected; starting the tracker anyway.", flush=True)


def launch_together(prefix, executable):
    opener, command = combined_launch_commands(prefix, executable)
    compat = str(prefix.parent)
    env = dict(os.environ, STEAM_COMPAT_DATA_PATH=compat)
    print("Starting Elite through Steam and OD Elite Tracker through Protontricks.", flush=True)
    result = subprocess.run([opener, "steam://rungameid/359320"])
    if result.returncode:
        fail("Could not send Elite's launch request to Steam.")
    print("The Steam launch request was sent; game startup is not guaranteed.", flush=True)
    wait_for_game()
    result = subprocess.run(command, env=env)
    if result.returncode:
        fail(f"Protontricks failed to launch the tracker (exit {result.returncode}).")


def add_to_desktop(prefix, executable):
    opener, command = combined_launch_commands(prefix, executable)
    desktop = None
    user_dir = shutil.which("xdg-user-dir")
    if user_dir:
        result = subprocess.run([user_dir, "DESKTOP"], capture_output=True, text=True)
        if result.returncode:
            fail("Could not determine the desktop directory using xdg-user-dir.")
        desktop = Path(result.stdout.strip())
        if not desktop.is_absolute():
            fail("xdg-user-dir returned an invalid desktop directory.")
    else:
        desktop = Path.home() / "Desktop"
    if not desktop.is_dir() or desktop.resolve() == Path.home().resolve():
        fail("Desktop directory is unavailable; configure it with xdg-user-dirs and retry.")

    marker = "# Managed by OD Elite Tracker installer\n"
    launcher = prefix / "drive_c/ODEliteTracker/launch-elite-and-tracker.sh"
    shortcut = desktop / "OD Elite Tracker and Elite.desktop"
    for path in (launcher, shortcut):
        if path.is_symlink():
            fail(f"Refusing to overwrite symlink: {path}")
        if path.exists() and (not path.is_file() or marker not in path.read_text(encoding="utf-8")):
            fail(f"Refusing to overwrite an unmanaged file: {path}")
    quoted = desktop_arg(str(launcher))
    command_line = " ".join(shlex.quote(arg) for arg in command)
    launcher_text = (
        "#!/usr/bin/env bash\n" + marker + "set -euo pipefail\n"
        f"export STEAM_COMPAT_DATA_PATH={shlex.quote(str(prefix.parent))}\n"
        f"{shlex.quote(opener)} steam://rungameid/359320\n"
        'echo "Steam launch request sent; game startup is not guaranteed."\n'
        f'echo "Waiting up to {GAME_WAIT_SECONDS} seconds for Elite to start..."\n'
        f"for ((i = 0; i < {GAME_WAIT_SECONDS // 2}; i++)); do\n"
        f"    if grep -qsE '{GAME_PROCESSES}' /proc/[0-9]*/comm; then break; fi\n"
        "    sleep 2\n"
        "done\n"
        f"exec {command_line}\n"
    )
    desktop_text = (
        "[Desktop Entry]\n" + marker + "Type=Application\n"
        "Name=Elite Dangerous and OD Elite Tracker\n"
        f"Exec=/bin/bash {quoted}\n"
        "Icon=steam\nTerminal=true\n"
    )
    icon = write_icon(data_home())
    desktop_text = desktop_text.replace("Icon=steam\n", f"Icon={desktop_string(icon)}\n")
    launcher.write_text(launcher_text, encoding="utf-8")
    launcher.chmod(0o755)
    shortcut.write_text(desktop_text, encoding="utf-8")
    shortcut.chmod(0o755)
    print(f"Desktop shortcut: {shortcut}")


def install_steam_component(prefix, appid, component):
    native = find_protontricks("protontricks")
    flatpak = shutil.which("flatpak")
    compat = str(prefix.parent)
    if native:
        command = [native]
    elif flatpak and subprocess.run(
        [flatpak, "info", "com.github.Matoking.protontricks"],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL
    ).returncode == 0:
        command = [flatpak, "run", f"--env=STEAM_COMPAT_DATA_PATH={compat}",
                   "com.github.Matoking.protontricks"]
    else:
        fail(f"Install Protontricks and Winetricks before installing {component}.")
    print(f"Installing {component} into {prefix}. This changes that prefix for all its applications.", flush=True)
    env = dict(os.environ, STEAM_COMPAT_DATA_PATH=compat)
    if subprocess.run(command + [appid, component], env=env).returncode:
        fail(f"{component} installation failed; check Protontricks output and retry.")


def desktop_arg(value):
    if any(c in value for c in "\n\r\t"):
        fail("Desktop shortcut arguments cannot contain line breaks or tabs.")
    value = value.replace("\\", "\\\\\\\\").replace('"', '\\\\"')
    value = value.replace("$", "\\\\$").replace("`", "\\\\`").replace("%", "%%")
    return '"' + value + '"'


def desktop_string(value):
    value = str(value)
    if any(c in value for c in "\n\r\t"):
        fail("Desktop shortcut paths cannot contain line breaks or tabs.")
    return value.replace("\\", "\\\\")


def data_home():
    data = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")
    if not data.is_absolute():
        fail("XDG_DATA_HOME must be an absolute path.")
    return data


def write_icon(data):
    icon = data / "icons/od-elite-tracker.png"
    if icon.is_symlink() or (icon.exists() and not icon.is_file()):
        fail(f"Refusing to overwrite: {icon}")
    icon.parent.mkdir(parents=True, exist_ok=True)
    icon.write_bytes(base64.b64decode(ICON_PNG))
    return icon


def add_to_applications(prefix, executable, wine_launcher=None):
    if wine_launcher:
        args = ["/bin/bash", str(wine_launcher)]
        # Wine names its windows after the program, which lets the dock match them to this entry.
        window_class = "StartupWMClass=odelitetracker.exe\n"
    else:
        command = tracker_launch_command(prefix, executable)
        # --no-term must be passed to protontricks-launch, not flatpak.
        command.insert(command.index("--appid"), "--no-term")
        args = ["/usr/bin/env", f"STEAM_COMPAT_DATA_PATH={prefix.parent}"] + command
        window_class = ""
    data = data_home()
    directory = data / "applications"
    directory.mkdir(parents=True, exist_ok=True)
    shortcut = directory / "od-elite-tracker.desktop"
    marker = "# Managed by OD Elite Tracker installer\n"
    if shortcut.is_symlink() or (shortcut.exists() and (
        not shortcut.is_file() or marker not in shortcut.read_text(encoding="utf-8")
    )):
        fail(f"Refusing to overwrite an unmanaged file or symlink: {shortcut}")
    icon = write_icon(data)
    contents = ("[Desktop Entry]\n" + marker + "Type=Application\n"
                "Name=OD Elite Tracker\n"
                "Comment=Companion app for Elite Dangerous\n"
                "Exec=" + " ".join(desktop_arg(arg) for arg in args) + "\n"
                f"Icon={desktop_string(icon)}\nTerminal=false\nCategories=Game;\n" + window_class)
    shortcut.write_text(contents, encoding="utf-8")
    shortcut.chmod(0o644)
    refresh = shutil.which("update-desktop-database")
    if refresh:
        subprocess.run([refresh, str(directory)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    print(f"Applications-menu shortcut: {shortcut}")
    print("Search for OD Elite Tracker in your apps to start it.")
    older = directory / "odelitetracker.desktop"
    if older.exists():
        print(f"An older shortcut is also there and may show as a second entry: {older}")


def download(url, destination):
    request = urllib.request.Request(url, headers={
        "User-Agent": "ODTrackerGuide-installer",
        "Accept": "application/vnd.github+json",
    })
    with urllib.request.urlopen(request, timeout=60) as response:
        if destination is None:
            return json.load(response)
        with destination.open("wb") as target:
            shutil.copyfileobj(response, target)


def extract(archive, destination):
    with zipfile.ZipFile(archive) as source:
        for item in source.infolist():
            name = PurePosixPath(item.filename.replace("\\", "/"))
            mode = item.external_attr >> 16
            if (name.is_absolute() or ".." in name.parts or
                    (name.parts and ":" in name.parts[0]) or stat.S_ISLNK(mode)):
                fail(f"Unsafe ZIP entry: {item.filename}")
        source.extractall(destination)
    executables = list(destination.rglob("ODEliteTracker.exe"))
    if len(executables) != 1:
        fail(f"Expected one ODEliteTracker.exe in the ZIP, found {len(executables)}.")
    return executables[0].relative_to(destination)


def tracker_running():
    for process in Path("/proc").iterdir():
        if not process.name.isdigit():
            continue
        try:
            if process.stat().st_uid != os.getuid():
                continue
            command = (process / "cmdline").read_bytes().lower()
            name = (process / "comm").read_text().strip().lower()
        except (FileNotFoundError, ProcessLookupError):
            continue
        if b"odelitetracker.exe" in command or name.startswith("odelitetracker"):
            return True
    return False


def existing_executable(target):
    executables = list(target.rglob("ODEliteTracker.exe"))
    if len(executables) != 1:
        fail(f"Existing release does not contain exactly one ODEliteTracker.exe: {target}")
    executable = executables[0]
    for part in (executable, *executable.relative_to(target).parents):
        path = part if part == executable else target / part
        if path.is_symlink():
            fail(f"Refusing to update through a symbolic link: {path}")
    if not executable.is_file():
        fail(f"Existing tracker executable is not a regular file: {executable}")
    return executable


def check_update_paths(target, relatives):
    for relative in relatives:
        path = target
        for part in relative.parts:
            path = path / part
            if path.is_symlink():
                fail(f"Refusing to update through a symbolic link: {path}")
        if path.exists() and not path.is_file():
            fail(f"Refusing to replace something that is not a regular file: {path}")
        for parent in relative.parents:
            if (target / parent).exists() and not (target / parent).is_dir():
                fail(f"Expected a directory: {target / parent}")


def prune_backups(backups, name):
    # Only touch directories with the exact layout this installer creates.
    pattern = re.escape(name) + r"-[a-z0-9_]{8}"
    found = [path for path in backups.iterdir()
             if re.fullmatch(pattern, path.name) and not path.is_symlink() and path.is_dir()
             and [child.name for child in path.iterdir()] == ["app"]]
    found.sort(key=lambda path: path.stat().st_mtime_ns, reverse=True)
    for path in found[BACKUPS_TO_KEEP:]:
        try:
            shutil.rmtree(path)
            print(f"Removed old backup: {path}", flush=True)
        except OSError as exc:
            print(f"Warning: Could not remove old backup {path}: {exc}", file=sys.stderr)


def install_release(prefix, asset, tag, selected):
    root = prefix / "drive_c/ODEliteTracker"
    releases = root / "releases"
    for directory in (root, releases):
        if directory.is_symlink():
            fail(f"Refusing to install through a symbolic link: {directory}")
        directory.mkdir(parents=True, exist_ok=True)
    lock_path = root / ".installer.lock"
    lock_fd = os.open(lock_path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
    with os.fdopen(lock_fd, "r+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            fail("Another tracker installation or update is already running.")

        candidates = []
        for directory in releases.iterdir():
            if directory.name.startswith("."):
                continue
            if directory.is_symlink():
                fail(f"Refusing a symbolic link in the releases directory: {directory}")
            if directory.is_dir() and list(directory.rglob("ODEliteTracker.exe")):
                candidates.append(directory)
        if selected:
            target = Path(selected).expanduser().absolute()
            if target not in candidates:
                fail(f"--existing-release must name an existing tracker directory in {releases}.")
        elif len(candidates) > 1:
            print("Multiple tracker installations found:", file=sys.stderr)
            for candidate in sorted(candidates):
                print(f"  {candidate}", file=sys.stderr)
            fail("Choose the one to update with --existing-release PATH.")
        elif candidates:
            target = candidates[0]
        else:
            target = releases / tag

        if target.is_symlink():
            fail(f"Refusing to overwrite a symbolic link: {target}")
        previous = existing_executable(target) if target.exists() else None
        marker = target / ".odtracker-release-tag"
        if previous:
            if marker.is_symlink() or (marker.exists() and not marker.is_file()):
                fail(f"Invalid release marker: {marker}")
            installed_tag = marker.read_text(encoding="utf-8").strip() if marker.exists() else target.name
            if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", installed_tag):
                fail(f"Invalid release marker: {marker}")
            if installed_tag == tag:
                print(f"Already using the latest release: {previous}", flush=True)
                return previous
            if tracker_running():
                fail("OD Elite Tracker is running. Close it before updating and keep it closed.")
            print("Close OD Elite Tracker and keep it closed until the update finishes.", flush=True)

        with tempfile.TemporaryDirectory(prefix=".odtracker-", dir=releases) as temp:
            work = Path(temp)
            archive = work / "release.zip"
            staged = work / "app"
            staged.mkdir()
            print(f"Downloading {asset['name']}...", flush=True)
            download(asset["browser_download_url"], archive)
            digest = asset.get("digest")
            if not digest:
                fail("GitHub did not provide a digest for this asset, so it cannot be verified.")
            if not re.fullmatch(r"sha256:[0-9a-fA-F]{64}", digest):
                fail("The release has an unsupported or malformed digest.")
            hasher = hashlib.sha256()
            with archive.open("rb") as stream:
                for block in iter(lambda: stream.read(1024 * 1024), b""):
                    hasher.update(block)
            if hasher.hexdigest().lower() != digest[7:].lower():
                fail("The downloaded archive does not match GitHub's SHA-256 digest.")
            print("SHA-256 verified against GitHub release metadata.", flush=True)
            executable = extract(archive, staged)
            if not previous:
                if target.exists() or target.is_symlink():
                    fail(f"{target} already exists; refusing to overwrite it.")
                staged.rename(target)
                return target / executable

            if executable != previous.relative_to(target):
                fail("The new release has a different executable path; update manually after backing up.")
            files = [path.relative_to(staged) for path in staged.rglob("*") if path.is_file()]
            check_update_paths(target, files)
            if tracker_running():
                fail("OD Elite Tracker is running. Close it before updating and keep it closed.")
            backups = root / "backups"
            if backups.is_symlink():
                fail(f"Refusing to write backups through a symbolic link: {backups}")
            backups.mkdir(exist_ok=True)
            backup = Path(tempfile.mkdtemp(prefix=target.name + "-", dir=backups))
            shutil.copytree(target, backup / "app", symlinks=True)
            print(f"Previous installation backed up to: {backup / 'app'}", flush=True)
            staged_marker = work / "release-tag"
            staged_marker.write_text(tag + "\n", encoding="utf-8")
            try:
                # The executable goes last so a failure part way leaves the old one in place.
                for relative in sorted(files, key=lambda path: path == executable):
                    (target / relative).parent.mkdir(parents=True, exist_ok=True)
                    os.replace(staged / relative, target / relative)
                os.replace(staged_marker, marker)
            except OSError as exc:
                fail(f"The update did not finish: {exc}. Restore the previous version from {backup / 'app'}.")
            print(f"Updated {installed_tag} to {tag}.", flush=True)
            prune_backups(backups, target.name)
            return previous


def main():
    parser = argparse.ArgumentParser(
        prog="install_od_tracker.sh",
        description="Install the self-contained OD Elite Tracker into a Wine or Proton prefix."
    )
    parser.add_argument("--prefix", help="Path to an existing Wine prefix, e.g. .../359320/pfx")
    parser.add_argument(
        "--existing-release",
        help="Choose the existing releases directory to update when multiple installations exist"
    )
    parser.add_argument("--wine", action="store_true", help="Create and configure an isolated Wine prefix")
    parser.add_argument("--journals", help="Elite journal folder to link into the isolated Wine prefix")
    parser.add_argument(
        "--setup-debian", action="store_true",
        help="Install Debian/Ubuntu pipx and Winetricks, then install or upgrade Protontricks"
    )
    parser.add_argument(
        "--steam-software-rendering", action="store_true",
        help="Draw the tracker's window without the graphics card, if it is blank or flickers. This applies to all WPF apps in the prefix, but not to Elite itself"
    )
    parser.add_argument(
        "--steam-separate", action="store_true",
        help="Install into an already initialized non-Steam shortcut prefix specified by --prefix"
    )
    parser.add_argument(
        "--launch-together", action="store_true",
        help="Launch Elite and the tracker via Steam and Protontricks using Elite's prefix"
    )
    parser.add_argument(
        "--add-to-desktop", "--add-to-dekstop", action="store_true",
        help="Create a desktop shortcut that launches Elite and the tracker together"
    )
    parser.add_argument(
        "--add-to-applications", action="store_true",
        help="Stop with an error if the applications-menu shortcut, normally added by default, cannot be created"
    )
    parser.add_argument(
        "--no-applications-shortcut", action="store_true",
        help="Do not add the tracker to the applications menu"
    )
    parser.add_argument(
        "--install-d3dcompiler", action="store_true",
        help="Install d3dcompiler_47 into the selected Steam prefix for the optional 3D map"
    )
    parser.add_argument(
        "--install-corefonts", action="store_true",
        help="Install Windows core fonts into the selected Steam prefix using Protontricks"
    )
    parser.add_argument(
        "--tracker-app-id", help="Current tracker shortcut ID for separate-prefix component installation"
    )
    args = parser.parse_args()
    if args.setup_debian:
        if any(value for name, value in vars(args).items() if name != "setup_debian"):
            parser.error("--setup-debian must be run separately from installation options")
        setup_debian()
        return
    if args.wine and args.prefix:
        parser.error("--wine uses its own managed prefix and cannot be combined with --prefix")
    if args.journals and not args.wine:
        parser.error("--journals requires --wine")
    if args.wine and args.steam_software_rendering:
        parser.error("--steam-software-rendering requires a Steam prefix, not --wine")
    if args.steam_separate and (args.wine or args.steam_software_rendering or not args.prefix):
        parser.error("--steam-separate requires --prefix and cannot be combined with --wine or --steam-software-rendering")
    if (args.launch_together or args.add_to_desktop) and (args.wine or args.steam_separate):
        parser.error("Combined launchers require Elite's shared Steam prefix")
    if args.add_to_applications and args.steam_separate:
        parser.error("--add-to-applications cannot be combined with --steam-separate")
    if args.add_to_applications and args.no_applications_shortcut:
        parser.error("--add-to-applications and --no-applications-shortcut cannot be combined")
    install_components = args.install_d3dcompiler or args.install_corefonts
    if install_components and args.wine:
        parser.error("--install-d3dcompiler and --install-corefonts require a Steam prefix")
    if args.tracker_app_id and not (install_components and args.steam_separate):
        parser.error("--tracker-app-id requires --steam-separate and a component installation option")
    if install_components and args.steam_separate and (
        not args.tracker_app_id or not args.tracker_app_id.isdigit()
    ):
        parser.error("--steam-separate component installation requires a numeric --tracker-app-id")
    if args.journals and not Path(args.journals).expanduser().is_dir():
        fail(f"Journal directory does not exist: {args.journals}")
    prefix = managed_wine_prefix() if args.wine else select_prefix(args.prefix)
    if (args.steam_software_rendering or args.launch_together or args.add_to_desktop or
        (args.add_to_applications and not args.wine) or (install_components and not args.steam_separate)) and (
        prefix.name != "pfx" or prefix.parent.name != APP_ID
    ):
        fail("The selected Steam option requires Elite's .../compatdata/359320/pfx prefix.")
    if args.steam_separate and (
        prefix.name != "pfx" or not prefix.parent.name.isdigit() or prefix.parent.name == APP_ID
    ):
        fail("--steam-separate requires the non-Steam shortcut's .../compatdata/<shortcut-id>/pfx, not Elite's prefix.")
    if args.steam_separate:
        print("Using a separate Steam prefix; journal detection and overlays may be less reliable.", flush=True)
    print(f"Using prefix: {prefix}", flush=True)
    print("Fetching the latest release from GitHub...", flush=True)
    release = download(API, None)
    assets = [a for a in release.get("assets", [])
              if re.search(r"selfcontained.*\.zip$", a.get("name", ""), re.I)]
    if len(assets) != 1:
        fail(f"Expected one SelfContained ZIP in the latest release, found {len(assets)}.")
    asset = assets[0]
    tag = release.get("tag_name", "")
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]*", tag) or tag in (".", ".."):
        fail("The release tag is not a safe directory name.")
    executable = install_release(prefix, asset, tag, args.existing_release)
    wine_launcher = create_wine_launcher(prefix, executable) if args.wine else None
    if args.steam_software_rendering:
        configure_steam_software_rendering(prefix)
    if args.install_d3dcompiler:
        install_steam_component(prefix, args.tracker_app_id or APP_ID, "d3dcompiler_47")
    if args.install_corefonts:
        install_steam_component(prefix, args.tracker_app_id or APP_ID, "corefonts")
    print("\nInstalled successfully.")
    print(f"Executable: {executable}")
    print(f"Wine prefix: {prefix}")
    if prefix.name == "pfx" and prefix.parent.name == APP_ID:
        print(f"Steam compatdata directory: {prefix.parent}")
    if args.steam_separate:
        print(f"Steam shortcut compatdata directory: {prefix.parent}")
    elite_prefix = prefix.name == "pfx" and prefix.parent.name == APP_ID
    if not args.no_applications_shortcut and (args.wine or elite_prefix):
        try:
            add_to_applications(prefix, executable, wine_launcher)
        except (SystemExit, OSError) as exc:
            if args.add_to_applications:
                raise
            print(f"The tracker is installed, but was not added to the applications menu. {exc}", file=sys.stderr)
    if args.wine:
        # Last, so a journal problem cannot stop the launcher being created.
        connect_journals(prefix, args.journals)
    if args.add_to_desktop:
        add_to_desktop(prefix, executable)
    if args.launch_together:
        launch_together(prefix, executable)
    print("For all the options and help with problems, see https://odelitetracker.github.io/guide/linux/")


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, zipfile.BadZipFile) as exc:
        fail(str(exc))
PY
