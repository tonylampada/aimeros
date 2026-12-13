# aimeros identity studies · MNC-347

[Live gallery](https://tropic-silence-wr6g.here.now/) · here.now slug `tropic-silence-wr6g`

Each Sources download includes the original illustration, a 1600 × 900 cover, light and dark lockups with outlined type, and 16, 32 and 512 px marks in SVG and PNG. The app tiles have square corners for platform masking.

## Rebuild

From this directory, place the five original art.png files in .build/art as 0.png through 4.png in prompts.json order (Summit, Atalanta, Pulse, Swift, Waystar). Use Python 3 with fonttools, the URW Base 35 OpenType fonts under /usr/share/fonts/opentype/urw-base35, and Node with Sharp.

```sh
npm install --prefix .build sharp
python3 build.py
```

Publish only .build/site. Keep all raster exports and hosting state under the ignored .build directory. Use the existing slug for updates.
