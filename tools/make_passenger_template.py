#!/usr/bin/env python3
"""Builds the passenger TFT pages in the HTC's Template Editor JSON format
(1280x720): templates/passenger-sc.template (route view) and
templates/passenger-sc-announce.template (full-screen announcement shown for
a few seconds when Next stop / Now approaching / This is / This route is fires). Edit and re-run, or edit the
JSON directly. Fonts named NunitoSans@<weight> come from vendor/fonts.

EMU_* symbols are supplied by the emulator (see js/app.js templateEnv);
the real HTC provides SYMBOL.* values such as LINE and DOORSTATE."""
import json, pathlib

NAVY, DEEP, BLUE, SKY, TEAL, SUN, WHITE = '#16233BFF', '#101A2DFF', '#0079C1FF', '#5CB8ECFF', '#009879FF', '#F9AE00FF', '#FFFFFFFF'
CLEAR = '#00000000'
F = lambda w: f'NunitoSans@{w}'

def rect(x, y, w, h, fill, shape=0):
    return {'Bounds': [x, y, w, h, 0, 0], 'Contents': [shape], 'Display': [fill, 0, WHITE], 'RenderType': 16}

def text(x, y, w, h, s, size, weight=700, colour=WHITE, halign=0, valign=1):
    return {'Bounds': [x, y, w, h, 0, 0], 'Contents': [s, F(weight), size], 'Display': [colour, 0, CLEAR],
            'HAlign': halign, 'VAlign': valign, 'RenderType': 1}

def image(x, y, w, h, name):
    return {'Bounds': [x, y, w, h, 0, 0], 'Contents': [name], 'Display': [CLEAR, 0, CLEAR], 'RenderType': 256}

head = [
    rect(0, 0, 1280, 720, NAVY),
    # header: route badge, destination, clock
    rect(0, 0, 1280, 128, DEEP),
    rect(40, 28, 150, 72, '$(CONTEXT.BADGE[SYMBOL.EMU_HAS_JOURNEY])'),
    text(40, 28, 150, 72, '$(SYMBOL.LINE)', 52, 900, halign=1),
    text(214, 28, 60, 72, '$(SYMBOL.EMU_TO)', 38, 400, '#FFFFFFB0'),
    text(262, 28, 760, 72, '$(SYMBOL.EMU_DEST)', 46, 800),
    text(1040, 28, 200, 72, '$(SYSTEM.TIME.LOCAL:%H:%M)', 46, 800, halign=2),
    # brand stripe
    rect(0, 128, 768, 12, BLUE), rect(768, 128, 256, 12, TEAL), rect(1024, 128, 256, 12, SUN),
]
els = head + [
    # next stop
    text(48, 178, 660, 48, '$(SYMBOL.EMU_LABEL)', 36, 800, SUN),
    text(48, 228, 660, 100, '$(SYMBOL.EMU_STOP_NAME)', 76, 900),
    text(48, 330, 660, 44, '$(SYMBOL.EMU_LOCALITY)', 32, 400, '#FFFFFFCC'),
    rect(48, 400, 560, 60, '$(CONTEXT.BANNER_BG[SYMBOL.EMU_BANNER])'),
    text(66, 400, 540, 60, '$(CONTEXT.BANNER_TEXT[SYMBOL.EMU_BANNER])', 30, 800, NAVY),
]
# line diagram: four upcoming stops and a "more" row
ys = [190, 255, 320, 385]
for i, y in enumerate(ys, 1):
    if i < len(ys):
        els.append(rect(778, y + 12, 8, 65, f'$(CONTEXT.LINE[SYMBOL.EMU_ROW{i + 1}])'))
els.append(rect(778, ys[-1] + 12, 8, 60, '$(CONTEXT.LINE[SYMBOL.EMU_MORE_ON])'))
for i, y in enumerate(ys, 1):
    els.append(rect(770, y, 24, 24, f'$(CONTEXT.{"DOT_FIRST" if i == 1 else "DOT"}[SYMBOL.EMU_ROW{i}])', 5))
    if i > 1:
        els.append(rect(776, y + 6, 12, 12, f'$(CONTEXT.DOT_HOLE[SYMBOL.EMU_ROW{i}])', 5))
    els.append(text(816, y - 12, 424, 48, f'$(SYMBOL.EMU_STOP{i})', 34 if i == 1 else 30, 800 if i == 1 else 500))
els.append(text(816, 434, 424, 40, '$(SYMBOL.EMU_MORE)', 24, 500, '#FFFFFFB0'))
foot = [
    # footer: strapline, operator logo
    text(760, 648, 300, 64, '$(SYMBOL.EMU_STRAP)', 28, 900, SUN, halign=2),
    image(1080, 650, 170, 60, 'operator-logo'),
]
els += foot

CONTEXT = {
    'BADGE': [CLEAR, BLUE],
    'BANNER_BG': [CLEAR, SUN, SUN, SUN],
    'BANNER_TEXT': ['', 'Bus stopping', 'This bus terminates at the next stop', 'This bus terminates here'],
    'LINE': [CLEAR, TEAL],
    'DOT': [CLEAR, TEAL],
    'DOT_FIRST': [CLEAR, SUN],
    'DOT_HOLE': [CLEAR, NAVY],
}

# Full-screen announcement: the whole area under the header.
announce = head + [
    rect(0, 140, 1280, 500, NAVY),
    rect(64, 214, 10, 300, SUN),
    text(104, 200, 1120, 70, '$(SYMBOL.EMU_ANN_LABEL)', 54, 800, SUN),
    text(104, 280, 1120, 150, '$(SYMBOL.EMU_ANN_NAME)', 112, 900),
    text(104, 440, 1120, 70, '$(SYMBOL.EMU_ANN_SUB)', 46, 500, '#FFFFFFCC'),
] + foot

def page(contents, designer):
    return {
        'Meta': {'Info': 'HTC Emulator passenger page, written by hand in the Template Editor format.', 'Designer File': designer},
        'Page': {'Contents': [{'Context': CONTEXT, 'Contents': contents}]},
    }

out = pathlib.Path(__file__).resolve().parent.parent / 'templates'
(out / 'passenger-sc.template').write_text(json.dumps(page(els, 'passenger-sc-1280x720'), indent=1))
(out / 'passenger-sc-announce.template').write_text(json.dumps(page(announce, 'passenger-sc-announce-1280x720'), indent=1))
print('wrote', len(els), 'and', len(announce), 'elements')
