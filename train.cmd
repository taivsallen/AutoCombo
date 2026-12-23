@echo off
setlocal
pushd "%~dp0" || exit /b 1
set "PYTHONUTF8=1"
set "OMP_NUM_THREADS=4"
set "MKL_NUM_THREADS=4"
set "COMBO_ENGINE=v11formal"
echo ComboAuto V11 - R132 / Research counterfactuals / spatial GPU training
echo Ctrl+C to stop. Use train.cmd --once for one round or --status for results.
py -3.9 -u prototypes\v11formal\train.py %*
set "rc=%errorlevel%"
popd
if not "%rc%"=="0" echo Training stopped with exit code %rc%. Check the error above.
exit /b %rc%
