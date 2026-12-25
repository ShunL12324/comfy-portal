import Foundation

/// Shell text for machines reached over SSH. Everything runs in bash (or sh) with a predictable PATH.
enum RemoteScripts {
    static let jobsFolder = "$HOME/.comfy-portal/jobs"

    static func quote(_ text: String) -> String { "'" + text.replacingOccurrences(of: "'", with: "'\\''") + "'" }

    /// The command line for one script and what goes to its input. Secret values travel on standard input, so they
    /// never show in the machine's process list, then the script reads the rest of the input as usual.
    static func command(_ script: String, secrets: [(name: String, value: String)] = [], stdin: Data = Data())
        -> (command: String, stdin: Data) {
        var lines = [#"PATH="$PATH:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:/usr/local/cuda/bin:/opt/conda/bin:$HOME/miniconda3/bin:$HOME/.local/bin:/opt/homebrew/bin"; export PATH"#]
        var input = Data()
        for (name, value) in secrets where !value.contains(where: \.isNewline) {
            lines.append("IFS= read -r \(name); export \(name)")
            input.append(Data((value + "\n").utf8))
        }
        lines.append(script)
        let body = quote(lines.joined(separator: "\n"))
        let launcher = "S=\(body); if command -v bash >/dev/null 2>&1; then exec bash -c \"$S\"; else exec sh -c \"$S\"; fi"
        return ("exec sh -c " + quote(launcher), input + stdin)
    }

    /// Adds the App's key to `authorized_keys` once, whatever comment it carries there.
    static func authorize(_ publicKey: String) -> String {
        """
        umask 077; mkdir -p ~/.ssh && touch ~/.ssh/authorized_keys && K=\(quote(publicKey))
        B=${K#* }; if grep -qF "${B%% *}" ~/.ssh/authorized_keys; then echo present
        else [ -z "$(tail -c 1 ~/.ssh/authorized_keys)" ] || echo >> ~/.ssh/authorized_keys; echo "$K" >> ~/.ssh/authorized_keys && echo added; fi
        """
    }

    // MARK: Background jobs

    /// Starts a script that outlives the connection. Its log, exit code and process id stay in the jobs folder.
    static func startJob(id: String, title: String, script: String) -> String {
        """
        D="\(jobsFolder)/\(id)"; mkdir -p "$D" || exit 1
        CP_JOB="$D"; CP_SCRIPT=\(quote(script)); export CP_JOB CP_SCRIPT
        printf '%s' \(quote(title)) > "$D/title"; date +%s > "$D/started"
        R=sh; command -v bash >/dev/null 2>&1 && R=bash; export R
        [ "$R" = bash ] && set -m
        nohup "$R" -c '"$R" -c "$CP_SCRIPT"; echo $? > "$CP_JOB/exit"' > "$D/log" 2>&1 < /dev/null &
        echo $! > "$D/pid"
        """
    }

    /// One tab-separated line per job: id, state, exit, started, bytes, total, title. `running`, `done` or `lost`.
    static func listJobs(id: String? = nil, limit: Int = 20) -> String {
        let pattern = id.map { "\"\(jobsFolder)/\($0)\"" } ?? "$(ls -1dt \"$HOME\"/.comfy-portal/jobs/*/ 2>/dev/null | head -\(limit))"
        return """
        for D in \(pattern); do
          D="${D%/}"; [ -d "$D" ] || continue
          P=$(cat "$D/pid" 2>/dev/null); X=$(cat "$D/exit" 2>/dev/null); S=lost
          if [ -n "$X" ]; then S=done; elif [ -n "$P" ] && kill -0 "$P" 2>/dev/null; then S=running; fi
          F=$(cat "$D/file" 2>/dev/null); B=
          if [ -n "$F" ] && [ -f "$F" ]; then B=$(wc -c < "$F" | tr -d ' '); fi
          printf '%s\\t%s\\t%s\\t%s\\t%s\\t%s\\t%s\\n' "$(basename "$D")" "$S" "$X" "$(cat "$D/started" 2>/dev/null)" "$B" "$(cat "$D/total" 2>/dev/null)" "$(cat "$D/title" 2>/dev/null | tr '\\n\\t' '  ')"
        done
        """
    }

    static func jobLog(id: String, lines: Int) -> String {
        "tail -n \(lines) \"\(jobsFolder)/\(id)/log\" 2>/dev/null | tr '\\r' '\\n' | tail -n \(lines)"
    }

    /// The job leads its own process group, so its children stop with it.
    static func stopJob(id: String) -> String {
        """
        D="\(jobsFolder)/\(id)"; P=$(cat "$D/pid" 2>/dev/null); [ -n "$P" ] || exit 3
        [ -f "$D/exit" ] && exit 0
        kill -TERM -- "-$P" 2>/dev/null || kill -TERM "$P" 2>/dev/null
        for i in 1 2 3 4 5 6; do kill -0 "$P" 2>/dev/null || break; sleep 0.5; done
        kill -KILL -- "-$P" 2>/dev/null; [ -f "$D/exit" ] || echo stopped > "$D/exit"
        """
    }

    // MARK: Finding ComfyUI

    /// Sets `CP_PID` (may be empty), `ROOT` and `PY`. Prefers the process on the server's port, then usual folders.
    static func findComfy(port: Int?, savedPath: String?) -> String {
        """
        SAVED=\(quote(savedPath ?? "")); case "$SAVED" in "~/"*) SAVED="$HOME/${SAVED#\\~/}";; esac
        CP_PID=; ROOT=; PY=
        cp_cmd() { if [ -r "/proc/$1/cmdline" ]; then tr '\\0' ' ' < "/proc/$1/cmdline"; else ps -p "$1" -o command= 2>/dev/null; fi; }
        cp_cwd() { if [ -e "/proc/$1/cwd" ]; then readlink "/proc/$1/cwd"; else lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p'; fi; }
        if [ -d /proc/1 ]; then PIDS=$(ls /proc | grep -E '^[0-9]+$'); else PIDS=$(ps -axo pid=); fi
        for p in $PIDS; do
          [ "$p" = "$$" ] && continue
          c=$(cp_cmd "$p" 2>/dev/null); case "$c" in *ython*main.py*) ;; *) continue;; esac
          m=$(printf '%s\\n' "$c" | sed -E 's/.*[[:space:]]([^[:space:]]*main\\.py).*/\\1/'); d=$(cp_cwd "$p")
          case "$m" in /*) r=$(dirname "$m");; *) r=$(cd "$d" 2>/dev/null && cd "$(dirname "$m")" 2>/dev/null && pwd);; esac
          [ -n "$r" ] && [ -f "$r/folder_paths.py" ] || continue
          # A saved folder names one ComfyUI; another one on the same machine is left alone.
          if [ -n "$SAVED" ] && [ -f "$SAVED/folder_paths.py" ] && ! [ "$r" -ef "$SAVED" ]; then continue; fi
          if [ -z "$CP_PID" ]; then CP_PID=$p; ROOT=$r; fi
          case "$c" in *"--port \(port ?? 8188)"*|*"--port=\(port ?? 8188)"*) CP_PID=$p; ROOT=$r; break;; esac
        done
        [ -n "$SAVED" ] && [ -f "$SAVED/folder_paths.py" ] && ROOT="$SAVED"
        if [ -z "$ROOT" ]; then
          for r in "$COMFYUI_PATH" "$HOME/ComfyUI" /workspace/ComfyUI /root/ComfyUI /opt/ComfyUI /ComfyUI /app/ComfyUI /app /comfyui /data/ComfyUI "$HOME/comfy/ComfyUI" "$HOME/Documents/ComfyUI"; do
            [ -n "$r" ] && [ -f "$r/folder_paths.py" ] && { ROOT=$r; break; }
          done
        fi
        if [ -n "$CP_PID" ]; then
          V=$(tr '\\0' '\\n' < "/proc/$CP_PID/environ" 2>/dev/null | sed -n 's/^VIRTUAL_ENV=//p' | head -1)
          a=$(cp_cmd "$CP_PID" | awk '{print $1}')
          case "$a" in /*) [ -x "$a" ] && PY=$a;; */*) [ -x "$(cp_cwd "$CP_PID")/$a" ] && PY="$(cp_cwd "$CP_PID")/$a";; esac
          [ -z "$PY" ] && [ -n "$V" ] && [ -x "$V/bin/python" ] && PY="$V/bin/python"
          [ -z "$PY" ] && [ -x "/proc/$CP_PID/exe" ] && PY=$(readlink "/proc/$CP_PID/exe")
        fi
        if [ -z "$PY" ]; then for q in "$ROOT/venv/bin/python" "$ROOT/.venv/bin/python" "$(command -v python3)" "$(command -v python)"; do [ -x "$q" ] && { PY=$q; break; }; done; fi

        """
    }

    static let requireRoot = """
    if [ -z "$ROOT" ]; then echo "ComfyUI folder not found" >&2; exit 43; fi

    """

    // MARK: Machine

    static let machineStatus = """
    echo "@@os"; uname -srm; . /etc/os-release 2>/dev/null && echo "$PRETTY_NAME"
    echo "@@host"; hostname
    echo "@@load"; cat /proc/loadavg 2>/dev/null || sysctl -n vm.loadavg | tr -d '{}'; getconf _NPROCESSORS_ONLN; uptime
    echo "@@mem"; if [ -r /proc/meminfo ]; then awk '/^(MemTotal|MemAvailable|SwapTotal|SwapFree):/{print $1, $2}' /proc/meminfo
    else echo "MemTotal: $(( $(sysctl -n hw.memsize) / 1024 ))"; fi
    echo "@@disk"; df -Pk 2>/dev/null | awk 'NR>1 && $1 !~ /^(tmpfs|devtmpfs|udev|shm|devfs|map|none|proc|sysfs)$/ && $6 !~ /^\\/(proc|sys|dev|run|etc|boot|snap|System)(\\/|$)/'
    echo "@@gpu"; nvidia-smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,driver_version --format=csv,noheader,nounits 2>/dev/null
    echo "@@gpuproc"; nvidia-smi --query-compute-apps=pid,used_memory,process_name --format=csv,noheader,nounits 2>/dev/null
    echo "@@proc"; ps axo pid,pcpu,pmem,etime,args 2>/dev/null | awk 'NR>1' | sort -k2,2nr | head -12 | cut -c1-240

    """

    // MARK: Logs and restart

    static func comfyLog(lines: Int) -> String {
        """
        L=; if [ -n "$CP_PID" ]; then f=$(readlink "/proc/$CP_PID/fd/1" 2>/dev/null); [ -n "$f" ] && [ -f "$f" ] && L=$f; fi
        [ -z "$L" ] && [ -n "$ROOT" ] && L=$(ls -1t "$ROOT"/user/comfyui*.log "$ROOT"/comfyui*.log 2>/dev/null | head -1)
        if [ -n "$L" ]; then echo "$L"; tail -n \(lines) "$L"; exit 0; fi
        U=$(sed -n 's#.*/\\([^/]*\\.service\\)$#\\1#p' "/proc/$CP_PID/cgroup" 2>/dev/null | head -1)
        case "$U" in ""|ssh*.service|user@*) echo "No ComfyUI log file found" >&2; exit 44;; esac
        echo "journal $U"; journalctl -u "$U" -n \(lines) --no-pager -o cat
        """
    }

    /// Restarts through systemd when it owns the process; otherwise stops it and, unless something else brings it back,
    /// starts the same command again in the same folder with the same environment.
    static let restart = """
    [ -n "$CP_PID" ] || { echo "ComfyUI is not running" >&2; exit 45; }
    [ -r "/proc/$CP_PID/cmdline" ] || { echo "Restart needs Linux" >&2; exit 46; }
    [ "$CP_PID" = 1 ] && { echo "ComfyUI is the container's main process" >&2; exit 46; }
    [ -n "$BASH_VERSION" ] || { echo "Restart needs bash" >&2; exit 46; }
    U=$(sed -n 's#.*/\\([^/]*\\.service\\)$#\\1#p' "/proc/$CP_PID/cgroup" | head -1)
    case "$U" in ""|ssh*.service|user@*|cron*.service|docker.service|containerd.service|tmux*) ;; *)
      if systemctl restart "$U" 2>/dev/null || sudo -n systemctl restart "$U" 2>/dev/null || systemctl --user restart "$U" 2>/dev/null; then echo "systemd $U"; exit 0; fi
      echo "No permission to restart $U" >&2; exit 47;; esac
    A=(); while IFS= read -r -d '' v; do A+=("$v"); done < "/proc/$CP_PID/cmdline"
    E=(); while IFS= read -r -d '' v; do E+=("$v"); done < "/proc/$CP_PID/environ"
    W=$(readlink "/proc/$CP_PID/cwd"); [ ${#A[@]} -gt 0 ] && [ -d "$W" ] || { echo "Cannot read the running command" >&2; exit 47; }
    kill -TERM "$CP_PID" || exit 47
    for i in $(seq 20); do kill -0 "$CP_PID" 2>/dev/null || break; sleep 0.5; done
    kill -0 "$CP_PID" 2>/dev/null && { kill -KILL "$CP_PID"; sleep 1; }
    sleep 3
    for p in /proc/[0-9]*; do
      B=(); while IFS= read -r -d '' v; do B+=("$v"); done < "$p/cmdline" 2>/dev/null
      if [ "${B[*]}" = "${A[*]}" ]; then echo "supervisor ${p#/proc/}"; exit 0; fi
    done 2>/dev/null
    mkdir -p "$HOME/.comfy-portal"; cd "$W" || exit 47; set -m
    nohup env -i "${E[@]}" "${A[@]}" > "$HOME/.comfy-portal/comfyui.log" 2>&1 < /dev/null &
    N=$!; sleep 2; kill -0 "$N" 2>/dev/null || { tail -n 20 "$HOME/.comfy-portal/comfyui.log" >&2; exit 48; }
    echo "relaunched $N"
    """

    // MARK: Models and custom nodes

    /// Downloads to `<file>.part`, resumes after drops, and refuses a web page served in place of the file.
    /// curl reads the token from its config on standard input and drops it when the host changes.
    static func download(url: String, folder: String?, directory: String?, filename: String, tokenName: String?,
                         total: Int?, overwrite: Bool) -> String {
        let auth = tokenName.map { "printf 'header = \"Authorization: Bearer %s\"\\n' \"$\($0)\" | " } ?? ""
        let config = tokenName == nil ? "" : "-K - "
        let target = directory.map { "DIR=\(quote($0)); case \"$DIR\" in \"~/\"*) DIR=\"$HOME/${DIR#\\~/}\";; esac" }
            ?? (requireRoot + "DIR=\"$ROOT/models/\"\(quote(folder ?? ""))")
        return """
        \(target)
        NAME=\(quote(filename)); URL=\(quote(url)); OUT="$DIR/$NAME"
        command -v curl >/dev/null 2>&1 || { echo "curl is not installed" >&2; exit 49; }
        mkdir -p "$DIR" || exit 1
        \(overwrite ? "" : "[ -e \"$OUT\" ] && { echo \"Already there: $OUT\"; exit 0; }")
        echo "$OUT.part" > "$CP_JOB/file"
        T=\(total.map(String.init) ?? ""); [ -n "$T" ] || T=$(\(auth)curl \(config)-sIL --max-time 20 "$URL" | tr -d '\\r' | awk 'tolower($1)=="content-length:"{n=$2} END{if (n>1000000) print n}')
        [ -n "$T" ] && echo "$T" > "$CP_JOB/total"
        echo "Downloading to $OUT"
        \(auth)curl \(config)-fL -sS --retry 8 --retry-delay 3 --retry-connrefused -C - -o "$OUT.part" "$URL"; X=$?
        [ "$X" = 0 ] || { echo "Download failed (curl $X)"; exit "$X"; }
        if head -c 512 "$OUT.part" | grep -qiE '<!doctype html|<html'; then rm -f "$OUT.part"; echo "The host sent a web page, not the file. It may need a token or accepted terms."; exit 50; fi
        mv -f "$OUT.part" "$OUT" && echo "$OUT" > "$CP_JOB/file" && ls -lh "$OUT"
        """
    }

    static let listNodes = """
    for d in "$ROOT"/custom_nodes/*/; do
      d="${d%/}"; n=$(basename "$d"); [ "$n" = __pycache__ ] && continue; [ -d "$d" ] || continue
      if [ -e "$d/.git" ]; then printf '%s\\t%s\\t%s\\t%s\\n' "$n" "$(git -C "$d" config --get remote.origin.url 2>/dev/null)" "$(git -C "$d" log -1 --format=%h 2>/dev/null)" "$(git -C "$d" log -1 --format=%cs 2>/dev/null)"
      else printf '%s\\t\\t\\t\\n' "$n"; fi
    done
    """

    private static let nodeDependencies = """
    cp_deps() {
      if [ -f "$1/requirements.txt" ]; then echo "Installing requirements of $(basename "$1")"; "$PY" -m pip install -r "$1/requirements.txt" || return 1; fi
      if [ -f "$1/install.py" ]; then (cd "$1" && "$PY" install.py) || return 1; fi
    }

    """

    static func installNode(url: String, name: String, branch: String?) -> String {
        nodeDependencies + """
        T="$ROOT/custom_nodes/"\(quote(name)); [ -e "$T" ] && { echo "Already installed: $T"; exit 51; }
        git clone --recursive \(branch.map { "--branch \(quote($0)) " } ?? "")\(quote(url)) "$T" || exit 1
        cp_deps "$T" || { echo "The node was cloned, but its requirements failed to install."; exit 52; }
        echo "Installed $T. Restart ComfyUI to load it."
        """
    }

    /// `name` nil updates every node that is a git checkout.
    static func updateNodes(name: String?) -> String {
        nodeDependencies + """
        F=0
        for d in "$ROOT"/custom_nodes/\(name.map(quote) ?? "*")/; do
          d="${d%/}"; [ -e "$d/.git" ] || { \(name == nil ? "continue" : "echo \"Not a git checkout: $d\"; exit 53"); }
          a=$(git -C "$d" rev-parse HEAD); echo "Updating $(basename "$d")"
          git -C "$d" pull --ff-only || { F=1; continue; }
          [ "$a" = "$(git -C "$d" rev-parse HEAD)" ] || cp_deps "$d" || F=1
        done
        exit $F
        """
    }

    static func removeNode(name: String) -> String {
        """
        T="$ROOT/custom_nodes/"\(quote(name)); [ -d "$T" ] || { echo "Not installed: $T" >&2; exit 53; }
        rm -rf "$T" && echo "$T"
        """
    }

    /// Splits `@@name` sections.
    static func sections(_ text: String) -> [String: [String]] {
        var result: [String: [String]] = [:], current: String?
        for line in text.split(separator: "\n", omittingEmptySubsequences: true).map(String.init) {
            if line.hasPrefix("@@") { current = String(line.dropFirst(2)) }
            else if let current { result[current, default: []].append(line) }
        }
        return result
    }
}
