# Text and code fonts

Point Text also draws arrows, mathematical operators and box drawing characters from Noto Sans Mono when the main faces omit them. This keeps symbols like → visible in a draft next to emoji and regular prose.

Linux packages include Point Text and Point Mono. These are derived from the [Google Fonts source tree](https://github.com/google/fonts/tree/d50d12f162efc7bde4ce60f64b03949c56c9f317/ofl) at commit `d50d12f162efc7bde4ce60f64b03949c56c9f317`.

Point Text combines Noto Sans and monochrome Noto Emoji. Point Mono combines Noto Sans Mono, the Devanagari face and monochrome Noto Emoji. Both include Hebrew and Arabic from the corresponding Noto Sans families. They use regular weight. The code face aligns wide emoji advances with two code cells. Their license and notices travel with the Linux installation in [Point-Fonts-LICENSE](Point-Fonts-LICENSE). The app also uses the system Noto CJK fonts where installed. macOS uses the platform text and font fallback services.

Builds use the assets in this directory without contacting Google. To reproduce them, run `python3 native/tools/prepare-type.py /path/to/google-fonts` with FontTools 4.60.2 and the pinned checkout. The script checks input digests and license terms. Under `ofl` it requires `notoemoji`, `notosans`, `notosansmono`, `notosansdevanagari`, `notosanshebrew` and `notosansarabic`. The icon font has [separate notices](ICONS.md).
