@echo off
setlocal
pushd "%~dp0" || exit /b 1
echo ComboAuto V11 - quick / known / standard / full - 30 and 80 moves
echo Ctrl+C to stop. Run test.cmd again to resume.
if /i "%~1"=="--oracle" (
  node prototypes\v8\oracle.mjs
) else if /i "%~1"=="--calibrate" (
  node prototypes\v9\calibrate.mjs
) else (
  node prototypes\v11formal\performance.mjs %*
)
set "rc=%errorlevel%"
popd
if not "%rc%"=="0" echo Test stopped. Completed results are preserved.
exit /b %rc%
