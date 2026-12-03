#!/bin/sh
# Charge les images Docker fournies (aucun téléchargement).
cd "$(dirname "$0")" && gunzip -c images/voxcore-images.tar.gz | docker load && echo "OK : images chargées. Voir LISEZ-MOI.md"
