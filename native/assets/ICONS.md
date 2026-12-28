# Desktop icons

The native desktop loads the checked-in subset of [Lucide](https://lucide.dev/)
with Blood's own font renderer. The [license](Lucide-LICENSE) travels with
the font in each build. No font installation or network access is needed.

The original [lucide-static 0.577.0](https://registry.npmjs.org/lucide-static/-/lucide-static-0.577.0.tgz)
archive has SHA-256 `1e5950a3a704ae65ca4b3d6e9b824e1f9f46d464fcecd0b16e61d5ca982d6a6c`.
To update the subset, match the names in `desktop/src/icons.blood` with
`font/codepoints.json` from the release. From the extracted package,
use FontTools 4.60.2 on `font/lucide.ttf` with `pyftsubset`, passing the
comma-separated Unicode values as `--unicodes=U+…,U+…`,
`--no-recalc-timestamp` and `--output-file=/path/to/native/assets/lucide.ttf`.
Regenerate the corresponding Blood match arms if any mappings changed.
