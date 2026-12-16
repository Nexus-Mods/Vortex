@echo off
setlocal
title AuraForge - Desktop testing
pushd "%~dp0" || exit /b 1
if /I "%~1"=="--build-only" goto build
if /I "%~1"=="--run-only" goto launch
if /I "%~1"=="--smoke" goto smoke
echo.
echo   AuraForge    /    Desktop testing
echo.
echo   B   Build changes and open AuraForge
echo   R   Run the last build
echo   Q   Quit
echo.
echo   Close the previous test window before building.
choice /c BRQ /n /m "  Choose B, R or Q [B in 8 seconds] " /t 8 /d B
if errorlevel 3 goto done
if errorlevel 2 goto launch
if not errorlevel 1 goto failed
:build
echo [1/3] Building the desktop process...
python -B dev\windows\guard.py main
if errorlevel 1 goto failed
echo [2/3] Building the preload bridge...
python -B dev\windows\guard.py preload
if errorlevel 1 goto failed
echo [3/3] Building the interface. This can take a minute...
python -B dev\windows\guard.py renderer
if errorlevel 1 goto failed
if /I "%~1"=="--build-only" goto done
:launch
echo Opening AuraForge. Keep this console open until you close the app.
python -B dev\windows\guard.py desktop
if errorlevel 1 goto failed
goto done
:smoke
python -B dev\windows\guard.py smoke
if errorlevel 1 goto failed
:done
popd
exit /b 0
:failed
echo.
echo Stopped. No automatic retry. Read the message above.
if "%~1"=="" pause
popd
exit /b 1
