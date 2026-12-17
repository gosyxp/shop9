Unicode true
!include "MUI2.nsh"

!ifndef PACKAGE_ROOT
  !error "Defina PACKAGE_ROOT com o pacote portátil verificado."
!endif
!ifndef OUTPUT_EXE
  !error "Defina OUTPUT_EXE."
!endif

Name "TR Control Server Alpha 0.1.0"
OutFile "${OUTPUT_EXE}"
InstallDir "$PROGRAMFILES64\TR Design\TR Control\Server"
RequestExecutionLevel admin
SetCompressor /SOLID lzma
ShowInstDetails show
Var ProgramDataRoot

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "PortugueseBR"

Section "Servidor local" SecServer
  ReadEnvStr $ProgramDataRoot "ProgramData"
  StrCmp $ProgramDataRoot "" 0 +2
    Abort "ProgramData não encontrado."
  ; Use a dedicated folder. Never merge with an existing installation or user folder.
  IfFileExists "$INSTDIR\*.*" 0 +2
    Abort "Escolha uma nova pasta exclusiva para o servidor. A pasta escolhida já existe."
  IfFileExists "$ProgramDataRoot\TR Design\TR Control\Server\*.*" 0 +2
    Abort "Diretório de dados já existe. Instalação anterior preservada."
  SetOutPath "$INSTDIR"
  File /r "${PACKAGE_ROOT}\*"

provision:
  DetailPrint "Configurando PostgreSQL local e credenciais iniciais..."
  ClearErrors
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\app\scripts\setup-server-first-run.ps1" -PackageRoot "$INSTDIR" -DataRoot "$ProgramDataRoot\TR Design\TR Control\Server" -ProvisionOnly' $0
  IfErrors provision_failed
  StrCmp $0 0 provisioned
provision_failed:
  MessageBox MB_RETRYCANCEL|MB_ICONSTOP "Não foi possível preparar o servidor. Corrija o erro e tente novamente. Cancelar preserva os dados e remove somente os arquivos originais do pacote." IDRETRY provision
  SetOutPath "$TEMP"
  ClearErrors
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\app\scripts\remove-server-files.ps1" -PackageRoot "$INSTDIR" -AbortedDataRoot "$ProgramDataRoot\TR Design\TR Control\Server"' $0
  IfErrors cleanup_failed
  StrCmp $0 0 0 cleanup_failed
  RMDir "$INSTDIR"
  Abort "Instalação cancelada. Dados de preparação preservados."
cleanup_failed:
  Abort "Remoção interrompida. Confira os dados e serviços antes de tentar novamente."

provisioned:
  ; A failed service start must still leave a supported recovery and uninstall path.
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\TRControlServerAlpha" "DisplayName" "TR Control Server Alpha 0.1.0"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\TRControlServerAlpha" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\TRControlServerAlpha" "InstallLocation" "$INSTDIR"
start_services:
  ClearErrors
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\app\scripts\complete-server-install.ps1" -PackageRoot "$INSTDIR" -InstanceRoot "$ProgramDataRoot\TR Design\TR Control\Server"' $0
  IfErrors services_failed
  StrCmp $0 0 services_ready
services_failed:
  MessageBox MB_RETRYCANCEL|MB_ICONSTOP "Dados preparados. Corrija a falha dos serviços e tente novamente. Ao cancelar, os dados e o desinstalador ficam disponíveis. Consulte app\docs\operacao-windows.md." IDRETRY start_services
  Abort "Instalação incompleta. Instância preservada."
services_ready:
  CreateDirectory "$SMPROGRAMS\TR Control"
  CreateShortCut "$SMPROGRAMS\TR Control\TR Control Gestão.lnk" "$WINDIR\explorer.exe" "http://127.0.0.1:3107/login"
  CreateShortCut "$SMPROGRAMS\TR Control\TR Control PDV.lnk" "$WINDIR\explorer.exe" "http://127.0.0.1:3107/pdv"
  CreateShortCut "$SMPROGRAMS\TR Control\TR Control Server Manager.lnk" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" '-NoProfile -File "$INSTDIR\app\scripts\server-manager.ps1" -InstanceRoot "$ProgramDataRoot\TR Design\TR Control\Server" -AppRoot "$INSTDIR\app" -HttpPort 3107'
SectionEnd

Section "Uninstall"
  ReadEnvStr $ProgramDataRoot "ProgramData"
  StrCmp $ProgramDataRoot "" 0 +2
    Abort "ProgramData não encontrado."
  IfFileExists "$ProgramDataRoot\TR Design\TR Control\Server\instance.json" +2 0
    Abort "Instância não encontrada; remoção interrompida para preservar serviços e dados."
  ClearErrors
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\app\scripts\service-windows.ps1" -Action uninstall -InstanceRoot "$ProgramDataRoot\TR Design\TR Control\Server" -PackageRoot "$INSTDIR"' $0
  IfErrors 0 +2
    Abort "Não foi possível iniciar o controle de serviços."
  StrCmp $0 0 +3
    MessageBox MB_ICONSTOP "Serviços não foram removidos (código $0). Arquivos e dados preservados."
    Abort "Desinstalação interrompida."
  SetOutPath "$TEMP"
  ClearErrors
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\app\scripts\remove-server-files.ps1" -PackageRoot "$INSTDIR"' $0
  IfErrors 0 +2
    Abort "Não foi possível iniciar a remoção seletiva."
  StrCmp $0 0 +3
    MessageBox MB_ICONSTOP "A remoção seletiva não foi concluída. Os arquivos restantes foram preservados."
    Abort "Desinstalação incompleta."
  Delete "$SMPROGRAMS\TR Control\TR Control Gestão.lnk"
  Delete "$SMPROGRAMS\TR Control\TR Control PDV.lnk"
  Delete "$SMPROGRAMS\TR Control\TR Control Server Manager.lnk"
  RMDir "$SMPROGRAMS\TR Control"
  DeleteRegKey HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\TRControlServerAlpha"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
  DetailPrint "Dados, backups, arquivos alterados e arquivos externos ao pacote foram preservados."
SectionEnd
