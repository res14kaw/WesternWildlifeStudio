Option Explicit

Dim shell, files, executable
Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")

executable = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%") & "\Programs\western-wildlife-studio\Western Wildlife Studio.exe"
If Not files.FileExists(executable) Then
    shell.Popup "Install Western Wildlife Studio with its Windows MSI and try again.", 0, "Western Wildlife Studio", 16
    WScript.Quit 1
End If

shell.CurrentDirectory = files.GetParentFolderName(executable)
shell.Run Chr(34) & executable & Chr(34), 0, False
