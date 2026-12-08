# A frissítés figyelőjének képfájla — ld. docker/frissito.sh fejlécét.
#
# A scriptet SZÁNDÉKOSAN nem égetjük bele: a csatolt repo-mappából indul, tehát
# egy frissítés után a figyelő újraindulva már a saját új változatát futtatja.
# Így ezt a képfájlt a beüzemelés után soha nem kell újraépíteni.
#
# A csomagok viszont a képfájlba kellenek: egy `apk add` az entrypointban azt
# jelentené, hogy áramkimaradás után a konténer csak működő internettel indul el.
#
# A `docker compose` és a `docker buildx` NEM kell külön: a hivatalos
# `docker:29-cli` a /usr/local/libexec/docker/cli-plugins alá maga hozza
# (ellenőrizve: docker-library/docker 29/cli/Dockerfile — compose v5.8.1). Az
# alpine `docker-cli-compose` csomagja egy MÁSODIK docker-klienst húzna be.
#
# A `bash` azért kell, mert a `frissites.sh` bashre íródott (a fejléce
# `#!/usr/bin/env bash`, és `set -o pipefail`-t használ) — az Unraid gazdagépen
# így fut. A busybox ash ismeri ugyan a pipefailt, de a script szerződése a bash,
# nem a kompatibilitás szerencséje.
FROM docker:29-cli

RUN apk add --no-cache git openssh-client bash

ENTRYPOINT ["/repo/docker/frissito.sh"]
