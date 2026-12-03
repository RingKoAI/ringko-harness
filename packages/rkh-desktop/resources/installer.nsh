; RingKo uninstaller extras.
;
; Adds an opt-in page to the assistant uninstaller: application files are always
; removed, while local data is deleted only when the user ticks the box. Silent
; uninstalls (updates, unattended removals) never delete data.

!include "nsDialogs.nsh"
!include "LogicLib.nsh"

; The installer pass never runs these pages, so the variables exist only in the
; uninstaller build; declaring them unconditionally would warn 6001 there.
!ifdef BUILD_UNINSTALLER
  Var RingkoDeleteUserData
  Var RingkoDeleteUserDataCheckBox
  Var RingkoPageTitle
  Var RingkoPageSubtitle
  Var RingkoPageBody
  Var RingkoPagePaths
  Var RingkoPageCheckbox
!endif

; The functions are defined from inside the page macro so that MUI helpers are
; available: this include is processed before MUI2 is pulled in by the template.
!macro RINGKO_UN_DATA_PAGE
  Function un.ringkoDeleteDataPageCreate
    ; The installer is multi-language; keep this page in the same language the
    ; user sees everywhere else, with English as the fallback.
    StrCpy $RingkoPageTitle "Local data"
    StrCpy $RingkoPageSubtitle "Choose whether to keep your RingKo data."
    StrCpy $RingkoPageBody "The RingKo application is removed from this PC. Local data stays by default so a later reinstall can continue where you left off:"
    StrCpy $RingkoPagePaths "$APPDATA\RingKo holds desktop settings, logs and caches. $PROFILE\.ringko holds sessions, provider credentials and plugins."
    StrCpy $RingkoPageCheckbox "Also delete local RingKo data (settings, sessions, credentials and plugins)"

    ${If} $LANGUAGE == 2052
      StrCpy $RingkoPageTitle "本地数据"
      StrCpy $RingkoPageSubtitle "选择是否保留本机上的 RingKo 数据。"
      StrCpy $RingkoPageBody "卸载会从本机移除 RingKo 程序。默认保留本地数据，以后重新安装可以继续使用："
      StrCpy $RingkoPagePaths "$APPDATA\RingKo 保存桌面设置、日志与缓存；$PROFILE\.ringko 保存会话、供应商凭据与插件。"
      StrCpy $RingkoPageCheckbox "同时删除本地 RingKo 数据（设置、会话、凭据与插件）"
    ${ElseIf} $LANGUAGE == 1028
      StrCpy $RingkoPageTitle "本機資料"
      StrCpy $RingkoPageSubtitle "選擇是否保留本機上的 RingKo 資料。"
      StrCpy $RingkoPageBody "解除安裝會從本機移除 RingKo 程式。預設保留本機資料，日後重新安裝可以繼續使用："
      StrCpy $RingkoPagePaths "$APPDATA\RingKo 儲存桌面設定、日誌與快取；$PROFILE\.ringko 儲存工作階段、供應商憑證與外掛。"
      StrCpy $RingkoPageCheckbox "同時刪除本機 RingKo 資料（設定、工作階段、憑證與外掛）"
    ${EndIf}

    !insertmacro MUI_HEADER_TEXT "$RingkoPageTitle" "$RingkoPageSubtitle"

    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}

    ${NSD_CreateLabel} 0 0 100% 28u "$RingkoPageBody"
    Pop $0
    ${NSD_CreateLabel} 0 30u 100% 28u "$RingkoPagePaths"
    Pop $0

    ${NSD_CreateCheckBox} 0 62u 100% 24u "$RingkoPageCheckbox"
    Pop $RingkoDeleteUserDataCheckBox
    ${NSD_SetState} $RingkoDeleteUserDataCheckBox ${BST_UNCHECKED}

    nsDialogs::Show
  FunctionEnd

  Function un.ringkoDeleteDataPageLeave
    ${NSD_GetState} $RingkoDeleteUserDataCheckBox $RingkoDeleteUserData
  FunctionEnd
!macroend

!macro customUnWelcomePage
  !insertmacro RINGKO_UN_DATA_PAGE
  !insertmacro MUI_UNPAGE_WELCOME
  UninstPage custom un.ringkoDeleteDataPageCreate un.ringkoDeleteDataPageLeave
!macroend

!macro customUnInstall
  ; Unattended removal can request deletion with --delete-app-data (the same
  ; flag electron-builder's own uninstaller understands). Updates run silently
  ; and keep data; the page sets the variable when a person runs the uninstaller.
  ${GetParameters} $R0
  ${GetOptions} $R0 "--delete-app-data" $R1
  ${If} ${Errors}
    ${If} ${Silent}
      StrCpy $RingkoDeleteUserData ${BST_UNCHECKED}
    ${EndIf}
  ${Else}
    StrCpy $RingkoDeleteUserData ${BST_CHECKED}
  ${EndIf}

  ${If} $RingkoDeleteUserData == ${BST_CHECKED}
    DetailPrint "Deleting local RingKo data"
    RMDir /r "$APPDATA\RingKo"
    RMDir /r "$PROFILE\.ringko"
  ${EndIf}
!macroend