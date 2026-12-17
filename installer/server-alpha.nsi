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

  DetailPrint "Configurando PostgreSQL local e credenciais iniciais..."
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\app\scripts\setup-server-first-run.ps1" -PackageRoot "$INSTDIR" -DataRoot "$ProgramDataRoot\TR Design\TR Control\Server"' $0
  StrCmp $0 0 +3
    MessageBox MB_ICONSTOP "Configuração inicial falhou (código $0). Arquivos e dados foram preservados para diagnóstico."
    Abort "Configuração incompleta."

  CreateDirectory "$SMPROGRAMS\TR Control"
  CreateShortCut "$SMPROGRAMS\TR Control\TR Control Gestão.lnk" "$WINDIR\explorer.exe" "http://127.0.0.1:3107/login"
  CreateShortCut "$SMPROGRAMS\TR Control\TR Control PDV.lnk" "$WINDIR\explorer.exe" "http://127.0.0.1:3107/pdv"
  CreateShortCut "$SMPROGRAMS\TR Control\TR Control Server Manager.lnk" "$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" '-NoProfile -File "$INSTDIR\app\scripts\server-manager.ps1" -InstanceRoot "$ProgramDataRoot\TR Design\TR Control\Server" -AppRoot "$INSTDIR\app" -HttpPort 3107'
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\TRControlServerAlpha" "DisplayName" "TR Control Server Alpha 0.1.0"
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\TRControlServerAlpha" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\TRControlServerAlpha" "InstallLocation" "$INSTDIR"
SectionEnd

Section "Uninstall"
  ReadEnvStr $ProgramDataRoot "ProgramData"
  StrCmp $ProgramDataRoot "" 0 +2
    Abort "ProgramData não encontrado."
  IfFileExists "$ProgramDataRoot\TR Design\TR Control\Server\instance.json" +2 0
    Abort "Instância não encontrada; remoção interrompida para preservar serviços e dados."
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\app\scripts\service-windows.ps1" -Action uninstall -InstanceRoot "$ProgramDataRoot\TR Design\TR Control\Server" -PackageRoot "$INSTDIR"' $0
  StrCmp $0 0 +3
    MessageBox MB_ICONSTOP "Serviços não foram removidos (código $0). Arquivos e dados preservados."
    Abort "Desinstalação interrompida."
  SetOutPath "$TEMP"
  ExecWait '"$SYSDIR\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -ExecutionPolicy Bypass -File "$INSTDIR\app\scripts\remove-server-files.ps1" -PackageRoot "$INSTDIR"' $0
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
