# 🧭 Carnet Cistique (`cistik`)

Application web statique (compatible **GitHub Pages** et anciens ordinateurs **Windows 10**) permettant de :
1. **Synchroniser automatiquement les Cartocistes** (`cartos.cistes.net`) sur les **35 zones suivies + `zz-non localisées`** ainsi que les **97 départements français** (~169 000 cistes).
2. **Conserver 100 % du contrôle sur le fichier Excel** :
   - Le fichier `.xls` / `.xlsx` de l'utilisatrice reste **strictement local dans son navigateur** (`IndexedDB`, jamais envoyé sur Internet ni stocké sur GitHub).
   - Elle peut importer une nouvelle version modifiée dans Excel à tout moment (*aller-retour sans perte*).
   - L'export en 1 clic génère le nouveau classeur (`v28.xlsx`, `v29.xlsx`…) en **conservant les 40 onglets dans l'ordre exact**, ses identifiants personnalisés (`1` à `91`), ses formules `RECHERCHEV` / `VLOOKUP` vivantes, l'onglet `Toutes les loc` trié, `pour imprimer` trié et le journal dans `mode d'emploi`.
3. **Explorer & s'amuser** :
   - **🏠 Mon Classeur & Nouveautés** : différentiel depuis le dernier Excel chargé (*nouvelles cistes*, *opportunités Prem's jamais trouvées*, *changements de statut*, *ajout/modification rapide des trouvailles et commentaires*).
   - **🗺️ Ma Carte & Sorties** : carte interactive des ~5 500 cistes trouvées + progression par zone Cartociste.
   - **🔥 France : Densité & Pulse Temporel (2002 → aujourd'hui)** : carte choroplèthe nationale et animation *Timelapse* montrant l'éclosion des cistes trimestre par trimestre à travers les 97 départements et 853 sous-zones (plus une zone rougit, plus de nouvelles cistes viennent d'y apparaître), avec superposition optionnelle de ses propres trouvailles.
   - **✨ Mode Rétrospective ("Notre Odyssée Cistique")** : bilan global ou année par année, record en une journée, film chronologique animé sur la carte, saisonnalité, cacheurs fétiches, communes les plus explorées et cistes millésimées.
   - **🧭 Explorateur & Panier de Sortie** : recherche instantanée dans les 13 500+ cistes suivies et fiche de terrain imprimable (`🖨️`).

---

## 🚀 Utilisation en local

```bash
# Installer les dépendances
npm install

# (Optionnel) Rafraîchir les données depuis cartos.cistes.net
npm run sync

# Lancer l'application en développement
npm run dev
```

*(Note : `*.xls` et `*.xlsx` sont ignorés dans `.gitignore` afin qu'aucun fichier personnel ne soit commité par erreur.)*

---

## 🌐 Déploiement sur GitHub Pages (Mises à jour automatiques)

1. Créez un dépôt GitHub et poussez ce dossier sur la branche `main`.
2. Dans GitHub, ouvrez **Settings → Pages** et choisissez **Source : GitHub Actions**.
3. Le workflow [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml) :
   - S'exécute automatiquement à chaque `git push`,
   - Rafraîchit automatiquement les Cartocistes **deux fois par mois (le 1er et le 15 à 04h15 UTC)**,
   - Peut aussi être lancé manuellement en 1 clic via l'onglet **Actions → Sync Cartocistes & Deploy to GitHub Pages → Run workflow**.

---

## 🗺️ Ajouter une nouvelle zone Cartociste plus tard

La correspondance entre ses numéros d'onglets personnalisés (`1` à `91`) et `(idRegion, codeZone)` sur `cartos.cistes.net` se trouve dans [`scripts/zones_config.json`](scripts/zones_config.json). Il suffit d'y ajouter une ligne et de relancer `npm run sync`.
