#!/bin/sh
# Charge les images Docker fournies (aucun téléchargement).
# On décompresse nous-mêmes : `docker load -i` sur un .tar.gz échoue sur certains démons
# (Docker 27 : « numeric field did not have utf-8 text »). L'entrée standard passe partout.
cd "$(dirname "$0")" && gunzip -c images/voxcore-images.tar.gz | docker load && echo "OK : images chargées. Voir LISEZ-MOI.md"
