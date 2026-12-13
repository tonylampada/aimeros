"""Build the gallery from five original PNGs in .build/art, in prompt order."""
from pathlib import Path
from shutil import copy
from fontTools.ttLib import TTFont
from fontTools.pens.svgPathPen import SVGPathPen
from subprocess import run
import json

site = Path('.build/site')
site.mkdir(exist_ok=True)
directions = [
    ('Summit', 'NimbusSans-Bold', -49, 'fff2d6 003e50 e73508 ff5426',
     'M0 15 7.9 1 10 4.8 4.3 15ZM6 15l4.9-8.7L16 15l-5.1-3Z',
     '<circle cx="13" cy="3" r="2.5"/>'),
    ('Atalanta', 'P052-Roman', -21, 'fff7e5 060d2a 996114 f3bf60',
     'M0 1Q9 2 12 9L14 15H10L9 11Q2 9 0 1M2 9Q5 11 8 12L9 15Q4 14 2 9',
     '<path d="M13 0Q13.5 3 16 3.5Q13.5 4 13 7Q12.5 4 10 3.5Q12.5 3 13 0"/>'),
    ('Pulse', 'URWGothic-Demi', -38, 'f1f6df 101308 657900 dfff00',
     'M8 0A8 8 0 1 0 8 16A8 8 0 1 0 8 0M8 3A5 5 0 1 1 8 13A5 5 0 1 1 8 3',
     '<circle cx="8" cy="8" r="3"/>'),
    ('Swift', 'NimbusRoman-BoldItalic', -29, 'fff5e7 211c1c c21c0d ff5141',
     'M0 1Q8 1 11 6L16 5 12 9Q13 13 7 16Q10 12 9 9L0 14 6 8 2 9 8 6Q6 3 0 1',
     '<circle cx="13.5" cy="2" r="2"/>'),
    ('Waystar', 'URWBookman-Demi', -45, 'ffede3 381641 b12d5d ff946c',
     'M8 0Q9 5.5 15 6Q9 7 8 12Q7 7 1 6Q7 5.5 8 0',
     '<path d="M1 16 6 10 6.8 13 5 16ZM15 16 10 10 9.2 13 11 16Z"/>')
]


def lettering(face, track):
    font = TTFont('/usr/share/fonts/opentype/urw-base35/' + face + '.otf')
    glyphs = font.getGlyphSet()
    x, paths = 0, ''
    for letter in 'aimeros':
        pen = SVGPathPen(glyphs)
        glyphs[letter].draw(pen)
        paths += f'<path transform="translate({x})" d="{pen.getCommands()}"/>'
        x += glyphs[letter].width + track
    return f'<g transform="translate(19 13) scale({54/x:.6f} -.015)">{paths}</g>'


def svg(file, width, height, box, content):
    file.write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="{width}" height="{height}" viewBox="0 0 {box}">{content}</svg>')


data = []
for i, (name, face, track, colors, shape, accent) in enumerate(directions):
    folder = site / name.lower()
    folder.mkdir(exist_ok=True)
    copy(f'.build/art/{i}.png', folder / 'art.png')
    light, dark, day, night = ['#'+c for c in colors.split()]
    data.append(dict(name=name, light=light, dark=dark, accent=night))
    for mode, bg, ink, spot in [('light', light, dark, day), ('dark', dark, light, night)]:
        if i in (1, 2):
            ink = spot
        mark = f'<path fill="{ink}" fill-rule="evenodd" d="{shape}"/><g fill="{spot}">{accent}</g>'
        for size in (16, 32):
            svg(folder / f'{mode}-{size}.svg', size, size, '16 16', mark)
        tile = f'<rect width="24" height="24" fill="{bg}"/><g transform="translate(4 4)">{mark}</g>'
        svg(folder / f'{mode}-512.svg', 512, 512, '24 24', tile)
        lock = mark + f'<g fill="{ink}">{lettering(face, track)}</g>'
        svg(folder / f'{mode}-lockup.svg', 740, 160, '74 16', lock)
(site / 'index.html').write_text(Path('gallery.html').read_text().replace('/*DATA*/', json.dumps(data)))
run(['node', 'export.cjs', *[row['name'].lower() for row in data]], check=True)
from zipfile import ZipFile

for i, row in enumerate(data):
    folder = site / row['name'].lower()
    with ZipFile(folder.with_suffix('.zip'), 'w') as archive:
        for file in sorted(folder.iterdir()):
            archive.write(file, file.name)
        archive.writestr('prompt.txt', json.loads(Path('prompts.json').read_text())[i])
