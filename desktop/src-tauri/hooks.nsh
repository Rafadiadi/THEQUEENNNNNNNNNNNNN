; Crescendo was called Pion before 2.0. An update from it installs into a new
; folder, so the old program is removed and its shortcuts are replaced. Games and
; settings belong to the app identifier, which did not change; a silent uninstall
; leaves them alone.
!ifndef OLDNAME
  !define OLDNAME "Pion"
!endif

!macro NSIS_HOOK_POSTINSTALL
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${OLDNAME}" "UninstallString"
  ${If} $R0 != ""
    StrCpy $R0 $R0 -1 1
    ${GetParent} $R0 $R1
    ${If} ${FileExists} "$R0"
    ${AndIf} $R1 != $INSTDIR
      StrCpy $R2 0
      ${If} ${FileExists} "$DESKTOP\${OLDNAME}.lnk"
        StrCpy $R2 1
      ${EndIf}
      ExecWait '"$R0" /S _?=$R1' $R3
      ${If} $R3 = 0
        Delete "$R0"
        RMDir "$R1"
        DeleteRegKey HKCU "Software\rafadiadi\${OLDNAME}"
        CreateShortcut "$SMPROGRAMS\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
        !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\${PRODUCTNAME}.lnk"
        ${If} $R2 = 1
          CreateShortcut "$DESKTOP\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
          !insertmacro SetLnkAppUserModelId "$DESKTOP\${PRODUCTNAME}.lnk"
        ${EndIf}
      ${EndIf}
    ${EndIf}
  ${EndIf}
!macroend
