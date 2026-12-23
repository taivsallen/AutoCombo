@echo off
setlocal
pushd "%~dp0" || exit /b 1
node tools\beam_curve.mjs %*
set "rc=%errorlevel%"
popd
exit /b %rc%
