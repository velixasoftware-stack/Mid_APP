@echo off
title Velixa LIMS - Analyzer Simulator (SIM01)
cd /d "%~dp0"
echo Analyzer simulator - sends results for collected samples to LIMS (local copy).
echo Leave the barcode empty to run every pending order.
echo.
set /p BC=Barcode (scan or type, Enter for all pending): 
node tools\analyzer-simulator.js %BC%
echo.
pause
