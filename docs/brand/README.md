# aimeros · Atalanta II · MNC-350

[Gallery](https://starry-hearth-t63j.here.now/) · here.now slug `starry-hearth-t63j`

Rebuild from the published sources with Node 24, zip and unzip. The MNC-347 Atalanta archive supplies the original outlined serif lettering. ImageGen used its preview as reference for the eight prompts in order.

```sh
mkdir -p .build/art
base=https://starry-hearth-t63j.here.now
curl -fsSL "$base/atalanta.zip" -o .build/atalanta.zip
i=1
for name in winged-flight pole-star full-draw alpha golden-hind iris sagittarius dead-centre; do
  curl -fsSL "$base/$name.zip" -o .build/download.zip
  unzip -p .build/download.zip art.png > ".build/art/$i.png"
  i=$((i+1))
done
npm install --prefix .build sharp@0.34
node build.cjs
```

Publish only .build/site using the existing slug. The 512 px tiles open at full size on desktop. The phone and tab mockups are HTML and CSS in the gallery.
