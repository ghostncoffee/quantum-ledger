# Added to electron-builder's Windows installer.
#
# After the app is removed, the uninstaller asks whether to delete the user's data as well. Only
# this page can delete it, and a silent uninstaller shows no pages. That matters because every
# update runs the old version's uninstaller silently. The checks below are there in case that changes.

!macro customUninstallPage
  Var DeleteDataBox

  UninstPage custom un.deleteDataShow un.deleteDataLeave

  Function un.deleteDataShow
    ${if} ${Silent}
    ${orIf} ${isUpdated}
      Abort
    ${endif}

    # Electron keeps data per user, also when the app is installed for everyone.
    SetShellVarContext current
    ${ifNot} ${FileExists} "$APPDATA\${PRODUCT_NAME}\*.*"
      Abort
    ${endif}

    !insertmacro MUI_HEADER_TEXT "Your data" "${PRODUCT_NAME} is removed. Your data is still on this computer."
    nsDialogs::Create 1018
    Pop $0
    ${NSD_CreateLabel} 0 0 100% 20u "Keep your data if you may install ${PRODUCT_NAME} again. It is in this folder:"
    Pop $0
    ${NSD_CreateLabel} 0 20u 100% 18u "$APPDATA\${PRODUCT_NAME}"
    Pop $0
    ${NSD_CreateCheckbox} 0 42u 100% 12u "&Delete all my data. This can't be undone"
    Pop $DeleteDataBox
    ${NSD_CreateLabel} 12u 58u -12u 34u "Deletes everything in that folder: runs, accounting, ships, blueprints, settings, the copies the app made by itself, and any backup you saved there."
    Pop $0
    ${NSD_CreateLabel} 0 98u 100% 26u "Star Citizen's own files and backups in other folders stay. So does what was already sent to your org's server, which an officer of your org can delete."
    Pop $0

    # The app is already gone, so there is nothing to go back to or cancel.
    GetDlgItem $0 $HWNDPARENT 3
    EnableWindow $0 0
    nsDialogs::Show
  FunctionEnd

  Function un.deleteDataLeave
    ${NSD_GetState} $DeleteDataBox $0
    ${if} $0 != ${BST_CHECKED}
      Return
    ${endif}

    SetShellVarContext current
    retry:
    ClearErrors
    RMDir /r "$APPDATA\${PRODUCT_NAME}"
    # The installer keeps a copy of itself here.
    RMDir /r "$LOCALAPPDATA\${APP_PACKAGE_NAME}-updater"
    ${if} ${FileExists} "$APPDATA\${PRODUCT_NAME}\*.*"
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Some files are in use, so they could not be deleted. Close the portable version of ${PRODUCT_NAME} if it is open, then try again.$\r$\n$\r$\n$APPDATA\${PRODUCT_NAME}" IDRETRY retry
      # Stays on this page, where the tick can be removed to finish without deleting the rest.
      Abort
    ${endif}
  FunctionEnd
!macroend
