# Selawik, for tests only
Microsoft's open font with the letter widths of Segoe UI, Windows' text. `tools/ui-shot.ts` gives it to the pages of the screen checks on Linux. No copy and no release of APAD holds it (`.github/` is development only), and the portal never uses it.

Source: https://github.com/microsoft/Selawik, release 1.01 (8 December 2015), `Selawik_Release.zip`, unchanged files. Licence: `LICENSE.txt` (SIL Open Font License 1.1) from the same repository at 89362e8.

sha256:
- `Selawik_Release.zip` 3f62c51e05e3b5a1e6241cf92a371f0be2ea1183aa87b30718bbd40832a8d423
- `selawk.woff2` (400) 0f11afe1e85c8fd5d35d33e0142bd140e460a48cf3b42317d0c34e40c2b7118b
- `selawksb.woff2` (600) 83767c05ef6b99e054a20e85ed538223c3d3147fd3bea8c372ca9c46764d8c5b
- `selawkb.woff2` (700) e8e9896309b2b003e2eefca4c51f82d2d3fb693a440cb969dd0650f0d5070012

Measured against Segoe UI (Edge 159 on hosted Windows Server 2022, Chrome 159 on Linux; 15 texts at 11 to 100 px): with the line height `ui-shot.ts` sets (107.9 % and 25.1 %) every height is the same at 14 sizes. Widths: 400 and 700 within 0.7 %, 600 between 1.4 and 2.1 % wider, its digits 4 %. Capitals that Segoe UI moves together (AV, To, Ty) stand apart here: such a text is 4 to 7 % wider.
