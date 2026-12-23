' Double-click this on Windows to start APAD and open it in your browser - no console window (R11).
' Finds Bun (runtime\bun.exe, PATH, %USERPROFILE%\.bun\bin); without it, tools\bootstrap-bun.ps1 offers the
' download; then server\cli.ts "open" does the rest (every message is a dialog).
Option Explicit
Dim fso, sh, dir, bun, rc
Set fso = CreateObject("Scripting.FileSystemObject")
Set sh = CreateObject("WScript.Shell")
dir = fso.GetParentFolderName(WScript.ScriptFullName)

Function Q(s)
  Q = Chr(34) & s & Chr(34)
End Function

Function FindBun()
  Dim p, parts, i
  FindBun = ""
  If fso.FileExists(dir & "\runtime\bun.exe") Then FindBun = dir & "\runtime\bun.exe" : Exit Function
  parts = Split(sh.ExpandEnvironmentStrings("%PATH%"), ";")
  For i = 0 To UBound(parts)
    p = Trim(parts(i))
    If p <> "" Then
      If fso.FileExists(fso.BuildPath(p, "bun.exe")) Then FindBun = fso.BuildPath(p, "bun.exe") : Exit Function
    End If
  Next
  p = sh.ExpandEnvironmentStrings("%USERPROFILE%") & "\.bun\bin\bun.exe"
  If fso.FileExists(p) Then FindBun = p
End Function

' Say it now, before Bun loads APAD's files (that takes seconds on a slow USB stick); same texts as the server's dialogs
Sub Tell(kind, title, text, secs)
  Dim gl, f
  gl = sh.ExpandEnvironmentStrings("%APAD_GUI_LOG%")
  If gl <> "%APAD_GUI_LOG%" Then
    Set f = fso.OpenTextFile(gl, 8, True, 0) : f.WriteLine kind & " " & title & ": " & text : f.Close
  ElseIf kind = "error" Then
    MsgBox text, vbOKOnly + vbCritical, title
  Else
    sh.Popup text, secs, title, vbInformation
  End If
End Sub

' A folder APAD cannot save in (a read-only drive, a folder opened inside a zip); text = layout.ts CANNOT_SAVE
Function CanWrite()
  Dim t, p
  t = dir : If fso.FolderExists(dir & "\PERSONAL") Then t = dir & "\PERSONAL"
  p = t & "\.apad-write-check-" & CStr(Int(Rnd() * 1000000000))
  On Error Resume Next
  fso.CreateTextFile(p, True).Close
  CanWrite = (Err.Number = 0)
  fso.DeleteFile p, True
  Err.Clear
  On Error GoTo 0
End Function

' Another double-click of this folder is still starting APAD: say so instead of starting it once more. One that has given
' up and only shows its message starts nothing any more: server\cli.ts writes its process number into the file `told`
Function AlreadyStarting()
  Dim procs, p, c, key, told
  AlreadyStarting = False
  key = LCase(dir & "\server\cli.ts")
  told = ""
  On Error Resume Next
  told = Trim(fso.OpenTextFile(dir & "\PERSONAL\launch\told", 1).ReadAll)
  Err.Clear
  Set procs = GetObject("winmgmts:\\.\root\cimv2").ExecQuery("SELECT ProcessId, CommandLine FROM Win32_Process WHERE Name = 'bun.exe'")
  If Err.Number <> 0 Then Exit Function
  For Each p In procs
    c = LCase(p.CommandLine & "")
    If CStr(p.ProcessId) <> told And InStr(c, key) > 0 And (InStr(c, "cli.ts"" open") > 0 Or InStr(c, "cli.ts open") > 0) Then AlreadyStarting = True : Exit Function
  Next
End Function

Randomize
If Not CanWrite() Then
  Tell "error", "APAD cannot start", "APAD cannot save your files here: its PERSONAL folder cannot be written (a read-only drive?). Copy the APAD folder to a place where you can save files, then double-click APAD there.", 0
  WScript.Quit 1
End If
If AlreadyStarting() Then
  Tell "info", "APAD is starting", "APAD is already starting. Your browser opens by itself when APAD is ready; there is no need to click again.", 8
  WScript.Quit 0
End If

bun = FindBun()
If bun = "" Then
  rc = sh.Run("powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -WindowStyle Hidden -File " & Q(dir & "\tools\bootstrap-bun.ps1"), 0, True)
  If rc <> 0 Then WScript.Quit 1
  bun = dir & "\runtime\bun.exe"
End If
rc = sh.Run(Q(bun) & " " & Q(dir & "\server\cli.ts") & " open", 0, CBool(WScript.Arguments.Count > 0))
WScript.Quit rc
