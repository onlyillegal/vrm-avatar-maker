# Built-In CC0 Anatomical Base Meshes

This directory holds the built-in anatomical base presets (`bases.json`) layered directly on top of the repository's bundled CC0 MakeHuman / MPFB2 human base mesh (`../base.bin.gz`, `../macros.bin.gz`, `../macros-more.bin.gz`, `../skin.bin.gz`, and `../rig.json`).

- **Zero manual import required:** Selecting **Female Base**, **Male Base**, **Athletic F**, or **Athletic M** inside the **Body & Anatomy** tab switches the full CC0 base mesh with clothing removed and procedural anatomical attachments configured.
- **Procedural extensions:** Regional body morphs and vertex-weighted anatomical attachments (bound to `pelvis`, `spine_01`, `spine_02`, `spine_03`, `thigh_l`, and `thigh_r`) are generated at runtime by `web/lib/anatomy.js` and share the character's main `MeshStandardMaterial` skin shader and UVs.
- **Offline ready:** Everything runs locally inside Android WebView and desktop browsers with no remote asset downloads.
