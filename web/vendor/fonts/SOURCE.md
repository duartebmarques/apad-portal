# The portal's typeface: served by APAD itself, never from the network
- `inter-4.1.woff2`: Inter 4.1, https://github.com/rsms/inter/releases/download/v4.1/Inter-4.1.zip (sha256 9883fdd4a49d4fb66bd8177ba6625ef9a64aa45899767dde3d36aa425756b11e), its `web/InterVariable.woff2`. Kept: weights 400 to 700, all optical sizes, Latin and Latin extended; the l with a tail (its variant cv05) is the standard letter. SIL Open Font License 1.1, no reserved name: `LICENSE-inter.txt`.
- `adwaita-mono-bold-51.woff2`: Adwaita Mono Bold of adwaita-fonts 51.0, https://download.gnome.org/sources/adwaita-fonts/51/adwaita-fonts-51.0.tar.xz (sha256 fa104ae2c1b96580d322f563ffe8b2dfca5296b0eca4971efd2d8011405123d2). Kept: letters and digits, for the word APAD and a project's letters. SIL Open Font License 1.1: `LICENSE-adwaita-mono.txt`.

sha256, checked by the selftest:
- f900af9e9ff81d434827adcdfe36029a6cc23de2ec2107648df7b415c46d3a4d inter-4.1.woff2
- 386702910d08251aaff53daed6c1ce3838e1a370a941b5edc15a0d6f9013050e adwaita-mono-bold-51.woff2

Made by `.github/fonts/make.py` (development only) with fontTools 4.69.1 and brotli 1.2.1; the same input gives the same bytes. A changed file gets a new name: browsers keep the old one for a year.
