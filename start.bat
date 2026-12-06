@echo off
chcp 65001 >nul
title Xyrce Tech — Редактор электрощитов
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -OpenBrowser
if errorlevel 1 pause
