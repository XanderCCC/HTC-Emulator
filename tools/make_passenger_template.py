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

def pill(x, y, w, h, fill):
    """Rounded bar: a rectangle with a circle at each end."""
    return [rect(x + h // 2, y, w - h, h, fill), rect(x, y, h, h, fill, 5), rect(x + w - h, y, h, h, fill, 5)]

head = [
    rect(0, 0, 1280, 720, NAVY),
    # header: route badge, destination, clock (all centred on y = 64)
    rect(0, 0, 1280, 128, DEEP),
    rect(40, 24, 160, 80, '$(CONTEXT.BADGE[SYMBOL.EMU_HAS_JOURNEY])'),
    text(40, 24, 160, 80, '$(SYMBOL.LINE)', 56, 900, halign=1),
    text(222, 24, 50, 80, '$(SYMBOL.EMU_TO)', 36, 400, '#FFFFFFB0'),
    text(270, 24, 700, 80, '$(SYMBOL.EMU_DEST)', 46, 800),
    text(990, 16, 250, 96, '$(SYSTEM.TIME.LOCAL:%H:%M)', 76, 900, halign=2),
    # brand stripe
    rect(0, 128, 768, 12, BLUE), rect(768, 128, 256, 12, TEAL), rect(1024, 128, 256, 12, SUN),
]
foot = [
    # footer: passenger notice, strapline, operator logo (all centred on y = 680)
    rect(0, 640, 1280, 80, DEEP),
    rect(48, 664, 32, 32, '$(CONTEXT.INFO[SYMBOL.EMU_MESSAGE_ON])', 5),
    text(48, 664, 32, 32, '$(CONTEXT.INFO_I[SYMBOL.EMU_MESSAGE_ON])', 24, 900, NAVY, halign=1),
    text(96, 644, 640, 72, '$(SYMBOL.EMU_MESSAGE)', 28, 600, '#FFFFFFE6'),
    text(760, 648, 300, 64, '$(SYMBOL.EMU_STRAP)', 28, 900, SUN, halign=2),
    image(1080, 650, 170, 60, 'operator-logo'),
]

# Left column: the stop the bus is heading for.
BX, BY, BW, BH = 48, 472, 620, 80          # banner
els = head + [
    text(48, 172, 660, 44, '$(SYMBOL.EMU_LABEL)', 36, 800, SUN),
    text(48, 216, 660, 40, '$(SYMBOL.EMU_LOCALITY)', 30, 500, '#FFFFFFCC'),
    # stop name sits under the locality, or moves up into its place if there is none
    text(48, 216, 660, 180, '$(SYMBOL.EMU_STOP_NAME_HIGH)', 76, 900, valign=0),
    text(48, 264, 660, 180, '$(SYMBOL.EMU_STOP_NAME_LOW)', 76, 900, valign=0),
    # banner: Bus stopping / terminates, with a bell or terminus icon
    *pill(BX, BY, BW, BH, '$(CONTEXT.BANNER_BG[SYMBOL.EMU_BANNER])'),
    rect(BX + 10, BY + 10, 60, 60, '$(CONTEXT.ICON_BG[SYMBOL.EMU_BANNER])', 5),
]
cx, cy = BX + 40, BY + 40                   # bell, drawn from shapes
BELL = '$(CONTEXT.BELL[SYMBOL.EMU_BANNER])'
els += [rect(cx - 13, cy - 18, 26, 26, BELL, 5), rect(cx - 13, cy - 5, 26, 12, BELL),
        rect(cx - 18, cy + 6, 36, 5, BELL), rect(cx - 5, cy + 10, 10, 10, BELL, 5),
        rect(cx - 3, cy - 22, 6, 6, BELL, 5),
        rect(cx - 11, cy - 11, 22, 22, '$(CONTEXT.END[SYMBOL.EMU_BANNER])')]
els.append(text(BX + 88, BY, BW - 118, BH, '$(CONTEXT.BANNER_TEXT[SYMBOL.EMU_BANNER])', 34, 900,
                '$(CONTEXT.BANNER_FG[SYMBOL.EMU_BANNER])'))

# Route line down the right: six upcoming stops and a "more" row. Dots and
# names share each row's centre line; the first row lines up with the label.
DX, ROWS, STEP, TOP = 782, 6, 70, 194
cys = [TOP + k * STEP for k in range(ROWS)]
more_y = cys[-1] + 60
for i, y in enumerate(cys, 1):
    nxt = cys[i] if i < ROWS else None
    if nxt:
        els.append(rect(DX - 4, y, 8, STEP, f'$(CONTEXT.LINE[SYMBOL.EMU_ROW{i + 1}])'))
els.append(rect(DX - 4, cys[-1], 8, more_y - cys[-1], '$(CONTEXT.LINE_MORE[SYMBOL.EMU_MORE_ON])'))
for i, y in enumerate(cys, 1):
    els.append(rect(DX - 13, y - 13, 26, 26, f'$(CONTEXT.{"DOT_FIRST" if i == 1 else "DOT"}[SYMBOL.EMU_ROW{i}])', 5))
    if i > 1:
        els.append(rect(DX - 6, y - 6, 12, 12, f'$(CONTEXT.DOT_HOLE[SYMBOL.EMU_ROW{i}])', 5))
    els.append(text(820, y - 28, 420, 56, f'$(SYMBOL.EMU_STOP{i})', 34 if i == 1 else 30, 800 if i == 1 else 600))
els.append(text(820, more_y - 20, 420, 40, '$(SYMBOL.EMU_MORE)', 24, 500, '#FFFFFFB0'))
els += foot

CONTEXT = {
    'BADGE': [CLEAR, BLUE],
    'BANNER_BG': [CLEAR, SUN, BLUE, BLUE],
    'BANNER_FG': [CLEAR, NAVY, WHITE, WHITE],
    'BANNER_TEXT': ['', 'BUS STOPPING', 'Terminates at the next stop', 'This bus terminates here'],
    'ICON_BG': [CLEAR, NAVY, NAVY, NAVY],
    'BELL': [CLEAR, SUN, CLEAR, CLEAR],
    'END': [CLEAR, CLEAR, WHITE, WHITE],
    'LINE': [CLEAR, TEAL],
    'LINE_MORE': [CLEAR, '#00987980'],
    'DOT': [CLEAR, TEAL],
    'DOT_FIRST': [CLEAR, SUN],
    'DOT_HOLE': [CLEAR, NAVY],
    'INFO': [CLEAR, SKY],
    'INFO_I': ['', 'i'],
}

# Full-screen announcement: the whole area between header and footer.
announce = head + [
    rect(64, 200, 10, 340, SUN),
    text(104, 196, 1120, 70, '$(SYMBOL.EMU_ANN_LABEL)', 54, 800, SUN),
    text(104, 276, 1120, 200, '$(SYMBOL.EMU_ANN_NAME)', 112, 900),
    text(104, 484, 1120, 60, '$(SYMBOL.EMU_ANN_SUB)', 46, 500, '#FFFFFFCC'),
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
