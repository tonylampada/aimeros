const sharp = require('./.build/node_modules/sharp')
async function exportSet(name, index) {
  const dir = '.build/site/' + name + '/'
  for (const theme of ['light', 'dark']) {
    for (const size of [16, 32, 512]) {
      const file = dir + theme + '-' + size
      await sharp(file + '.svg').png().toFile(file + '.png')
    }
  }
  const mode = [0, 3].includes(index) ? 'light' : 'dark'
  const lockup = await sharp(dir + mode + '-lockup.svg').resize(536).png().toBuffer()
  await sharp(dir + 'art.png').resize(1600,900)
    .composite([{input:lockup, left:92, top:392}]).png().toFile(dir + 'cover.png')
  await sharp(dir + 'art.png').resize(480).webp().toFile(dir + 'wall.webp')
  await sharp(dir + 'cover.png').resize(1280).webp({quality:88}).toFile(dir + 'preview.webp')
}
Promise.all(process.argv.slice(2).map(exportSet))
