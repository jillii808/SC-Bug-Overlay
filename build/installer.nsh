; Commented out to remove the legacy overlay check
; !macro customInit
;   InitPluginsDir
;   File /oname=$PLUGINSDIR\close-legacy.ps1 "${BUILD_RESOURCES_DIR}\close-legacy.ps1"
;   nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -File "$PLUGINSDIR\close-legacy.ps1" -CheckOnly'
;   Pop $0
;   Pop $1
;   ${If} $0 == 2
;     IfSilent legacyBlocked
;     MessageBox MB_OKCANCEL|MB_ICONINFORMATION "An older SC Bug Overlay is still running.$\r$\n$\r$\nSave any unfinished report first. Click OK to close that copy and install the updated app." IDOK closeLegacy IDCANCEL legacyCancelled
;     closeLegacy:
;       nsExec::ExecToStack '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -NonInteractive -WindowStyle Hidden -File "$PLUGINSDIR\close-legacy.ps1"'
;       Pop $0
;       Pop $1
;       ${If} $0 != 0
;         Goto legacyBlocked
;       ${EndIf}
;       Goto legacyDone
;     legacyBlocked:
;       IfSilent legacyCancelled
;       MessageBox MB_OK|MB_ICONEXCLAMATION "The older overlay could not be closed. Quit it from its right-click menu, then run this installer again. No application files have been changed."
;     legacyCancelled:
;       SetErrorLevel 1
;       Quit
;     legacyDone:
;   ${ElseIf} $0 != 0
;     IfSilent legacyCheckFailed
;     MessageBox MB_OK|MB_ICONEXCLAMATION "Setup could not check whether the older overlay is running. Please quit SC Bug Overlay and try again."
;     legacyCheckFailed:
;       SetErrorLevel 1
;       Quit
;   ${EndIf}
; !macroend
