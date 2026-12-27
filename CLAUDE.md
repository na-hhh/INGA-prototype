# INGA — consignes pour Claude

- Léandre écrit en français : répondre en français.
- AVANT TOUT : lire `SUITE.md` (en haut : « REPRISE SUR LE PC NIXOS », puis
  les sessions, de la plus récente à la plus ancienne). C'est la mémoire du
  projet entre le Mac et le PC NixOS.
- Branche de travail : `inga-lele-dev`. Sauvegarder souvent (commit + push
  sur `inga-lele-dev`). Ne pas versionner `package-lock.json`.
- `main` = le site public inga-proto.art : n'y pousser
  (`git push origin HEAD:main`) qu'avec l'accord explicite de Léandre.
- Tenir `SUITE.md` à jour à la fin de chaque session (ce qui a été fait, ce
  qui reste, où sont les réglages).
- Lancer : `npm run dev -- --port 5180` (prototype) ; tests : `node --test tests/`.
