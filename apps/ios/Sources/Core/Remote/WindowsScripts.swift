import Foundation

/// PowerShell counterparts of `RemoteScripts`, for Windows PowerShell 5.1 and later. They print the same lines, so
/// receipts are built by the same code.
enum WindowsScripts {
    static let jobsFolder = #"$HOME\.comfy-portal\jobs"#

    /// PowerShell also closes a string at a curly single quote.
    static func quote(_ text: String) -> String {
        "'" + text.map { "'\u{2018}\u{2019}\u{201A}\u{201B}".contains($0) ? "\($0)\($0)" : String($0) }.joined() + "'"
    }

    /// Reads the script and its secrets from standard input. The command line is short, always the same, and works
    /// whether sshd starts cmd or PowerShell. `-InputFormat None` keeps PowerShell from reading the input itself.
    static let launcher: String = {
        let loader = #"""
        $ProgressPreference='SilentlyContinue'
        [Console]::OutputEncoding=New-Object Text.UTF8Encoding $false
        $CpIn=[Console]::OpenStandardInput()
        function CpLine { $m=New-Object IO.MemoryStream; while (($c=$CpIn.ReadByte()) -ge 0 -and $c -ne 10) { $m.WriteByte($c) }; [Text.Encoding]::UTF8.GetString($m.ToArray()) }
        function CpFail($code,$text) { [Console]::Error.WriteLine($text); exit $code }
        $CpScript=[Text.Encoding]::UTF8.GetString([Convert]::FromBase64String((CpLine)))
        . ([ScriptBlock]::Create($CpScript))
        """#
        let encoded = loader.data(using: .utf16LittleEndian)!.base64EncodedString()
        return "powershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -InputFormat None -OutputFormat Text -EncodedCommand " + encoded
    }()

    static func command(_ script: String, secrets: [(name: String, value: String)] = [], stdin: Data = Data())
        -> (command: String, stdin: Data) {
        let usable = secrets.filter { !$0.value.contains(where: \.isNewline) }
        let body = usable.map { "$\($0.name)=$env:\($0.name)=CpLine" }.joined(separator: "\n") + "\n" + script
        var input = Data((Data(body.utf8).base64EncodedString() + "\n").utf8)
        for secret in usable { input.append(Data((secret.value + "\n").utf8)) }
        return (launcher, input + stdin)
    }

    /// PowerShell wraps errors in XML when its error stream isn't a console.
    static func plainErrors(_ data: Data) -> Data {
        let text = String(decoding: data, as: UTF8.self)
        guard text.contains("#< CLIXML") else { return data }
        var result = "", rest = Substring(text)
        while let start = rest.range(of: "#< CLIXML") {
            result += rest[..<start.lowerBound]
            guard let end = rest.range(of: "</Objs>", range: start.upperBound..<rest.endIndex) else { rest = rest[start.upperBound...]; break }
            var xml = rest[start.upperBound..<end.lowerBound]
            while let open = xml.range(of: "<S S=\"Error\">"), let close = xml.range(of: "</S>", range: open.upperBound..<xml.endIndex) {
                result += xml[open.upperBound..<close.lowerBound]
                xml = xml[close.upperBound...]
            }
            rest = rest[end.upperBound...]
        }
        result += rest
        for (code, mark) in [("_x000D_", ""), ("_x000A_", "\n"), ("_x001B_", "\u{1B}"), ("&lt;", "<"), ("&gt;", ">"), ("&quot;", "\""), ("&apos;", "'"), ("&amp;", "&")] {
            result = result.replacingOccurrences(of: code, with: mark)
        }
        return Data(result.utf8)
    }

    /// The App's own scripts stop at the first error.
    static let strict = "$ErrorActionPreference='Stop'; trap { CpFail 1 $_.Exception.Message }\n"

    /// A command written by the model. Its last result decides the exit code, as in a shell.
    static func user(_ command: String, folder: String?) -> String {
        let move = folder.map { "Set-Location -LiteralPath \(path($0)) -ErrorAction Stop\n" } ?? ""
        return "$global:LASTEXITCODE=0\n" + move + command + "\n"
            + "$CpOk=$?; if ($CpOk) { exit 0 } elseif ($LASTEXITCODE) { exit $LASTEXITCODE } else { exit 1 }"
    }

    static func isAbsolute(_ path: String) -> Bool {
        path.range(of: #"^(?:[A-Za-z]:|[\\/~])"#, options: .regularExpression) != nil
    }

    /// An expression for an absolute path; a leading `~` means the home folder.
    static func path(_ path: String) -> String {
        guard path.hasPrefix("~") else { return quote(path) }
        return "(Join-Path $HOME \(quote(String(path.dropFirst().drop { $0 == "/" || $0 == "\\" }))))"
    }

    /// Administrators’ keys live in one shared file that only administrators and the system may touch.
    static func authorize(_ publicKey: String) -> String {
        strict + #"""
        $K=\#(quote(publicKey))
        $admin=(New-Object Security.Principal.WindowsPrincipal ([Security.Principal.WindowsIdentity]::GetCurrent())).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
        $F=if ($admin) { "$env:ProgramData\ssh\administrators_authorized_keys" } else { "$HOME\.ssh\authorized_keys" }
        $new=-not (Test-Path -LiteralPath $F)
        $text=if ($new) { '' } else { [IO.File]::ReadAllText($F) }
        if ($text.Contains(($K -split ' ')[1])) { 'present'; exit 0 }
        [void](New-Item -ItemType Directory -Force -Path (Split-Path $F))
        if ($text -and -not $text.EndsWith("`n")) { $K="`r`n"+$K }
        [IO.File]::AppendAllText($F, $K+"`r`n")
        if ($new -and $admin) { [void](icacls.exe $F /inheritance:r /grant '*S-1-5-32-544:F' '*S-1-5-18:F') }
        'added'
        """#
    }

    // MARK: Background jobs

    /// WMI starts the job outside the SSH session, which would otherwise end it. WMI passes no environment, so
    /// secrets wait in a file in the user's profile that the job deletes as its first step.
    static func startJob(id: String, title: String, script: String, secrets: [String]) -> String {
        let names = "@(" + secrets.map(quote).joined(separator: ",") + ")"
        let prelude = #"""
        $ProgressPreference='SilentlyContinue'; [Console]::OutputEncoding=New-Object Text.UTF8Encoding $false
        $env:CP_JOB=$PSScriptRoot; $env:PYTHONIOENCODING='utf-8'; $env:PYTHONUNBUFFERED='1'
        function CpFail($code,$text) { [Console]::Error.WriteLine($text); exit $code }
        $s=Join-Path $PSScriptRoot 'env'
        if (Test-Path -LiteralPath $s) { $e=[IO.File]::ReadAllLines($s); Remove-Item -LiteralPath $s -Force; foreach ($l in $e) { $i=$l.IndexOf('='); $k=$l.Substring(0,$i); $v=$l.Substring($i+1); [Environment]::SetEnvironmentVariable($k,$v); Set-Variable -Name $k -Value $v } }

        """#
        return strict + #"""
        $D="\#(jobsFolder)\\#(id)"; [void](New-Item -ItemType Directory -Force -Path $D)
        $utf8=New-Object Text.UTF8Encoding $true; $plain=New-Object Text.UTF8Encoding $false
        [IO.File]::WriteAllText("$D\script.ps1", [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('\#(Data((prelude + script).utf8).base64EncodedString())')), $utf8)
        [IO.File]::WriteAllText("$D\title", \#(quote(title)), $plain)
        [IO.File]::WriteAllText("$D\started", [string][DateTimeOffset]::UtcNow.ToUnixTimeSeconds(), $plain)
        $names=\#(names)
        if ($names.Count) { [IO.File]::WriteAllLines("$D\env", [string[]]($names | ForEach-Object { $_+'='+[Environment]::GetEnvironmentVariable($_) }), $plain) }
        [IO.File]::WriteAllText("$D\run.cmd", "@echo off`r`npowershell -NoProfile -NonInteractive -ExecutionPolicy Bypass -InputFormat None -OutputFormat Text -File `"%~dp0script.ps1`" > `"%~dp0log`" 2>&1 < nul`r`n(echo %errorlevel%)> `"%~dp0exit`"`r`n", $plain)
        $P=CpSpawn "cmd.exe /d /c `"`"$D\run.cmd`"`"" $D
        [IO.File]::WriteAllText("$D\pid", [string]$P, $plain)
        """#
    }

    /// Starts a hidden process that outlives the connection and returns its id.
    static let spawn = #"""
    function CpSpawn($line,$folder) {
      $start=New-CimInstance -ClassName Win32_ProcessStartup -ClientOnly -Property @{ShowWindow=[uint16]0}
      $r=Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{CommandLine=$line; CurrentDirectory=$folder; ProcessStartupInformation=$start}
      if ($r.ReturnValue -ne 0) { CpFail 47 "Windows refused to start the process ($($r.ReturnValue))" }
      $r.ProcessId
    }

    """#

    static func waitForJob(id: String, seconds: Int) -> String {
        #"for ($i=0; $i -lt \#(seconds); $i++) { if (Test-Path -LiteralPath "\#(jobsFolder)\\#(id)\exit") { break }; Start-Sleep 1 }"# + "\n"
    }

    static func listJobs(id: String? = nil, limit: Int = 20) -> String {
        let pick = id.map { "Get-Item -LiteralPath \"\(jobsFolder)\\\($0)\" -ErrorAction SilentlyContinue" }
            ?? "Get-ChildItem -Directory \"\(jobsFolder)\" -ErrorAction SilentlyContinue | Sort-Object CreationTime -Descending | Select-Object -First \(limit)"
        return #"""
        function CpRead($f) { if (Test-Path -LiteralPath $f) { ([IO.File]::ReadAllText($f)).Trim() -replace "[\t\r\n]",' ' } else { '' } }
        foreach ($d in @(\#(pick))) {
          $n=$d.FullName; $p=CpRead "$n\pid"; $x=CpRead "$n\exit"; $s='lost'
          if ($x) { $s='done' } elseif ($p -and (Get-Process -Id $p -ErrorAction SilentlyContinue)) { $s='running' }
          $f=CpRead "$n\file"; $b=''
          if ($f -and (Test-Path -LiteralPath $f)) { $h=[IO.File]::Open($f,'Open','Read','ReadWrite,Delete'); $b=$h.Length; $h.Close() }
          [Console]::Out.WriteLine(($d.Name,$s,$x,(CpRead "$n\started"),$b,(CpRead "$n\total"),(CpRead "$n\title")) -join "`t")
        }

        """#
    }

    /// The log is still being written, so it is opened without locking the job out.
    private static let tail = #"""
    function CpTail($f,$n) {
      if (-not (Test-Path -LiteralPath $f)) { return }
      $h=[IO.File]::Open($f,'Open','Read','ReadWrite,Delete')
      try { if ($h.Length -gt 1048576) { [void]$h.Seek(-1048576,'End') }; $r=New-Object IO.StreamReader($h,(New-Object Text.UTF8Encoding $false)); $t=$r.ReadToEnd() } finally { $h.Close() }
      [Console]::Out.WriteLine((@($t -split "[\r\n]+" | Where-Object { $_ }) | Select-Object -Last $n) -join "`n")
    }

    """#

    static func jobLog(id: String, lines: Int) -> String {
        tail + "CpTail \"\(jobsFolder)\\\(id)\\log\" \(lines)"
    }

    static func stopJob(id: String) -> String {
        #"""
        $D="\#(jobsFolder)\\#(id)"; if (-not (Test-Path -LiteralPath "$D\pid")) { exit 53 }
        if (Test-Path -LiteralPath "$D\exit") { exit 0 }
        cmd.exe /d /c "taskkill /T /F /PID $([IO.File]::ReadAllText("$D\pid").Trim()) >nul 2>&1"
        if (-not (Test-Path -LiteralPath "$D\exit")) { [IO.File]::WriteAllText("$D\exit",'stopped') }
        exit 0
        """#
    }

    // MARK: Finding ComfyUI

    /// Sets `$CpProc` (may be null), `$ROOT`, `$BASE` (where models and custom nodes live) and `$PY`. Windows doesn't
    /// tell a process's working folder, so a relative `main.py` is looked up from the folders above its Python.
    static func findComfy(port: Int?, savedPath: String?) -> String {
        #"""
        $CpProc=$null; $ROOT=''; $BASE=''; $PY=''
        function CpIsRoot($r) { $r -and (Test-Path -LiteralPath (Join-Path $r 'folder_paths.py') -ErrorAction SilentlyContinue) }
        function CpArgs($line) { @([regex]::Matches([string]$line,'"([^"]*)"|(\S+)') | ForEach-Object { if ($_.Groups[1].Success) { $_.Groups[1].Value } else { $_.Groups[2].Value } }) }
        $saved=\#(savedPath.map(path) ?? "''"); if ($saved -and -not (CpIsRoot $saved)) { $t=Join-Path $saved 'ComfyUI'; $saved=if (CpIsRoot $t) { $t } else { '' } }
        $all=@(Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'main\.py' -and $_.Name -match 'python' })
        $owner=@(Get-NetTCPConnection -State Listen -LocalPort \#(port ?? 8188) -ErrorAction SilentlyContinue | ForEach-Object { $_.OwningProcess })
        # The process on the server's port, then the one that started it. Others only when neither is there.
        $mine=@($all | Where-Object { $owner -contains $_.ProcessId }); $ids=@($mine | ForEach-Object { $_.ParentProcessId })
        $look=if ($mine.Count) { $mine+@($all | Where-Object { $ids -contains $_.ProcessId }) } else { $all }
        foreach ($p in $look) {
          $m=CpArgs $p.CommandLine | Where-Object { $_ -match '(^|[\\/])main\.py$' } | Select-Object -First 1
          if (-not $m) { continue }
          if ([IO.Path]::IsPathRooted($m)) { $r=Split-Path $m } else {
            $r=''; $up=Split-Path ([string]$p.ExecutablePath)
            for ($i=0; $i -lt 5 -and $up; $i++) { $t=[IO.Path]::GetFullPath((Join-Path $up $m)); if (CpIsRoot (Split-Path $t)) { $r=Split-Path $t; break }; $up=Split-Path $up }
          }
          # Started from a folder nobody can see: the server's port still tells which one it is.
          if (-not $r -and $saved -and $owner -contains $p.ProcessId) { $r=$saved }
          # A saved folder names one ComfyUI; another one on the same machine is left alone.
          if ((CpIsRoot $r) -and (-not $saved -or [IO.Path]::GetFullPath($r).TrimEnd('\') -eq [IO.Path]::GetFullPath($saved).TrimEnd('\'))) { $CpProc=$p; $ROOT=$r; break }
        }
        if ($saved) { $ROOT=$saved }
        if (-not $CpProc -and -not $saved -and $mine.Count) { $CpProc=$mine[0] }
        if (-not $ROOT) {
          $places=@($env:COMFYUI_PATH,$HOME,"$HOME\Documents","$HOME\Desktop","$HOME\Downloads")
          foreach ($v in @([IO.DriveInfo]::GetDrives() | Where-Object { $_.DriveType -eq 'Fixed' -and $_.IsReady })) { $places+=$v.Name; $places+=$v.Name+'AI' }
          $places=@($places | Where-Object { $_ })
          foreach ($p in $places) { foreach ($s in '','ComfyUI','ComfyUI_windows_portable\ComfyUI','ComfyUI\ComfyUI','ComfyUI_windows_portable_nvidia\ComfyUI_windows_portable\ComfyUI') {
            $t=if ($s) { Join-Path $p $s } else { $p }
            if (-not $ROOT -and (CpIsRoot $t)) { $ROOT=$t }
          } }
        }
        # A virtual environment's python.exe only starts the real one. The outer process names the right environment.
        if ($CpProc) { $t=$all | Where-Object { $_.ProcessId -eq $CpProc.ParentProcessId } | Select-Object -First 1; if ($t) { $CpProc=$t } }
        $BASE=$ROOT; $a=@()
        if ($CpProc) { $a=CpArgs $CpProc.CommandLine; $i=[array]::IndexOf([object[]]$a,'--base-directory'); if ($i -ge 0 -and $i+1 -lt $a.Count -and (Test-Path -LiteralPath $a[$i+1])) { $BASE=$a[$i+1] } }
        $tries=@()
        if ($a.Count -and [IO.Path]::IsPathRooted($a[0])) { $tries+=$a[0] }
        if ($CpProc -and $CpProc.ExecutablePath -match 'python_embed|[\\/]\.?venv[\\/]') { $tries+=$CpProc.ExecutablePath }
        if ($ROOT) { $tries+="$ROOT\venv\Scripts\python.exe","$ROOT\.venv\Scripts\python.exe","$BASE\.venv\Scripts\python.exe","$(Split-Path $ROOT)\python_embeded\python.exe","$(Split-Path $ROOT)\venv\Scripts\python.exe" }
        if ($CpProc) { $tries+=[string]$CpProc.ExecutablePath }
        foreach ($t in $tries) { if ($t -and (Test-Path -LiteralPath $t -PathType Leaf)) { $PY=$t; break } }
        if (-not $PY) { $c=Get-Command python.exe -ErrorAction SilentlyContinue | Select-Object -First 1; if ($c) { $PY=$c.Source } }

        """#
    }

    static let requireRoot = "if (-not $ROOT) { CpFail 43 'ComfyUI folder not found' }\n"

    static let report = #"""
    [Console]::Out.WriteLine($ROOT); [Console]::Out.WriteLine($PY); [Console]::Out.WriteLine([string]$CpProc.ProcessId)
    [Console]::Out.WriteLine((Get-CimInstance Win32_OperatingSystem).Caption); [Console]::Out.WriteLine($env:COMPUTERNAME)
    """#

    // MARK: Machine

    static let machineStatus = #"""
    $ErrorActionPreference='SilentlyContinue'
    function Out($t) { [Console]::Out.WriteLine($t) }
    $os=Get-CimInstance Win32_OperatingSystem; $n=[Environment]::ProcessorCount
    Out '@@os'; Out "$($os.Caption) $($os.Version)"
    Out '@@host'; Out $env:COMPUTERNAME
    Out '@@cpu'; Out ([string][int](Get-CimInstance Win32_Processor | Measure-Object LoadPercentage -Average).Average); Out ([string]$n)
    $up=(Get-Date)-$os.LastBootUpTime; Out ('up {0} days, {1}:{2:00}' -f $up.Days,$up.Hours,$up.Minutes)
    Out '@@mem'; Out "MemTotal: $($os.TotalVisibleMemorySize)"; Out "MemAvailable: $($os.FreePhysicalMemory)"
    Out '@@disk'
    foreach ($d in Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3') { if ($d.Size) { $t=[math]::Floor($d.Size/1KB); $f=[math]::Floor($d.FreeSpace/1KB); Out "$($d.DeviceID) $t $($t-$f) $f $([math]::Round(100*($t-$f)/$t))% $($d.DeviceID)\" } }
    $smi=Get-Command nvidia-smi.exe | Select-Object -First 1 -ExpandProperty Source
    Out '@@gpu'; if ($smi) { & $smi --query-gpu=index,name,utilization.gpu,memory.used,memory.total,temperature.gpu,power.draw,driver_version --format=csv,noheader,nounits }
    Out '@@gpuproc'; if ($smi) { & $smi --query-compute-apps=pid,used_memory,process_name --format=csv,noheader,nounits | Where-Object { $_ -notmatch ', \[N/A\],' -or $_ -match 'python' } }
    Out '@@proc'
    $cmd=@{}; foreach ($p in Get-CimInstance Win32_Process) { $cmd[[int]$p.ProcessId]=$p }
    $top=Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.IDProcess -gt 4 } | Sort-Object @{e='PercentProcessorTime';d=$true},@{e='WorkingSet';d=$true} | Select-Object -First 12
    foreach ($p in $top) {
      $q=$cmd[[int]$p.IDProcess]; if (-not $q) { continue }
      $age=if ($q.CreationDate) { $s=(Get-Date)-$q.CreationDate; '{0}:{1:00}:{2:00}' -f [math]::Floor($s.TotalHours),$s.Minutes,$s.Seconds } else { '-' }
      $c=if ($q.CommandLine) { $q.CommandLine } else { $q.Name }; if ($c.Length -gt 200) { $c=$c.Substring(0,200) }
      Out "$($p.IDProcess) $($p.PercentProcessorTime) $([math]::Round(100*$p.WorkingSet/1KB/$os.TotalVisibleMemorySize,1)) $age $c"
    }
    exit 0
    """#

    // MARK: Logs and restart

    static func comfyLog(lines: Int) -> String {
        tail + #"""
        $L=$null; $u=@(); if ($CpProc) { $a=CpArgs $CpProc.CommandLine; $i=[array]::IndexOf([object[]]$a,'--user-directory'); if ($i -ge 0 -and $i+1 -lt $a.Count) { $u+="$($a[$i+1])\comfyui*.log" } }
        if ($BASE) { $L=Get-ChildItem -Path ($u+"$BASE\user\comfyui*.log","$ROOT\user\comfyui*.log","$ROOT\comfyui*.log","$HOME\.comfy-portal\comfyui.log") -ErrorAction SilentlyContinue | Sort-Object LastWriteTime -Descending | Select-Object -First 1 }
        if (-not $L) { CpFail 44 'No ComfyUI log file found' }
        [Console]::Out.WriteLine($L.FullName); CpTail $L.FullName \#(lines)
        exit 0
        """#
    }

    /// Stops ComfyUI and starts the same command again without a window.
    static let restart = strict + spawn + #"""
    if (-not $CpProc) { CpFail 45 'ComfyUI is not running' }
    if (-not $ROOT) { CpFail 43 'ComfyUI folder not found' }
    $top=$CpProc
    $line=[string]$top.CommandLine; $argv=CpArgs $line
    if (-not $argv.Count) { CpFail 47 'Cannot read the running command' }
    $rest=$line.TrimStart(); $rest=if ($rest.StartsWith('"')) { $rest.Substring($rest.IndexOf('"',1)+1) } else { $rest.Substring($argv[0].Length) }
    $exe=if ([IO.Path]::IsPathRooted($argv[0]) -and (Test-Path -LiteralPath $argv[0])) { $argv[0] } else { $top.ExecutablePath }
    $main=$argv | Where-Object { $_ -match '(^|[\\/])main\.py$' } | Select-Object -First 1
    $folder=$ROOT
    if (-not [IO.Path]::IsPathRooted($main)) {
      $rel=($main -replace '/','\') -replace '^(\.\\)+',''
      $full="$ROOT\main.py"; if ($full.EndsWith("\$rel",'OrdinalIgnoreCase')) { $folder=$full.Substring(0,$full.Length-$rel.Length).TrimEnd('\'); if ($folder -match '^[A-Za-z]:$') { $folder+='\' } }
    }
    cmd.exe /d /c "taskkill /T /F /PID $($top.ProcessId) >nul 2>&1"
    for ($i=0; $i -lt 20 -and (Get-Process -Id $top.ProcessId -ErrorAction SilentlyContinue); $i++) { Start-Sleep -Milliseconds 500 }
    if (Get-Process -Id $top.ProcessId -ErrorAction SilentlyContinue) { CpFail 47 'No permission to stop ComfyUI' }
    Start-Sleep 3
    $again=Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -eq $line } | Select-Object -First 1
    if ($again) { "supervisor $($again.ProcessId)"; exit 0 }
    $keep="$HOME\.comfy-portal"; [void](New-Item -ItemType Directory -Force -Path $keep)
    # Percent signs would be read as variables in a batch file.
    $text="@echo off`r`nchcp 65001 >nul`r`nset PYTHONIOENCODING=utf-8`r`ncd /d `"$($folder -replace '%','%%')`"`r`n`"$($exe -replace '%','%%')`"$($rest -replace '%','%%') > `"%~dp0comfyui.log`" 2>&1 < nul`r`n"
    [IO.File]::WriteAllText("$keep\comfyui.cmd", $text, (New-Object Text.UTF8Encoding $false))
    $P=CpSpawn "cmd.exe /d /c `"`"$keep\comfyui.cmd`"`"" $folder
    Start-Sleep 3
    if (-not (Get-Process -Id $P -ErrorAction SilentlyContinue)) { CpFail 48 ((Get-Content -LiteralPath "$keep\comfyui.log" -Tail 20 -ErrorAction SilentlyContinue) -join "`n") }
    "relaunched $P"
    exit 0
    """#

    // MARK: Files

    static func list(target: String, limit: Int) -> String {
        #"""
        $P=\#(target); if (-not (Test-Path -LiteralPath $P)) { CpFail 53 "No such path: $P" }
        $e=@(Get-ChildItem -LiteralPath $P -Force); [Console]::Out.WriteLine($P); [Console]::Out.WriteLine($e.Count)
        foreach ($f in $e | Select-Object -First \#(limit)) {
          $z=if ($f.PSIsContainer) { '<DIR>' } elseif ($f.Length -ge 1GB) { "$([math]::Round($f.Length/1GB,1))G" } elseif ($f.Length -ge 1MB) { "$([math]::Round($f.Length/1MB,1))M" } else { "$([math]::Ceiling($f.Length/1KB))K" }
          [Console]::Out.WriteLine("$($f.LastWriteTime.ToString('yyyy-MM-dd HH:mm')) $z $($f.Name)")
        }
        exit 0
        """#
    }

    static func read(target: String, offset: Int, limit: Int) -> String {
        #"""
        $P=\#(target); if (-not (Test-Path -LiteralPath $P -PathType Leaf)) { CpFail 53 "No such file: $P" }
        $h=[IO.File]::Open($P,'Open','Read','ReadWrite,Delete'); $o=[Console]::OpenStandardOutput()
        $l=[Text.Encoding]::ASCII.GetBytes("$($h.Length)`n"); $o.Write($l,0,$l.Length)
        [void]$h.Seek(\#(offset),'Begin'); $b=New-Object byte[] \#(limit); $n=$h.Read($b,0,$b.Length); $o.Write($b,0,$n); $o.Flush(); $h.Close()
        exit 0
        """#
    }

    static func write(target: String, bytes: Int, overwrite: Bool) -> String {
        strict + #"""
        $P=\#(target); if (Test-Path -LiteralPath $P -PathType Container) { CpFail 51 "$P is a folder" }
        \#(overwrite ? "" : #"if (Test-Path -LiteralPath $P) { CpFail 51 "Already there: $P. Pass overwrite to replace it." }"#)
        $dir=Split-Path $P; if ($dir) { [void](New-Item -ItemType Directory -Force -Path $dir) }
        $h=[IO.File]::Create("$P.cp-part"); $CpIn.CopyTo($h); $n=$h.Length; $h.Close()
        if ($n -ne \#(bytes)) { Remove-Item -LiteralPath "$P.cp-part" -Force; CpFail 1 'The upload was cut off' }
        Move-Item -LiteralPath "$P.cp-part" -Destination $P -Force; [Console]::Out.WriteLine($P)
        exit 0
        """#
    }

    // MARK: Models and custom nodes

    static func download(url: String, folder: String?, directory: String?, filename: String, tokenName: String?,
                         total: Int?, overwrite: Bool) -> String {
        let target = directory.map { "$DIR=\(path($0))" }
            ?? (requireRoot + "$DIR=Join-Path \"$BASE\\models\" \(quote((folder ?? "").replacingOccurrences(of: "/", with: "\\")))")
        let auth = tokenName.map { "('header = \"Authorization: Bearer '+$env:\($0)+'\"') | " } ?? ""
        let config = tokenName == nil ? "" : "-K - "
        return #"""
        \#(target)
        $URL=\#(quote(url)); $OUT=Join-Path $DIR \#(quote(filename)); $PART="$OUT.part"
        if (-not (Get-Command curl.exe -ErrorAction SilentlyContinue)) { CpFail 49 'curl.exe is not installed' }
        [void](New-Item -ItemType Directory -Force -Path $DIR)
        \#(overwrite ? "" : #"if (Test-Path -LiteralPath $OUT) { "Already there: $OUT"; exit 0 }"#)
        $utf8=New-Object Text.UTF8Encoding $false; [IO.File]::WriteAllText("$env:CP_JOB\file",$PART,$utf8)
        $T='\#(total.map(String.init) ?? "")'
        if (-not $T) { foreach ($l in @(\#(auth)curl.exe \#(config)-sIL --max-time 20 $URL)) { if ($l -match '^content-length:\s*(\d+)') { $T=$Matches[1] } }; if ($T -and [int64]$T -lt 1000000) { $T='' } }
        if ($T) { [IO.File]::WriteAllText("$env:CP_JOB\total",$T,$utf8) }
        "Downloading to $OUT"
        \#(auth)curl.exe \#(config)-fL -sS --retry 8 --retry-delay 3 --retry-connrefused -C - -o $PART $URL; $x=$LASTEXITCODE
        if ($x) { "Download failed (curl $x)"; exit $x }
        $h=[IO.File]::OpenRead($PART); $b=New-Object byte[] 512; $n=$h.Read($b,0,512); $h.Close()
        if ([Text.Encoding]::ASCII.GetString($b,0,$n) -match '<!doctype html|<html') { Remove-Item -LiteralPath $PART -Force; 'The host sent a web page, not the file. It may need a token or accepted terms.'; exit 50 }
        Move-Item -LiteralPath $PART -Destination $OUT -Force; if (-not (Test-Path -LiteralPath $OUT)) { exit 1 }
        [IO.File]::WriteAllText("$env:CP_JOB\file",$OUT,$utf8); "Saved $OUT ($((Get-Item -LiteralPath $OUT).Length) bytes)"; exit 0
        """#
    }

    static let listNodes = #"""
    $git=Get-Command git.exe -ErrorAction SilentlyContinue
    foreach ($d in Get-ChildItem -Directory "$BASE\custom_nodes" -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne '__pycache__' }) {
      $f=@($d.Name,'','','')
      if ($git -and (Test-Path -LiteralPath "$($d.FullName)\.git")) { $s="safe.directory=*"; $f=@($d.Name,(git.exe -c $s -C $d.FullName config --get remote.origin.url),(git.exe -c $s -C $d.FullName log -1 --format=%h),(git.exe -c $s -C $d.FullName log -1 --format=%cs)) }
      [Console]::Out.WriteLine($f -join "`t")
    }
    exit 0
    """#

    private static let nodeTools = #"""
    if (-not (Get-Command git.exe -ErrorAction SilentlyContinue)) { CpFail 49 'git is not installed on this machine' }
    function CpDeps($t) {
      if (Test-Path -LiteralPath "$t\requirements.txt") { Write-Host "Installing requirements of $(Split-Path $t -Leaf)"; & $PY -s -m pip install -r "$t\requirements.txt" | Out-Host; if ($LASTEXITCODE) { return $false } }
      if (Test-Path -LiteralPath "$t\install.py") { Push-Location -LiteralPath $t; & $PY -s install.py | Out-Host; $x=$LASTEXITCODE; Pop-Location; if ($x) { return $false } }
      return $true
    }

    """#

    static func installNode(url: String, name: String, branch: String?) -> String {
        nodeTools + #"""
        $T=Join-Path "$BASE\custom_nodes" \#(quote(name)); if (Test-Path -LiteralPath $T) { "Already installed: $T"; exit 51 }
        git.exe clone --recursive \#(branch.map { "--branch \(quote($0)) " } ?? "")\#(quote(url)) $T; if ($LASTEXITCODE) { exit 1 }
        if (-not (CpDeps $T)) { 'The node was cloned, but its requirements failed to install.'; exit 52 }
        "Installed $T. Restart ComfyUI to load it."; exit 0
        """#
    }

    static func updateNodes(name: String?) -> String {
        let pick = name.map { "Get-Item -LiteralPath (Join-Path \"$BASE\\custom_nodes\" \(quote($0))) -ErrorAction SilentlyContinue" }
            ?? #"Get-ChildItem -Directory "$BASE\custom_nodes""#
        return nodeTools + #"""
        $bad=0; $dirs=@(\#(pick) | Where-Object { Test-Path -LiteralPath "$($_.FullName)\.git" })
        \#(name == nil ? "" : "if (-not $dirs.Count) { 'Not a git checkout'; exit 53 }")
        foreach ($d in $dirs) {
          $t=$d.FullName; $s='safe.directory=*'; $a=git.exe -c $s -C $t rev-parse HEAD; "Updating $($d.Name)"
          git.exe -c $s -C $t pull --ff-only; if ($LASTEXITCODE) { $bad=1; continue }
          if ($a -ne (git.exe -c $s -C $t rev-parse HEAD) -and -not (CpDeps $t)) { $bad=1 }
        }
        exit $bad
        """#
    }

    /// Git marks its object files read-only, which `-Force` handles.
    static func removeNode(name: String) -> String {
        strict + #"""
        $T=Join-Path "$BASE\custom_nodes" \#(quote(name)); if (-not (Test-Path -LiteralPath $T)) { CpFail 53 "Not installed: $T" }
        Remove-Item -LiteralPath $T -Recurse -Force; [Console]::Out.WriteLine($T)
        exit 0
        """#
    }
}
