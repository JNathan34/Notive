; The NSIS stub itself runs on both architectures. Check the native OS before
; replacing a working app with a payload that Windows cannot start.
!macro NSIS_HOOK_PREINSTALL
  !if "${ARCH}" == "arm64"
    ${IfNot} ${IsNativeARM64}
      MessageBox MB_OK|MB_ICONSTOP "This installer is for Windows on ARM64. On an Intel or AMD 64-bit PC, choose the x64 download." /SD IDOK
      SetErrorLevel 1633
      Quit
    ${EndIf}
  !else if "${ARCH}" == "x64"
    ${If} ${IsNativeIA32}
      MessageBox MB_OK|MB_ICONSTOP "This installer needs 64-bit Windows." /SD IDOK
      SetErrorLevel 1633
      Quit
    ${EndIf}
  !endif
!macroend
