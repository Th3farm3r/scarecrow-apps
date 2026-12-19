; Removing the wallet also removes its start with the computer, and the mark
; Task Manager may have left beside it.
;
; An update keeps both. It runs the old uninstaller with /UPDATE, or, when a
; newer installer offers to remove the old version first, in place in the
; program's folder. Removed by hand, from Settings or the Start menu, the
; uninstaller runs from a copy of itself in the temporary folder.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
  ${AndIf} $EXEDIR != $INSTDIR
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Scarecrow"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Scarecrow"
  ${EndIf}
!macroend
