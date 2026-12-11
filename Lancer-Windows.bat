@echo off
rem Premiere utilisation : installe l'outil et cree le raccourci "NovaTranscription".
rem Ensuite : utilisez le raccourci (pas de fenetre noire).
rem Depannage : "Lancer-Windows.bat console" lance l'outil avec la console visible.
chcp 65001 >nul
cd /d "%~dp0"
set "VENV=.venv-windows"

if exist "%VENV%\.installe" goto run

set "PY="
where py >nul 2>nul && set "PY=py -3"
if not defined PY where python >nul 2>nul && set "PY=python"
if not defined PY goto nopython

echo Premiere installation : quelques minutes, une seule fois...
if exist "%VENV%" rmdir /s /q "%VENV%"
%PY% -m venv "%VENV%" || goto nopython
"%VENV%\Scripts\python.exe" -m pip install --upgrade pip || goto err
"%VENV%\Scripts\python.exe" -m pip install -r requirements.txt || goto err
echo ok> "%VENV%\.installe"
set "PREMIERE=1"

:run
if /i "%~1"=="console" (
  "%VENV%\Scripts\python.exe" server.py
  pause
  exit /b 0
)

rem (Re)cree les raccourcis sur le bureau et dans ce dossier.
set "DOSSIER=%CD%"
powershell -NoProfile -ExecutionPolicy Bypass -Command "$d=$env:DOSSIER; $w=New-Object -ComObject WScript.Shell; foreach($p in @([Environment]::GetFolderPath('Desktop'), $d)){ Remove-Item -ErrorAction SilentlyContinue (Join-Path $p 'Transcription Audio.lnk'); $s=$w.CreateShortcut((Join-Path $p 'NovaTranscription.lnk')); $s.TargetPath=(Join-Path $d '.venv-windows\Scripts\pythonw.exe'); $s.Arguments='server.py --arriere-plan'; $s.WorkingDirectory=$d; $s.IconLocation=(Join-Path $d 'static\novatranscription.ico'); $s.Description='NovaTranscription - Afrik Novatech'; $s.Save() }"

start "" "%VENV%\Scripts\pythonw.exe" server.py --arriere-plan

if defined PREMIERE (
  echo.
  echo Installation terminee. Un raccourci "NovaTranscription" est sur le bureau :
  echo utilisez-le les prochaines fois. La page va s'ouvrir dans le navigateur.
  timeout /t 8
)
exit /b 0

:nopython
echo.
echo Python est introuvable sur cet ordinateur.
echo 1. Installez-le depuis https://www.python.org/downloads/
echo 2. IMPORTANT : cochez la case "Add python.exe to PATH" pendant l'installation.
echo 3. Relancez ce fichier.
pause
exit /b 1

:err
echo.
echo L'installation a echoue - voir les messages ci-dessus.
echo Verifiez la connexion Internet puis relancez ce fichier.
pause
exit /b 1
