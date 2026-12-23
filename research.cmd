@echo off
setlocal
pushd "%~dp0" || exit /b 1
echo ComboAuto V11 Research - Ctrl+C to pause, run again to resume
echo Use --plan for the schedule, --status for progress, --new for a separate run.
node prototypes\v11\run.mjs %*
set "rc=%errorlevel%"
popd
if not "%rc%"=="0" echo Stopped. Completed checkpoints are preserved.
exit /b %rc%
