@echo off
rem Records dpm.lol's API calls in a SEPARATE Brave profile (your normal Brave is not touched).
rem 1. A Brave window opens on dpm.lol.  2. Sign in to DPM by hand (premium account).
rem 3. Open https://dpm.lol/app/dashboard and click through Dashboard, Lens, Spectate, Collection, Overlays,
rem    plus your own profile page and its Lens tab.  4. Close the window. The recording stays in captures\.
cd /d "%~dp0..\.."
node tools\re\capture.mjs
echo.
echo Done. Tell Hermes "DPM capture is done" and it reads captures\ from here.
pause
