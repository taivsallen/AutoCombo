@echo off
setlocal
pushd "%~dp0" || exit /b 1
node tools\node_curve.mjs %*
set "rc=%errorlevel%"
popd
exit /b %rc%
