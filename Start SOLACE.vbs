' Launch SOLACE without a console window
Set fso = CreateObject("Scripting.FileSystemObject")
here = fso.GetParentFolderName(WScript.ScriptFullName)
CreateObject("WScript.Shell").Run """" & here & "\node_modules\electron\dist\electron.exe"" """ & here & """", 0, False
