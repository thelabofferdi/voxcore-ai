@echo off
cd /d "%~dp0"
docker load -i images\voxcore-images.tar.gz
if errorlevel 1 (
  echo Chargement direct impossible : decompression puis chargement...
  tar -xOf images\voxcore-images.tar.gz | docker load
)
echo OK : images chargees. Voir LISEZ-MOI.md
pause
